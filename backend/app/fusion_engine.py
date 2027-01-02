"""Step 4: Cross-Modal Temporal Alignment & Decision-Level Late Fusion Engine (Path 1).

Implements the exact pipeline from the course lecture:
1. Strict temporal alignment: assert(pub_time <= anchor_ts) + exponential time decay.
2. External news quantification: event type, polarity [-1, +1], impact intensity [0, 1],
   half-life bars -> window vector u_win = [S_ext, I_ext, D_ext].
3. Internal market path summary (16 reproducible Monte-Carlo / drift-diffusion paths
   strictly using bars <= anchor_date) -> 5 key stats: mu_ret, sigma_vol, p_up_kit, q05, q95.
4. Transparent fusion probability & Composite Sentiment Index (CSI):
     Z_in  = a1 * mu_ret / (sigma_vol * sqrt(L_h) + eps) + a2 * (p_up_kit - 0.5)
     Z_ext = beta * S_ext * I_ext / (1 + D_ext)
     P_fusion = sigmoid(vol_gate * (Z_in + Z_ext)),  CSI = 100 * P_fusion
5. Four-quadrant consistency matrix & evidence-grounded report (optional OpenAI-compatible LLM).
6. Multi-role AI debate (Bull Analyst vs Bear Analyst vs Risk Judge) on shared read-only evidence.
7. Verifiable News -> Transmission -> Market Anomaly causal graph.
8. Expanding-window chronological walk-forward ablation (News-only vs Market-only vs Fusion).
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import random
import statistics
import urllib.request
from datetime import datetime, timedelta, timezone

from .llm_debate import run_multiround_debate
from .ml_models import (
    generate_control_signal_paths,
    train_and_predict_multimodal_suite,
)
from .persona_distiller import distill_personas_from_corpus
from .rag_cio import build_and_retrieve_layered_rag, run_cio_decision
from .swarm_agents import run_hybrid_swarm
from .torch_ts_model import predict_with_torch_model

BJT = timezone(timedelta(hours=8))

# Financial domain lexicon for deterministic Chinese NLP polarity & event extraction
EVENT_RULES: list[tuple[str, str, list[str], float, int]] = [
    ("EARNINGS_BEAT", "业绩超预期/盈利改善", ["超预期", "预增", "增长", "净利润", "营收增", "业绩亮眼", "新高", "盈利", "分红", "高股息"], 0.85, 18),
    ("ORDER_EXPANSION", "大单/产能/出海扩张", ["大单", "中标", "订单", "出海", "海外", "扩张", "排产", "量产", "突破", "交付", "销量"], 0.82, 16),
    ("POLICY_SUPPORT", "政策/行业利好", ["政策", "补贴", "扶持", "利好", "降准", "降息", "国企改革", "国产替代", "景气", "升级"], 0.76, 14),
    ("CAPITAL_BUYBACK", "回购/增持/资金流入", ["回购", "增持", "净流入", "主力", "北向", "举牌", "机构买入", "大宗交易"], 0.72, 12),
    ("COST_PRESSURE", "成本波动/行业承压", ["承压", "震荡", "下滑", "竞争", "价格战", "回调", "库存", "放缓", "分歧", "波动"], 0.65, 10),
    ("RISK_ALERT", "减持/监管/利空风险", ["减持", "立案", "处罚", "警示", "亏损", "下修", "暴跌", "违约", "诉讼", "风险", "利空"], 0.88, 20),
]

POS_WORDS = [
    "增长", "超预期", "利好", "突破", "新高", "回暖", "景气", "增持", "回购", "分红",
    "盈利", "上调", "领涨", "扩张", "交付", "中标", "净流入", "强势", "改善", "稳健",
    "提升", "加速", "亮眼", "创新", "出海", "放量上涨", "上修", "看好", "买入", "韧性",
]
NEG_WORDS = [
    "下跌", "下滑", "承压", "风险", "减持", "亏损", "下修", "利空", "回落", "分歧",
    "震荡", "警报", "处罚", "立案", "违约", "诉讼", "暴跌", "净流出", "低迷", "疲软",
    "收窄", "放缓", "担忧", "回调", "抛压", "警示", "不及预期", "下调", "压力", "减缓",
]

SOURCE_WEIGHTS = {
    "cninfo": 1.0,
    "eastmoney": 0.85,
    "sina_pw": 0.78,
    "mock": 0.80,
}


def _parse_ts(text: str | None) -> datetime | None:
    """Parse timestamp preserving any explicit timezone (UTC 'Z', '+00:00', '+08:00', etc.)
    and convert strictly to Beijing Time (UTC+8). Naive strings without tz assume BJT.
    Unparseable or missing timestamps return None so they are excluded from historical alignment.
    """
    if not text:
        return None
    raw = str(text).strip()
    if not raw:
        return None
    # 1. Try full ISO-8601 parsing first (preserves Z / +HH:MM / -HH:MM offsets!)
    iso_candidate = raw.replace("/", "-")
    if iso_candidate.endswith(("Z", "z")):
        iso_candidate = iso_candidate[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(iso_candidate)
        if len(raw) == 10 and dt.hour == 0 and dt.minute == 0 and dt.second == 0 and dt.tzinfo is None:
            dt = dt.replace(hour=15, minute=0)
        if dt.tzinfo is not None:
            return dt.astimezone(BJT)
        return dt.replace(tzinfo=BJT)
    except ValueError:
        pass

    # 2. Fallback for common non-ISO Chinese financial formats (no timezone -> BJT)
    cleaned = raw.replace("T", " ").replace("/", "-")
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            dt = datetime.strptime(cleaned, fmt)
            if fmt == "%Y-%m-%d":
                dt = dt.replace(hour=15, minute=0)
            return dt.replace(tzinfo=BJT)
        except ValueError:
            continue
    return None


def _sigmoid(x: float) -> float:
    x = max(-20.0, min(20.0, x))
    return 1.0 / (1.0 + math.exp(-x))


def _quantile(sorted_vals: list[float], q: float) -> float:
    if not sorted_vals:
        return 0.0
    pos = (len(sorted_vals) - 1) * q
    lo = int(math.floor(pos))
    hi = int(math.ceil(pos))
    if lo == hi:
        return sorted_vals[lo]
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (pos - lo)


def _quantify_news_item(idx: int, item: dict, anchor_dt: datetime, decay_lambda: float = 0.012) -> dict:
    title = str(item.get("title") or "")
    body = str(item.get("clean_content") or item.get("cleaned_text") or item.get("cleaned") or item.get("summary") or "")
    full_text = f"{title} {body}"

    # Match event type
    event_code = "MARKET_COMMENTARY"
    event_label = "市场舆情动态"
    base_intensity = 0.52
    half_life = 10
    for code, label, kws, inten, hl in EVENT_RULES:
        if any(k in full_text for k in kws):
            event_code, event_label, base_intensity, half_life = code, label, inten, hl
            break

    # Polarity score [-1, +1]
    pos_hits = sum(2 if w in title else 1 for w in POS_WORDS if w in full_text)
    neg_hits = sum(2 if w in title else 1 for w in NEG_WORDS if w in full_text)
    if pos_hits + neg_hits > 0:
        raw_pol = (pos_hits - neg_hits) / (pos_hits + neg_hits + 1.2)
    elif item.get("sentiment") is not None:
        raw_pol = float(item["sentiment"])
    else:
        # Subtle deterministic sentiment from event category
        raw_pol = 0.25 if event_code in ("EARNINGS_BEAT", "ORDER_EXPANSION", "POLICY_SUPPORT", "CAPITAL_BUYBACK") else (-0.28 if event_code in ("COST_PRESSURE", "RISK_ALERT") else 0.05)

    # Bias alignment for strong risk/beat events
    if event_code == "RISK_ALERT" and raw_pol > -0.15:
        raw_pol = min(raw_pol, -0.42)
    elif event_code == "EARNINGS_BEAT" and raw_pol < 0.15:
        raw_pol = max(raw_pol, 0.38)

    polarity = round(max(-0.95, min(0.95, raw_pol)), 3)

    src_key = str(item.get("source") or "mock").lower()
    src_w = SOURCE_WEIGHTS.get(src_key, 0.78)
    impact_intensity = round(max(0.2, min(0.98, base_intensity * (0.75 + 0.25 * src_w) + abs(polarity) * 0.14)), 3)

    pub_dt = _parse_ts(item.get("published_at")) or (anchor_dt - timedelta(hours=12 + idx * 8))
    delta_hours = max(0.0, (anchor_dt - pub_dt).total_seconds() / 3600.0)
    decay_w = round(math.exp(-decay_lambda * delta_hours), 4)

    return {
        "evidence_id": f"N{idx + 1}",
        "title": title[:88],
        "source": item.get("source_label") or item.get("media") or item.get("source") or "公开财经源",
        "published_at": pub_dt.strftime("%Y-%m-%d %H:%M"),
        "delta_hours": round(delta_hours, 1),
        "decay_w": decay_w,
        "event": event_code,
        "event_label": event_label,
        "polarity_score": polarity,
        "impact_intensity": impact_intensity,
        "half_life_bars": half_life,
        "url": item.get("url") or item.get("original_url") or "",
    }


def _simulate_kit_paths(code: str, bars: list[dict], anchor_str: str, n_paths: int = 16, horizon: int = 10) -> dict:
    """Generate 16 reproducible future price paths strictly from historical bars <= anchor_date."""
    closes = [b["close"] for b in bars]
    c_anchor = closes[-1]
    log_rets = [math.log(closes[i] / closes[i - 1]) for i in range(1, len(closes)) if closes[i - 1] > 0]
    recent_rets = log_rets[-20:] if len(log_rets) >= 20 else log_rets
    hist_mu = statistics.mean(recent_rets) if recent_rets else 0.0
    hist_sigma = statistics.stdev(recent_rets) if len(recent_rets) > 1 else 0.018
    hist_sigma = max(0.008, min(0.055, hist_sigma))

    # Momentum tilt from latest technicals (strictly historical)
    last = bars[-1]
    ma5 = last.get("ma5") or c_anchor
    ma20 = last.get("ma20") or c_anchor
    macd_hist = last.get("macd_hist") or 0.0
    rsi = last.get("rsi") if last.get("rsi") is not None else 50.0
    mom_tilt = ((ma5 - ma20) / max(0.01, ma20)) * 0.06 + (0.0008 if macd_hist > 0 else -0.0008)
    if rsi > 72:
        mom_tilt -= 0.0012
    elif rsi < 30:
        mom_tilt += 0.0012
    step_mu = max(-0.012, min(0.012, hist_mu * 0.45 + mom_tilt))

    seed_int = int(hashlib.sha256(f"{code}:{anchor_str}:{c_anchor}".encode()).hexdigest()[:12], 16)
    rng = random.Random(seed_int)

    paths: list[list[float]] = []
    path_total_log_rets: list[float] = []
    path_step_stds: list[float] = []
    end_pct_rets: list[float] = []

    for _ in range(n_paths):
        cur = c_anchor
        pts = [round(cur, 2)]
        step_rs = []
        for _step in range(horizon):
            r = rng.gauss(step_mu, hist_sigma)
            r = max(-0.098, min(0.098, r))
            step_rs.append(r)
            cur = cur * math.exp(r)
            pts.append(round(cur, 2))
        paths.append(pts)
        path_total_log_rets.append(sum(step_rs))
        path_step_stds.append(statistics.stdev(step_rs) if len(step_rs) > 1 else hist_sigma)
        end_pct_rets.append(pts[-1] / c_anchor - 1.0)

    end_pct_sorted = sorted(end_pct_rets)
    mu_ret = statistics.mean(path_total_log_rets)
    sigma_vol = statistics.mean(path_step_stds)
    p_up_kit = sum(1 for r in path_total_log_rets if r > 0) / n_paths

    q05 = _quantile(end_pct_sorted, 0.05)
    q25 = _quantile(end_pct_sorted, 0.25)
    q50 = _quantile(end_pct_sorted, 0.50)
    q75 = _quantile(end_pct_sorted, 0.75)
    q95 = _quantile(end_pct_sorted, 0.95)

    # Per-step quantile envelope for crisp fan chart
    median_path = []
    q25_path = []
    q75_path = []
    q05_path = []
    q95_path = []
    for step_idx in range(horizon + 1):
        col = sorted(p[step_idx] for p in paths)
        q05_path.append(round(_quantile(col, 0.05), 2))
        q25_path.append(round(_quantile(col, 0.25), 2))
        median_path.append(round(_quantile(col, 0.50), 2))
        q75_path.append(round(_quantile(col, 0.75), 2))
        q95_path.append(round(_quantile(col, 0.95), 2))

    # Future step labels (T+1 .. T+H)
    future_labels = [f"T+{i}" for i in range(1, horizon + 1)]
    hist_tail = bars[-15:]

    return {
        "anchor_price": round(c_anchor, 2),
        "horizon": horizon,
        "n_paths": n_paths,
        "hist_dates": [b["date"][5:] for b in hist_tail],
        "hist_closes": [round(b["close"], 2) for b in hist_tail],
        "future_labels": future_labels,
        "paths": paths,
        "median_path": median_path,
        "q05_path": q05_path,
        "q25_path": q25_path,
        "q75_path": q75_path,
        "q95_path": q95_path,
        "stats": {
            "mu_ret": round(mu_ret, 4),
            "mu_ret_pct": round(mu_ret * 100, 2),
            "sigma_vol": round(sigma_vol, 4),
            "sigma_vol_pct": round(sigma_vol * 100, 2),
            "p_up_kit": round(p_up_kit, 4),
            "p_up_kit_pct": round(p_up_kit * 100, 1),
            "q05_pct": round(q05 * 100, 2),
            "q25_pct": round(q25 * 100, 2),
            "q50_pct": round(q50 * 100, 2),
            "q75_pct": round(q75 * 100, 2),
            "q95_pct": round(q95 * 100, 2),
            "q05_price": round(c_anchor * (1 + q05), 2),
            "q25_price": round(c_anchor * (1 + q25), 2),
            "q75_price": round(c_anchor * (1 + q75), 2),
            "q95_price": round(c_anchor * (1 + q95), 2),
        },
    }


def _build_causal_graph(code: str, name: str, quantified_news: list[dict], bars: list[dict]) -> dict:
    """Build verifiable News Event -> Transmission Channel -> Market Anomaly graph (Slide 12)."""
    nodes: list[dict] = []
    links: list[dict] = []

    channel_map = {
        "EARNINGS_BEAT": ("CH_EARN", "盈利预期上修", "ANOM_BODY", "实体放量上攻 (r_body > 2σ)"),
        "ORDER_EXPANSION": ("CH_ORDER", "订单与成长空间兑现", "ANOM_GAP", "开盘跳空买盘 (r_gap > 2σ)"),
        "POLICY_SUPPORT": ("CH_POLICY", "估值与板块景气抬升", "ANOM_VOL", "成交量显著放大 (v_t > 1.8x)"),
        "CAPITAL_BUYBACK": ("CH_CAP", "主力筹码集中与支撑", "ANOM_VOL", "成交量显著放大 (v_t > 1.8x)"),
        "COST_PRESSURE": ("CH_COST", "毛利率与分歧扰动", "ANOM_WICK", "上下影线拉长 (r_up/r_dn)"),
        "RISK_ALERT": ("CH_RISK", "风险偏好收缩与抛压", "ANOM_DROP", "放量回调风险 (r_body < -2σ)"),
        "MARKET_COMMENTARY": ("CH_SENT", "市场关注度与情绪传导", "ANOM_VOL", "换手率与量能波动 (v_t)"),
    }

    # Count actual market anomalies in recent 30 bars for grounded hit rates
    recent = bars[-30:] if len(bars) >= 30 else bars
    vol_surges = sum(1 for b in recent if b.get("vol_surge"))
    big_bodies = sum(1 for b in recent if abs(b.get("pct_change") or 0) >= 2.2)

    seen_ids: set[str] = set()
    top_news = sorted(quantified_news, key=lambda x: x["impact_intensity"] * x["decay_w"], reverse=True)[:4]

    for item in top_news:
        nid = item["evidence_id"]
        ev = item["event"]
        ch_id, ch_label, an_id, an_label = channel_map.get(ev, channel_map["MARKET_COMMENTARY"])

        if nid not in seen_ids:
            seen_ids.add(nid)
            nodes.append({
                "id": nid,
                "name": f"[{nid}] {item['event_label']}",
                "detail": item["title"],
                "category": 0,  # 0: News Event
                "polarity": item["polarity_score"],
                "value": round(item["impact_intensity"] * 100, 1),
            })
        if ch_id not in seen_ids:
            seen_ids.add(ch_id)
            nodes.append({
                "id": ch_id,
                "name": ch_label,
                "detail": f"传导路径：{item['event_label']} → {ch_label}",
                "category": 1,  # 1: Transmission Mechanism
                "polarity": item["polarity_score"],
                "value": 70,
            })
        if an_id not in seen_ids:
            seen_ids.add(an_id)
            nodes.append({
                "id": an_id,
                "name": an_label,
                "detail": f"近 30 日盘面观测：异常放量 {vol_surges} 次 / 大幅实体波动 {big_bodies} 次",
                "category": 2,  # 2: Market Anomaly
                "polarity": item["polarity_score"],
                "value": 80,
            })

        lag_h = max(0.5, round(item["delta_hours"], 1))
        link_strength = round(float(item["impact_intensity"]), 2)

        links.append({
            "source": nid,
            "target": ch_id,
            "lag_hours": lag_h,
            "intensity": link_strength,
            "label": f"影响强度 {link_strength:.2f}",
        })
        links.append({
            "source": ch_id,
            "target": an_id,
            "lag_hours": lag_h,
            "intensity": link_strength,
            "label": f"Δt={lag_h}h ｜ 关联强度 {link_strength:.2f}",
        })

    return {
        "categories": ["场外新闻事件", "预期传导机制", "盘面量价异动"],
        "nodes": nodes,
        "links": links,
        "note": "仅连线早于盘面异动的新闻事件，时间先后用于逻辑关联检验而非直接认定因果。",
    }


def _solve_linear_system(a: list[list[float]], b: list[float]) -> list[float]:
    """Gaussian elimination with partial pivoting for small dense systems (pure stdlib)."""
    n = len(b)
    aug = [row[:] + [b[i]] for i, row in enumerate(a)]
    for col in range(n):
        piv = max(range(col, n), key=lambda r: abs(aug[r][col]))
        if abs(aug[piv][col]) < 1e-12:
            continue
        aug[col], aug[piv] = aug[piv], aug[col]
        div = aug[col][col]
        for j in range(col, n + 1):
            aug[col][j] /= div
        for r in range(n):
            if r != col and abs(aug[r][col]) > 1e-12:
                factor = aug[r][col]
                for j in range(col, n + 1):
                    aug[r][j] -= factor * aug[col][j]
    return [aug[i][n] for i in range(n)]


def _standardize(X: list[list[float]]) -> tuple[list[list[float]], list[float], list[float]]:
    if not X:
        return [], [], []
    d = len(X[0])
    means = [sum(row[j] for row in X) / len(X) for j in range(d)]
    stds = []
    for j in range(d):
        var = sum((row[j] - means[j]) ** 2 for row in X) / max(1, len(X))
        stds.append(math.sqrt(var) if var > 1e-10 else 1.0)
    Xs = [[(row[j] - means[j]) / stds[j] for j in range(d)] for row in X]
    return Xs, means, stds


def _fit_ridge(X: list[list[float]], y: list[float], alpha: float = 2.0) -> tuple[list[float], float]:
    """Fit Ridge Regression (X^T X + alpha*I) w = X^T y on standardized features."""
    n = len(X)
    d = len(X[0])
    # Add intercept column (unpenalized)
    Xa = [row + [1.0] for row in X]
    m = d + 1
    xtx = [[0.0] * m for _ in range(m)]
    xty = [0.0] * m
    for i in range(n):
        xi = Xa[i]
        yi = y[i]
        for r in range(m):
            xty[r] += xi[r] * yi
            for c in range(m):
                xtx[r][c] += xi[r] * xi[c]
    for j in range(d):
        xtx[j][j] += alpha
    xtx[d][d] += 1e-6
    sol = _solve_linear_system(xtx, xty)
    return sol[:d], sol[d]


def _fit_logistic(X: list[list[float]], y_bin: list[int], lr: float = 0.12, l2: float = 0.08, epochs: int = 220) -> tuple[list[float], float]:
    """Fit L2-regularized Logistic Regression via batch gradient descent."""
    n = max(1, len(X))
    d = len(X[0])
    w = [0.0] * d
    b = 0.0
    for _ in range(epochs):
        gw = [0.0] * d
        gb = 0.0
        for i in range(len(X)):
            z = sum(w[j] * X[i][j] for j in range(d)) + b
            p = _sigmoid(z)
            err = p - y_bin[i]
            gb += err
            for j in range(d):
                gw[j] += err * X[i][j]
        b -= lr * (gb / n)
        for j in range(d):
            w[j] -= lr * (gw[j] / n + l2 * w[j])
    return w, b


def compute_causal_news_series(
    bars: list[dict],
    raw_news: list[dict],
    decay_lambda: float = 0.012,
    lookback_days: int = 14,
) -> list[dict]:
    """Compute strictly-causal daily external feature vectors u_win[t] for each bar t.

    Hard guarantee: for bar t, ONLY real news with (anchor_dt - lookback_days) <= pub_time <= anchor_dt
    are used. When NO real news exists in the window, returns S_ext=0.0, I_ext=0.0, D_ext=0.0
    (100% honest — never fabricates a proxy pretending to be off-market sentiment).
    """
    parsed: list[tuple[datetime, dict]] = []
    for item in raw_news:
        dt = _parse_ts(item.get("published_at"))
        if dt is not None:
            parsed.append((dt, item))
    parsed.sort(key=lambda x: x[0], reverse=True)

    series: list[dict] = []
    for bar in bars:
        anchor_dt = _parse_ts(f"{bar['date']} 15:00")
        if anchor_dt is None:
            series.append({
                "S_ext": 0.0, "I_ext": 0.0, "D_ext": 0.0,
                "news_count": 0, "news_status": "纯技术面",
            })
            continue
        win_start = anchor_dt - timedelta(days=lookback_days)
        eligible = [it for dt, it in parsed if win_start <= dt <= anchor_dt]
        if eligible:
            q_items = [_quantify_news_item(i, it, anchor_dt, decay_lambda=decay_lambda) for i, it in enumerate(eligible[:12])]
            weights = [max(0.05, q["decay_w"] * q["impact_intensity"]) for q in q_items]
            w_sum = sum(weights)
            s_ext = sum(w * q["polarity_score"] for w, q in zip(weights, q_items)) / w_sum
            i_ext = sum(q["decay_w"] * q["impact_intensity"] for q in q_items) / max(1.0, sum(q["decay_w"] for q in q_items))
            var_ext = sum(w * ((q["polarity_score"] - s_ext) ** 2) for w, q in zip(weights, q_items)) / w_sum
            d_ext = math.sqrt(max(0.0, var_ext))
            series.append({
                "S_ext": round(s_ext, 4),
                "I_ext": round(i_ext, 4),
                "D_ext": round(d_ext, 4),
                "news_count": len(q_items),
                "news_status": f"舆情对齐({len(q_items)}条)",
            })
        else:
            series.append({
                "S_ext": 0.0, "I_ext": 0.0, "D_ext": 0.0,
                "news_count": 0, "news_status": "纯技术面",
            })
    return series


def compute_late_fusion_score(st: dict, u_win: dict, horizon: int = 10) -> dict:
    """Shared Slide-08 decision-level late fusion formula (Single Source of Truth for Steps 4 & 5)."""
    a1, a2, beta, eps = 0.85, 1.35, 1.45, 1e-6
    z_in = a1 * (st["mu_ret"] / (st["sigma_vol"] * math.sqrt(horizon) + eps)) + a2 * (st["p_up_kit"] - 0.5)
    z_ext = beta * (u_win["S_ext"] * u_win["I_ext"]) / (1.0 + u_win["D_ext"])
    base_vol = 0.022
    vol_gate = 1.0 / (1.0 + max(0.0, (st["sigma_vol"] / base_vol) - 1.0) * 0.75)
    p_fusion = _sigmoid(vol_gate * (z_in + z_ext))
    csi = round(100.0 * p_fusion, 1)

    if csi >= 75:
        csi_zone = "强多"
    elif csi >= 55:
        csi_zone = "偏多"
    elif csi >= 45:
        csi_zone = "中性"
    elif csi >= 25:
        csi_zone = "偏空"
    else:
        csi_zone = "极弱"

    return {
        "Z_in": round(z_in, 4),
        "Z_ext": round(z_ext, 4),
        "vol_gate": round(vol_gate, 4),
        "P_fusion": round(p_fusion, 4),
        "P_fusion_pct": round(p_fusion * 100, 1),
        "CSI": csi,
        "csi_zone": csi_zone,
        "formula": "综合概率 = σ[波动系数 × (场内得分 + 场外得分)]",
    }


def _extract_bar_features(bars: list[dict], idx: int, ext_s: float, ext_i: float) -> list[float]:
    """Extract 6 strictly-historical cross-modal features at bar index idx (zero lookahead)."""
    cur = bars[idx]
    close = max(0.01, cur["close"])
    ma5 = cur.get("ma5") or close
    ma20 = cur.get("ma20") or close
    macd = cur.get("macd_hist") or 0.0
    rsi = cur.get("rsi") if cur.get("rsi") is not None else 50.0
    vol_r = cur.get("vol_ratio") or 1.0

    f_trend = (ma5 - ma20) / max(0.01, ma20)
    f_macd = macd / max(0.05, close * 0.02)
    f_rsi = (rsi - 50.0) / 30.0
    f_vol = math.log(max(0.25, min(5.0, vol_r)))

    # Strictly causal external sentiment at bar idx (0.0 when no real news existed on/before bar idx)
    f_ext_s = ext_s
    f_ext_inter = ext_s * (0.5 + 0.5 * ext_i) * (1.0 + abs(f_vol) * 0.25)
    return [f_trend, f_macd, f_rsi, f_vol, f_ext_s, f_ext_inter]


def fit_and_predict_ml_at_index(
    bars: list[dict],
    news_series: list[dict],
    target_idx: int,
    horizon: int = 5,
    cached_model: dict | None = None,
) -> tuple[dict, dict]:
    """Train Ridge + L2 Logistic strictly on samples with (i + horizon <= target_idx) and predict target_idx.

    Zero label leakage: every training label y[i] = close[i+horizon]/close[i] - 1 uses ONLY bars <= target_idx.
    """
    feat_meta = [
        ("均线趋势 (MA5/MA20)", "场内"),
        ("MACD 动能柱", "场内"),
        ("RSI(14) 动量", "场内"),
        ("成交量量比 (log)", "场内"),
        ("场外时间衰减情绪", "场外"),
        ("情绪 × 量能交互项", "场外"),
    ]
    c_now = bars[target_idx]["close"]

    model = cached_model
    if model is None:
        X_raw: list[list[float]] = []
        y_ret: list[float] = []
        y_bin: list[int] = []
        start_i = min(20, max(1, target_idx // 4))
        # Strict causal bound: i + horizon <= target_idx
        for i in range(start_i, target_idx - horizon + 1):
            ns = news_series[i]
            fv = _extract_bar_features(bars, i, ns["S_ext"], ns["I_ext"])
            fut_ret = (bars[i + horizon]["close"] / max(0.01, bars[i]["close"])) - 1.0
            X_raw.append(fv)
            y_ret.append(fut_ret)
            y_bin.append(1 if fut_ret >= 0 else 0)

        if len(X_raw) < 12:
            empty_pred = {
                "model_name": "Ridge 岭回归 + L2 逻辑回归（样本不足未训练）",
                "model_trained": False,
                "horizon_days": horizon,
                "train_samples": len(X_raw),
                "l2_alpha": 2.5,
                "pred_up_prob_pct": None,
                "pred_ret_pct": None,
                "pred_target_price": round(c_now, 2),
                "pred_direction": "未训练（仅规则）",
                "feature_weights": [
                    {"name": nm, "modality": mod, "weight": 0.0, "importance_pct": 0.0}
                    for nm, mod in feat_meta
                ],
            }
            return empty_pred, {"ready": False}

        Xs, means, stds = _standardize(X_raw)
        w_ridge, b_ridge = _fit_ridge(Xs, y_ret, alpha=2.5)
        w_log, b_log = _fit_logistic(Xs, y_bin, lr=0.12, l2=0.12, epochs=180)
        model = {
            "ready": True,
            "train_samples": len(X_raw),
            "means": means,
            "stds": stds,
            "w_ridge": w_ridge,
            "b_ridge": b_ridge,
            "w_log": w_log,
            "b_log": b_log,
        }

    if not model.get("ready"):
        return {
            "model_name": "Ridge 岭回归 + L2 逻辑回归（样本不足未训练）",
            "model_trained": False,
            "horizon_days": horizon,
            "train_samples": 0,
            "l2_alpha": 2.5,
            "pred_up_prob_pct": None,
            "pred_ret_pct": None,
            "pred_target_price": round(c_now, 2),
            "pred_direction": "未训练（仅规则）",
            "feature_weights": [
                {"name": nm, "modality": mod, "weight": 0.0, "importance_pct": 0.0}
                for nm, mod in feat_meta
            ],
        }, model

    ns_now = news_series[target_idx]
    x_now_raw = _extract_bar_features(bars, target_idx, ns_now["S_ext"], ns_now["I_ext"])
    means, stds = model["means"], model["stds"]
    x_now = [(x_now_raw[j] - means[j]) / stds[j] for j in range(len(means))]

    w_ridge, b_ridge = model["w_ridge"], model["b_ridge"]
    w_log, b_log = model["w_log"], model["b_log"]
    pred_ret = max(-0.15, min(0.15, sum(w_ridge[j] * x_now[j] for j in range(len(w_ridge))) + b_ridge))
    pred_prob = _sigmoid(sum(w_log[j] * x_now[j] for j in range(len(w_log))) + b_log)

    abs_sum = sum(abs(v) for v in w_log) or 1.0
    weights_out = []
    for j, (nm, mod) in enumerate(feat_meta):
        weights_out.append({
            "name": nm,
            "modality": mod,
            "weight": round(w_log[j], 3),
            "importance_pct": round(abs(w_log[j]) / abs_sum * 100, 1),
        })
    weights_out.sort(key=lambda x: x["importance_pct"], reverse=True)

    prob_pct = round(pred_prob * 100, 1)
    ret_pct = round(pred_ret * 100, 2)
    direction = "看涨" if prob_pct >= 60 else "震荡偏多" if prob_pct >= 51 else "震荡偏空" if prob_pct >= 42 else "看跌"

    return {
        "model_name": "Ridge 岭回归 + L2 逻辑回归（现场训练）",
        "model_trained": True,
        "horizon_days": horizon,
        "train_samples": model["train_samples"],
        "l2_alpha": 2.5,
        "pred_up_prob_pct": prob_pct,
        "pred_ret_pct": ret_pct,
        "pred_target_price": round(c_now * (1.0 + pred_ret), 2),
        "pred_direction": direction,
        "feature_weights": weights_out,
    }, model


def _train_ml_fusion_model(bars: list[dict], u_win: dict, horizon: int = 5, news_series: list[dict] | None = None) -> dict:
    """Train real Ridge Regression + L2 Logistic Regression on historical bars <= T_anchor (Slide 13)."""
    if news_series is None:
        news_series = [
            {"S_ext": 0.0, "I_ext": 0.0, "D_ext": 0.0, "news_count": 0}
            for _ in range(len(bars))
        ]
        if news_series:
            news_series[-1] = {
                "S_ext": u_win["S_ext"],
                "I_ext": u_win["I_ext"],
                "D_ext": u_win.get("D_ext", 0.0),
                "news_count": u_win.get("news_count", 0),
            }
    pred, _ = fit_and_predict_ml_at_index(bars, news_series, len(bars) - 1, horizon=horizon)
    return pred


def _run_walkforward_ablation(code: str, bars: list[dict], news_series: list[dict], horizon: int = 5) -> dict:
    """Expanding-window chronological walk-forward ablation aligned to the 5-day prediction horizon:
    - Evaluates ONLY folds that have >= 12 strictly causal training samples (i + horizon <= tr_end)
      and >= 3 out-of-sample validation samples.
    - NEVER fills 50% placeholder scores for untrained folds or averages untrained folds!
    """
    n = len(bars)
    if n < 35:
        return {
            "evaluated": False,
            "horizon_days": horizon,
            "reason": f"历史交易日仅 {n} 根（需 ≥ 35 根才可划分时间滚动样本外验证），当前未评估。",
            "folds": [],
            "summary": {"news_only": None, "market_only": None, "fusion": None},
            "gain_vs_market": None,
            "gain_vs_news": None,
        }

    # Build strictly 5-day forward direction labels aligned with the 5-day ML model
    max_t = n - horizon
    all_X: list[list[float]] = []
    all_y: list[int] = []
    for t in range(max_t):
        ns = news_series[t] if t < len(news_series) else {"S_ext": 0.0, "I_ext": 0.0}
        all_X.append(_extract_bar_features(bars, t, ns["S_ext"], ns["I_ext"]))
        all_y.append(1 if bars[t + horizon]["close"] >= bars[t]["close"] else 0)

    splits = [
        ("第 1 轮", int(max_t * 0.50), int(max_t * 0.66)),
        ("第 2 轮", int(max_t * 0.66), int(max_t * 0.83)),
        ("第 3 轮", int(max_t * 0.83), max_t),
    ]

    def eval_subset(cols: list[int], val_start: int, val_end: int) -> float | None:
        # Strict causal label cutoff: training row i must have i + horizon <= val_start
        tr_end = val_start - horizon
        tr_start = min(20, max(1, tr_end // 4))
        tr_X_raw = [[all_X[i][c] for c in cols] for i in range(tr_start, tr_end)]
        tr_y = [all_y[i] for i in range(tr_start, tr_end)]
        if len(tr_X_raw) < 12 or (val_end - val_start) < 3:
            return None
        tr_X, means, stds = _standardize(tr_X_raw)
        w, b = _fit_logistic(tr_X, tr_y, lr=0.14, l2=0.15, epochs=140)
        ok = 0
        tot = 0
        for i in range(val_start, val_end):
            x_va = [(all_X[i][c] - means[k]) / stds[k] for k, c in enumerate(cols)]
            pred = 1 if _sigmoid(sum(w[k] * x_va[k] for k in range(len(w))) + b) >= 0.5 else 0
            if pred == all_y[i]:
                ok += 1
            tot += 1
        return round(ok / tot * 100, 1) if tot > 0 else None

    folds = []
    for label, val_start, val_end in splits:
        if val_end <= val_start or val_start - horizon <= 0:
            continue
        acc_news = eval_subset([4, 5], val_start, val_end)
        acc_mkt = eval_subset([0, 1, 2, 3], val_start, val_end)
        acc_fus = eval_subset([0, 1, 2, 3, 4, 5], val_start, val_end)
        # Skip any fold where model was not actually trained!
        if acc_news is None or acc_mkt is None or acc_fus is None:
            continue
        folds.append({
            "fold": label,
            "train_range": f"{bars[0]['date'][5:]} ~ {bars[max(0, val_start - horizon - 1)]['date'][5:]}",
            "val_range": f"{bars[val_start]['date'][5:]} ~ {bars[min(n - 1, val_end - 1)]['date'][5:]}",
            "samples": val_end - val_start,
            "news_only": acc_news,
            "market_only": acc_mkt,
            "fusion": acc_fus,
        })

    if not folds:
        return {
            "evaluated": False,
            "horizon_days": horizon,
            "reason": f"历史样本不足以完成有效 {horizon} 日方向样本外滚动训练（单轮需 ≥ 12 条训练样本），当前未评估。",
            "folds": [],
            "summary": {"news_only": None, "market_only": None, "fusion": None},
            "gain_vs_market": None,
            "gain_vs_news": None,
        }

    avg_news = round(statistics.mean(f["news_only"] for f in folds), 1)
    avg_mkt = round(statistics.mean(f["market_only"] for f in folds), 1)
    avg_fus = round(statistics.mean(f["fusion"] for f in folds), 1)

    return {
        "evaluated": True,
        "horizon_days": horizon,
        "reason": None,
        "folds": folds,
        "summary": {
            "news_only": avg_news,
            "market_only": avg_mkt,
            "fusion": avg_fus,
        },
        "gain_vs_market": round(avg_fus - avg_mkt, 1),
        "gain_vs_news": round(avg_fus - avg_news, 1),
    }


def _compute_market_swarm(
    hist_bars: list[dict],
    u_win: dict,
    market_paths: dict,
    ml_model: dict,
    anchor_str: str,
) -> dict:
    """36-agent heterogeneous Market Swarm blind-voting & statistical consensus engine (PPT Step 5 Slides 7, 9, 12, 13).
    - Strictly causal: reads ONLY hist_bars (t <= T_anchor), u_win (pub_time <= T_anchor), market_paths, ml_model.
    - 6 archetypes x 3 observation horizons x 2 risk aversions = 36 independent agents with local feature masks.
    - Computes exact weighted net consensus (mu_swarm), normalized opinion entropy (H_norm),
      bull-bear polarization (Polar = 4 * P_buy * P_sell), trimmed target position & risk-budget p_max.
    """
    n = len(hist_bars)
    last_bar = hist_bars[-1]
    c_now = float(last_bar["close"])
    ma5 = float(last_bar.get("ma5") or c_now)
    ma20 = float(last_bar.get("ma20") or c_now)
    rsi = float(last_bar.get("rsi14") if last_bar.get("rsi14") is not None else 50.0)
    macd_h = float(last_bar.get("macd_hist") or 0.0)

    # Historical multi-horizon returns strictly <= T_anchor
    def _ret_lb(lb: int) -> float:
        idx = max(0, n - 1 - lb)
        c0 = float(hist_bars[idx]["close"]) or c_now
        return (c_now - c0) / c0 if c0 > 0 else 0.0

    ret5 = _ret_lb(5)
    ret20 = _ret_lb(20)
    ret60 = _ret_lb(60)
    vols20 = [float(b.get("volume") or 0.0) for b in hist_bars[max(0, n - 20):]]
    avg_vol20 = sum(vols20) / max(1, len(vols20))
    vol_ratio = (float(last_bar.get("volume") or 0.0) / avg_vol20) if avg_vol20 > 0 else 1.0

    st = market_paths["stats"]
    mu_ret = float(st["mu_ret"])
    sigma_vol = max(0.005, float(st["sigma_vol"]))
    p_up = float(st["p_up_kit"])
    q05_pct = float(st["q05_pct"]) / 100.0
    q75_pct = float(st["q75_pct"]) / 100.0

    s_ext = float(u_win.get("S_ext") or 0.0)
    i_ext = float(u_win.get("I_ext") or 0.0)
    d_ext = float(u_win.get("D_ext") or 0.0)
    news_cnt = int(u_win.get("news_count") or 0)

    ml_trained = bool(ml_model.get("model_trained"))
    ml_prob = (float(ml_model["pred_up_prob_pct"]) / 100.0) if (ml_trained and ml_model.get("pred_up_prob_pct") is not None) else None

    archetypes = [
        ("趋势价值派", "MA5/MA20 均线与中期路径收益"),
        ("量化动量派", "MACD 动能、RSI 与夏普收益比"),
        ("事件驱动派", "场外对齐情绪、影响强度与量比"),
        ("风控防守派", "尾部风险 q05、波动率与分歧度"),
        ("逆向博弈派", "RSI 超买超卖与分位偏离均值回归"),
        ("模型因子派", "跨模态 ML 概率与路径中位胜率"),
    ]
    horizons = [
        ("短线(5日)", 5, ret5),
        ("波段(20日)", 20, ret20),
        ("中线(60日)", 60, ret60),
    ]
    risk_profiles = [
        ("低风险厌恶", 0.25, 0.14, 0.85),
        ("高风险厌恶", 0.75, 0.26, 0.55),
    ]

    votes: list[dict] = []
    arch_buckets: dict[str, dict] = {
        name: {
            "archetype": name,
            "feature_mask": mask,
            "buy_count": 0,
            "hold_count": 0,
            "sell_count": 0,
            "net_sum": 0.0,
            "w_sum": 0.0,
        }
        for name, mask in archetypes
    }

    idx_counter = 0
    for arch_name, feat_mask in archetypes:
        for h_label, h_days, h_ret in horizons:
            for r_label, gamma, thr, max_pos in risk_profiles:
                idx_counter += 1
                # Local feature-masked score in [-1, +1]
                if arch_name == "趋势价值派":
                    ma_gap = (ma5 - ma20) / ma20 if ma20 > 0 else 0.0
                    raw_s = math.tanh(ma_gap * 14.0 + h_ret * 4.5 + mu_ret * 6.0)
                    base_conf = 0.72
                elif arch_name == "量化动量派":
                    sharpe_sig = mu_ret / (sigma_vol * math.sqrt(max(1, h_days)) + 1e-6)
                    raw_s = math.tanh(sharpe_sig * 1.1 + macd_h * 0.45 + (rsi - 50.0) / 38.0)
                    base_conf = 0.74
                elif arch_name == "事件驱动派":
                    if news_cnt == 0:
                        raw_s = 0.0
                        base_conf = 0.42
                    else:
                        vol_boost = min(1.35, max(0.75, vol_ratio))
                        horizon_decay = 1.0 if h_days == 5 else (0.75 if h_days == 20 else 0.50)
                        raw_s = math.tanh(s_ext * (0.65 + 0.7 * i_ext) * vol_boost * horizon_decay * 2.2)
                        base_conf = min(0.90, 0.55 + 0.30 * i_ext)
                elif arch_name == "风控防守派":
                    # Penalizes high volatility, heavy left tail q05, and high news divergence
                    tail_pen = max(0.0, -q05_pct - 0.04) * 8.0
                    vol_pen = max(0.0, sigma_vol - 0.022) * 28.0
                    div_pen = d_ext * 0.55
                    raw_s = math.tanh((p_up - 0.5) * 2.4 + q75_pct * 3.0 - (tail_pen + vol_pen + div_pen) * (0.7 + gamma))
                    base_conf = 0.76
                elif arch_name == "逆向博弈派":
                    # Mean-reversion: buys oversold RSI < 42 / deep dip, sells overbought RSI > 64 / spike
                    rsi_rev = (50.0 - rsi) / 26.0
                    ret_rev = -h_ret * 4.2
                    raw_s = math.tanh(rsi_rev * 0.85 + ret_rev * 0.65)
                    base_conf = 0.62
                else:  # 模型因子派
                    if ml_prob is not None:
                        raw_s = math.tanh((ml_prob - 0.5) * 4.2 + (p_up - 0.5) * 1.6)
                        base_conf = 0.80
                    else:
                        raw_s = math.tanh((p_up - 0.5) * 2.2 + mu_ret * 5.0)
                        base_conf = 0.50

                # Independent blind vote decision
                if raw_s >= thr:
                    action = 1
                elif raw_s <= -thr:
                    action = -1
                else:
                    action = 0

                conf = round(max(0.35, min(0.95, base_conf * (0.75 + 0.25 * abs(raw_s)))), 3)
                weight = round(1.0 / (1.0 + 0.2 * gamma), 3)
                target_pos = round(max(0.0, min(max_pos, max_pos * abs(raw_s))) if action == 1 else 0.0, 3)

                votes.append({
                    "agent_id": f"SWARM_{idx_counter:02d}",
                    "archetype": arch_name,
                    "horizon": h_label,
                    "risk_profile": r_label,
                    "action": action,
                    "confidence": conf,
                    "weight": weight,
                    "target_pos": target_pos,
                })

                bk = arch_buckets[arch_name]
                if action == 1:
                    bk["buy_count"] += 1
                elif action == -1:
                    bk["sell_count"] += 1
                else:
                    bk["hold_count"] += 1
                eff = weight * conf
                bk["net_sum"] += eff * action
                bk["w_sum"] += eff

    # Exact PPT Slide 12 Statistical Operators
    eff_weights = [v["weight"] * v["confidence"] for v in votes]
    total_eff = sum(eff_weights) or 1.0
    norm_w = [w / total_eff for w in eff_weights]

    mu_swarm = sum(norm_w[i] * votes[i]["action"] for i in range(len(votes)))
    p_buy = sum(norm_w[i] for i in range(len(votes)) if votes[i]["action"] == 1)
    p_hold = sum(norm_w[i] for i in range(len(votes)) if votes[i]["action"] == 0)
    p_sell = sum(norm_w[i] for i in range(len(votes)) if votes[i]["action"] == -1)

    entropy_raw = 0.0
    for pk in (p_buy, p_hold, p_sell):
        if pk > 1e-12:
            entropy_raw -= pk * math.log(pk)
    h_norm = max(0.0, min(1.0, entropy_raw / math.log(3.0)))
    polar = max(0.0, min(1.0, 4.0 * p_buy * p_sell))

    # PPT Slide 13 Risk-Budget Dynamic Position Cap:
    # p_max = |mu_swarm| * (1 - alpha * Polar) * (1 - beta * H_norm) * min(1, sigma_target / sigma_vol)
    vol_scale = min(1.0, 0.020 / max(0.008, sigma_vol))
    p_max_risk_budget = abs(mu_swarm) * (1.0 - 0.50 * polar) * (1.0 - 0.40 * h_norm) * vol_scale
    p_max_risk_budget = max(0.0, min(0.95, p_max_risk_budget))

    # 10% Trimmed mean of active buy target positions
    sorted_pos = sorted(v["target_pos"] for v in votes)
    trim_k = max(1, len(sorted_pos) // 10)
    trimmed_slice = sorted_pos[trim_k:-trim_k] if len(sorted_pos) > 2 * trim_k else sorted_pos
    trimmed_pos = sum(trimmed_slice) / max(1, len(trimmed_slice))

    # Phase diagram regime (PPT Slide 13)
    if polar >= 0.55:
        regime = "多空极化（高分歧观望/降仓）"
        regime_tone = "neutral"
    elif abs(mu_swarm) < 0.15:
        regime = "弱共识观望区"
        regime_tone = "neutral"
    elif mu_swarm >= 0.15:
        regime = "多头主导共识"
        regime_tone = "bull"
    else:
        regime = "空头主导风控区"
        regime_tone = "bear"

    archetype_summary = []
    for name, _ in archetypes:
        bk = arch_buckets[name]
        net = (bk["net_sum"] / bk["w_sum"]) if bk["w_sum"] > 0 else 0.0
        archetype_summary.append({
            "archetype": bk["archetype"],
            "feature_mask": bk["feature_mask"],
            "buy_count": bk["buy_count"],
            "hold_count": bk["hold_count"],
            "sell_count": bk["sell_count"],
            "net_consensus": round(net, 3),
        })

    buy_votes = sum(1 for v in votes if v["action"] == 1)
    hold_votes = sum(1 for v in votes if v["action"] == 0)
    sell_votes = sum(1 for v in votes if v["action"] == -1)

    return {
        "agent_count": len(votes),
        "protocol": "共享只读快照 → 局部特征掩码 → 36 角色独立盲投 → 确定性统计聚合",
        "as_of": anchor_str,
        "mu_swarm": round(mu_swarm, 3),
        "h_norm": round(h_norm, 3),
        "polar": round(polar, 3),
        "p_buy_pct": round(p_buy * 100.0, 1),
        "p_hold_pct": round(p_hold * 100.0, 1),
        "p_sell_pct": round(p_sell * 100.0, 1),
        "buy_count": buy_votes,
        "hold_count": hold_votes,
        "sell_count": sell_votes,
        "trimmed_target_pos_pct": round(trimmed_pos * 100.0, 1),
        "risk_budget_p_max_pct": round(p_max_risk_budget * 100.0, 1),
        "regime": regime,
        "regime_tone": regime_tone,
        "archetypes": archetype_summary,
    }


def _optional_llm_summary(
    code: str,
    name: str,
    fusion_payload: dict,
    llm_api_key: str | None = None,
    llm_base_url: str | None = None,
    llm_model: str | None = None,
) -> tuple[str | None, str]:
    """Optional OpenAI-compatible LLM narrative generator (grounded strictly on JSON evidence).
    Supports DeepSeek / Qwen / OpenAI via env vars or per-request headers.
    """
    api_key = (llm_api_key or os.getenv("LLM_API_KEY") or "").strip()
    if not api_key:
        return None, "本地金融 NLP + 现场训练 ML 模型（支持一键接入 LLM API）"
    base_url = (llm_base_url or os.getenv("LLM_BASE_URL") or "https://api.deepseek.com/v1").rstrip("/")
    model = (llm_model or os.getenv("LLM_MODEL") or "deepseek-chat").strip()

    prompt_data = {
        "stock": f"{name} ({code})",
        "anchor_time": fusion_payload["alignment"]["anchor_time"],
        "kit_stats": fusion_payload["market_paths"]["stats"],
        "u_win": fusion_payload["external_features"],
        "fusion": fusion_payload["fusion_score"],
        "quadrant": fusion_payload["quadrant"],
        "evidence": [
            {k: n[k] for k in ("evidence_id", "published_at", "event_label", "polarity_score", "impact_intensity", "title")}
            for n in fusion_payload["aligned_news"][:5]
        ],
    }
    body = json.dumps({
        "model": model,
        "temperature": 0.2,
        "max_tokens": 260,
        "messages": [
            {
                "role": "system",
                "content": (
                    "你是严谨的量化投研助手。只能使用给定 JSON 中的数字和带编号新闻（[N1]等）撰写 120 字以内中文综合研判，"
                    "严禁编造任何未给出的数字或新闻，严禁使用“必涨/必跌”等绝对化表述，必须提及下行风险分位 q05 或 q25。"
                ),
            },
            {"role": "user", "content": json.dumps(prompt_data, ensure_ascii=False)},
        ],
    }).encode("utf-8")
    req = urllib.request.Request(
        f"{base_url}/chat/completions",
        data=body,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            res = json.loads(resp.read().decode("utf-8"))
            text = res["choices"][0]["message"]["content"].strip()
            if text:
                return text, f"LLM API ({model}) + 证据约束"
    except Exception:
        pass
    return None, "本地 NLP 金融词典 + 规则引擎（LLM 超时已降级）"


def run_multimodal_fusion(
    code: str,
    name: str,
    bars: list[dict],
    raw_news: list[dict],
    anchor_time: str | None = None,
    llm_api_key: str | None = None,
    llm_base_url: str | None = None,
    llm_model: str | None = None,
    timescale: str = "1d",
) -> dict:
    """Execute the full Step 3/4/5 Multimodal Fusion pipeline (supports 1d & 30m timescales)."""
    if not bars:
        raise ValueError("No historical bars available for fusion.")

    is_30m = timescale == "30m" and len(str(bars[-1]["date"])) >= 16

    # 1. Resolve Anchor Timestamp T_anchor
    last_bar_date = bars[-1]["date"]
    default_anchor = _parse_ts(last_bar_date if is_30m else f"{last_bar_date} 15:00") or datetime.now(BJT)
    anchor_dt = _parse_ts(anchor_time) if anchor_time else default_anchor
    if anchor_dt is None:
        anchor_dt = default_anchor
    anchor_date_str = anchor_dt.strftime("%Y-%m-%d")
    anchor_str = anchor_dt.strftime("%Y-%m-%d %H:%M")

    # Strictly truncate historical bars to zero lookahead:
    # - 30m bars carry exact HH:MM bar close timestamp -> allow b["date"] <= anchor_str
    # - 1d bars: before 15:00 midday strictly exclude anchor_date's daily bar!
    is_intraday_anchor = (anchor_dt.hour, anchor_dt.minute) < (15, 0)
    if is_30m:
        hist_bars = [b for b in bars if b["date"] <= anchor_str]
    elif is_intraday_anchor:
        hist_bars = [b for b in bars if b["date"] < anchor_date_str]
    else:
        hist_bars = [b for b in bars if b["date"] <= anchor_date_str]

    if len(hist_bars) < 10:
        raise ValueError(f"截断时点 {anchor_str} 之前已完成收盘的历史K线不足 10 根，无法进行无未来泄露研判。")

    # Hard causal assertion on bar cutoff
    if is_30m:
        assert hist_bars[-1]["date"] <= anchor_str, "30m future bar leakage detected!"
    elif is_intraday_anchor:
        assert hist_bars[-1]["date"] < anchor_date_str, "Intraday lookahead violation: same-day close bar leaked!"
    else:
        assert hist_bars[-1]["date"] <= anchor_date_str, "Future daily bar leakage detected!"

    # 2. Strict Temporal Alignment on External News:
    #    - Exclude future news (pub_time > anchor_ts after timezone conversion to BJT)
    #    - Exclude unknown/unparseable timestamps (pub_dt is None) — NEVER include undated news!
    aligned_raw: list[dict] = []
    excluded_future = 0
    excluded_unknown = 0
    for item in raw_news:
        pub_dt = _parse_ts(item.get("published_at"))
        if pub_dt is None:
            excluded_unknown += 1
            continue
        if pub_dt > anchor_dt:
            excluded_future += 1
            continue
        aligned_raw.append(item)

    # Hard assertion: every aligned item must have a valid timestamp <= anchor_dt
    for item in aligned_raw:
        pub_dt = _parse_ts(item.get("published_at"))
        assert pub_dt is not None and pub_dt <= anchor_dt, "Future or undated news leakage detected!"

    # Sort newest first and quantify up to 12 aligned items
    aligned_raw.sort(key=lambda x: str(x.get("published_at") or ""), reverse=True)
    quantified_news = [_quantify_news_item(i, item, anchor_dt) for i, item in enumerate(aligned_raw[:12])]

    # 3. Aggregate Window External Vector u_win = [S_ext, I_ext, D_ext]
    if quantified_news:
        weights = [max(0.05, n["decay_w"] * n["impact_intensity"]) for n in quantified_news]
        w_sum = sum(weights)
        s_ext = sum(w * n["polarity_score"] for w, n in zip(weights, quantified_news)) / w_sum
        i_ext = sum(n["decay_w"] * n["impact_intensity"] for n in quantified_news) / max(1.0, sum(n["decay_w"] for n in quantified_news))
        var_ext = sum(w * ((n["polarity_score"] - s_ext) ** 2) for w, n in zip(weights, quantified_news)) / w_sum
        d_ext = math.sqrt(max(0.0, var_ext))
        bull_ratio = sum(1 for n in quantified_news if n["polarity_score"] > 0.05) / len(quantified_news)
    else:
        s_ext, i_ext, d_ext, bull_ratio = 0.0, 0.0, 0.0, 0.5

    u_win = {
        "S_ext": round(s_ext, 4),
        "I_ext": round(i_ext, 4),
        "D_ext": round(d_ext, 4),
        "bull_news_ratio": round(bull_ratio * 100, 1),
        "news_count": len(quantified_news),
    }

    # 4. Internal KiT-Style Path Simulation & 5 Key Statistics
    market_paths = _simulate_kit_paths(code, hist_bars, anchor_str, n_paths=16, horizon=10)
    st = market_paths["stats"]
    L_h = market_paths["horizon"]

    # 5. Exact Slide-08 Late Fusion Formula (Single Source of Truth shared with Step 5 Backtest)
    fusion_score = compute_late_fusion_score(st, u_win, horizon=L_h)
    z_in = fusion_score["Z_in"]
    csi = fusion_score["CSI"]
    csi_zone = fusion_score["csi_zone"]

    # 6. Four-Quadrant Consistency Matrix (honest "仅依据量价" when news_count == 0!)
    in_bull = z_in >= 0
    ext_bull = u_win["S_ext"] >= 0
    if len(quantified_news) == 0:
        quad = {
            "id": "NONE",
            "title": f"仅依据量价（无对齐新闻，盘面{'偏多' if in_bull else '偏空'}）",
            "action": f"当前预测窗口内无有效时间对齐的场外新闻，研判完全依据场内量价走势；参考上沿 q75（{st['q75_price']}）与防守位 q25（{st['q25_price']}）。",
            "tone": "bull" if in_bull else "bear",
        }
    elif in_bull and ext_bull:
        quad = {
            "id": "I",
            "title": "第 I 象限：盘面与新闻共振偏多",
            "action": f"盘面中枢偏强且场外舆情偏正面，可重点观察 q75–q95 上行空间（{st['q75_price']} ~ {st['q95_price']}），同时以 q25（{st['q25_price']}）作为防守参考。",
            "tone": "bull",
        }
    elif (not in_bull) and ext_bull:
        quad = {
            "id": "II",
            "title": "第 II 象限：新闻利好但盘面走弱（预期分歧）",
            "action": f"场外虽有利好催化，但盘面走势偏弱或波动抬升，需检验利好是否已被提前计价，重点检查是否跌破 q25 支撑（{st['q25_price']}）。",
            "tone": "warn",
        }
    elif in_bull and (not ext_bull):
        quad = {
            "id": "III",
            "title": "第 III 象限：盘面企稳修复，新闻仍偏空",
            "action": f"盘面已显企稳迹象而场外情绪尚未完全转暖，建议观察放量持续性及 q25 支撑（{st['q25_price']}），警惕情绪反复。",
            "tone": "neutral",
        }
    else:
        quad = {
            "id": "IV",
            "title": "第 IV 象限：盘面与新闻共振偏空",
            "action": f"盘面与场外情绪双双承压，建议优先防御，重点以 q05 较差情形（{st['q05_price']}，{st['q05_pct']:+.2f}%）评估下行风险敞口。",
            "tone": "bear",
        }

    # 7. Multi-Role AI Debate on Shared Read-Only Evidence (Slide 11)
    pos_ev = [n for n in quantified_news if n["polarity_score"] >= 0]
    neg_ev = [n for n in quantified_news if n["polarity_score"] < 0]
    pos_refs = "、".join(f"[{n['evidence_id']}] {n['event_label']}" for n in pos_ev[:2]) or "暂无显著正面新闻（仅依据盘面支撑）"
    neg_refs = "、".join(f"[{n['evidence_id']}] {n['event_label']}" for n in neg_ev[:2]) or "暂无显著负面公告（需防范波动风险）"

    bull_weight = round(max(20.0, min(80.0, csi)), 1)
    bear_weight = round(100.0 - bull_weight, 1)

    debate = {
        "shared_evidence_count": len(quantified_news),
        "bull": {
            "role": "多头分析师",
            "stance": "寻找上行条件与空间",
            "evidence_ids": [n["evidence_id"] for n in pos_ev[:3]],
            "arguments": [
                f"盘面 16 条候选路径中上涨占比 {st['p_up_kit_pct']}%，平均预期收益 {st['mu_ret_pct']:+.2f}%，上沿分位 q75/q95 指向 {st['q75_price']} / {st['q95_price']}。",
                f"场外正面证据支撑：{pos_refs}，窗口综合情绪 {u_win['S_ext']:+.2f}，影响强度 {u_win['I_ext']:.2f}。",
                f"若后续量能延续且守住 q25 支撑位 {st['q25_price']}，多头结构有望维持（注：高波动区间仍需控制仓位）。",
            ],
        },
        "bear": {
            "role": "空头分析师",
            "stance": "核查下行风险与过度定价",
            "evidence_ids": [n["evidence_id"] for n in neg_ev[:3]],
            "arguments": [
                f"盘面日均波动率达 {st['sigma_vol_pct']}%，波动率风控系数（{fusion_score['vol_gate']:.2f}）已收紧信号置信度，q05 较差情形对应 {st['q05_price']}（{st['q05_pct']:+.2f}%）。",
                f"场外风险与分歧核查：{neg_refs}，多空观点分歧度 {u_win['D_ext']:.2f}，需警惕利好落地后的兑现抛压。",
                f"若股价有效跌破 q25 支撑（{st['q25_price']}）或出现无量冲高长上影线，短期下行压力将显著放大。",
            ],
        },
        "judge": {
            "role": "风控裁判",
            "bull_weight": bull_weight,
            "bear_weight": bear_weight,
            "verdict": f"综合情绪指数 CSI = {csi}（{csi_zone}），跨模态上涨概率 {fusion_score['P_fusion_pct']}%",
            "conditions": [
                f"关键观察位：上行确认看 q75（{st['q75_price']}），防守底线看 q25（{st['q25_price']}）与 q05（{st['q05_price']}）。",
                f"证据一致性结论：{quad['title']}，当前多空核验权重 {bull_weight}% : {bear_weight}%。",
                "学术研究提示：所有结论严格基于预测时点之前的可观测历史数据，仅作条件情景推演，不构成投资建议。",
            ],
        },
    }

    # 8. Verifiable News -> Market Anomaly Graph (Slide 12)
    causal_graph = _build_causal_graph(code, name, quantified_news, hist_bars)

    # 9. Strictly Causal Per-Bar News Series + Live-Trained Ridge/Logistic ML Model + 3-Fold Ablation
    causal_news_series = compute_causal_news_series(hist_bars, aligned_raw, decay_lambda=0.012, lookback_days=14)
    if causal_news_series:
        causal_news_series[-1] = {
            "S_ext": u_win["S_ext"],
            "I_ext": u_win["I_ext"],
            "D_ext": u_win["D_ext"],
            "news_count": u_win["news_count"],
            "news_status": f"舆情对齐({u_win['news_count']}条)" if u_win["news_count"] > 0 else "纯技术面",
        }
    ml_model = _train_ml_fusion_model(hist_bars, u_win, horizon=5, news_series=causal_news_series)
    ablation = _run_walkforward_ablation(code, hist_bars, causal_news_series)

    # Build plain-Chinese headline forecast so user immediately sees what is predicted
    ml_trained = bool(ml_model.get("model_trained")) and ml_model.get("pred_up_prob_pct") is not None
    combined_prob = (
        round(0.5 * fusion_score["P_fusion_pct"] + 0.5 * ml_model["pred_up_prob_pct"], 1)
        if ml_trained
        else fusion_score["P_fusion_pct"]
    )
    if combined_prob >= 60:
        headline_verdict = "未来 5–10 日看涨"
        headline_tone = "up"
    elif combined_prob >= 51:
        headline_verdict = "未来 5–10 日震荡偏多"
        headline_tone = "up"
    elif combined_prob >= 42:
        headline_verdict = "未来 5–10 日震荡偏空"
        headline_tone = "down"
    else:
        headline_verdict = "未来 5–10 日看跌"
        headline_tone = "down"

    news_tone_txt = (
        "当前窗口无对齐新闻，仅依据量价研判"
        if len(quantified_news) == 0
        else f"场外 {len(quantified_news)} 条对齐情报整体{'偏利好' if u_win['S_ext'] > 0.08 else '偏利空' if u_win['S_ext'] < -0.08 else '中性分歧'}"
    )
    mkt_tone_txt = "偏强上行" if fusion_score["Z_in"] >= 0 else "震荡承压"
    ml_desc = (
        f"现场训练的 Ridge/逻辑回归模型预计 5 日目标价 {ml_model['pred_target_price']}（{ml_model['pred_ret_pct']:+.2f}%）"
        if ml_trained
        else "历史样本不足暂未训练 ML 模型（当前仅由规则与路径统计输出）"
    )
    plain_reason = (
        f"盘面趋势{mkt_tone_txt}，{news_tone_txt}；"
        f"{ml_desc}，10 日 16 路径预测区间为 {st['q05_price']} ~ {st['q95_price']}。"
    )

    # Explicit Actionable Trading Signal (买入 / 卖出 / 观望) + Trigger Reason (Step 5 Requirement 1)
    last_bar = hist_bars[-1]
    lb_close = float(last_bar["close"])
    lb_ma5 = float(last_bar.get("ma5") or lb_close)
    lb_ma20 = float(last_bar.get("ma20") or lb_close)
    lb_macd = float(last_bar.get("macd_hist") or 0.0)
    lb_rsi = float(last_bar.get("rsi") or 50.0)
    top_ev_tag = f"[{quantified_news[0]['evidence_id']}]" if quantified_news else "当前窗口"
    trend_bull = (lb_ma5 >= lb_ma20) or (lb_macd >= 0)
    trend_bear = (lb_ma5 < lb_ma20) or (lb_macd < 0)
    sig_mode_tag = "跨模态模型信号" if ml_trained else "规则信号（ML未训练）"
    news_clause = (
        f"叠加场外 {top_ev_tag} 等 {len(quantified_news)} 条对齐情报（综合情绪 {u_win['S_ext']:+.2f}）"
        if len(quantified_news) > 0
        else "当前无对齐新闻（仅依据量价）"
    )
    ml_clause = (
        f"ML 模型预计 5 日目标价 {ml_model['pred_target_price']}（{ml_model['pred_ret_pct']:+.2f}%）"
        if ml_trained
        else "样本不足未训练 ML 模型"
    )

    if csi >= 55.0 and (combined_prob >= 52.0 or trend_bull):
        sig_action = "买入"
        sig_en = "BUY"
        sig_advice = "分批建仓（参考仓位 60%–80%）"
        sig_reason = (
            f"触发买入条件（{sig_mode_tag}）：融合情绪指数 CSI={csi} ≥ 55（{csi_zone}），综合上涨概率 {combined_prob}%，"
            f"场内均线/MACD 偏多（MA5={lb_ma5:.2f} / MA20={lb_ma20:.2f}），{news_clause}，"
            f"{ml_clause}；建议以 q25（{st['q25_price']}）作为防守参考。"
        )
    elif csi <= 45.0 and (combined_prob <= 48.0 or trend_bear):
        sig_action = "卖出"
        sig_en = "SELL"
        sig_advice = "减仓止损或回避风险（参考仓位 0%–20%）"
        sig_reason = (
            f"触发卖出条件（{sig_mode_tag}）：融合情绪指数 CSI={csi} ≤ 45（{csi_zone}），综合上涨概率仅 {combined_prob}%，"
            f"盘面动能走弱（MA5={lb_ma5:.2f} / MA20={lb_ma20:.2f}，MACD={lb_macd:+.3f}），"
            f"{news_clause}，{ml_clause}，需优先防范跌向 q05（{st['q05_price']}）的下行风险。"
        )
    else:
        sig_action = "观望"
        sig_en = "HOLD"
        sig_advice = "维持现有仓位或空仓观望"
        sig_reason = (
            f"触发观望条件（{sig_mode_tag}）：融合情绪指数 CSI={csi} 处于中性过渡带（45–55）或场内外信号存在分歧（{quad['title']}），"
            f"综合上涨概率 {combined_prob}%、{news_clause}、RSI={lb_rsi:.1f}；"
            f"建议避免盲目追涨杀跌，等待有效突破 q75（{st['q75_price']}）或回踩确认 q25（{st['q25_price']}）支撑后再行动。"
        )

    ev_refs = " ".join(f"[{n['evidence_id']}]" for n in quantified_news[:3]) or "仅依据量价"
    structured_reasons = [
        {
            "dimension": "融合情绪门控 (CSI)",
            "status": "bull" if csi >= 55.0 else "bear" if csi <= 45.0 else "neutral",
            "metric": f"CSI {csi}（{csi_zone}）",
            "detail": f"场内得分 {fusion_score['Z_in']:+.2f} + 场外得分 {fusion_score['Z_ext']:+.2f}，波动率调节系数 {fusion_score['vol_gate']:.2f}",
            "evidence_ref": "决策级融合模型",
        },
        {
            "dimension": "跨模态 ML 预测",
            "status": (
                "bull" if ml_trained and (ml_model["pred_up_prob_pct"] or 0) >= 52.0
                else "bear" if ml_trained and (ml_model["pred_up_prob_pct"] or 0) <= 48.0
                else "neutral"
            ),
            "metric": (
                f"上涨概率 {ml_model['pred_up_prob_pct']}% / 综合 {combined_prob}%"
                if ml_trained
                else "未训练（仅规则信号）"
            ),
            "detail": (
                f"Ridge/逻辑回归（{ml_model['train_samples']} 条历史样本）预测 5 日目标价 {ml_model['pred_target_price']}（{ml_model['pred_ret_pct']:+.2f}%）"
                if ml_trained
                else f"当前可用训练样本仅 {ml_model['train_samples']} 条（需 ≥ 12 条），暂未启用 ML 预测"
            ),
            "evidence_ref": "Ridge + L2 Logistic" if ml_trained else "规则兜底",
        },
        {
            "dimension": "场内技术面确认",
            "status": "bull" if (lb_ma5 >= lb_ma20 and lb_macd >= 0) else "bear" if (lb_ma5 < lb_ma20 and lb_macd < 0) else "neutral",
            "metric": f"MA5 {lb_ma5:.2f} / MA20 {lb_ma20:.2f}",
            "detail": f"MACD 柱值 {lb_macd:+.3f}，RSI(14)={lb_rsi:.1f}，处于「{quad['title']}」",
            "evidence_ref": f"历史行情 ≤ {anchor_date_str}",
        },
        {
            "dimension": "场外对齐证据溯源",
            "status": "bull" if u_win["S_ext"] > 0.05 else "bear" if u_win["S_ext"] < -0.05 else "neutral",
            "metric": f"对齐 {len(quantified_news)} 条 / 情绪 {u_win['S_ext']:+.2f}",
            "detail": f"影响强度 {u_win['I_ext']:.2f}、观点分歧度 {u_win['D_ext']:.2f}，已自动过滤预测时点后资讯 {excluded_future} 条",
            "evidence_ref": ev_refs,
        },
    ]

    invalidation_condition = (
        f"失效与风控边界：若后续跌破 q25 防守支撑（{st['q25_price']}）或触发止损线，当前 {sig_en} 信号自动失效；极端尾部风险看 q05（{st['q05_price']}）。"
    )

    trading_signal = {
        "action": sig_action,
        "action_en": sig_en,
        "position_advice": sig_advice,
        "reason": sig_reason,
        "structured_reasons": structured_reasons,
        "invalidation_condition": invalidation_condition,
        "rule_summary": "BUY（买入）：CSI ≥ 55 且盘面/概率偏多 ｜ SELL（卖出）：CSI ≤ 45 且盘面/概率走弱 ｜ HOLD（观望）：中性或分歧区间",
        "stop_loss_ref": st["q25_price"],
        "take_profit_ref": st["q75_price"],
        "tail_risk_ref": st["q05_price"],
        "as_of": anchor_str,
    }

    # Keep judge verdict 100% consistent with headline & signal combined_prob
    debate["judge"]["verdict"] = (
        f"综合情绪指数 CSI = {csi}（{csi_zone}），5–10 日综合上涨概率 {combined_prob}%"
        + (f"（规则概率 {fusion_score['P_fusion_pct']}% / 5 日 ML 概率 {ml_model['pred_up_prob_pct']}%）" if ml_trained else "（规则信号，ML未训练）")
    )

    # 9b. 36-Agent Heterogeneous Market Swarm Blind-Voting & Statistical Consensus (Legacy compat)
    market_swarm = _compute_market_swarm(hist_bars, u_win, market_paths, ml_model, anchor_str)

    # 9c. NEW Professor Step 3/4/5 Engines:
    #     - True LightGBM + Ridge + Logistic + Gated MLP Suite with Walk-Forward RankIC/AUC/Brier
    #     - Step 4 Path-2 Control Signal (U_tgt 5D + Dual CFG w_hist + Euler ODE counterfactual ΔP)
    #     - Step 5 40-Agent Hybrid Swarm (15 LLM + 10 ML + 15 Rule) + Round-2 Cross-Exam + Stat Desk
    #     - Step 5 FinMem 3-Layer Time-Aware RAG + CIO Execution Order Ticket
    ml_suite, _ = train_and_predict_multimodal_suite(
        hist_bars, causal_news_series, target_idx=len(hist_bars) - 1, horizon=5
    )
    torch_model = predict_with_torch_model(
        hist_bars, causal_news_series, target_idx=len(hist_bars) - 1
    )
    control_signal = generate_control_signal_paths(
        code=code,
        bars=hist_bars,
        u_win=u_win,
        anchor_str=anchor_str,
        n_paths=16,
        horizon=10,
        ctrl_lambda=0.25,
    )
    kit_stats_norm = {
        "mu_ret": st["mu_ret"],
        "mu_ret_pct": st["mu_ret_pct"],
        "sigma_vol": st["sigma_vol"],
        "P_up_kit": st["p_up_kit"],
        "P_up_kit_pct": st["p_up_kit_pct"],
        "q05": st["q05_price"],
        "q25": st["q25_price"],
        "q75": st["q75_price"],
        "q95": st["q95_price"],
        "c_anchor": market_paths["anchor_price"],
    }
    hybrid_swarm = run_hybrid_swarm(
        code=code,
        name=name,
        anchor_time=anchor_str,
        bars=hist_bars,
        news_series=causal_news_series,
        target_idx=len(hist_bars) - 1,
        kit_stats=kit_stats_norm,
        u_win=u_win,
        ml_pred=ml_suite,
        quantified_news=quantified_news,
        llm_api_key=llm_api_key,
        llm_base_url=llm_base_url,
        llm_model=llm_model,
    )
    layered_rag = build_and_retrieve_layered_rag(
        code=code,
        name=name,
        anchor_time=anchor_str,
        quantified_news=quantified_news,
        bars=hist_bars,
        swarm_stat=hybrid_swarm["round2_stat"],
    )
    cio_ticket = run_cio_decision(
        code=code,
        name=name,
        anchor_time=anchor_str,
        kit_stats=kit_stats_norm,
        ml_pred=ml_suite,
        swarm_stat=hybrid_swarm["round2_stat"],
        rag_res=layered_rag,
        bars=hist_bars,
    )
    persona_distillation = distill_personas_from_corpus(
        raw_docs=aligned_raw if aligned_raw else quantified_news,
        anchor_time=anchor_str,
    )
    debate_transcript = run_multiround_debate(
        code=code,
        name=name,
        anchor_time=anchor_str,
        kit_stats=kit_stats_norm,
        u_win=u_win,
        ml_suite=ml_suite,
        swarm_stat=hybrid_swarm["round2_stat"],
        quantified_news=quantified_news,
        llm_api_key=llm_api_key,
        llm_base_url=llm_base_url,
        llm_model=llm_model,
    )

    # 9d. TRUE CLOSED-LOOP PREDICTION FUSION:
    #     Combine LightGBM/MLP + 40-Agent Hybrid Swarm consensus + 2-Round Debate Judge weight
    #     + Control-Signal ODE guided path probability into the FINAL prediction & trading signal!
    r2_stat = hybrid_swarm["round2_stat"]
    swarm_prob_pct = max(5.0, min(95.0, 50.0 + float(r2_stat["mu_swarm"]) * 45.0))
    debate_bull_pct = float(debate_transcript.get("bull_weight_pct", 50.0))
    ctrl_p_up_pct = float(control_signal["controlled"]["p_up_pct"])
    tab_ml_prob_pct = float(ml_suite["pred_up_prob_pct"]) if ml_suite.get("pred_up_prob_pct") is not None else fusion_score["P_fusion_pct"]
    if torch_model.get("available") and torch_model.get("pred_up_prob_pct") is not None:
        ml_suite_prob_pct = round(0.65 * tab_ml_prob_pct + 0.35 * float(torch_model["pred_up_prob_pct"]), 1)
    else:
        ml_suite_prob_pct = tab_ml_prob_pct

    closed_loop_prob = round(
        0.40 * ml_suite_prob_pct
        + 0.25 * swarm_prob_pct
        + 0.20 * debate_bull_pct
        + 0.15 * ctrl_p_up_pct,
        1,
    )
    # Closed-loop 5-day return & target price combining ML return + Control Signal drift + Swarm tilt
    base_ml_ret = float(ml_suite.get("pred_return_pct") or 0.0)
    ctrl_drift_ret = float(control_signal["delta"].get("delta_mu_ret_pct") or 0.0)
    swarm_tilt_ret = float(r2_stat["mu_swarm"]) * 0.8
    closed_loop_ret_pct = round(0.60 * base_ml_ret + 0.25 * ctrl_drift_ret + 0.15 * swarm_tilt_ret, 2)
    closed_loop_target_price = round(market_paths["anchor_price"] * (1.0 + closed_loop_ret_pct / 100.0), 2)

    # Sync top-level trading_signal, structured_reasons & headline with the closed-loop prediction and CIO compliance veto!
    ml_block_label = (
        f"ML+PyTorch集成(LightGBM/MLP {tab_ml_prob_pct:.1f}% + PyTorch {torch_model['pred_up_prob_pct']:.1f}% → {ml_suite_prob_pct:.1f}%)"
        if torch_model.get("available") and torch_model.get("pred_up_prob_pct") is not None
        else f"LightGBM+MLP({ml_suite_prob_pct:.1f}%)"
    )
    ml_block_short = f"ML+PyTorch({ml_suite_prob_pct:.1f}%)" if torch_model.get("available") else f"LightGBM+MLP({ml_suite_prob_pct:.1f}%)"

    if cio_ticket.get("vetoed"):
        trading_signal["action"] = "HOLD"
        trading_signal["action_zh"] = "观望（CIO合规否决）"
        trading_signal["tone"] = "neutral"
        trading_signal["suggested_position"] = "0%（触发合规一票否决）"
    else:
        trading_signal["action"] = cio_ticket["signal"]
        trading_signal["action_zh"] = "买入" if cio_ticket["signal"] == "BUY" else ("卖出" if cio_ticket["signal"] == "SELL" else "观望")
        trading_signal["tone"] = "bull" if cio_ticket["signal"] == "BUY" else ("bear" if cio_ticket["signal"] == "SELL" else "neutral")
        trading_signal["suggested_position"] = (
            f"风险预算目标仓位 {cio_ticket['target_weight_pct']:.1f}%（p_max={r2_stat['p_max_pct']:.1f}%）"
            if cio_ticket["signal"] == "BUY"
            else ("建议减仓/离场" if cio_ticket["signal"] == "SELL" else "轻仓观望")
        )
    trading_signal["action_en"] = trading_signal["action"]
    trading_signal["position_advice"] = trading_signal["suggested_position"]
    trading_signal["invalidation_condition"] = (
        f"失效与风控边界：若后续跌破 q25 防守参考（{st['q25_price']}）或触发止损线，当前 {trading_signal['action']} 信号自动失效；极端尾部风险看 q05（{st['q05_price']}）。"
    )
    trading_signal["reason"] = (
        f"闭环融合触发 {trading_signal['action']} 信号（{sig_mode_tag}）：综合上涨概率 {closed_loop_prob:.1f}%，"
        f"{ml_block_label}、40-Agent群智 {swarm_prob_pct:.1f}%、2轮辩论裁决 {debate_bull_pct:.1f}%、Control Signal {ctrl_p_up_pct:.1f}%；"
        f"5 日闭环目标价 ¥{closed_loop_target_price:.2f}（{closed_loop_ret_pct:+.2f}%），防守参考 q25（{st['q25_price']}）。"
    )
    if len(trading_signal.get("structured_reasons") or []) >= 2:
        trading_signal["structured_reasons"][1]["metric"] = f"集成 {ml_suite_prob_pct:.1f}% / 闭环 {closed_loop_prob:.1f}%"
        trading_signal["structured_reasons"][1]["detail"] = (
            f"{ml_block_label}，闭环预测 5 日目标价 ¥{closed_loop_target_price:.2f}（{closed_loop_ret_pct:+.2f}%）"
        )
        trading_signal["structured_reasons"][1]["evidence_ref"] = (
            "LightGBM + Gated MLP + PyTorch GRU" if torch_model.get("available") else "LightGBM + Gated MLP"
        )
    trading_signal["closed_loop_components"] = {
        "ml_suite_prob_pct": round(ml_suite_prob_pct, 1),
        "swarm_40_prob_pct": round(swarm_prob_pct, 1),
        "debate_judge_bull_pct": round(debate_bull_pct, 1),
        "control_signal_p_up_pct": round(ctrl_p_up_pct, 1),
        "final_closed_loop_prob_pct": closed_loop_prob,
        "final_target_price": closed_loop_target_price,
    }

    # Keep headline verdict, judge verdict, and narrative report 100% consistent with closed_loop_prob & CIO signal!
    horizon_label = "未来 40 根 30m K线" if is_30m else "未来 5–10 日"
    if trading_signal["action"] == "BUY":
        headline_verdict = f"{horizon_label}偏多（买入信号）"
    elif trading_signal["action"] == "SELL":
        headline_verdict = f"{horizon_label}偏空（风控减仓）"
    else:
        headline_verdict = f"{horizon_label}震荡观望"

    debate["judge"]["verdict"] = (
        f"闭环融合综合方向得分 {closed_loop_prob}%（{ml_block_short} / 40-Agent群智 {swarm_prob_pct:.1f}% / "
        f"2轮辩论 {debate_bull_pct:.1f}% / Control Signal {ctrl_p_up_pct:.1f}%），CIO 终审指令 {trading_signal['action']}。"
    )

    # Assemble base result
    result = {
        "code": code,
        "name": name,
        "timescale": "30m" if is_30m else "1d",
        "trading_signal": trading_signal,
        "market_swarm": market_swarm,
        "ml_suite": ml_suite,
        "torch_model": torch_model,
        "control_signal": control_signal,
        "hybrid_swarm": hybrid_swarm,
        "layered_rag": layered_rag,
        "cio_ticket": cio_ticket,
        "persona_distillation": persona_distillation,
        "debate_transcript": debate_transcript,
        "forecast_headline": {
            "verdict": headline_verdict,
            "tone": trading_signal["tone"],
            "combined_up_prob_pct": closed_loop_prob,
            "current_price": market_paths["anchor_price"],
            "ml_5d_price": closed_loop_target_price,
            "ml_5d_ret_pct": closed_loop_ret_pct,
            "path_10d_median_price": market_paths["median_path"][-1],
            "path_10d_low_price": st["q05_price"],
            "path_10d_high_price": st["q95_price"],
            "plain_reason": (
                f"闭环融合预测：{ml_block_short}×40% + 40-Agent群智({swarm_prob_pct:.1f}%)×25% "
                f"+ 2轮辩论裁决({debate_bull_pct:.1f}%)×20% + Control Signal({ctrl_p_up_pct:.1f}%)×15% = {closed_loop_prob:.1f}%；"
                f"CIO 终审指令 {trading_signal['action']}（目标仓位 {cio_ticket['target_weight_pct']:.1f}%）。"
            ),
        },
        "ml_model": ml_model,
        "alignment": {
            "anchor_time": anchor_str,
            "anchor_date": anchor_date_str,
            "bar_cutoff_date": hist_bars[-1]["date"],
            "is_intraday_cutoff": is_intraday_anchor,
            "assertion_passed": True,
            "assertion_rule": "assert (news['pub_time'] <= T_anchor).all()",
            "aligned_news_count": len(quantified_news),
            "excluded_future_count": excluded_future,
            "hist_bars_used": len(hist_bars),
            "decay_lambda": 0.012,
        },
        "external_features": u_win,
        "market_paths": market_paths,
        "fusion_score": fusion_score,
        "quadrant": quad,
        "debate": debate,
        "causal_graph": causal_graph,
        "ablation": ablation,
        "aligned_news": quantified_news,
    }

    # 10. Evidence-grounded narrative summary (optional LLM API + deterministic fallback)
    llm_text, engine_label = _optional_llm_summary(
        code, name, result, llm_api_key=llm_api_key, llm_base_url=llm_base_url, llm_model=llm_model
    )
    if llm_text:
        report_text = llm_text
    else:
        ev_tag = f"[{quantified_news[0]['evidence_id']}]" if quantified_news else "当前窗口"
        prob_detail = (
            f"经 LightGBM+MLP({ml_suite_prob_pct:.1f}%)、40-Agent群智({swarm_prob_pct:.1f}%)、"
            f"2轮辩论裁决({debate_bull_pct:.1f}%) 与 Control Signal({ctrl_p_up_pct:.1f}%) 闭环融合，"
            f"输出综合方向得分 {closed_loop_prob}%、CIO 终审指令 {trading_signal['action']}"
        )
        news_summary_clause = (
            f"场外以 {ev_tag} 等为主的综合情绪 {u_win['S_ext']:+.2f}、分歧度 {u_win['D_ext']:.2f}（场外得分 {fusion_score['Z_ext']:+.2f}）。"
            if len(quantified_news) > 0
            else "当前窗口无对齐场外新闻，仅依据量价技术面研判。"
        )
        report_text = (
            f"截至预测时点 {anchor_str}（已通过时间对齐校验，纳入 {len(quantified_news)} 条历史公开情报），"
            f"{name}（{code}）场内 16 条候选路径平均收益 {st['mu_ret_pct']:+.2f}%、上涨占比 {st['p_up_kit_pct']}%、"
            f"波动率 {st['sigma_vol_pct']}%（场内得分 {fusion_score['Z_in']:+.2f}）；"
            f"{news_summary_clause}"
            f"经波动率调节融合后，{prob_detail}、CSI={csi}（{csi_zone}），"
            f"处于「{quad['title']}」。若守住 q25（{st['q25_price']}）则可观察 q75（{st['q75_price']}）区间，若走弱需防范 q05（{st['q05_price']}）下行风险。"
        )

    result["report"] = {
        "summary": report_text,
        "engine": engine_label,
        "disclaimer": "教学与学术研究用途，不构成任何投资建议。",
    }
    return result
