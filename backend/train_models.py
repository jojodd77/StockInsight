"""Standalone Reproducible Training & Walk-Forward Evaluation Script for StockInsight.

Usage:
    python backend/train_models.py

Trains the Step 3/4/5 Multimodal ML Suite (LightGBM + L2 Ridge + L2 Logistic + Gated MLP)
on live A-share daily history + aligned news across a 6-stock cross-sector pool,
runs strict chronological 3-fold Walk-Forward ablation (Market-only vs News-only vs Fusion),
prints RankIC / ROC-AUC / Brier Score / Feature Importances, and saves artifacts to
`backend/models/training_report.json` and `backend/models/multimodal_suite.joblib`.
"""
from __future__ import annotations

import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import joblib

BACKEND_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BACKEND_DIR))

from app.fusion_engine import compute_causal_news_series  # noqa: E402
from app.live_market import fetch_live_bars  # noqa: E402
from app.ml_models import train_and_predict_multimodal_suite  # noqa: E402
from app.provider import STOCKS  # noqa: E402
from app.research import bars_for, news_for  # noqa: E402
from db import query_intel  # noqa: E402

POOL = ["600519", "300750", "002594", "600036", "601318", "000858"]


def main() -> None:
    out_dir = BACKEND_DIR / "models"
    out_dir.mkdir(parents=True, exist_ok=True)

    report = {
        "generated_at": datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds"),
        "pool": POOL,
        "stocks": [],
    }
    saved_models = {}

    for code in POOL:
        bars = fetch_live_bars(code, limit=260) or bars_for(code)
        intel = query_intel(query=code, limit=300).get("items", []) or news_for(code)
        news_series = compute_causal_news_series(bars, intel, decay_lambda=0.012, lookback_days=14)
        pred, suite = train_and_predict_multimodal_suite(
            bars, news_series, target_idx=len(bars) - 1, horizon=5, run_ablation=True
        )
        sname = STOCKS[code].name if code in STOCKS else code
        m = pred.get("metrics") or {}
        print(
            f"[{code} {sname}] n_train={pred['n_train_samples']} | "
            f"RankIC={m.get('rank_ic')} | AUC={m.get('auc')} | Brier={m.get('brier')} | "
            f"OOS_Acc={m.get('accuracy_pct')}% | 5d_Prob={pred['pred_up_prob_pct']}%"
        )
        report["stocks"].append({
            "code": code,
            "name": sname,
            "n_train_samples": pred["n_train_samples"],
            "models_used": pred["models_used"],
            "metrics": m,
            "ablation": pred.get("ablation"),
            "top_features": pred.get("feature_importances", [])[:5],
        })
        if suite.get("ready"):
            saved_models[code] = suite

    report_path = out_dir / "training_report.json"
    model_path = out_dir / "multimodal_suite.joblib"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    joblib.dump(saved_models, model_path)
    print(f"\nSaved training report -> {report_path}")
    print(f"Saved trained models  -> {model_path} ({model_path.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
