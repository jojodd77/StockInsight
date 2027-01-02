"""Step 5 Slides 14–16: Time-Aware Layered RAG Memory (FinMem) & CIO Execution Order Ticket Agent.

Implements:
1. Three-layer time-aware memory store:
   - Shallow layer: recent news & events (high decay λ=0.08/day)
   - Middle layer: fundamentals, valuation & industry regime (low decay λ=0.008/day)
   - Deep layer: A-share institutional/risk rules (T+1, 10%/20% price limit, position cap)
     + Walk-Forward Reflection Cards learned from past realized stop-losses/drawdowns.
2. Strict causal time filter (`pub_time <= T_anchor`) BEFORE retrieval.
3. 3D Composite Reranking: `Score(d) = 0.45*Sim(q,d) + 0.30*Recency(Δt, layer) + 0.25*Importance(d)`
   powered by real TF-IDF char n-gram cosine similarity (`sklearn.feature_extraction.text`).
4. CIO Final Investment Decision Agent emitting a standardized Execution Order Ticket
   (`BUY`/`SELL`/`HOLD` + `target_weight` + `take_profit`/`stop_loss` + 4-part auditable evidence
   + hard compliance veto checks).
"""
from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Any

import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

BJT = timezone(timedelta(hours=8))

# Deep-layer institutional & risk rules (versioned A-share rulebook)
INSTITUTIONAL_RULES: list[dict[str, Any]] = [
    {
        "doc_id": "RULE_ASHARE_T1",
        "layer": "deep",
        "category": "制度与风控规则",
        "title": "A股 T+1 交收约束",
        "content": "当日买入的股票份额最早须于下一交易日卖出，盘中止损同样受 T+1 限制，严禁日内回转。",
        "pub_time": "2020-01-01 09:00",
        "importance": 0.95,
    },
    {
        "doc_id": "RULE_PRICE_LIMIT",
        "layer": "deep",
        "category": "制度与风控规则",
        "title": "涨跌停可成交性约束（主板10% / 创科20%）",
        "content": "主板标的涨跌幅限制为10%，创业板(300/301)与科创板(688)为20%；一字涨停无法买入，一字跌停无法卖出，须跳过或顺延。",
        "pub_time": "2020-08-24 09:00",
        "importance": 0.95,
    },
    {
        "doc_id": "RULE_POLAR_VETO",
        "layer": "deep",
        "category": "制度与风控规则",
        "title": "高极化高波动一票否决规则",
        "content": "当群体多空极化度 Polar > 0.72 且实现波动率高于 2.8% 时，市场处于剧烈博弈区，强制否决新开多仓（BUY -> HOLD）。",
        "pub_time": "2024-01-01 09:00",
        "importance": 0.92,
    },
    {
        "doc_id": "RULE_POS_BUDGET",
        "layer": "deep",
        "category": "制度与风控规则",
        "title": "单票动态仓位上限与整手规则",
        "content": "A股买入须为100股整手，单票目标仓位不得超过风险预算 p_max 与用户配置上限的较小值。",
        "pub_time": "2024-01-01 09:00",
        "importance": 0.88,
    },
]

LAYER_DECAY = {
    "shallow": 0.08,   # fast decay (half-life ~8.6 days)
    "middle": 0.008,   # slow decay (half-life ~86 days)
    "deep": 0.0002,    # long-term institutional & reflection memory
}


def _parse_ts(ts_str: str) -> datetime:
    s = (ts_str or "").strip().replace("T", " ")[:16]
    for fmt in ("%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            return datetime.strptime(s, fmt).replace(tzinfo=BJT)
        except Exception:
            continue
    return datetime(2020, 1, 1, 9, 0, tzinfo=BJT)


def build_and_retrieve_layered_rag(
    code: str,
    name: str,
    anchor_time: str,
    quantified_news: list[dict[str, Any]],
    bars: list[dict],
    swarm_stat: dict[str, Any],
    reflection_cards: list[dict[str, Any]] | None = None,
    top_k: int = 6,
) -> dict[str, Any]:
    """Build 3-layer FinMem store, enforce `pub_time <= anchor_time`, and run 3D composite reranking."""
    anchor_dt = _parse_ts(anchor_time)
    docs: list[dict[str, Any]] = []

    # 1. Shallow layer: aligned news & events
    for n in quantified_news[:15]:
        docs.append({
            "doc_id": str(n.get("evidence_id") or f"NEWS_{len(docs)+1}"),
            "layer": "shallow",
            "category": "短讯与事件记忆",
            "title": str(n.get("title") or "")[:60],
            "content": f"{n.get('title', '')}。情绪分 {float(n.get('sentiment_score', 0)):+.2f}，影响强度 {float(n.get('impact_intensity', 0.5)):.2f}。",
            "pub_time": str(n.get("pub_time") or anchor_time)[:16],
            "importance": round(min(1.0, 0.55 + 0.45 * float(n.get("impact_intensity", 0.5))), 3),
        })

    # 2. Middle layer: price/volatility/trend structural context
    last_bar = bars[-1]
    c_now = float(last_bar["close"])
    c_20 = float(bars[max(0, len(bars) - 20)]["close"])
    ret_20 = (c_now / max(0.01, c_20) - 1.0) * 100.0
    is_20_board = code.startswith(("300", "301", "688", "689"))
    docs.append({
        "doc_id": f"MID_REGIME_{code}",
        "layer": "middle",
        "category": "中期盘面与基本面语境",
        "title": f"{name}({code}) 近20日趋势与板块属性",
        "content": (
            f"{name}({code}) 属于{'20%涨跌幅板块(创业板/科创板)' if is_20_board else '10%涨跌幅主板'}，"
            f"近20个交易日涨跌幅 {ret_20:+.2f}%，当前收盘价 ¥{c_now:.2f}，MA20 为 ¥{float(last_bar.get('ma20') or c_now):.2f}。"
        ),
        "pub_time": f"{last_bar['date']} 15:00",
        "importance": 0.78,
    })

    # 3. Deep layer: institutional rules + Walk-Forward reflection cards
    for r in INSTITUTIONAL_RULES:
        docs.append(dict(r))
    for rc in (reflection_cards or []):
        docs.append({
            "doc_id": str(rc.get("doc_id") or f"REFLECT_{len(docs)+1}"),
            "layer": "deep",
            "category": "历史交割反思记忆",
            "title": str(rc.get("title") or "历史回撤复盘反思卡"),
            "content": str(rc.get("content") or ""),
            "pub_time": str(rc.get("pub_time") or "2024-01-01 15:00")[:16],
            "importance": float(rc.get("importance", 0.90)),
        })

    # Strict causal timestamp filter BEFORE retrieval (Step 5 Slide 15)
    valid_docs = []
    filtered_future = 0
    for d in docs:
        dt = _parse_ts(d["pub_time"])
        if dt <= anchor_dt:
            valid_docs.append((d, dt))
        else:
            filtered_future += 1

    # Query formed from swarm controversy + market state
    query_text = (
        f"{name} {code} {swarm_stat.get('phase_regime', '')} "
        f"多空极化 {swarm_stat.get('polarization', 0):.2f} 波动 风控 涨跌停 T+1 趋势 利好 利空 仓位 止损 反思"
    )

    corpus = [f"{d['title']} {d['content']}" for d, _ in valid_docs]
    if corpus:
        try:
            vec = TfidfVectorizer(analyzer="char", ngram_range=(2, 3), min_df=1)
            mat = vec.fit_transform([query_text] + corpus)
            sims = cosine_similarity(mat[0:1], mat[1:])[0]
        except Exception:
            sims = np.full(len(corpus), 0.35, dtype=np.float64)
    else:
        sims = np.array([], dtype=np.float64)

    ranked = []
    for (d, dt), sim in zip(valid_docs, sims):
        age_days = max(0.0, (anchor_dt - dt).total_seconds() / 86400.0)
        lam = LAYER_DECAY.get(d["layer"], 0.02)
        recency = math.exp(-lam * age_days)
        imp = float(d["importance"])
        score = 0.45 * float(sim) + 0.30 * recency + 0.25 * imp
        ranked.append({
            **d,
            "sim_score": round(float(sim), 4),
            "recency_score": round(recency, 4),
            "composite_score": round(score, 4),
            "age_days": round(age_days, 1),
        })

    ranked.sort(key=lambda x: x["composite_score"], reverse=True)
    # Guarantee layer coverage (at least 1 from deep, 1 from middle, rest top composite)
    picked = []
    seen = set()
    for target_layer in ("deep", "shallow", "middle"):
        for item in ranked:
            if item["layer"] == target_layer and item["doc_id"] not in seen:
                picked.append(item)
                seen.add(item["doc_id"])
                break
    for item in ranked:
        if len(picked) >= top_k:
            break
        if item["doc_id"] not in seen:
            picked.append(item)
            seen.add(item["doc_id"])
    picked.sort(key=lambda x: x["composite_score"], reverse=True)

    return {
        "anchor_time": anchor_time,
        "total_indexed": len(valid_docs),
        "filtered_future_docs": filtered_future,
        "layer_counts": {
            "shallow": sum(1 for d, _ in valid_docs if d["layer"] == "shallow"),
            "middle": sum(1 for d, _ in valid_docs if d["layer"] == "middle"),
            "deep": sum(1 for d, _ in valid_docs if d["layer"] == "deep"),
        },
        "retrieved": picked,
    }


def run_cio_decision(
    code: str,
    name: str,
    anchor_time: str,
    kit_stats: dict[str, Any],
    ml_pred: dict[str, Any],
    swarm_stat: dict[str, Any],
    rag_res: dict[str, Any],
    bars: list[dict],
) -> dict[str, Any]:
    """Step 5 Slide 16: CIO Final Investment Decision Agent emitting an Execution Order Ticket."""
    mu_swarm = float(swarm_stat.get("mu_swarm", 0.0))
    polar = float(swarm_stat.get("polarization", 0.0))
    p_max = float(swarm_stat.get("p_max", 0.0))
    sig_vol = float(kit_stats.get("sigma_vol", 0.015))
    c_anc = max(0.01, float(kit_stats.get("c_anchor", 1.0)))
    q25 = float(kit_stats.get("q25", c_anc * 0.96))
    q75 = float(kit_stats.get("q75", c_anc * 1.05))
    ml_prob = float(ml_pred.get("pred_up_prob_pct") or 50.0) / 100.0
    p_up_kit = float(kit_stats.get("P_up_kit", 0.5))

    # Composite directional score combining Swarm consensus + ML probability + KiT path ratio
    cio_score = 0.45 * mu_swarm + 0.35 * (ml_prob - 0.5) * 2.0 + 0.20 * (p_up_kit - 0.5) * 2.0

    raw_signal = "BUY" if cio_score >= 0.14 else ("SELL" if cio_score <= -0.14 else "HOLD")

    # Compliance & Hard Veto Checks (Step 5 Slide 15–16)
    last_bar = bars[-1]
    prev_c = float(bars[-2]["close"]) if len(bars) >= 2 else float(last_bar["open"])
    day_ret = (float(last_bar["close"]) / max(0.01, prev_c)) - 1.0
    is_20_board = code.startswith(("300", "301", "688", "689"))
    limit_pct = 0.195 if is_20_board else 0.097

    veto_rules = []
    compliance_checks = [
        {"rule_id": "RULE_ASHARE_T1", "label": "T+1 交收约束", "passed": True, "detail": "次日开盘执行，买入当日不卖出"},
    ]

    at_limit_up = day_ret >= limit_pct
    at_limit_down = day_ret <= -limit_pct
    if raw_signal == "BUY" and at_limit_up:
        veto_rules.append("RULE_PRICE_LIMIT")
        compliance_checks.append({"rule_id": "RULE_PRICE_LIMIT", "label": "涨跌停可成交性", "passed": False, "detail": "当前触及涨停板，否决追买"})
    elif raw_signal == "SELL" and at_limit_down:
        veto_rules.append("RULE_PRICE_LIMIT")
        compliance_checks.append({"rule_id": "RULE_PRICE_LIMIT", "label": "涨跌停可成交性", "passed": False, "detail": "当前触及跌停板，顺延卖出"})
    else:
        compliance_checks.append({"rule_id": "RULE_PRICE_LIMIT", "label": "涨跌停可成交性", "passed": True, "detail": f"当日涨跌 {day_ret*100:+.2f}%，未触及涨跌停"})

    if raw_signal == "BUY" and polar > 0.72 and sig_vol > 0.028:
        veto_rules.append("RULE_POLAR_VETO")
        compliance_checks.append({"rule_id": "RULE_POLAR_VETO", "label": "高极化高波动否决", "passed": False, "detail": f"Polar={polar:.2f} 且波动={sig_vol*100:.2f}%，触发一票否决"})
    else:
        compliance_checks.append({"rule_id": "RULE_POLAR_VETO", "label": "高极化高波动否决", "passed": True, "detail": f"Polar={polar:.2f}，处于可控范围"})

    final_signal = "HOLD" if (raw_signal == "BUY" and veto_rules) else raw_signal
    target_weight = math.floor(min(0.80, max(0.0, p_max)) * 1000.0) / 1000.0 if final_signal == "BUY" else 0.0
    compliance_checks.append({
        "rule_id": "RULE_POS_BUDGET",
        "label": "动态仓位上限校验",
        "passed": target_weight <= p_max + 1e-9,
        "detail": f"目标仓位 {target_weight*100:.1f}% ≤ 风险预算上限 {p_max*100:.1f}%",
    })

    tp_pct = round(max(6.0, min(20.0, ((q75 / c_anc) - 1.0) * 100.0 + 3.0)), 1)
    sl_pct = round(-max(3.5, min(10.0, abs((q25 / c_anc) - 1.0) * 100.0 + 1.5)), 1)

    rag_ids = [d["doc_id"] for d in rag_res.get("retrieved", [])[:4]]
    return {
        "anchor_time": anchor_time,
        "code": code,
        "name": name,
        "signal": final_signal,
        "raw_signal_before_veto": raw_signal,
        "vetoed": bool(veto_rules),
        "veto_rule_ids": veto_rules,
        "cio_score": round(cio_score, 4),
        "target_weight": target_weight,
        "target_weight_pct": round(target_weight * 100.0, 1),
        "take_profit_pct": tp_pct,
        "stop_loss_pct": sl_pct,
        "basis": {
            "market_basis": f"KiT 路径均值 {kit_stats.get('mu_ret_pct', 0):+.2f}%，上涨占比 {kit_stats.get('P_up_kit_pct', 50):.1f}%，q25–q75 区间 ¥{q25:.2f}–¥{q75:.2f}",
            "ml_basis": f"{ml_pred.get('model_name', 'ML 融合模型')} 预测5日上涨概率 {ml_prob*100:.1f}%（门控新闻权重 {ml_pred.get('gate_news_weight', 0):.2f}）",
            "swarm_basis": f"40异构角色净共识 μ={mu_swarm:+.3f}，意见熵 H={swarm_stat.get('h_norm', 0):.3f}，极化度 Polar={polar:.3f}",
            "rag_evidence_ids": rag_ids,
        },
        "compliance_checks": compliance_checks,
    }
