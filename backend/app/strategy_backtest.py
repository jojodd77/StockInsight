"""Step 5: Walk-Forward Out-of-Sample Multimodal Causal Backtest Engine.

100% unified with Step 4 (`fusion_engine.py`) — Single Source of Truth:
1. Uses the EXACT same `compute_causal_news_series` (strictly pub_time <= date[t] 15:00;
   sets S_ext=0.0 honestly when no historical DB news exists — never fabricates a proxy!).
2. Uses the EXACT same `_simulate_kit_paths` + `compute_late_fusion_score` for daily CSI[t].
3. Performs genuine Walk-Forward (expanding-window out-of-sample) training of Step 4's
   Ridge + L2 Logistic ML model (`fit_and_predict_ml_at_index`) with strict causal label bound
   `i + 5 <= t` so zero future bars or labels ever leak.
4. Executes trades strictly at next trading day open (`open[t+1]`, `assert date > signal_date`),
   respecting A-share 100-share lots, T+1 sell constraint, commission, stamp duty, and slippage.
5. Tracks BOTH percentage returns (%) AND exact CNY account equity curves (¥) against
   real CSI 300 (沪深300) and Buy-and-Hold, plus Win Rate, Profit/Loss Ratio, Max Drawdown & Sharpe.
"""
from __future__ import annotations

import hashlib
import json
import math
import statistics

from .fusion_engine import (
    _simulate_kit_paths,
    compute_causal_news_series,
    compute_late_fusion_score,
)
from .ml_models import extract_cross_modal_features, train_and_predict_multimodal_suite
from .swarm_agents import _build_blackboard, _compute_stat_desk, _run_rule_agents


def run_multimodal_backtest(
    code: str,
    name: str,
    bars: list[dict],
    raw_news: list[dict],
    hs300_bars: list[dict] | None,
    params: dict,
    is_mock: bool = False,
) -> dict:
    """Execute true Walk-Forward out-of-sample backtest using Step 4's unified fusion & ML engine."""
    if len(bars) < 25:
        raise ValueError("历史行情数据不足 25 个交易日，无法完成有效回测。")

    # 1. Parse and sanitize user parameters
    capital = max(10000.0, float(params.get("capital", 500000)))
    position_ratio = max(0.1, min(1.0, float(params.get("position", 0.8))))
    position_mode = str(params.get("position_mode") or "fixed").strip().lower()
    if position_mode not in ("fixed", "vol_target"):
        position_mode = "fixed"
    stop_loss = max(0.01, min(0.5, float(params.get("stop_loss", 0.08))))
    take_profit = max(0.02, min(2.0, float(params.get("take_profit", 0.18))))
    buy_csi_th = max(35.0, min(85.0, float(params.get("buy_csi_threshold", 55.0))))
    sell_csi_th = max(15.0, min(65.0, float(params.get("sell_csi_threshold", 45.0))))
    if sell_csi_th >= buy_csi_th:
        sell_csi_th = max(15.0, buy_csi_th - 5.0)
    fee_bps = max(0.0, min(100.0, float(params.get("fee_bps", 3.0))))
    slippage_bps = max(0.0, min(100.0, float(params.get("slippage_bps", 5.0))))
    fee_rate = fee_bps / 10000.0
    slip_rate = slippage_bps / 10000.0

    # 2. Strictly validate & resolve user-selected evaluation window (NEVER silently shift dates!)
    req_start = str(params.get("start") or "").strip()
    req_end = str(params.get("end") or "").strip()

    if req_start and req_end and req_start > req_end:
        raise ValueError(f"开始日期（{req_start}）不能晚于结束日期（{req_end}），请修正回测区间。")

    all_dates = [b["date"] for b in bars]
    if not req_start:
        start_idx = max(25, len(bars) - 120)
    else:
        matched_start = next((i for i, d in enumerate(all_dates) if d >= req_start), None)
        if matched_start is None:
            raise ValueError(f"开始日期（{req_start}）晚于最新可用行情日期（{all_dates[-1]}），无交易日可回测。")
        start_idx = matched_start

    if not req_end:
        end_idx = len(bars) - 1
    else:
        matched_end = next((i for i in range(len(all_dates) - 1, -1, -1) if all_dates[i] <= req_end), None)
        if matched_end is None:
            raise ValueError(f"结束日期（{req_end}）早于最早可用行情日期（{all_dates[0]}），无交易日可回测。")
        end_idx = matched_end

    if end_idx < start_idx or (end_idx - start_idx + 1) < 2:
        raise ValueError("所选回测区间内有效交易日不足 2 天，请适当放宽起止日期。")

    # 3. Strictly causal real news alignment across bars[0..end_idx]
    bars_slice = bars[: end_idx + 1]
    news_series = compute_causal_news_series(bars_slice, raw_news, decay_lambda=0.012, lookback_days=14)

    # 4. Align real CSI 300 benchmark strictly by exact trading dates:
    #    - Missing days stay None (line breaks cleanly; NEVER flat-line or fabricate!)
    #    - Reporting period return & excess requires valid start + valid end + >=80% coverage!
    hs300_map = {b["date"]: b["close"] for b in (hs300_bars or [])}
    eval_bars = bars[start_idx : end_idx + 1]
    hs300_base = hs300_map.get(eval_bars[0]["date"])
    matched_hs_days = sum(1 for b in eval_bars if b["date"] in hs300_map)
    has_real_hs300 = (
        (hs300_base is not None)
        and (eval_bars[-1]["date"] in hs300_map)
        and (matched_hs_days / max(1, len(eval_bars)) >= 0.8)
    )

    # 5. Walk-Forward Out-of-Sample Daily Prediction using Real LightGBM + Ridge + Logistic + Gated MLP
    daily_signals: dict[int, dict] = {}
    cached_ml_suite: dict | None = None
    retrain_interval = 20
    walkforward_retrains = 0
    news_coverage_days = 0

    # Walk-Forward Online Credibility Feedback + Error-Driven Hard-Example Reweighting (Step 5 Slide 19):
    # Strictly evaluates realized 5-day outcomes from past dates (t - 5) only!
    w_ml_cred = 0.45
    w_swarm_cred = 0.30
    w_csi_cred = 0.25
    cred_updates = 0
    last_ml_oos_metrics: dict = {}
    hard_example_indices: set[int] = set()
    realized_prob_residuals: list[float] = []
    # Track exact Before-Feedback (raw ML) vs After-Feedback (calibrated + reweighted + Swarm) OOS accuracy & Brier
    oos_eval_before: list[tuple[float, int]] = []
    oos_eval_after: list[tuple[float, int]] = []

    for t in range(start_idx, end_idx + 1):
        bar = bars[t]
        u_t = news_series[t]
        if u_t["news_count"] > 0:
            news_coverage_days += 1

        # Online credibility & hard-example feedback update using strictly realized past horizon (t - 5 -> t)
        if t - 5 >= start_idx and (t - 5) in daily_signals:
            past_sig = daily_signals[t - 5]
            actual_up = 1 if float(bar["close"]) > float(bars[t - 5]["close"]) else 0
            if past_sig["ml_trained"] and past_sig["ml_prob_pct"] is not None:
                p_raw = past_sig["raw_ml_prob_pct"] / 100.0
                p_fb = past_sig["combined_prob_pct"] / 100.0
                oos_eval_before.append((p_raw, actual_up))
                oos_eval_after.append((p_fb, actual_up))

                ml_hit = (past_sig["ml_prob_pct"] >= 50.0) == bool(actual_up)
                sw_hit = (past_sig["swarm_prob_pct"] >= 50.0) == bool(actual_up)
                csi_hit = (past_sig["p_fusion_pct"] >= 50.0) == bool(actual_up)
                if not ml_hit:
                    # Feed back mispredicted bar index as hard example for next LightGBM/Ridge retrain!
                    hard_example_indices.add(t - 5)
                # Online residual bias (actual - predicted), smoothed over last 20 realized horizons
                realized_prob_residuals.append(actual_up - p_raw)
                if len(realized_prob_residuals) > 20:
                    realized_prob_residuals.pop(0)

                w_ml_cred = max(0.20, min(0.65, w_ml_cred + (0.02 if ml_hit else -0.015)))
                w_swarm_cred = max(0.15, min(0.50, w_swarm_cred + (0.02 if sw_hit else -0.015)))
                w_csi_cred = max(0.15, min(0.50, w_csi_cred + (0.015 if csi_hit else -0.01)))
                w_tot = w_ml_cred + w_swarm_cred + w_csi_cred
                w_ml_cred, w_swarm_cred, w_csi_cred = w_ml_cred / w_tot, w_swarm_cred / w_tot, w_csi_cred / w_tot
                cred_updates += 1

        # Exact Step 4 16-path distribution & late fusion CSI (using ONLY bars[0..t])
        anchor_str = f"{bar['date']} 15:00"
        mp = _simulate_kit_paths(code, bars[: t + 1], anchor_str, n_paths=16, horizon=10)
        fs = compute_late_fusion_score(mp["stats"], u_t, horizon=10)

        # Causal online residual probability bias correction (damped by 0.35 to prevent overshoot)
        bias_corr = (
            max(-0.12, min(0.12, 0.35 * (sum(realized_prob_residuals) / len(realized_prob_residuals))))
            if len(realized_prob_residuals) >= 5
            else 0.0
        )

        # True Walk-Forward ML Suite retrain every 20 trading days using backtest hard-example weights!
        should_retrain = (cached_ml_suite is None) or ((t - start_idx) % retrain_interval == 0) or (t == end_idx)
        ml_pred_raw, cached_ml_suite = train_and_predict_multimodal_suite(
            bars_slice,
            news_series,
            target_idx=t,
            horizon=5,
            cached_suite=None if should_retrain else cached_ml_suite,
            run_ablation=(t == end_idx),
            hard_example_indices=hard_example_indices if hard_example_indices else None,
            prob_bias_correction=0.0,
        )
        ml_pred = dict(ml_pred_raw)
        raw_ml_prob_pct = ml_pred_raw.get("pred_up_prob_pct")
        if raw_ml_prob_pct is not None and bias_corr != 0.0:
            ml_pred["pred_up_prob_pct"] = round(max(5.0, min(95.0, raw_ml_prob_pct + bias_corr * 100.0)), 1)
        if should_retrain and cached_ml_suite.get("ready"):
            walkforward_retrains += 1
            last_ml_oos_metrics = ml_pred.get("metrics") or {}

        # Daily Swarm Agent Voting fed directly into prediction & risk-budgeting!
        x_t = extract_cross_modal_features(bars_slice, news_series, t)
        kit_st_t = {
            "mu_ret": mp["stats"]["mu_ret"],
            "sigma_vol": mp["stats"]["sigma_vol"],
            "P_up_kit": mp["stats"]["p_up_kit"],
            "q05": mp["stats"]["q05_price"],
            "q25": mp["stats"]["q25_price"],
            "q75": mp["stats"]["q75_price"],
            "q95": mp["stats"]["q95_price"],
            "c_anchor": mp["anchor_price"],
        }
        bb_t = _build_blackboard(code, name, anchor_str, x_t, kit_st_t, u_t, ml_pred, [])
        sw_votes_t = _run_rule_agents(bb_t)
        sw_stat_t = _compute_stat_desk(sw_votes_t, None, float(mp["stats"]["sigma_vol"]), t + 100)
        swarm_prob_pct = round(max(5.0, min(95.0, 50.0 + float(sw_stat_t["mu_swarm"]) * 45.0)), 1)
        swarm_polar_t = float(sw_stat_t["polarization"])

        ml_trained = bool(ml_pred.get("model_trained")) and (ml_pred.get("pred_up_prob_pct") is not None)
        combined_prob = (
            round(
                w_ml_cred * ml_pred["pred_up_prob_pct"]
                + w_swarm_cred * swarm_prob_pct
                + w_csi_cred * fs["P_fusion_pct"],
                1,
            )
            if ml_trained
            else round(0.55 * fs["P_fusion_pct"] + 0.45 * swarm_prob_pct, 1)
        )
        c = float(bar["close"])
        ma5 = float(bar.get("ma5") or c)
        ma20 = float(bar.get("ma20") or c)
        macd = float(bar.get("macd_hist") or 0.0)
        rsi = float(bar.get("rsi") if bar.get("rsi") is not None else 50.0)

        sigma_vol = float(mp["stats"]["sigma_vol"])
        eff_pos_ratio = (
            round(min(position_ratio, max(0.25, position_ratio * (0.020 / max(0.012, sigma_vol)))), 2)
            if position_mode == "vol_target"
            else position_ratio
        )

        daily_signals[t] = {
            "csi": fs["CSI"],
            "p_fusion_pct": fs["P_fusion_pct"],
            "z_in": fs["Z_in"],
            "z_ext": fs["Z_ext"],
            "vol_gate": fs["vol_gate"],
            "sigma_vol": round(sigma_vol, 4),
            "eff_pos_ratio": eff_pos_ratio,
            "ml_trained": ml_trained,
            "raw_ml_prob_pct": raw_ml_prob_pct if ml_trained else None,
            "ml_prob_pct": ml_pred["pred_up_prob_pct"] if ml_trained else None,
            "ml_ret_pct": ml_pred["pred_return_pct"] if ml_trained else None,
            "swarm_prob_pct": swarm_prob_pct,
            "swarm_mu": float(sw_stat_t["mu_swarm"]),
            "swarm_polar": swarm_polar_t,
            "signal_source": "LightGBM+Swarm+CSI闭环" if ml_trained else "Swarm+CSI规则信号",
            "combined_prob_pct": combined_prob,
            "w_ml_cred": round(w_ml_cred, 3),
            "w_swarm_cred": round(w_swarm_cred, 3),
            "s_ext": u_t["S_ext"],
            "news_count": u_t["news_count"],
            "news_status": u_t["news_status"],
            "ma5": round(ma5, 2),
            "ma20": round(ma20, 2),
            "macd": round(macd, 3),
            "rsi": round(rsi, 1),
        }

    # 6. Causal Event-Driven Simulation Loop (Signal on day t close -> Fill at open[t+1])
    #    Includes A-share T+1, 10%/20% Price-Limit Tradability Check, Transfer Fee (0.1bp),
    #    Trailing Stop-Profit, and Walk-Forward Reflection Memory!
    is_20_board = code.startswith(("300", "301", "688", "689"))
    limit_pct = 0.195 if is_20_board else 0.097
    transfer_rate = 0.00001  # 0.1 bp per side (Step 5 Slide 17)

    cash = capital
    shares = 0
    entry_price = 0.0
    entry_fee = 0.0
    entry_date = ""
    peak_since_entry = 0.0
    pending_order: dict | None = None

    trades: list[dict] = []
    equity_curve: list[dict] = []
    reflection_cards: list[dict] = []
    peak_equity = capital
    max_dd = 0.0
    total_fees = 0.0
    commission_total = 0.0
    stamp_duty_total = 0.0
    transfer_fee_total = 0.0
    limit_blocked_orders = 0
    swarm_polar_vetoes = 0
    reflection_cooldown_days = 0
    bh_base = bars[start_idx]["close"]

    for t in range(start_idx, end_idx + 1):
        bar = bars[t]
        prev_close_t = float(bars[t - 1]["close"]) if t >= 1 else float(bar["open"])
        sig = daily_signals[t]
        executed_today: str | None = None
        exec_reason = ""

        # Step A: Execute previous day's scheduled order strictly at TODAY'S OPEN with Price-Limit check
        if pending_order is not None:
            assert bar["date"] > pending_order["signal_date"], "Causal violation: fill date must be > signal date!"
            op = float(bar["open"])
            open_ret = (op / max(0.01, prev_close_t)) - 1.0
            if pending_order["action"] == "BUY" and shares == 0:
                if open_ret >= limit_pct:
                    # Limit-up open: cannot buy (Step 5 Slide 17)
                    limit_blocked_orders += 1
                    exec_reason = f"次日一字涨停（开盘 {open_ret*100:+.2f}%），触发涨跌停约束跳过买入"
                else:
                    fill_price = round(op * (1.0 + slip_rate), 2)
                    ord_pos = float(pending_order.get("pos_ratio", position_ratio))
                    budget = cash * ord_pos
                    lots = int(budget // (fill_price * 100.0 * (1.0 + fee_rate + transfer_rate)))
                    qty = lots * 100
                    if qty >= 100:
                        gross = qty * fill_price
                        comm = round(gross * fee_rate, 2)
                        xfer = round(gross * transfer_rate, 2)
                        fee = round(comm + xfer, 2)
                        cash -= gross + fee
                        total_fees += fee
                        commission_total += comm
                        transfer_fee_total += xfer
                        shares = qty
                        entry_price = fill_price
                        peak_since_entry = fill_price
                        entry_fee = fee
                        entry_date = bar["date"]
                        executed_today = "买入"
                        exec_reason = pending_order["reason"]
                        trades.append({
                            "action": "BUY",
                            "action_label": "买入",
                            "signal_date": pending_order["signal_date"],
                            "date": bar["date"],
                            "price": round(fill_price, 2),
                            "quantity": qty,
                            "fee": fee,
                            "pnl": None,
                            "pnl_pct": None,
                            "csi": pending_order["csi"],
                            "s_ext": pending_order["s_ext"],
                            "ml_prob_pct": pending_order["ml_prob_pct"],
                            "news_status": pending_order["news_status"],
                            "reason": pending_order["reason"],
                        })
                pending_order = None
            elif pending_order["action"] == "SELL" and shares > 0 and bar["date"] > entry_date:
                if open_ret <= -limit_pct:
                    # Limit-down open: cannot sell, defer order to next bar (Step 5 Slide 17)
                    limit_blocked_orders += 1
                    exec_reason = f"次日一字跌停（开盘 {open_ret*100:+.2f}%），顺延至下一交易日卖出"
                else:
                    fill_price = round(op * (1.0 - slip_rate), 2)
                    gross = shares * fill_price
                    comm = round(gross * fee_rate, 2)
                    stamp = round(gross * 0.0005, 2)
                    xfer = round(gross * transfer_rate, 2)
                    fee = round(comm + stamp + xfer, 2)
                    round_trip_fee = round(entry_fee + fee, 2)
                    pnl = round((fill_price - entry_price) * shares - round_trip_fee, 2)
                    cost_basis = entry_price * shares + entry_fee
                    pnl_pct = round((pnl / max(0.01, cost_basis)) * 100, 2)
                    cash += gross - fee
                    total_fees += fee
                    commission_total += comm
                    stamp_duty_total += stamp
                    transfer_fee_total += xfer
                    qty_sold = shares
                    buy_fee_paid = entry_fee
                    shares = 0
                    entry_price = 0.0
                    peak_since_entry = 0.0
                    entry_fee = 0.0
                    entry_date = ""
                    executed_today = "卖出"
                    exec_reason = pending_order["reason"]
                    trades.append({
                        "action": "SELL",
                        "action_label": "卖出",
                        "signal_date": pending_order["signal_date"],
                        "date": bar["date"],
                        "price": round(fill_price, 2),
                        "quantity": qty_sold,
                        "fee": fee,
                        "buy_fee": buy_fee_paid,
                        "round_trip_fee": round_trip_fee,
                        "pnl": pnl,
                        "pnl_pct": pnl_pct,
                        "csi": pending_order["csi"],
                        "s_ext": pending_order["s_ext"],
                        "ml_prob_pct": pending_order["ml_prob_pct"],
                        "news_status": pending_order["news_status"],
                        "reason": pending_order["reason"],
                    })
                    # Feedback Loop 2: Write reflection card to deep RAG memory on realized stop-loss
                    # and activate 3-day risk-tightening cooldown (Step 5 Slide 19)
                    if pnl < 0:
                        reflection_cooldown_days = 3
                        reflection_cards.append({
                            "doc_id": f"REFLECT_{bar['date'].replace('-', '')}",
                            "pub_time": f"{bar['date']} 15:00",
                            "title": f"{bar['date']} 止损复盘反思（亏损 {pnl_pct:.2f}%）",
                            "content": f"历史交割亏损 ¥{abs(pnl):,.0f}（{pnl_pct:.2f}%），原因：{pending_order['reason']}；后续3日自动提高共识门槛并收紧仓位。",
                            "importance": 0.90,
                        })
                    pending_order = None
            else:
                pending_order = None

        # Update peak price while holding for trailing stop-profit
        if shares > 0:
            peak_since_entry = max(peak_since_entry, float(bar["high"]), float(bar["close"]))

        # Step B: Mark-to-market equity at close of day t (exact CNY & NAV)
        equity_val = cash + shares * float(bar["close"])
        if equity_val > peak_equity:
            peak_equity = equity_val
        dd_pct = round((equity_val / peak_equity - 1.0) * 100, 2)
        if dd_pct < max_dd:
            max_dd = dd_pct

        bh_nav = round(float(bar["close"]) / max(0.01, bh_base), 4)
        hs_c = hs300_map.get(bar["date"])
        if has_real_hs300 and hs300_base is not None and hs_c is not None:
            hs_nav: float | None = round(hs_c / max(0.01, hs300_base), 4)
        else:
            hs_nav = None

        strat_nav = round(equity_val / capital, 4)
        pos_pct = round((shares * float(bar["close"]) / max(1.0, equity_val)) * 100, 1)

        # Step C: Optimized Predictive + Trend-Following Decision at close of day t (Zero Leakage!)
        csi = sig["csi"]
        s_ext = sig["s_ext"]
        ml_trained_t = sig["ml_trained"]
        ml_prob = sig["ml_prob_pct"]
        comb_prob = sig["combined_prob_pct"]
        sig_src = sig["signal_source"]
        ml_note = f"样本外 LightGBM 融合概率 {ml_prob:.1f}%（综合 {comb_prob:.1f}%）" if (ml_trained_t and ml_prob is not None) else "规则信号（ML未训练）"
        news_cnt = sig["news_count"]
        news_tag = (
            f"对齐 {news_cnt} 条市场新闻（舆情 {s_ext:+.2f}）"
            if news_cnt > 0
            else "该日无历史新闻（纯技术面决策）"
        )
        ma_bull = sig["ma5"] >= sig["ma20"]
        macd_bull = sig["macd"] >= 0
        above_ma20 = float(bar["close"]) >= sig["ma20"] * 0.995
        strong_downtrend = (float(bar["close"]) < sig["ma20"] * 0.975) and (not ma_bull)

        day_decision = "观望"
        day_reason = ""

        if shares == 0:
            # Apply Swarm Polarization Veto + RAG Reflection Cooldown Feedback + Regime Trend Filter
            polar_vetoed = (sig["swarm_polar"] > 0.72 and sig["sigma_vol"] > 0.028)
            entry_bar_boost = 4.0 if reflection_cooldown_days > 0 else 0.0
            trend_ok = above_ma20 or (ma_bull and macd_bull)
            ml_bull_entry = (ml_trained_t and comb_prob >= (52.5 + entry_bar_boost) and trend_ok)
            csi_bull_entry = (csi >= (buy_csi_th + entry_bar_boost) and comb_prob >= (50.0 + entry_bar_boost) and trend_ok)
            if polar_vetoed and (ml_bull_entry or csi_bull_entry):
                swarm_polar_vetoes += 1
                day_decision = "观望"
                day_reason = f"Swarm 高极化({sig['swarm_polar']:.2f})叠加高波动({sig['sigma_vol']*100:.2f}%)触发合规一票否决，跳过追买"
            elif (ml_bull_entry or csi_bull_entry) and (not strong_downtrend):
                base_pos = sig["eff_pos_ratio"]
                # Confidence-scaled sizing: full conviction in strong multimodal + trend resonance
                if comb_prob >= 56.0 and ma_bull and above_ma20:
                    eff_pos = round(min(0.96, max(base_pos, position_ratio * 1.15)), 2)
                elif comb_prob < 53.5:
                    eff_pos = round(max(0.30, base_pos * 0.75), 2)
                else:
                    eff_pos = base_pos
                if reflection_cooldown_days > 0:
                    eff_pos = round(max(0.25, eff_pos * 0.75), 2)
                pos_note = (
                    f"置信度动态仓位 {int(eff_pos * 100)}%（σ={sig['sigma_vol']*100:.2f}%）"
                )
                day_decision = "买入"
                day_reason = (
                    f"闭环融合（ML+Swarm μ={sig['swarm_mu']:+.2f}+CSI={csi}）校准概率 {comb_prob:.1f}%，站稳趋势线；"
                    f"{news_tag}，触发次日开盘建仓（{pos_note}）"
                )
                if t < end_idx:
                    pending_order = {
                        "action": "BUY",
                        "signal_date": bar["date"],
                        "csi": csi,
                        "s_ext": s_ext,
                        "ml_prob_pct": ml_prob,
                        "signal_source": sig_src,
                        "news_status": sig["news_status"],
                        "pos_ratio": eff_pos,
                        "reason": day_reason,
                    }
            else:
                day_decision = "观望"
                day_reason = (
                    f"闭环 CSI={csi}、Swarm μ={sig['swarm_mu']:+.2f}、{ml_note}，{news_tag}，空仓观望"
                )
        if reflection_cooldown_days > 0:
            reflection_cooldown_days -= 1
        if shares > 0:
            unrealized = float(bar["close"]) / max(0.01, entry_price) - 1.0
            trail_dd = (float(bar["close"]) / max(0.01, peak_since_entry)) - 1.0
            # Let winners run in intact uptrends; lock profit on trend break + trailing drawdown
            trailing_triggered = (unrealized >= take_profit * 0.65 and trail_dd <= -0.065 and (not ma_bull) and (not above_ma20))
            trend_break_stop = (strong_downtrend and comb_prob < 49.0 and unrealized < 0.03)
            if unrealized <= -stop_loss:
                day_decision = "卖出"
                day_reason = f"持仓浮亏 {unrealized * 100:.2f}% 触及止损线（-{stop_loss * 100:.0f}%），触发风控次日开盘平仓"
                if t < end_idx and pending_order is None:
                    pending_order = {
                        "action": "SELL",
                        "signal_date": bar["date"],
                        "csi": csi,
                        "s_ext": s_ext,
                        "ml_prob_pct": ml_prob,
                        "signal_source": sig_src,
                        "news_status": sig["news_status"],
                        "reason": day_reason,
                    }
            elif trend_break_stop:
                day_decision = "卖出"
                day_reason = f"有效跌破20日趋势线且校准概率回落至 {comb_prob:.1f}%，触发趋势破位避险次日开盘离场"
                if t < end_idx and pending_order is None:
                    pending_order = {
                        "action": "SELL",
                        "signal_date": bar["date"],
                        "csi": csi,
                        "s_ext": s_ext,
                        "ml_prob_pct": ml_prob,
                        "signal_source": sig_src,
                        "news_status": sig["news_status"],
                        "reason": day_reason,
                    }
            elif trailing_triggered:
                day_decision = "卖出"
                day_reason = f"持仓浮盈 +{unrealized * 100:.2f}% 且跌破均线回撤 {trail_dd*100:.1f}%，触发移动止盈次日开盘锁定收益"
                if t < end_idx and pending_order is None:
                    pending_order = {
                        "action": "SELL",
                        "signal_date": bar["date"],
                        "csi": csi,
                        "s_ext": s_ext,
                        "ml_prob_pct": ml_prob,
                        "signal_source": sig_src,
                        "news_status": sig["news_status"],
                        "reason": day_reason,
                    }
            elif csi <= sell_csi_th and (not ma_bull) and (not above_ma20) and comb_prob <= 46.0:
                day_decision = "卖出"
                day_reason = (
                    f"同源融合 CSI={csi} ≤ 卖出阈值 {sell_csi_th:.0f} 且均线转弱，{ml_note}；"
                    f"{news_tag}，触发次日开盘减仓离场"
                )
                if t < end_idx and pending_order is None:
                    pending_order = {
                        "action": "SELL",
                        "signal_date": bar["date"],
                        "csi": csi,
                        "s_ext": s_ext,
                        "ml_prob_pct": ml_prob,
                        "signal_source": sig_src,
                        "news_status": sig["news_status"],
                        "reason": day_reason,
                    }
            else:
                day_decision = "观望"
                day_reason = (
                    f"持仓浮盈 {unrealized * 100:+.2f}%（高点回撤 {trail_dd*100:.1f}%），同源 CSI={csi}、{ml_note}，趋势未破继续持有"
                )

        equity_curve.append({
            "date": bar["date"],
            "close": round(float(bar["close"]), 2),
            "strategy": strat_nav,
            "buy_hold": bh_nav,
            "hs300": hs_nav,
            "strategy_equity": round(equity_val, 2),
            "buy_hold_equity": round(capital * bh_nav, 2),
            "hs300_equity": round(capital * hs_nav, 2) if hs_nav is not None else None,
            "strategy_ret_pct": round((strat_nav - 1.0) * 100, 2),
            "buy_hold_ret_pct": round((bh_nav - 1.0) * 100, 2),
            "hs300_ret_pct": round((hs_nav - 1.0) * 100, 2) if hs_nav is not None else None,
            "drawdown_pct": dd_pct,
            "csi": csi,
            "s_ext": s_ext,
            "ml_prob_pct": ml_prob,
            "combined_prob_pct": comb_prob,
            "news_count": news_cnt,
            "news_status": sig["news_status"],
            "position_pct": pos_pct,
            "signal": day_decision,
            "signal_en": "BUY" if day_decision == "买入" else "SELL" if day_decision == "卖出" else "HOLD",
            "executed": executed_today,
            "reason": exec_reason or day_reason,
        })

    # 7. Hard Causal & A-Share Invariants
    for tr in trades:
        assert tr["date"] > tr["signal_date"], "Causal trade timestamp violation!"
        assert tr["quantity"] % 100 == 0, "A-share lot size violation!"

    # 8. Performance Metrics (including Net Profit ¥ and Profit/Loss Ratio!)
    final_pt = equity_curve[-1]
    total_ret_pct = final_pt["strategy_ret_pct"]
    bh_ret_pct = final_pt["buy_hold_ret_pct"]
    hs300_ret_pct = final_pt["hs300_ret_pct"]
    excess_vs_hs300 = round(total_ret_pct - hs300_ret_pct, 2) if hs300_ret_pct is not None else None
    final_equity = final_pt["strategy_equity"]
    net_profit = round(final_equity - capital, 2)
    n_days = max(1, len(equity_curve))
    ann_ret_pct = round(((final_pt["strategy"] ** (252.0 / n_days)) - 1.0) * 100, 2)

    daily_rets = [
        equity_curve[i]["strategy"] / max(1e-6, equity_curve[i - 1]["strategy"]) - 1.0
        for i in range(1, len(equity_curve))
    ]
    if len(daily_rets) > 2 and statistics.stdev(daily_rets) > 1e-8:
        sharpe = round((statistics.mean(daily_rets) / statistics.stdev(daily_rets)) * math.sqrt(252.0), 2)
    else:
        sharpe = 0.0

    closed_sells = [t for t in trades if t["action"] == "SELL" and t["pnl"] is not None]
    wins = [t for t in closed_sells if (t["pnl"] or 0) > 0]
    losses = [t for t in closed_sells if (t["pnl"] or 0) <= 0]
    win_rate = round(len(wins) / len(closed_sells) * 100, 1) if closed_sells else None
    avg_win = statistics.mean(t["pnl"] for t in wins) if wins else 0.0
    avg_loss = abs(statistics.mean(t["pnl"] for t in losses)) if losses else 0.0
    pl_ratio = round(avg_win / avg_loss, 2) if avg_loss > 0 else None

    last_sig = daily_signals[end_idx]
    latest_action = final_pt["signal"]
    latest_signal = {
        "action": latest_action,
        "date": final_pt["date"],
        "price": final_pt["close"],
        "csi": last_sig["csi"],
        "s_ext": last_sig["s_ext"],
        "ml_prob_pct": last_sig["ml_prob_pct"],
        "combined_prob_pct": last_sig["combined_prob_pct"],
        "sentiment_source": last_sig["news_status"],
        "ma5": last_sig["ma5"],
        "ma20": last_sig["ma20"],
        "rsi": last_sig["rsi"],
        "macd": last_sig["macd"],
        "position_advice": f"建议仓位 {int(position_ratio * 100)}%" if latest_action == "买入" else ("建议减仓/离场" if latest_action == "卖出" else f"当前仓位 {final_pt['position_pct']:.0f}%，继续观察"),
        "reason": final_pt["reason"],
    }

    # 9. Tiered Risk Alerts (分级风险提示: 高风险 / 中风险 / 低风险 / 合规说明 — clean user-facing copy)
    risk_alerts: list[dict] = []
    if abs(max_dd) >= 12.0:
        risk_alerts.append({
            "level": "high",
            "level_label": "高风险",
            "title": "回撤风险偏高",
            "detail": f"回测区间最大回撤达 {max_dd:.2f}%，波动敞口较大，建议收紧止损线或切换为「波动率动态仓位」以控制下行风险。",
        })
    elif abs(max_dd) >= 6.0:
        risk_alerts.append({
            "level": "medium",
            "level_label": "中风险",
            "title": "中等回撤波动",
            "detail": f"回测区间最大回撤为 {max_dd:.2f}%，整体可控，但在极端跳空行情下仍可能出现滑点扩大或击穿止损位。",
        })
    else:
        risk_alerts.append({
            "level": "low",
            "level_label": "低风险",
            "title": "回撤控制稳健",
            "detail": f"回测区间最大回撤为 {max_dd:.2f}%，仓位管理与止损机制有效限制了账户净值的下行波动。",
        })

    cov_pct = round(news_coverage_days / n_days * 100, 1)
    risk_alerts.append({
        "level": "medium" if cov_pct < 30.0 else "low",
        "level_label": "中风险" if cov_pct < 30.0 else "低风险",
        "title": f"历史舆情覆盖提示（{news_coverage_days}/{n_days} 日，{cov_pct}%）",
        "detail": (
            f"回测区间内有 {news_coverage_days} 个交易日匹配到公开市场舆情，其余 {n_days - news_coverage_days} 个交易日仅依据量价技术面运行；"
            "历史舆情较稀疏的时段，情绪因子的辅助作用会相应减弱。"
        ),
    })

    if len(closed_sells) < 3:
        risk_alerts.append({
            "level": "medium",
            "level_label": "中风险",
            "title": "交易样本偏少（防范过拟合）",
            "detail": f"当前区间仅完成 {len(closed_sells)} 笔闭环交易，统计显著性有限，建议拉长回测周期或在多只股票上交叉验证。",
        })

    risk_alerts.append({
        "level": "info",
        "level_label": "合规说明",
        "title": "交易成本核算与免责声明",
        "detail": (
            f"本次回测已扣除双边佣金 ¥{commission_total:,.2f}（万分之 {fee_bps:g}）、卖出印花税 ¥{stamp_duty_total:,.2f}（万分之 5）"
            f"及滑点冲击（万分之 {slippage_bps:g}），合计摩擦成本 ¥{total_fees:,.2f}。"
            "历史回测结果不代表未来收益，仅供教学与研究参考，不构成任何投资建议。"
        ),
    })

    repro_payload = {
        "code": code,
        "start": bars[start_idx]["date"],
        "end": bars[end_idx]["date"],
        "capital": capital,
        "position": position_ratio,
        "position_mode": position_mode,
        "stop_loss": stop_loss,
        "take_profit": take_profit,
        "buy_csi": buy_csi_th,
        "sell_csi": sell_csi_th,
        "fee_bps": fee_bps,
        "slippage_bps": slippage_bps,
        "final_equity": final_equity,
        "orders": len(trades),
    }
    repro_hash = hashlib.sha256(json.dumps(repro_payload, sort_keys=True).encode("utf-8")).hexdigest()[:10]
    train_warmup_start = bars[0]["date"]
    train_warmup_end = bars[max(0, start_idx - 1)]["date"]

    return {
        "code": code,
        "name": name,
        "is_mock": is_mock,
        "has_real_hs300": has_real_hs300,
        "causal_verified": True,
        "repro_hash": repro_hash,
        "train_warmup_start": train_warmup_start,
        "train_warmup_end": train_warmup_end,
        "unified_engine": "Step3-5 LightGBM+Ridge+GatedMLP + 16路径CSI + Walk-Forward 反馈闭环（零未来泄露）",
        "start": bars[start_idx]["date"],
        "end": bars[end_idx]["date"],
        "trading_days": n_days,
        "params": {
            "capital": capital,
            "position": position_ratio,
            "position_mode": position_mode,
            "stop_loss": stop_loss,
            "take_profit": take_profit,
            "buy_csi_threshold": buy_csi_th,
            "sell_csi_threshold": sell_csi_th,
            "fee_bps": fee_bps,
            "slippage_bps": slippage_bps,
        },
        "latest_signal": latest_signal,
        "feedback_loop": {
            "credibility_updates": cred_updates,
            "hard_examples_reweighted": len(hard_example_indices),
            "final_ml_weight": round(w_ml_cred, 3),
            "final_swarm_weight": round(w_swarm_cred, 3),
            "final_csi_weight": round(w_csi_cred, 3),
            "swarm_polar_vetoes": swarm_polar_vetoes,
            "reflection_cards_written": len(reflection_cards),
            "reflection_cards": reflection_cards[-5:],
            "ml_oos_metrics": last_ml_oos_metrics,
            "before_vs_after_oos": {
                "n_eval": len(oos_eval_after),
                "before_brier": round(sum((p - y) ** 2 for p, y in oos_eval_before) / max(1, len(oos_eval_before)), 4) if oos_eval_before else None,
                "after_brier": round(sum((p - y) ** 2 for p, y in oos_eval_after) / max(1, len(oos_eval_after)), 4) if oos_eval_after else None,
                "before_acc_pct": round(sum(1 for p, y in oos_eval_before if (p >= 0.5) == bool(y)) / max(1, len(oos_eval_before)) * 100.0, 1) if oos_eval_before else None,
                "after_acc_pct": round(sum(1 for p, y in oos_eval_after if (p >= 0.5) == bool(y)) / max(1, len(oos_eval_after)) * 100.0, 1) if oos_eval_after else None,
            },
        },
        "metrics": {
            "total_return_pct": total_ret_pct,
            "net_profit": net_profit,
            "final_equity": final_equity,
            "annualized_return_pct": ann_ret_pct,
            "buy_hold_return_pct": bh_ret_pct,
            "hs300_return_pct": hs300_ret_pct,
            "excess_vs_hs300_pct": excess_vs_hs300,
            "excess_vs_buy_hold_pct": round(total_ret_pct - bh_ret_pct, 2),
            "max_drawdown_pct": max_dd,
            "calmar_ratio": round(ann_ret_pct / max(0.5, abs(max_dd)), 2),
            "win_rate_pct": win_rate,
            "profit_loss_ratio": pl_ratio,
            "sharpe_ratio": sharpe,
            "trades": len(closed_sells),
            "total_orders": len(trades),
            "total_fees": round(total_fees, 2),
            "commission_total": round(commission_total, 2),
            "stamp_duty_total": round(stamp_duty_total, 2),
            "transfer_fee_total": round(transfer_fee_total, 2),
            "limit_blocked_orders": limit_blocked_orders,
            "news_coverage_days": news_coverage_days,
            "walkforward_retrains": walkforward_retrains,
        },
        "equity": equity_curve,
        "trades": trades,
        "risk_alerts": risk_alerts,
        "disclaimer": "教学与学术研究用途，历史回测表现不代表未来收益，不构成任何投资建议。",
    }
