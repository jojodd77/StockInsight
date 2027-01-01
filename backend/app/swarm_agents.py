"""Step 5: 40-Agent Heterogeneous Hybrid Market Swarm, Round-2 Cross-Examination & Stat Desk.

Strictly implements Professor's Step 5 Slides 6–13:
- 40 Heterogeneous Agents = 15 High-Semantic LLM Agents + 10 Trained ML Factor Agents + 15 Rule/Indicator Agents
- Each agent carries a standardized Role Card with local feature masking (`observable_features`)
  to reduce input homogenization and prevent information cascades.
- Unified Micro-Decision JSON Contract across all three executor types (`llm` / `ml` / `rule`).
- Asynchronous concurrent LLM execution via `asyncio.gather` + `httpx.AsyncClient` with
  idempotent caching by `(anchor_time, agent_id, model, input_hash)`, and transparent local
  fallback when no API key is provided.
- Round-2 Controlled Cross-Examination between Bull & Bear clusters recording before/after vote shifts.
- Stat Desk: Weighted Net Consensus (μ_swarm), Normalized Entropy (H_norm), Polarization (Polar),
  10%-Trimmed Mean + Bootstrap 95% CI, Dynamic Risk-Budget Position Cap (p_max), and Phase Diagram state.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import math
import os
from typing import Any

import httpx
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler

from .ml_models import FEATURE_NAMES, extract_cross_modal_features

# Idempotent cache for LLM agent micro-decisions: cache_key -> dict
_LLM_AGENT_CACHE: dict[str, dict[str, Any]] = {}


# ---------------------------------------------------------------------------
# 1. Role Card Definitions (15 LLM + 10 ML + 15 Rule = 40 Heterogeneous Agents)
# ---------------------------------------------------------------------------
LLM_ROLE_CARDS: list[dict[str, Any]] = [
    {"agent_id": "LLM_01_VALUE_FUND", "archetype": "公募价值投资总监", "timescale": "1d", "gamma": 0.65,
     "observable_features": ["S_ext", "I_ext", "ret_20d", "kit_q25", "kit_q75", "news_headlines"],
     "bias": "重基本面与公告持续性，估值合理且情绪共振时偏多，高分歧时保守。"},
    {"agent_id": "LLM_02_EVENT_SURGE", "archetype": "事件驱动短线猎手", "timescale": "30m", "gamma": 0.25,
     "observable_features": ["S_ext", "I_ext", "r_gap", "v_t", "kit_q75", "news_headlines"],
     "bias": "专注突发利好与放量跳空冲击；若跌破 q25 防守位立即退出。"},
    {"agent_id": "LLM_03_CONTRARIAN", "archetype": "逆向预期差交易员", "timescale": "1d", "gamma": 0.50,
     "observable_features": ["S_ext", "D_ext", "rsi_norm", "boll_pos", "r_up", "news_headlines"],
     "bias": "警惕利好兑现与拥挤追高；超跌且利空钝化时寻找左侧博弈机会。"},
    {"agent_id": "LLM_04_TAIL_RISK", "archetype": "极端尾部风控官", "timescale": "30m", "gamma": 0.90,
     "observable_features": ["sigma_vol", "D_ext", "kit_q05", "kit_q25", "r_up", "news_headlines"],
     "bias": "紧盯 q05 极端回撤与高波动率，任何高分歧利空立即发出减仓警告。"},
    {"agent_id": "LLM_05_MACRO_POLICY", "archetype": "宏观与行业周期研究员", "timescale": "1d", "gamma": 0.55,
     "observable_features": ["S_ext", "I_ext", "D_ext", "ret_20d", "news_headlines"],
     "bias": "从行业景气、政策表态与中长期趋势综合判断资金配置方向。"},
    {"agent_id": "LLM_06_EARNINGS_QA", "archetype": "财报与业绩超预期审计员", "timescale": "1d", "gamma": 0.60,
     "observable_features": ["S_ext", "I_ext", "r_gap", "ret_5d", "news_headlines"],
     "bias": "重点核查业绩增速、订单与分红公告是否超出市场一致预期。"},
    {"agent_id": "LLM_07_SENTIMENT_SURF", "archetype": "市场情绪动量跟随者", "timescale": "30m", "gamma": 0.20,
     "observable_features": ["S_ext", "I_ext", "ret_5d", "v_t", "p_up_kit", "news_headlines"],
     "bias": "顺应高热度正面舆情与量能放大，快进快出捕捉短期惯性。"},
    {"agent_id": "LLM_08_BEAR_SKEPTIC", "archetype": "做空尽调挑刺官", "timescale": "1d", "gamma": 0.85,
     "observable_features": ["D_ext", "sigma_vol", "r_up", "kit_q05", "rsi_norm", "news_headlines"],
     "bias": "专门检验利好是否已被提前计价、上影线抛压及潜在监管/业绩隐患。"},
    {"agent_id": "LLM_09_SWING_BALANCED", "archetype": "波段均衡配置经理", "timescale": "2h", "gamma": 0.50,
     "observable_features": ["mu_ret", "sigma_vol", "p_up_kit", "S_ext", "ma5_ma20_spread"],
     "bias": "兼顾收益波动比与趋势延续性，只在风险收益比有利时介入。"},
    {"agent_id": "LLM_10_LIQUIDITY_FLOW", "archetype": "主力资金承接观察员", "timescale": "30m", "gamma": 0.45,
     "observable_features": ["v_t", "r_dn", "r_body", "I_ext", "kit_q25"],
     "bias": "重点看放量下影线承接与实体强度，辨别真突破与诱多出货。"},
    {"agent_id": "LLM_11_VOL_REGIME", "archetype": "波动率状态切换专家", "timescale": "1d", "gamma": 0.70,
     "observable_features": ["vol_20d", "sigma_vol", "D_ext", "boll_pos", "kit_q05", "kit_q95"],
     "bias": "低波动趋势期积极做多，高波动宽幅震荡期大幅压缩仓位。"},
    {"agent_id": "LLM_12_SUPPLY_CHAIN", "archetype": "产业链景气交叉验证员", "timescale": "1d", "gamma": 0.55,
     "observable_features": ["S_ext", "I_ext", "ret_20d", "macd_norm", "news_headlines"],
     "bias": "结合新闻上下游信号与中期 MACD 动能验证景气度拐点。"},
    {"agent_id": "LLM_13_DRAWDOWN_GUARD", "archetype": "绝对收益回撤守护者", "timescale": "1d", "gamma": 0.88,
     "observable_features": ["kit_q05", "kit_q25", "sigma_vol", "ma5_ma20_spread", "D_ext"],
     "bias": "回撤优先，要求上涨路径占比显著高于阈值且下方空间可控。"},
    {"agent_id": "LLM_14_ALPHA_SYNTH", "archetype": "多模态共振策略师", "timescale": "2h", "gamma": 0.40,
     "observable_features": ["S_ext", "I_ext", "p_up_kit", "mu_ret", "ml_prob", "news_headlines"],
     "bias": "寻找场内概率、ML 模型与场外新闻三者同向共振的高确定性机会。"},
    {"agent_id": "LLM_15_CONFLICT_ARBITER", "archetype": "分歧冲突审慎仲裁员", "timescale": "1d", "gamma": 0.72,
     "observable_features": ["S_ext", "D_ext", "p_up_kit", "ml_prob", "sigma_vol"],
     "bias": "当场内走势与场外舆情方向冲突时，果断降仓观望等待确认。"},
]

ML_AGENT_SPECS: list[dict[str, Any]] = [
    {"agent_id": "ML_01_KIT_5D", "archetype": "KiT五维对数K线模型", "cols": [0, 1, 2, 3, 4], "gamma": 0.45, "driver": "KIT_5D_LOG_ENCODING"},
    {"agent_id": "ML_02_MOMENTUM", "archetype": "趋势动量因子模型", "cols": [5, 6, 7, 9], "gamma": 0.35, "driver": "TREND_MOMENTUM_ML"},
    {"agent_id": "ML_03_OSCILLATOR", "archetype": "超买超卖震荡模型", "cols": [8, 10, 11, 1], "gamma": 0.55, "driver": "RSI_BOLL_OSCILLATOR"},
    {"agent_id": "ML_04_VOL_VOLUME", "archetype": "量价波动协同模型", "cols": [2, 3, 4, 10], "gamma": 0.50, "driver": "VOLUME_VOLATILITY_ML"},
    {"agent_id": "ML_05_NEWS_CORE", "archetype": "场外舆情事件模型", "cols": [12, 13, 14, 15], "gamma": 0.40, "driver": "EXTERNAL_NEWS_ML"},
    {"agent_id": "ML_06_GAP_NEWS", "archetype": "跳空缺口×新闻模型", "cols": [0, 4, 12, 13], "gamma": 0.30, "driver": "GAP_NEWS_SHOCK_ML"},
    {"agent_id": "ML_07_TREND_NEWS", "archetype": "中期趋势×舆情模型", "cols": [6, 7, 12, 14], "gamma": 0.50, "driver": "TREND_SENTIMENT_ML"},
    {"agent_id": "ML_08_RISK_REGIME", "archetype": "波动状态风控模型", "cols": [10, 11, 14, 15], "gamma": 0.75, "driver": "VOL_REGIME_ML"},
    {"agent_id": "ML_09_SHADOW_FLOW", "archetype": "影线博弈筹码模型", "cols": [1, 2, 3, 8, 9], "gamma": 0.48, "driver": "SHADOW_MICRO_ML"},
    {"agent_id": "ML_10_FULL_FUSION", "archetype": "全维跨模态融合模型", "cols": list(range(16)), "gamma": 0.45, "driver": "FULL_MULTIMODAL_ML"},
]

RULE_AGENT_SPECS: list[dict[str, Any]] = [
    {"agent_id": "RULE_01_MA_CROSS", "archetype": "双均线金叉规则", "gamma": 0.40, "driver": "MA5_MA20_CROSS"},
    {"agent_id": "RULE_02_MACD_ZERO", "archetype": "MACD动能柱规则", "gamma": 0.42, "driver": "MACD_HIST_SIGN"},
    {"agent_id": "RULE_03_RSI_REVERT", "archetype": "RSI均值回归规则", "gamma": 0.55, "driver": "RSI_MEAN_REVERSION"},
    {"agent_id": "RULE_04_BOLL_BAND", "archetype": "布林带通道突破规则", "gamma": 0.45, "driver": "BOLL_BREAKOUT"},
    {"agent_id": "RULE_05_KIT_PUP", "archetype": "KiT上涨路径占比规则", "gamma": 0.40, "driver": "KIT_PUP_THRESHOLD"},
    {"agent_id": "RULE_06_KIT_SHARPE", "archetype": "KiT收益波动比规则", "gamma": 0.50, "driver": "KIT_MU_SIGMA_RATIO"},
    {"agent_id": "RULE_07_KIT_TAIL", "archetype": "KiT下尾q05风控规则", "gamma": 0.85, "driver": "KIT_Q05_TAIL_GUARD"},
    {"agent_id": "RULE_08_VOL_SURGE", "archetype": "异常放量突破规则", "gamma": 0.30, "driver": "VOLUME_SURGE_BREAK"},
    {"agent_id": "RULE_09_NEWS_BULL", "archetype": "正面舆情强度规则", "gamma": 0.35, "driver": "NEWS_SENTIMENT_RULE"},
    {"agent_id": "RULE_10_NEWS_DIV", "archetype": "高分歧谨慎减仓规则", "gamma": 0.78, "driver": "DISAGREEMENT_PENALTY"},
    {"agent_id": "RULE_11_MOM_5D", "archetype": "5日短线动量规则", "gamma": 0.32, "driver": "RET_5D_MOMENTUM"},
    {"agent_id": "RULE_12_MOM_20D", "archetype": "20日中期趋势规则", "gamma": 0.48, "driver": "RET_20D_TREND"},
    {"agent_id": "RULE_13_UPPER_SHADOW", "archetype": "长上影线抛压预警", "gamma": 0.72, "driver": "UPPER_SHADOW_PRESSURE"},
    {"agent_id": "RULE_14_LOWER_SUPPORT", "archetype": "长下影线承接确认", "gamma": 0.45, "driver": "LOWER_SHADOW_SUPPORT"},
    {"agent_id": "RULE_15_VOL_GATE", "archetype": "高波动降仓纪律规则", "gamma": 0.82, "driver": "HIGH_VOL_DISCIPLINE"},
]


def _clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def _build_blackboard(
    code: str,
    name: str,
    anchor_time: str,
    x_cur: np.ndarray,
    kit_stats: dict[str, Any],
    u_win: dict[str, Any],
    ml_pred: dict[str, Any],
    quantified_news: list[dict[str, Any]],
) -> dict[str, Any]:
    """Read-only shared blackboard with all strictly causal features."""
    feat_map = {FEATURE_NAMES[i]: round(float(x_cur[i]), 5) for i in range(len(FEATURE_NAMES))}
    headlines = [
        f"[{n.get('evidence_id', '')}] {n.get('pub_time', '')[:16]} {n.get('title', '')[:45]} (情绪{n.get('sentiment_score', 0):+.2f})"
        for n in quantified_news[:4]
    ]
    return {
        "code": code,
        "name": name,
        "anchor_time": anchor_time,
        **feat_map,
        "mu_ret": float(kit_stats.get("mu_ret", 0.0)),
        "sigma_vol": float(kit_stats.get("sigma_vol", 0.015)),
        "p_up_kit": float(kit_stats.get("P_up_kit", 0.5)),
        "kit_q05": float(kit_stats.get("q05", 0.0)),
        "kit_q25": float(kit_stats.get("q25", 0.0)),
        "kit_q75": float(kit_stats.get("q75", 0.0)),
        "kit_q95": float(kit_stats.get("q95", 0.0)),
        "c_anchor": float(kit_stats.get("c_anchor", 1.0)),
        "ml_prob": float(ml_pred.get("pred_up_prob_pct") or 50.0) / 100.0,
        "news_count": int(u_win.get("news_count", 0)),
        "news_headlines": headlines,
    }


def _evaluate_llm_agent_local(card: dict[str, Any], masked_view: dict[str, Any]) -> dict[str, Any]:
    """Deterministic semantic fallback when no external LLM API key is configured."""
    s_ext = float(masked_view.get("S_ext", 0.0))
    i_ext = float(masked_view.get("I_ext", 0.0))
    d_ext = float(masked_view.get("D_ext", 0.0))
    p_up = float(masked_view.get("p_up_kit", 0.5))
    mu_ret = float(masked_view.get("mu_ret", 0.0))
    sig = max(0.005, float(masked_view.get("sigma_vol", masked_view.get("vol_20d", 0.015))))
    ret_5d = float(masked_view.get("ret_5d", 0.0))
    ret_20d = float(masked_view.get("ret_20d", 0.0))
    ma_sp = float(masked_view.get("ma5_ma20_spread", 0.0))
    rsi_n = float(masked_view.get("rsi_norm", 0.0))
    ml_p = float(masked_view.get("ml_prob", 0.5))
    r_gap = float(masked_view.get("r_gap", 0.0))
    v_t = float(masked_view.get("v_t", 0.0))
    r_up = float(masked_view.get("r_up", 0.0))
    gamma = float(card["gamma"])

    aid = card["agent_id"]
    if "CONTRARIAN" in aid:
        score = -0.7 * rsi_n - 0.5 * float(masked_view.get("boll_pos", 0.0)) - 0.4 * d_ext + 0.3 * s_ext
    elif "BEAR" in aid or "TAIL_RISK" in aid or "DRAWDOWN" in aid:
        score = (p_up - 0.58) * 1.8 - 1.2 * d_ext - 12.0 * max(0.0, sig - 0.018) - 8.0 * r_up + 0.4 * ma_sp * 10.0
    elif "EVENT" in aid or "SENTIMENT" in aid:
        score = 1.1 * s_ext * max(0.3, i_ext) + 12.0 * r_gap + 0.35 * v_t + 1.2 * (p_up - 0.5) + 4.0 * ret_5d
    elif "ALPHA_SYNTH" in aid:
        score = 1.6 * (ml_p - 0.5) + 1.4 * (p_up - 0.5) + 0.9 * s_ext * max(0.25, i_ext)
    elif "CONFLICT" in aid:
        conflict = 1.0 if (s_ext * (p_up - 0.5) < -0.02) else 0.0
        score = (1.0 - 0.7 * conflict) * (1.2 * (p_up - 0.5) + 0.8 * (ml_p - 0.5) + 0.6 * s_ext) - 0.6 * d_ext
    else:
        score = (
            1.1 * s_ext * max(0.25, i_ext)
            + 1.3 * (p_up - 0.5)
            + 8.0 * mu_ret
            + 3.0 * ret_20d
            + 6.0 * ma_sp
            - 0.6 * gamma * d_ext
        )

    th = 0.14 + 0.18 * gamma
    if score >= th:
        action = 1
    elif score <= -th:
        action = -1
    else:
        action = 0
    conf = round(_clamp(0.50 + abs(score) * 0.42, 0.42, 0.94), 3)
    target_pos = round(_clamp(conf * (1.0 - 0.45 * gamma) if action == 1 else 0.0, 0.0, 0.90), 2)
    stop_loss = round(-_clamp(0.03 + 0.05 * (1.0 - gamma) + sig * 1.2, 0.03, 0.10), 4)
    return {
        "agent_id": aid,
        "archetype": card["archetype"],
        "executor_type": "llm",
        "execution_mode": "local_semantic_fallback",
        "timescale_view": card["timescale"],
        "observable_features": card["observable_features"],
        "risk_aversion_gamma": gamma,
        "action": action,
        "target_pos": target_pos,
        "confidence": conf,
        "horizon_bars": 20 if card["timescale"] == "30m" else 10,
        "stop_loss_pct": stop_loss,
        "primary_driver": f"{card['observable_features'][0].upper()}_AND_MASKED_VIEW",
        "rationale": f"{card['archetype']}基于专属视野({','.join(card['observable_features'][:3])})评估得分 {score:+.2f}，给出{'看多' if action==1 else '看空' if action==-1 else '观望'}。",
    }


async def _call_single_llm_agent(
    client: httpx.AsyncClient,
    card: dict[str, Any],
    masked_view: dict[str, Any],
    anchor_time: str,
    api_key: str,
    base_url: str,
    model: str,
) -> dict[str, Any]:
    """Async LLM call with strict JSON micro-decision contract + idempotent cache."""
    payload_str = json.dumps(masked_view, ensure_ascii=False, sort_keys=True)
    cache_key = hashlib.sha256(f"{anchor_time}|{card['agent_id']}|{model}|{payload_str}".encode("utf-8")).hexdigest()
    if cache_key in _LLM_AGENT_CACHE:
        cached = dict(_LLM_AGENT_CACHE[cache_key])
        cached["cache_hit"] = True
        return cached

    sys_prompt = (
        f"你是A股市场异构群智中的【{card['archetype']}】（风险厌恶系数={card['gamma']}）。"
        f"你的决策偏好：{card['bias']}。"
        "你只能依据提供给你的专属局部特征JSON做判断，严禁编造任何额外数据。"
        "必须且仅输出合法JSON：{\"action\": 1或0或-1, \"target_pos\": 0到0.9, \"confidence\": 0.4到0.95, "
        "\"stop_loss_pct\": -0.08到-0.02, \"primary_driver\": \"简短英文因子名\", \"rationale\": \"30字内中文理由\"}"
    )
    try:
        resp = await client.post(
            f"{base_url.rstrip('/')}/chat/completions",
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={
                "model": model,
                "temperature": 0.1,
                "max_tokens": 180,
                "messages": [
                    {"role": "system", "content": sys_prompt},
                    {"role": "user", "content": f"专属特征快照：\n{payload_str}"},
                ],
            },
            timeout=10.0,
        )
        resp.raise_for_status()
        content = resp.json()["choices"][0]["message"]["content"].strip()
        # Extract JSON block safely
        start_i = content.find("{")
        end_i = content.rfind("}")
        parsed = json.loads(content[start_i : end_i + 1]) if (start_i != -1 and end_i != -1) else {}
        act = int(parsed.get("action", 0))
        act = 1 if act > 0 else (-1 if act < 0 else 0)
        res = {
            "agent_id": card["agent_id"],
            "archetype": card["archetype"],
            "executor_type": "llm",
            "execution_mode": f"llm_async_live ({model})",
            "cache_hit": False,
            "timescale_view": card["timescale"],
            "observable_features": card["observable_features"],
            "risk_aversion_gamma": card["gamma"],
            "action": act,
            "target_pos": round(_clamp(float(parsed.get("target_pos", 0.4 if act == 1 else 0.0)), 0.0, 0.9), 2),
            "confidence": round(_clamp(float(parsed.get("confidence", 0.65)), 0.40, 0.95), 3),
            "horizon_bars": 20 if card["timescale"] == "30m" else 10,
            "stop_loss_pct": round(_clamp(float(parsed.get("stop_loss_pct", -0.05)), -0.15, -0.02), 4),
            "primary_driver": str(parsed.get("primary_driver") or "LLM_SEMANTIC_REASONING")[:40],
            "rationale": str(parsed.get("rationale") or f"{card['archetype']}基于专属视野完成研判。")[:80],
        }
        _LLM_AGENT_CACHE[cache_key] = dict(res)
        return res
    except Exception as exc:
        fb = _evaluate_llm_agent_local(card, masked_view)
        fb["execution_mode"] = "local_fallback_error"
        fb["llm_error"] = str(exc)[:120]
        return fb


def _run_llm_agents(
    blackboard: dict[str, Any],
    api_key: str | None = None,
    base_url: str | None = None,
    model: str | None = None,
) -> tuple[list[dict[str, Any]], bool]:
    """Execute 15 LLM agents concurrently via asyncio.gather when API key is configured."""
    key = (api_key or os.getenv("LLM_API_KEY") or os.getenv("OPENAI_API_KEY") or "").strip()
    url = (base_url or os.getenv("LLM_BASE_URL") or "https://api.deepseek.com/v1").strip().rstrip("/")
    if url == "https://open.bigmodel.cn":
        url = "https://open.bigmodel.cn/api/paas/v4"
    mdl = (model or os.getenv("LLM_MODEL") or "deepseek-chat").strip()

    masked_pairs = [
        (card, {k: blackboard.get(k) for k in card["observable_features"] if k in blackboard})
        for card in LLM_ROLE_CARDS
    ]

    if not key:
        return [_evaluate_llm_agent_local(card, mv) for card, mv in masked_pairs], False

    async def _gather_all() -> list[dict[str, Any]]:
        # Semaphore(5) avoids free-tier LLM API (e.g. Zhipu glm-4-flash) concurrency 429 throttling
        sem = asyncio.Semaphore(5)

        async def _guarded(card: dict[str, Any], mv: dict[str, Any]) -> dict[str, Any]:
            async with sem:
                return await _call_single_llm_agent(client, card, mv, blackboard["anchor_time"], key, url, mdl)

        async with httpx.AsyncClient() as client:
            tasks = [_guarded(card, mv) for card, mv in masked_pairs]
            return list(await asyncio.gather(*tasks))

    try:
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            loop = None
        if loop and loop.is_running():
            # Running inside FastAPI event loop: run in a dedicated thread with its own loop
            from concurrent.futures import ThreadPoolExecutor
            with ThreadPoolExecutor(max_workers=1) as ex:
                votes = ex.submit(lambda: asyncio.run(_gather_all())).result(timeout=45.0)
        else:
            votes = asyncio.run(_gather_all())
        any_live = any("llm_async_live" in str(v.get("execution_mode", "")) for v in votes)
        return votes, any_live
    except Exception:
        return [_evaluate_llm_agent_local(card, mv) for card, mv in masked_pairs], False


def _run_ml_factor_agents(
    bars: list[dict],
    news_series: list[dict],
    target_idx: int,
    horizon: int = 5,
) -> list[dict[str, Any]]:
    """Train 10 distinct lightweight ML factor agents on disjoint/specialized feature subsets."""
    max_train_i = target_idx - horizon
    min_start = 20
    x_cur = extract_cross_modal_features(bars, news_series, target_idx).reshape(1, -1)

    can_train = (max_train_i - min_start) >= 25
    X_tr = None
    y_tr = None
    if can_train:
        Xs, ys = [], []
        for i in range(min_start, max_train_i + 1):
            c0 = float(bars[i]["close"])
            c1 = float(bars[i + horizon]["close"])
            if c0 <= 0:
                continue
            Xs.append(extract_cross_modal_features(bars, news_series, i))
            ys.append(1 if c1 > c0 else 0)
        if len(Xs) >= 25 and len(set(ys)) >= 2:
            X_tr = np.vstack(Xs)
            y_tr = np.array(ys, dtype=np.int64)

    votes: list[dict[str, Any]] = []
    for spec in ML_AGENT_SPECS:
        cols = spec["cols"]
        gamma = float(spec["gamma"])
        if X_tr is not None and y_tr is not None:
            scaler = StandardScaler()
            Xs_tr = scaler.fit_transform(X_tr[:, cols])
            clf = LogisticRegression(C=0.4, max_iter=200)
            clf.fit(Xs_tr, y_tr)
            prob = float(clf.predict_proba(scaler.transform(x_cur[:, cols]))[0, 1])
            trained_flag = True
        else:
            prob = 0.5
            trained_flag = False

        margin = prob - 0.5
        th = 0.04 + 0.04 * gamma
        action = 1 if margin >= th else (-1 if margin <= -th else 0)
        conf = round(_clamp(0.48 + abs(margin) * 1.4, 0.45, 0.93), 3)
        votes.append({
            "agent_id": spec["agent_id"],
            "archetype": spec["archetype"],
            "executor_type": "ml",
            "execution_mode": "trained_ml_subset" if trained_flag else "insufficient_samples",
            "timescale_view": "1d",
            "observable_features": [FEATURE_NAMES[c] for c in cols],
            "risk_aversion_gamma": gamma,
            "action": action,
            "target_pos": round(_clamp(conf * (1.0 - 0.35 * gamma) if action == 1 else 0.0, 0.0, 0.85), 2),
            "confidence": conf,
            "horizon_bars": horizon,
            "stop_loss_pct": round(-0.04 - 0.03 * (1.0 - gamma), 4),
            "primary_driver": spec["driver"],
            "pred_up_prob": round(prob * 100.0, 1),
            "rationale": f"基于专属{len(cols)}维特征子集在线拟合，预测5日上涨概率 {prob*100:.1f}%。",
        })
    return votes


def _run_rule_agents(blackboard: dict[str, Any]) -> list[dict[str, Any]]:
    """Execute 15 deterministic rule/technical-indicator agents."""
    ma_sp = float(blackboard["ma5_ma20_spread"])
    macd = float(blackboard["macd_norm"])
    rsi_n = float(blackboard["rsi_norm"])
    boll = float(blackboard["boll_pos"])
    p_up = float(blackboard["p_up_kit"])
    mu_r = float(blackboard["mu_ret"])
    sig = max(0.005, float(blackboard["sigma_vol"]))
    q05 = float(blackboard["kit_q05"])
    c_anc = max(0.01, float(blackboard["c_anchor"]))
    q05_ret = (q05 / c_anc) - 1.0
    v_t = float(blackboard["v_t"])
    r_body = float(blackboard["r_body"])
    s_ext = float(blackboard["S_ext"])
    i_ext = float(blackboard["I_ext"])
    d_ext = float(blackboard["D_ext"])
    ret_5d = float(blackboard["ret_5d"])
    ret_20d = float(blackboard["ret_20d"])
    r_up = float(blackboard["r_up"])
    r_dn = float(blackboard["r_dn"])

    signals = [
        (ma_sp * 25.0, "MA5/MA20均线排列"),
        (macd * 2.5, "MACD柱动能"),
        (-rsi_n * 1.4, "RSI超买超卖回归"),
        (boll * 0.8 if boll < 0.85 else -0.6, "布林通道位置"),
        ((p_up - 0.5) * 3.0, "KiT上涨路径占比"),
        (mu_r / (sig * math.sqrt(10.0) + 1e-6), "KiT收益波动比"),
        (0.5 if q05_ret > -0.045 else (-0.8 if q05_ret < -0.075 else 0.0), "KiT下尾q05风险"),
        (0.75 if (v_t > 0.45 and r_body > 0) else (-0.65 if (v_t > 0.45 and r_body < 0) else 0.0), "放量实体方向"),
        (s_ext * max(0.3, i_ext) * 1.5, "场外新闻情绪"),
        (-d_ext * 1.4 if d_ext > 0.35 else 0.15, "舆情分歧惩罚"),
        (ret_5d * 12.0, "5日短线动量"),
        (ret_20d * 6.0, "20日中期趋势"),
        (-r_up * 35.0 if r_up > 0.015 else 0.1, "上影线抛压"),
        (r_dn * 35.0 if r_dn > 0.015 else 0.0, "下影线承接"),
        (-0.7 if sig > 0.025 else 0.35, "波动率风控纪律"),
    ]

    votes: list[dict[str, Any]] = []
    for spec, (val, desc) in zip(RULE_AGENT_SPECS, signals):
        gamma = float(spec["gamma"])
        action = 1 if val >= 0.22 else (-1 if val <= -0.22 else 0)
        conf = round(_clamp(0.48 + abs(val) * 0.35, 0.45, 0.92), 3)
        votes.append({
            "agent_id": spec["agent_id"],
            "archetype": spec["archetype"],
            "executor_type": "rule",
            "execution_mode": "deterministic_rule",
            "timescale_view": "1d",
            "observable_features": [spec["driver"].lower()],
            "risk_aversion_gamma": gamma,
            "action": action,
            "target_pos": round(_clamp(conf * (1.0 - 0.4 * gamma) if action == 1 else 0.0, 0.0, 0.85), 2),
            "confidence": conf,
            "horizon_bars": 10,
            "stop_loss_pct": round(-0.04 - 0.04 * (1.0 - gamma), 4),
            "primary_driver": spec["driver"],
            "rationale": f"{desc}指标得分 {val:+.2f}，触发{'买入' if action==1 else '卖出' if action==-1 else '观望'}规则。",
        })
    return votes


def _compute_stat_desk(
    votes: list[dict[str, Any]],
    credibility_weights: dict[str, float] | None,
    sigma_vol: float,
    seed_int: int,
) -> dict[str, Any]:
    """Step 5 Slides 12–13: Stat Desk operators + Bootstrap 95% CI + Dynamic Risk-Budget p_max."""
    cred = credibility_weights or {}
    raw_w = np.array([max(0.2, min(2.5, float(cred.get(v["agent_id"], 1.0)))) * float(v["confidence"]) for v in votes], dtype=np.float64)
    w_sum = float(np.sum(raw_w)) or 1.0
    eff_w = raw_w / w_sum

    actions = np.array([int(v["action"]) for v in votes], dtype=np.float64)
    positions = np.array([float(v["target_pos"]) for v in votes], dtype=np.float64)

    mu_swarm = float(np.sum(eff_w * actions))
    p_buy = float(np.sum(eff_w[actions == 1]))
    p_hold = float(np.sum(eff_w[actions == 0]))
    p_sell = float(np.sum(eff_w[actions == -1]))

    probs = [p for p in (p_buy, p_hold, p_sell) if p > 1e-12]
    h_norm = float(-sum(p * math.log(p) for p in probs) / math.log(3.0)) if probs else 0.0
    polar = float(4.0 * p_buy * p_sell)

    # 10%-Trimmed Mean + Deterministic Bootstrap 95% CI on consensus & position
    sorted_pos = np.sort(positions)
    k_trim = max(1, int(len(sorted_pos) * 0.10))
    trimmed_pos = float(np.mean(sorted_pos[k_trim:-k_trim])) if len(sorted_pos) > 2 * k_trim else float(np.mean(sorted_pos))

    rng = np.random.default_rng(seed_int)
    n = len(votes)
    boot_mu = []
    boot_pos = []
    for _ in range(200):
        idx = rng.integers(0, n, size=n)
        bw = raw_w[idx]
        bw = bw / (float(np.sum(bw)) or 1.0)
        boot_mu.append(float(np.sum(bw * actions[idx])))
        boot_pos.append(float(np.mean(positions[idx])))
    mu_ci_lo, mu_ci_hi = [round(float(x), 3) for x in np.quantile(boot_mu, [0.025, 0.975])]
    pos_ci_lo, pos_ci_hi = [round(float(x) * 100.0, 1) for x in np.quantile(boot_pos, [0.025, 0.975])]

    # Step 5 Slide 13 exact risk-budget position cap formula
    alpha_p, beta_h, sigma_target = 0.55, 0.35, 0.018
    vol_scale = min(1.0, sigma_target / max(0.008, sigma_vol))
    p_max = abs(mu_swarm) * (1.0 - alpha_p * polar) * (1.0 - beta_h * h_norm) * vol_scale
    p_max = _clamp(p_max, 0.0, 0.85)

    # Phase Diagram Regime
    if polar > 0.65:
        regime = "高分歧极化区（减仓 / HOLD）"
    elif abs(mu_swarm) < 0.15:
        regime = "弱共识观望区（HOLD）"
    elif mu_swarm >= 0.15:
        regime = "多头主导区（BUY 候选）"
    else:
        regime = "空头主导区（SELL 风控）"

    # Breakdown by executor type (15 LLM / 10 ML / 15 Rule)
    by_type = {}
    for et in ("llm", "ml", "rule"):
        sub = [v for v in votes if v["executor_type"] == et]
        by_type[et] = {
            "count": len(sub),
            "buy": sum(1 for v in sub if v["action"] == 1),
            "hold": sum(1 for v in sub if v["action"] == 0),
            "sell": sum(1 for v in sub if v["action"] == -1),
            "avg_conf": round(float(np.mean([v["confidence"] for v in sub])), 3) if sub else 0.0,
        }

    return {
        "total_agents": len(votes),
        "buy_count": int(np.sum(actions == 1)),
        "hold_count": int(np.sum(actions == 0)),
        "sell_count": int(np.sum(actions == -1)),
        "p_buy_pct": round(p_buy * 100.0, 1),
        "p_hold_pct": round(p_hold * 100.0, 1),
        "p_sell_pct": round(p_sell * 100.0, 1),
        "mu_swarm": round(mu_swarm, 4),
        "h_norm": round(h_norm, 4),
        "polarization": round(polar, 4),
        "trimmed_target_pos_pct": round(trimmed_pos * 100.0, 1),
        "bootstrap_mu_ci95": [mu_ci_lo, mu_ci_hi],
        "bootstrap_pos_ci95_pct": [pos_ci_lo, pos_ci_hi],
        "p_max_pct": round(p_max * 100.0, 1),
        "p_max": round(p_max, 4),
        "phase_regime": regime,
        "by_executor_type": by_type,
    }


def _run_round2_cross_examination(
    round1_votes: list[dict[str, Any]],
    stat1: dict[str, Any],
    blackboard: dict[str, Any],
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Step 5 Slide 9: Round-2 Controlled Cross-Examination on dissenting clusters."""
    round2_votes = [dict(v) for v in round1_votes]
    shifts = []

    # Identify top Bull & Bear cluster arguments
    bull_top = sorted([v for v in round1_votes if v["action"] == 1], key=lambda x: x["confidence"], reverse=True)[:2]
    bear_top = sorted([v for v in round1_votes if v["action"] == -1], key=lambda x: x["confidence"], reverse=True)[:2]

    polar = float(stat1["polarization"])
    q05_ret = (blackboard["kit_q05"] / max(0.01, blackboard["c_anchor"])) - 1.0
    q75_ret = (blackboard["kit_q75"] / max(0.01, blackboard["c_anchor"])) - 1.0

    # Controlled challenge: low-confidence minority or high-polarization borderline votes reconsider
    for v in round2_votes:
        old_act = v["action"]
        if polar >= 0.45 and v["confidence"] < 0.60 and old_act != 0:
            v["action"] = 0
            v["target_pos"] = 0.0
            v["confidence"] = round(max(0.45, v["confidence"] - 0.05), 3)
            shifts.append({
                "agent_id": v["agent_id"],
                "archetype": v["archetype"],
                "before": old_act,
                "after": 0,
                "reason": f"第二轮质询触发：极化度 {polar:.2f} 偏高且原置信度不足，由{'看多' if old_act==1 else '看空'}转为观望。",
            })
        elif old_act == 1 and q05_ret < -0.075 and v["risk_aversion_gamma"] >= 0.65:
            v["action"] = 0
            v["target_pos"] = 0.0
            shifts.append({
                "agent_id": v["agent_id"],
                "archetype": v["archetype"],
                "before": 1,
                "after": 0,
                "reason": f"空头质询有效：KiT 下尾 q05 回撤达 {q05_ret*100:.1f}%，高风险厌恶角色撤回看多。",
            })

    dialogue = {
        "triggered": True,
        "bull_representatives": [f"{b['archetype']}（置信{b['confidence']:.2f}）：{b['rationale']}" for b in bull_top],
        "bear_representatives": [f"{b['archetype']}（置信{b['confidence']:.2f}）：{b['rationale']}" for b in bear_top],
        "key_challenge": (
            f"空头集群以 q05 下尾风险({q05_ret*100:.1f}%)与分歧度({blackboard['D_ext']:.2f})质询多头；"
            f"多头集群以 q75 上行空间({q75_ret*100:+.1f}%)与 ML 概率({blackboard['ml_prob']*100:.1f}%)回应。"
        ),
        "vote_shifts_count": len(shifts),
        "vote_shifts": shifts[:6],
    }
    return round2_votes, dialogue


def run_hybrid_swarm(
    code: str,
    name: str,
    anchor_time: str,
    bars: list[dict],
    news_series: list[dict],
    target_idx: int,
    kit_stats: dict[str, Any],
    u_win: dict[str, Any],
    ml_pred: dict[str, Any],
    quantified_news: list[dict[str, Any]],
    credibility_weights: dict[str, float] | None = None,
    llm_api_key: str | None = None,
    llm_base_url: str | None = None,
    llm_model: str | None = None,
) -> dict[str, Any]:
    """Execute full 40-agent Hybrid Swarm (15 LLM + 10 ML + 15 Rule), Round-2 Cross-Exam & Stat Desk."""
    x_cur = extract_cross_modal_features(bars, news_series, target_idx)
    blackboard = _build_blackboard(code, name, anchor_time, x_cur, kit_stats, u_win, ml_pred, quantified_news)

    llm_votes, llm_live = _run_llm_agents(blackboard, llm_api_key, llm_base_url, llm_model)
    ml_votes = _run_ml_factor_agents(bars, news_series, target_idx, horizon=5)
    rule_votes = _run_rule_agents(blackboard)

    round1_votes = llm_votes + ml_votes + rule_votes
    seed_hex = hashlib.sha256(f"stat_desk|{code}|{anchor_time}".encode("utf-8")).hexdigest()[:8]
    seed_int = int(seed_hex, 16)

    stat_r1 = _compute_stat_desk(round1_votes, credibility_weights, float(kit_stats.get("sigma_vol", 0.015)), seed_int)
    round2_votes, cross_exam = _run_round2_cross_examination(round1_votes, stat_r1, blackboard)
    stat_r2 = _compute_stat_desk(round2_votes, credibility_weights, float(kit_stats.get("sigma_vol", 0.015)), seed_int + 1)

    llm_live_count = sum(1 for v in llm_votes if "llm_async_live" in str(v.get("execution_mode", "")))
    llm_first_err = next((v.get("llm_error") for v in llm_votes if v.get("llm_error")), None)

    return {
        "architecture": "Hybrid 40-Agent Swarm (15 LLM + 10 ML + 15 Rule)",
        "llm_live_active": llm_live,
        "llm_live_count": llm_live_count,
        "llm_error": llm_first_err,
        "round1_stat": stat_r1,
        "round2_stat": stat_r2,
        "cross_examination": cross_exam,
        "agents_sample": round2_votes,
    }
