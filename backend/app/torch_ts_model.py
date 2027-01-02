"""Lightweight PyTorch Multimodal Temporal Neural Network (GatedTemporalNet).

Architecture (~90K–150K parameters, CPU inference ~2ms):
  1. Market Sequence Encoder: 2-layer GRU(12 -> 64) + 4-head Temporal Self-Attention
     with LayerNorm & residual connection over 20 consecutive trading bars
     (KiT 5D relative log features + momentum/volatility/oscillator features).
  2. External News Encoder: MLP(4 -> 32 -> 64) encoding [S_ext, I_ext, D_ext, S_x_vol].
  3. Cross-Modal Gated Fusion (Step 3 Slide 18 C2):
     gate = sigmoid(W_g([h_market, h_news, news_x]))
     h_fused = (1 - gate) * h_market + gate * h_news
  4. Multi-Task Prediction Heads:
     - 5-day direction logit (BCEWithLogitsLoss)
     - 5-day return regression (HuberLoss)

Loads trained weights from `backend/models/gated_temporal_net.pt` (cached in memory).
Gracefully degrades to `available=False` if torch or checkpoint is absent.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np

from .ml_models import MARKET_IDX, NEWS_IDX, extract_cross_modal_features

try:
    import torch
    import torch.nn as nn
    HAS_TORCH = True
except Exception:
    torch = None  # type: ignore
    nn = None  # type: ignore
    HAS_TORCH = False

SEQ_LEN = 20
MARKET_DIM = len(MARKET_IDX)  # 12
NEWS_DIM = len(NEWS_IDX)      # 4
MODEL_DIR = Path(__file__).resolve().parents[1] / "models"
CKPT_PATH = MODEL_DIR / "gated_temporal_net.pt"
REPORT_PATH = MODEL_DIR / "torch_training_report.json"

_LOADED_CACHE: dict[str, Any] | None = None


if HAS_TORCH:
    class GatedTemporalNet(nn.Module):
        """GRU + Temporal Self-Attention + Cross-Modal Gated Fusion Multi-Task Network."""

        def __init__(self, market_dim: int = MARKET_DIM, news_dim: int = NEWS_DIM, hidden_dim: int = 48):
            super().__init__()
            self.market_in = nn.Sequential(
                nn.Linear(market_dim, hidden_dim),
                nn.LayerNorm(hidden_dim),
                nn.GELU(),
                nn.Dropout(0.25),
            )
            self.gru = nn.GRU(
                input_size=hidden_dim,
                hidden_size=hidden_dim,
                num_layers=2,
                batch_first=True,
                dropout=0.35,
            )
            self.attn = nn.MultiheadAttention(
                embed_dim=hidden_dim,
                num_heads=4,
                dropout=0.30,
                batch_first=True,
            )
            self.attn_norm = nn.LayerNorm(hidden_dim)

            self.news_encoder = nn.Sequential(
                nn.Linear(news_dim, 32),
                nn.LayerNorm(32),
                nn.GELU(),
                nn.Dropout(0.25),
                nn.Linear(32, hidden_dim),
                nn.LayerNorm(hidden_dim),
                nn.GELU(),
            )

            # Adaptive Cross-Modal Gate: weighs news vs market by reliability & regime
            self.gate_net = nn.Sequential(
                nn.Linear(hidden_dim * 2 + news_dim, 32),
                nn.GELU(),
                nn.Dropout(0.20),
                nn.Linear(32, 1),
                nn.Sigmoid(),
            )

            self.dir_head = nn.Sequential(
                nn.Linear(hidden_dim, 32),
                nn.GELU(),
                nn.Dropout(0.35),
                nn.Linear(32, 1),
            )
            self.ret_head = nn.Sequential(
                nn.Linear(hidden_dim, 32),
                nn.GELU(),
                nn.Dropout(0.35),
                nn.Linear(32, 1),
            )

        def forward(self, seq_x: torch.Tensor, news_x: torch.Tensor):
            # seq_x: (B, T, 12), news_x: (B, 4)
            x = self.market_in(seq_x)
            gru_out, _ = self.gru(x)
            attn_out, _ = self.attn(gru_out, gru_out, gru_out, need_weights=False)
            h_seq = self.attn_norm(gru_out + attn_out)
            # Combine last-bar hidden state + mean-pooled temporal context
            h_market = 0.65 * h_seq[:, -1, :] + 0.35 * h_seq.mean(dim=1)

            h_news = self.news_encoder(news_x)
            gate = self.gate_net(torch.cat([h_market, h_news, news_x], dim=-1))  # (B, 1)
            h_fused = (1.0 - gate) * h_market + gate * h_news

            dir_logit = self.dir_head(h_fused).squeeze(-1)
            pred_ret = torch.tanh(self.ret_head(h_fused).squeeze(-1)) * 0.20
            return dir_logit, pred_ret, gate.squeeze(-1)


def count_parameters(model: Any) -> int:
    return int(sum(p.numel() for p in model.parameters() if p.requires_grad))


def build_sequence_sample(
    bars: list[dict],
    news_series: list[dict],
    target_idx: int,
    seq_len: int = SEQ_LEN,
) -> tuple[np.ndarray, np.ndarray] | None:
    """Build strictly causal (seq_x[T, 12], news_x[4]) ending at target_idx."""
    if target_idx < seq_len + 1:
        return None
    seq_rows = []
    for k in range(target_idx - seq_len + 1, target_idx + 1):
        f16 = extract_cross_modal_features(bars, news_series, k)
        seq_rows.append(f16[MARKET_IDX])
    f_last = extract_cross_modal_features(bars, news_series, target_idx)
    return np.vstack(seq_rows).astype(np.float32), f_last[NEWS_IDX].astype(np.float32)


def _load_checkpoint() -> dict[str, Any] | None:
    global _LOADED_CACHE
    if _LOADED_CACHE is not None:
        return _LOADED_CACHE
    if not HAS_TORCH or not CKPT_PATH.is_file():
        return None
    try:
        ckpt = torch.load(str(CKPT_PATH), map_location="cpu", weights_only=False)
        model = GatedTemporalNet(
            market_dim=int(ckpt.get("market_dim", MARKET_DIM)),
            news_dim=int(ckpt.get("news_dim", NEWS_DIM)),
            hidden_dim=int(ckpt.get("hidden_dim", 64)),
        )
        model.load_state_dict(ckpt["state_dict"])
        model.eval()
        report = {}
        if REPORT_PATH.is_file():
            try:
                report = json.loads(REPORT_PATH.read_text(encoding="utf-8"))
            except Exception:
                report = {}
        _LOADED_CACHE = {
            "model": model,
            "mean": np.asarray(ckpt["market_mean"], dtype=np.float32),
            "std": np.asarray(ckpt["market_std"], dtype=np.float32),
            "param_count": int(ckpt.get("param_count", count_parameters(model))),
            "seq_len": int(ckpt.get("seq_len", SEQ_LEN)),
            "report": report,
        }
        return _LOADED_CACHE
    except Exception:
        return None


def reload_torch_checkpoint() -> None:
    global _LOADED_CACHE
    _LOADED_CACHE = None


def predict_with_torch_model(
    bars: list[dict],
    news_series: list[dict],
    target_idx: int,
) -> dict[str, Any]:
    """Run fast (~2ms) CPU inference with the trained PyTorch GatedTemporalNet."""
    loaded = _load_checkpoint()
    if loaded is None:
        return {
            "available": False,
            "model_name": "GatedTemporalNet (PyTorch GRU+Attention 未加载)",
            "param_count": 0,
            "pred_up_prob_pct": None,
            "pred_return_pct": None,
            "pred_target_price": None,
            "gate_news_weight": None,
            "test_metrics": {},
        }

    sample = build_sequence_sample(bars, news_series, target_idx, seq_len=loaded["seq_len"])
    if sample is None:
        return {
            "available": False,
            "model_name": "GatedTemporalNet (历史序列不足20根)",
            "param_count": loaded["param_count"],
            "pred_up_prob_pct": None,
            "pred_return_pct": None,
            "pred_target_price": None,
            "gate_news_weight": None,
            "test_metrics": loaded["report"].get("test_metrics", {}),
        }

    seq_x, news_x = sample
    seq_norm = np.clip((seq_x - loaded["mean"]) / np.maximum(1e-5, loaded["std"]), -5.0, 5.0)
    with torch.no_grad():
        st = torch.from_numpy(seq_norm).unsqueeze(0)
        nt = torch.from_numpy(news_x).unsqueeze(0)
        logit, ret, gate = loaded["model"](st, nt)
        prob = float(torch.sigmoid(logit).item())
        ret_v = float(ret.item())
        gate_v = float(gate.item())

    cur_close = float(bars[target_idx]["close"])
    rep = loaded["report"]
    return {
        "available": True,
        "model_name": "GatedTemporalNet (PyTorch GRU + Temporal Self-Attention + 跨模态门控)",
        "param_count": loaded["param_count"],
        "seq_len": loaded["seq_len"],
        "pred_up_prob_pct": round(prob * 100.0, 1),
        "pred_return_pct": round(ret_v * 100.0, 2),
        "pred_target_price": round(cur_close * (1.0 + ret_v), 2),
        "gate_news_weight": round(gate_v, 3),
        "train_stocks": rep.get("train_stocks_count", 0),
        "total_samples": rep.get("total_samples", 0),
        "best_epoch": rep.get("best_epoch"),
        "test_metrics": rep.get("test_metrics", {}),
        "loss_curve_tail": (rep.get("history") or [])[-5:],
    }
