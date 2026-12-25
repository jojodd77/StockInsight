"""CP2: SQLite 场外情报结构化存储 + 幂等去重 + 订阅管理。
同时提供命令行自测入口：
  python backend/db.py 600519
连续执行两次即可验证 CP2（第二次 inserted == 0）。
"""
from __future__ import annotations

import os
import sqlite3
import sys
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Iterable, List

# 允许从项目根或 backend 目录直接导入
_BACKEND_DIR = Path(__file__).resolve().parent
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

from adapter import (  # noqa: E402
    CninfoAnnouncementAdapter,
    EastMoneyNewsAdapter,
    PlaywrightSinaAdapter,
    RawIntelItem,
)
from cleaner import (  # noqa: E402
    clean_text,
    clean_title,
    compute_hot_score,
    make_hash,
    normalize_query,
    normalize_time,
)


def now_str() -> str:
    tz = timezone(timedelta(hours=8))
    return datetime.now(tz).strftime("%Y-%m-%d %H:%M:%S")


def _now_bj_cutoff_16() -> str:
    """Current Beijing time (+15 min tolerance) as YYYY-MM-DD HH:MM to filter future calendar reminders."""
    tz = timezone(timedelta(hours=8))
    return (datetime.now(tz) + timedelta(minutes=15)).strftime("%Y-%m-%d %H:%M")


def get_db_path() -> Path:
    default_path = _BACKEND_DIR / "data" / "research.sqlite3"
    return Path(os.getenv("STOCKINSIGHT_DB", str(default_path)))


def connect_intel_db() -> sqlite3.Connection:
    path = get_db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS stock_intel (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            stock_code    TEXT NOT NULL,
            source        TEXT NOT NULL,
            media         TEXT NOT NULL DEFAULT '',
            title         TEXT NOT NULL,
            raw_title     TEXT NOT NULL DEFAULT '',
            raw_content   TEXT NOT NULL,
            clean_content TEXT NOT NULL,
            url           TEXT NOT NULL,
            content_hash  TEXT NOT NULL UNIQUE,
            hot_score     REAL NOT NULL DEFAULT 1.0,
            published_at  TEXT NOT NULL,
            fetched_at    TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS intel_subscriptions (
            id               INTEGER PRIMARY KEY AUTOINCREMENT,
            query            TEXT NOT NULL UNIQUE,
            label            TEXT NOT NULL,
            sources          TEXT NOT NULL DEFAULT 'eastmoney_news,cninfo_ann,sina_playwright',
            interval_minutes INTEGER NOT NULL DEFAULT 15,
            enabled          INTEGER NOT NULL DEFAULT 1,
            last_fetched_at  TEXT DEFAULT '',
            created_at       TEXT NOT NULL
        )
        """
    )
    conn.execute(
        "CREATE TABLE IF NOT EXISTS intel_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)"
    )
    seeded = conn.execute("SELECT 1 FROM intel_meta WHERE key = 'seeded_default_sub'").fetchone()
    if not seeded:
        cnt = conn.execute("SELECT COUNT(*) FROM intel_subscriptions").fetchone()[0]
        if cnt == 0:
            conn.execute(
                """
                INSERT OR IGNORE INTO intel_subscriptions
                    (query, label, sources, interval_minutes, enabled, last_fetched_at, created_at)
                VALUES ('600519', '贵州茅台 (600519)', 'eastmoney_news,cninfo_ann,sina_playwright', 15, 1, '', ?)
                """,
                (now_str(),),
            )
        conn.execute("INSERT OR IGNORE INTO intel_meta (key, value) VALUES ('seeded_default_sub', '1')")
        conn.commit()
    return conn


def save_intel_items(query: str, raw_items: Iterable[RawIntelItem]) -> dict:
    """清洗并幂等写入 SQLite，返回本次统计（fetched / inserted / skipped）。"""
    q = normalize_query(query)
    fetched_at = now_str()
    now_cutoff_16 = _now_bj_cutoff_16()
    fetched = 0
    inserted = 0
    skipped = 0

    with closing(connect_intel_db()) as conn, conn:
        for item in raw_items:
            fetched += 1
            c_title = clean_title(item.title)
            c_body = clean_text(item.raw_content)
            pub = normalize_time(item.published_at)
            # Filter out future-dated scheduled calendar reminders (e.g., "2027-04-26 拟披露年报")
            if pub and pub[:16] > now_cutoff_16:
                skipped += 1
                continue
            digest = make_hash(q, c_title, pub)
            hot = compute_hot_score(q, c_title, item.source, pub)
            cur = conn.execute(
                """
                INSERT OR IGNORE INTO stock_intel
                    (stock_code, source, media, title, raw_title, raw_content, clean_content,
                     url, content_hash, hot_score, published_at, fetched_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    q,
                    item.source,
                    item.media or item.source,
                    c_title,
                    item.title,
                    item.raw_content,
                    c_body,
                    item.url,
                    digest,
                    hot,
                    pub,
                    fetched_at,
                ),
            )
            if cur.rowcount == 1:
                inserted += 1
            else:
                skipped += 1

        total = conn.execute("SELECT COUNT(*) FROM stock_intel WHERE stock_code = ?", (q,)).fetchone()[0]

    return {
        "query": q,
        "fetched": fetched,
        "inserted": inserted,
        "skipped": skipped,
        "total": total,
        "fetched_at": fetched_at,
    }


def fetch_and_store_intel(query: str, sources: List[str] | None = None, limit: int = 15) -> dict:
    """多源抓取（东方财富资讯 + 巨潮公告 + Playwright 新浪动态页）-> 清洗 -> 去重入库。"""
    q = normalize_query(query)
    selected = sources or ["eastmoney_news", "cninfo_ann", "sina_playwright"]
    raw_items: List[RawIntelItem] = []
    errors: List[str] = []

    if "eastmoney_news" in selected:
        try:
            raw_items.extend(EastMoneyNewsAdapter().fetch(q, limit=limit))
        except Exception as exc:
            errors.append(f"eastmoney_news: {exc}")

    if "cninfo_ann" in selected:
        try:
            raw_items.extend(CninfoAnnouncementAdapter().fetch(q, limit=min(limit, 10)))
        except Exception as exc:
            errors.append(f"cninfo_ann: {exc}")

    if "sina_playwright" in selected:
        try:
            raw_items.extend(PlaywrightSinaAdapter().fetch(q, limit=min(limit, 12)))
        except Exception as exc:
            errors.append(f"sina_playwright: {exc}")

    stats = save_intel_items(q, raw_items)
    stats["sources"] = selected
    if errors and not raw_items:
        stats["warning"] = "; ".join(errors)

    # 若该 query 在订阅表中，同步刷新 last_fetched_at
    with closing(connect_intel_db()) as conn, conn:
        conn.execute(
            "UPDATE intel_subscriptions SET last_fetched_at = ? WHERE query = ?",
            (stats["fetched_at"], q),
        )
    return stats


def query_intel(
    query: str | None = None,
    source: str = "all",
    sort: str = "time",
    limit: int = 60,
    before: str | None = None,
) -> dict:
    clauses: List[str] = []
    params: List[object] = []
    if query and query.strip():
        q = normalize_query(query)
        if q.isdigit() and len(q) == 6:
            clauses.append("stock_code = ?")
            params.append(q)
        else:
            clauses.append("(stock_code = ? OR title LIKE ? OR clean_content LIKE ?)")
            params.extend([q, f"%{q}%", f"%{q}%"])
    if source and source != "all":
        clauses.append("source = ?")
        params.append(source)

    # Filter strictly by anchor cutoff BEFORE applying LIMIT (prevents newer news from pushing out historical news!)
    future_excluded = 0
    if before and before.strip():
        cutoff_norm = normalize_time(before)
        if cutoff_norm:
            cutoff_16 = cutoff_norm[:16]
            base_where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
            with closing(connect_intel_db()) as conn_cnt:
                fut_clause = f"{base_where} {'AND' if base_where else 'WHERE'} published_at != '' AND substr(published_at, 1, 16) > ?"
                future_excluded = conn_cnt.execute(
                    f"SELECT COUNT(*) FROM stock_intel {fut_clause}",
                    [*params, cutoff_16],
                ).fetchone()[0]
            clauses.append("published_at != '' AND substr(published_at, 1, 16) <= ?")
            params.append(cutoff_16)
    else:
        # Exclude future-dated scheduled calendar reminders (e.g. next year's annual report schedule)
        now_cutoff_16 = _now_bj_cutoff_16()
        clauses.append("(published_at = '' OR substr(published_at, 1, 16) <= ?)")
        params.append(now_cutoff_16)

    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    order = "ORDER BY hot_score DESC, published_at DESC" if sort == "hot" else "ORDER BY published_at DESC, id DESC"

    with closing(connect_intel_db()) as conn:
        total = conn.execute(f"SELECT COUNT(*) FROM stock_intel {where}", params).fetchone()[0]
        rows = conn.execute(
            f"SELECT id, stock_code, source, media, title, raw_title, raw_content, clean_content, "
            f"url, content_hash, hot_score, published_at, fetched_at "
            f"FROM stock_intel {where} {order} LIMIT ?",
            [*params, limit],
        ).fetchall()

    return {"total": total, "future_excluded": future_excluded, "items": [dict(r) for r in rows]}


def list_subscriptions() -> list[dict]:
    with closing(connect_intel_db()) as conn:
        rows = conn.execute(
            """
            SELECT s.id, s.query, s.label, s.sources, s.interval_minutes, s.enabled,
                   s.last_fetched_at, s.created_at,
                   (SELECT COUNT(*) FROM stock_intel i WHERE i.stock_code = s.query) AS item_count
            FROM intel_subscriptions s
            ORDER BY s.created_at DESC
            """
        ).fetchall()
    result = []
    for r in rows:
        d = dict(r)
        d["sources"] = [x for x in d["sources"].split(",") if x]
        d["enabled"] = bool(d["enabled"])
        result.append(d)
    return result


def upsert_subscription(
    query: str,
    label: str | None = None,
    sources: List[str] | None = None,
    interval_minutes: int = 15,
    enabled: bool = True,
) -> dict:
    q = normalize_query(query)
    lbl = (label or q).strip()
    src_str = ",".join(sources or ["eastmoney_news", "cninfo_ann"])
    created = now_str()
    with closing(connect_intel_db()) as conn, conn:
        conn.execute(
            """
            INSERT INTO intel_subscriptions (query, label, sources, interval_minutes, enabled, last_fetched_at, created_at)
            VALUES (?, ?, ?, ?, ?, '', ?)
            ON CONFLICT(query) DO UPDATE SET
                label = excluded.label,
                sources = excluded.sources,
                interval_minutes = excluded.interval_minutes,
                enabled = excluded.enabled
            """,
            (q, lbl, src_str, max(1, min(1440, interval_minutes)), 1 if enabled else 0, created),
        )
    return next(s for s in list_subscriptions() if s["query"] == q)


def delete_subscription(sub_id: int) -> list[dict]:
    with closing(connect_intel_db()) as conn, conn:
        conn.execute("DELETE FROM intel_subscriptions WHERE id = ?", (sub_id,))
    return list_subscriptions()


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    q = sys.argv[1] if len(sys.argv) > 1 else "600519"
    stats = fetch_and_store_intel(q)
    print(
        f"[CP2] query={stats['query']} | fetched={stats['fetched']} | "
        f"inserted={stats['inserted']} | skipped={stats['skipped']} | db_total={stats['total']}"
    )
    sample = query_intel(q, limit=1)["items"]
    if sample:
        s = sample[0]
        print(f"  示例标题（洗后）: {s['title']}")
        print(f"  原始文本片段    : {s['raw_content'][:90]}...")
        print(f"  清洗后文本片段  : {s['clean_content'][:90]}...")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
