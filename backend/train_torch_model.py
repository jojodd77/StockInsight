"""Train the Lightweight PyTorch Multimodal Temporal Small Model (GatedTemporalNet).

Usage:
    python backend/train_torch_model.py

Fetches real 260-day daily K-lines across 16 cross-sector A-share stocks + aligned news,
builds ~3,400 strictly causal (20-day sequence x 12D market, 4D news) windows,
splits STRICTLY BY CALENDAR DATE (70% Train / 15% Val / 15% Blind OOS Test — zero shuffle!),
trains GatedTemporalNet (GRU + Temporal Self-Attention + Cross-Modal Gated Fusion) for 35 epochs
with early stopping on validation loss, and saves:
  - backend/models/gated_temporal_net.pt
  - backend/models/torch_training_report.json
"""
from __future__ import annotations

import json
import math
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
from scipy.stats import spearmanr
from sklearn.metrics import brier_score_loss, roc_auc_score
from torch.utils.data import DataLoader, TensorDataset

BACKEND_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BACKEND_DIR))

from app.fusion_engine import compute_causal_news_series  # noqa: E402
from app.live_market import fetch_live_bars  # noqa: E402
from app.provider import STOCKS  # noqa: E402
from app.research import bars_for, news_for  # noqa: E402
from app.torch_ts_model import (  # noqa: E402
    CKPT_PATH,
    MARKET_DIM,
    MODEL_DIR,
    NEWS_DIM,
    REPORT_PATH,
    SEQ_LEN,
    GatedTemporalNet,
    build_sequence_sample,
    count_parameters,
)
from db import query_intel  # noqa: E402

TRAIN_POOL = [
    "600519", "000858", "300750", "002594",
    "600036", "601318", "000001", "688981",
    "600030", "600276", "600900", "601899",
    "000333", "002415", "300059", "601012",
]
HORIZON = 5
EPOCHS = 25
BATCH_SIZE = 64
HIDDEN_DIM = 48
SEED = 42


def _set_seed(seed: int) -> None:
    np.random.seed(seed)
    torch.manual_seed(seed)


def _fetch_stock_samples(code: str) -> list[dict]:
    bars = fetch_live_bars(code, limit=450)
    if not bars or len(bars) < SEQ_LEN + HORIZON + 15:
        if code in STOCKS:
            bars = bars_for(code)
        else:
            return []
    intel = query_intel(query=code, limit=300).get("items", [])
    if not intel and code in STOCKS:
        intel = news_for(code)
    news_series = compute_causal_news_series(bars, intel, decay_lambda=0.012, lookback_days=14)

    rows = []
    for i in range(SEQ_LEN + 2, len(bars) - HORIZON):
        c0 = float(bars[i]["close"])
        c1 = float(bars[i + HORIZON]["close"])
        if c0 <= 0:
            continue
        sample = build_sequence_sample(bars, news_series, i, seq_len=SEQ_LEN)
        if sample is None:
            continue
        seq_x, news_x = sample
        ret_h = (c1 / c0) - 1.0
        rows.append({
            "code": code,
            "date": bars[i]["date"],
            "seq_x": seq_x,
            "news_x": news_x,
            "y_ret": float(np.clip(ret_h, -0.20, 0.20)),
            "y_dir": 1.0 if ret_h > 0 else 0.0,
        })
    return rows


def _eval_split(model: nn.Module, loader: DataLoader, bce: nn.Module, huber: nn.Module) -> dict:
    model.eval()
    losses = []
    probs, rets, y_dirs, y_rets = [], [], [], []
    with torch.no_grad():
        for sx, nx, yd, yr in loader:
            logit, pr, _ = model(sx, nx)
            loss = bce(logit, yd) + 4.0 * huber(pr, yr)
            losses.append(float(loss.item()))
            probs.extend(torch.sigmoid(logit).numpy().tolist())
            rets.extend(pr.numpy().tolist())
            y_dirs.extend(yd.numpy().tolist())
            y_rets.extend(yr.numpy().tolist())

    p_arr = np.asarray(probs, dtype=np.float64)
    r_arr = np.asarray(rets, dtype=np.float64)
    yd_arr = np.asarray(y_dirs, dtype=np.int64)
    yr_arr = np.asarray(y_rets, dtype=np.float64)

    ic_v, _ = spearmanr(r_arr, yr_arr)
    rank_ic = 0.0 if (ic_v is None or math.isnan(float(ic_v))) else float(ic_v)
    auc = float(roc_auc_score(yd_arr, p_arr)) if len(np.unique(yd_arr)) >= 2 else 0.5
    brier = float(brier_score_loss(yd_arr, np.clip(p_arr, 0.0, 1.0)))
    acc = float(np.mean((p_arr >= 0.5).astype(int) == yd_arr)) * 100.0
    return {
        "loss": round(float(np.mean(losses)), 4),
        "rank_ic": round(rank_ic, 4),
        "auc": round(auc, 4),
        "brier": round(brier, 4),
        "accuracy_pct": round(acc, 1),
        "n_samples": len(yd_arr),
    }


def main() -> None:
    _set_seed(SEED)
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    print(f"Fetching real 450-day history across {len(TRAIN_POOL)} cross-sector A-share stocks...")

    with ThreadPoolExecutor(max_workers=6) as pool:
        nested = list(pool.map(_fetch_stock_samples, TRAIN_POOL))
    all_rows = [r for sub in nested for r in sub]
    used_codes = sorted({r["code"] for r in all_rows})
    print(f"Collected {len(all_rows)} strictly causal sequence windows from {len(used_codes)} stocks.")

    # STRICT CHRONOLOGICAL SPLIT BY DATE (zero shuffle across time!)
    unique_dates = sorted({r["date"] for r in all_rows})
    d_train_end = unique_dates[int(len(unique_dates) * 0.70)]
    d_val_end = unique_dates[int(len(unique_dates) * 0.85)]

    train_rows = [r for r in all_rows if r["date"] <= d_train_end]
    val_rows = [r for r in all_rows if d_train_end < r["date"] <= d_val_end]
    test_rows = [r for r in all_rows if r["date"] > d_val_end]
    print(
        f"Chronological Split -> Train: {len(train_rows)} (<= {d_train_end}) | "
        f"Val: {len(val_rows)} (<= {d_val_end}) | Blind Test: {len(test_rows)} (> {d_val_end})"
    )

    # Fit normalization statistics ONLY on train_rows (zero leakage!)
    tr_seq_raw = np.stack([r["seq_x"] for r in train_rows], axis=0)  # (N, T, 12)
    market_mean = tr_seq_raw.mean(axis=(0, 1)).astype(np.float32)
    market_std = np.maximum(1e-5, tr_seq_raw.std(axis=(0, 1))).astype(np.float32)

    def _to_loader(rows: list[dict], shuffle: bool) -> DataLoader:
        sx = np.stack([r["seq_x"] for r in rows], axis=0)
        sx = np.clip((sx - market_mean) / market_std, -5.0, 5.0).astype(np.float32)
        nx = np.stack([r["news_x"] for r in rows], axis=0).astype(np.float32)
        yd = np.array([r["y_dir"] for r in rows], dtype=np.float32)
        yr = np.array([r["y_ret"] for r in rows], dtype=np.float32)
        ds = TensorDataset(torch.from_numpy(sx), torch.from_numpy(nx), torch.from_numpy(yd), torch.from_numpy(yr))
        return DataLoader(ds, batch_size=BATCH_SIZE, shuffle=shuffle)

    train_loader = _to_loader(train_rows, shuffle=True)
    val_loader = _to_loader(val_rows, shuffle=False)
    test_loader = _to_loader(test_rows, shuffle=False)

    model = GatedTemporalNet(market_dim=MARKET_DIM, news_dim=NEWS_DIM, hidden_dim=HIDDEN_DIM)
    param_count = count_parameters(model)
    print(f"Model: GatedTemporalNet | Trainable parameters: {param_count:,}")

    bce = nn.BCEWithLogitsLoss()
    huber = nn.HuberLoss(delta=0.05)
    opt = torch.optim.AdamW(model.parameters(), lr=6e-4, weight_decay=5e-2)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=EPOCHS)

    best_val_loss = float("inf")
    best_epoch = 0
    best_state = None
    history = []

    for ep in range(1, EPOCHS + 1):
        model.train()
        tr_losses = []
        for sx, nx, yd, yr in train_loader:
            opt.zero_grad()
            # Mild Gaussian feature noise & label smoothing prevent memorizing overlapping windows
            sx_noisy = sx + 0.05 * torch.randn_like(sx)
            yd_smooth = yd * 0.90 + 0.05
            logit, pr, _ = model(sx_noisy, nx)
            loss = bce(logit, yd_smooth) + 4.0 * huber(pr, yr)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
            tr_losses.append(float(loss.item()))
        sched.step()

        tr_loss = round(float(np.mean(tr_losses)), 4)
        val_m = _eval_split(model, val_loader, bce, huber)
        history.append({
            "epoch": ep,
            "train_loss": tr_loss,
            "val_loss": val_m["loss"],
            "val_auc": val_m["auc"],
            "val_acc_pct": val_m["accuracy_pct"],
        })
        if val_m["loss"] < best_val_loss:
            best_val_loss = val_m["loss"]
            best_epoch = ep
            best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
        if ep in (1, 5, 10, 20, 30, EPOCHS):
            print(f"  Epoch {ep:02d}/{EPOCHS} | train_loss={tr_loss:.4f} | val_loss={val_m['loss']:.4f} | val_auc={val_m['auc']:.4f} | val_acc={val_m['accuracy_pct']}%")

    assert best_state is not None
    model.load_state_dict(best_state)
    val_final = _eval_split(model, val_loader, bce, huber)
    test_final = _eval_split(model, test_loader, bce, huber)
    print(f"\nBest Epoch: {best_epoch} (val_loss={best_val_loss:.4f})")
    print(f"Blind OOS Test Metrics: {test_final}")

    torch.save(
        {
            "state_dict": best_state,
            "market_dim": MARKET_DIM,
            "news_dim": NEWS_DIM,
            "hidden_dim": HIDDEN_DIM,
            "seq_len": SEQ_LEN,
            "param_count": param_count,
            "market_mean": market_mean.tolist(),
            "market_std": market_std.tolist(),
            "best_epoch": best_epoch,
        },
        str(CKPT_PATH),
    )

    report = {
        "generated_at": datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds"),
        "model_name": "GatedTemporalNet (PyTorch 2-Layer GRU + 4-Head Temporal Self-Attention + Cross-Modal Gated Fusion)",
        "param_count": param_count,
        "seq_len": SEQ_LEN,
        "horizon_days": HORIZON,
        "train_stocks_count": len(used_codes),
        "train_stocks": used_codes,
        "total_samples": len(all_rows),
        "split": {
            "train_end_date": d_train_end,
            "val_end_date": d_val_end,
            "train_samples": len(train_rows),
            "val_samples": len(val_rows),
            "test_samples": len(test_rows),
        },
        "best_epoch": best_epoch,
        "val_metrics": val_final,
        "test_metrics": test_final,
        "history": history,
    }
    REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Saved PyTorch checkpoint -> {CKPT_PATH} ({CKPT_PATH.stat().st_size / 1024:.1f} KB)")
    print(f"Saved training report    -> {REPORT_PATH}")


if __name__ == "__main__":
    main()
