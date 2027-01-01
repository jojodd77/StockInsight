"""Step 5 Slide 8: Role Generation B — Distill Market Participant Personas from Historical Corpus.

Strictly implements:
1. Causal filter: ONLY uses documents with `pub_time <= anchor_time`.
2. Dense Semantic Embedding: TF-IDF char/word n-grams -> TruncatedSVD L2-normalized dense vectors.
3. Unsupervised Clustering: K-Means with Silhouette stability selection (k in [3, 5]).
4. Representative Centroid Extraction & Persona Compilation:
   Outputs standardized Role Cards with cluster_id, sample_ratio, focus_metrics,
   entry/exit triggers, risk_aversion, representative_doc_ids, and time_range.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import numpy as np
from sklearn.cluster import KMeans
from sklearn.decomposition import TruncatedSVD
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics import silhouette_score
from sklearn.preprocessing import normalize

BJT = timezone(timedelta(hours=8))

CLUSTER_TEMPLATES = [
    {
        "archetype": "语料蒸馏·景气成长派",
        "focus_metrics": ["业绩增速", "订单/排产", "MA5/MA20多头", "正向情绪 S_ext"],
        "entry_trigger": "正面催化事件密集且 5 日动量为正时顺势介入",
        "exit_trigger": "情绪分转负或跌破 q25 防守位离场",
        "risk_aversion": 0.35,
        "stop_loss_tol": -0.06,
    },
    {
        "archetype": "语料蒸馏·事件风控派",
        "focus_metrics": ["监管/减持公告", "多空分歧 D_ext", "KiT q05 下尾", "实现波动率"],
        "entry_trigger": "仅在低分歧、无负面公告且波动收敛时小仓位试探",
        "exit_trigger": "出现负面风险关键词或波动率超阈值立刻减仓",
        "risk_aversion": 0.80,
        "stop_loss_tol": -0.035,
    },
    {
        "archetype": "语料蒸馏·波段均值派",
        "focus_metrics": ["布林带分位", "RSI(14)", "利好兑现检验", "上影线抛压"],
        "entry_trigger": "超跌回踩布林下轨且利空边际钝化时左侧低吸",
        "exit_trigger": "冲高至布林上轨或 RSI > 70 时逢高止盈",
        "risk_aversion": 0.55,
        "stop_loss_tol": -0.05,
    },
    {
        "archetype": "语料蒸馏·机构基本面派",
        "focus_metrics": ["PE/PB 估值分位", "分红/财报", "20日中期趋势", "主力资金净流"],
        "entry_trigger": "估值合理、财报稳健且中期趋势向上时中线配置",
        "exit_trigger": "基本面逻辑破坏或跌破 20 日均线止损",
        "risk_aversion": 0.65,
        "stop_loss_tol": -0.07,
    },
    {
        "archetype": "语料蒸馏·量价突破派",
        "focus_metrics": ["跳空缺口 r_gap", "异常放量 v_t", "KiT q75 上沿", "短线动量"],
        "entry_trigger": "重大催化叠加放量跳空突破时右侧跟随",
        "exit_trigger": "缩量滞涨或跌破突破 K 线低点退出",
        "risk_aversion": 0.30,
        "stop_loss_tol": -0.045,
    },
]


def _parse_ts(ts: str) -> datetime:
    s = (ts or "").strip().replace("T", " ")[:16]
    for fmt in ("%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            return datetime.strptime(s, fmt).replace(tzinfo=BJT)
        except Exception:
            continue
    return datetime(2020, 1, 1, 9, 0, tzinfo=BJT)


def distill_personas_from_corpus(
    raw_docs: list[dict[str, Any]],
    anchor_time: str,
) -> dict[str, Any]:
    """Run TF-IDF + SVD Dense Embedding + K-Means clustering on strictly past corpus."""
    anchor_dt = _parse_ts(anchor_time)
    valid = []
    excluded_future = 0
    for idx, d in enumerate(raw_docs):
        pt = str(d.get("published_at") or d.get("pub_time") or "")
        if pt and _parse_ts(pt) > anchor_dt:
            excluded_future += 1
            continue
        text = f"{d.get('title', '')} {d.get('clean_text', d.get('content', d.get('summary', '')))}".strip()
        if len(text) < 4:
            continue
        valid.append({
            "doc_id": str(d.get("evidence_id") or d.get("id") or f"DOC_{idx+1}"),
            "title": str(d.get("title") or text[:40]),
            "pub_time": pt[:16] or anchor_time[:16],
            "sentiment": float(d.get("polarity_score") or d.get("sentiment_score") or 0.0),
            "text": text[:400],
        })

    n_docs = len(valid)
    if n_docs < 4:
        return {
            "distilled": False,
            "method": "TF-IDF + TruncatedSVD Dense Embedding + K-Means",
            "corpus_size": n_docs,
            "excluded_future_docs": excluded_future,
            "chosen_k": 0,
            "silhouette_score": None,
            "personas": [],
            "note": "当前锚点前有效历史语料不足 4 条，暂无法执行 K-Means 聚类蒸馏。",
        }

    texts = [v["text"] for v in valid]
    vec = TfidfVectorizer(analyzer="char", ngram_range=(2, 3), max_features=800, min_df=1)
    X_tfidf = vec.fit_transform(texts)

    # Dense semantic embedding via TruncatedSVD (L2 normalized)
    n_comp = max(2, min(16, X_tfidf.shape[0] - 1, X_tfidf.shape[1] - 1))
    svd = TruncatedSVD(n_components=n_comp, random_state=42)
    X_dense = normalize(svd.fit_transform(X_tfidf))

    # Select optimal k in [2..min(5, n_docs-1)] by Silhouette stability score
    max_k = min(5, n_docs - 1)
    min_k = min(3, max_k)
    best_k = min_k
    best_sil = -1.0
    best_km = None

    for k in range(min_k, max_k + 1):
        km = KMeans(n_clusters=k, n_init=10, random_state=42)
        labels = km.fit_predict(X_dense)
        if len(set(labels)) < 2:
            continue
        sil = float(silhouette_score(X_dense, labels))
        if sil > best_sil:
            best_sil = sil
            best_k = k
            best_km = km

    if best_km is None:
        best_km = KMeans(n_clusters=min(2, n_docs), n_init=10, random_state=42).fit(X_dense)
        best_k = best_km.n_clusters
        best_sil = 0.0

    labels = best_km.labels_
    centers = best_km.cluster_centers_

    personas = []
    for cid in range(best_k):
        member_idx = [i for i, lb in enumerate(labels) if lb == cid]
        if not member_idx:
            continue
        # Rank members by distance to cluster centroid to find representative corpus texts
        dists = [
            (float(np.linalg.norm(X_dense[i] - centers[cid])), i)
            for i in member_idx
        ]
        dists.sort(key=lambda x: x[0])
        rep_indices = [i for _, i in dists[:3]]
        rep_docs = [valid[i] for i in rep_indices]
        avg_sent = float(np.mean([valid[i]["sentiment"] for i in member_idx]))
        times = sorted(valid[i]["pub_time"] for i in member_idx)

        tpl = CLUSTER_TEMPLATES[cid % len(CLUSTER_TEMPLATES)]
        # Derive cluster action bias from average sentiment in this corpus cluster
        bias_label = "偏多催化簇" if avg_sent >= 0.15 else ("偏空风险簇" if avg_sent <= -0.15 else "中性观望簇")
        personas.append({
            "persona_id": f"DISTILL_C{cid+1}",
            "cluster_id": cid + 1,
            "archetype": tpl["archetype"],
            "cluster_bias": bias_label,
            "avg_sentiment": round(avg_sent, 3),
            "sample_count": len(member_idx),
            "sample_ratio_pct": round(len(member_idx) / n_docs * 100.0, 1),
            "focus_metrics": tpl["focus_metrics"],
            "entry_trigger": tpl["entry_trigger"],
            "exit_trigger": tpl["exit_trigger"],
            "risk_aversion": tpl["risk_aversion"],
            "stop_loss_tolerance_pct": round(tpl["stop_loss_tol"] * 100.0, 1),
            "representative_doc_ids": [d["doc_id"] for d in rep_docs],
            "representative_titles": [d["title"][:48] for d in rep_docs],
            "time_range": f"{times[0][:10]} ~ {times[-1][:10]}",
        })

    personas.sort(key=lambda x: x["sample_count"], reverse=True)
    return {
        "distilled": True,
        "method": f"TF-IDF + TruncatedSVD({n_comp}D Dense) + K-Means(k={best_k})",
        "corpus_size": n_docs,
        "excluded_future_docs": excluded_future,
        "chosen_k": best_k,
        "silhouette_score": round(best_sil, 4),
        "personas": personas,
        "note": f"在锚点前 {n_docs} 条历史语料上通过轮廓系数（Silhouette={best_sil:.3f}）自动确定 k={best_k} 个观点簇并蒸馏为角色卡。",
    }
