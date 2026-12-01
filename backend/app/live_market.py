"""Optional live A-share market adapter (EastMoney public endpoints).
Uses only Python stdlib urllib so zero extra pip installs are required.
Always falls back cleanly when offline or unreachable.
"""
from __future__ import annotations

import json
import statistics
import urllib.request
from datetime import datetime, timedelta, timezone


def _secid(code: str) -> str:
    # 6xx / 5xx -> Shanghai (1), otherwise Shenzhen (0)
    prefix = "1" if code.startswith(("6", "5", "9")) else "0"
    return f"{prefix}.{code}"


def _fetch_json(url: str, timeout: float = 4.0) -> dict | None:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            "Referer": "https://quote.eastmoney.com/",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return None


def _fmt_cap(raw_yuan: float | None) -> str:
    if not raw_yuan or raw_yuan <= 0:
        return "—"
    if raw_yuan >= 1e12:
        return f"{raw_yuan / 1e12:.2f} 万亿"
    return f"{raw_yuan / 1e8:,.0f} 亿"


def fetch_live_stock(code: str) -> dict | None:
    secid = _secid(code)
    url = (
        "https://push2.eastmoney.com/api/qt/stock/get"
        f"?secid={secid}&fields=f57,f58,f43,f44,f45,f46,f47,f60,f116,f162,f167,f168,f127"
    )
    payload = _fetch_json(url)
    d = (payload or {}).get("data")
    if not isinstance(d, dict) or not d.get("f58") or d.get("f43") in (None, "-"):
        return None
    try:
        price = float(d["f43"]) / 100.0
        prev = float(d["f60"]) / 100.0 if d.get("f60") not in (None, "-") else price
        op = float(d["f46"]) / 100.0 if d.get("f46") not in (None, "-") else price
        hi = float(d["f44"]) / 100.0 if d.get("f44") not in (None, "-") else price
        lo = float(d["f45"]) / 100.0 if d.get("f45") not in (None, "-") else price
        vol = int(d["f47"]) if d.get("f47") not in (None, "-") else 0
        change = round(price - prev, 2)
        pct = round((change / prev) * 100, 2) if prev else 0.0
        pe = float(d["f162"]) / 100.0 if d.get("f162") not in (None, "-") else 0.0
        pb = float(d["f167"]) / 100.0 if d.get("f167") not in (None, "-") else 0.0
        turn = float(d["f168"]) / 100.0 if d.get("f168") not in (None, "-") else 0.0
        cap = float(d["f116"]) if d.get("f116") not in (None, "-") else 0.0
        market = "上海证券交易所" if code.startswith("6") else "深圳证券交易所"
        return {
            "code": code,
            "name": str(d["f58"]),
            "market": market,
            "industry": str(d.get("f127") or "A股"),
            "currency": "CNY",
            "price": round(price, 2),
            "previous_close": round(prev, 2),
            "change": change,
            "change_percent": pct,
            "price_type": "live_quote",
            "open": round(op, 2),
            "high": round(hi, 2),
            "low": round(lo, 2),
            "volume": vol,
            "market_cap": _fmt_cap(cap),
            "pe_ttm": round(pe, 2),
            "pb": round(pb, 2),
            "turnover_rate": round(turn, 2),
        }
    except Exception:
        return None


def fetch_live_bars(code: str, limit: int = 260) -> list[dict] | None:
    secid = _secid(code)
    url = (
        "https://push2his.eastmoney.com/api/qt/stock/kline/get"
        f"?secid={secid}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56"
        f"&klt=101&fqt=1&end=20500101&lmt={limit}"
    )
    payload = _fetch_json(url)
    klines = ((payload or {}).get("data") or {}).get("klines")
    if not isinstance(klines, list) or len(klines) < 5:
        return None

    bars: list[dict] = []
    closes: list[float] = []
    ema12 = None
    ema26 = None
    dea = None
    for i, row in enumerate(klines):
        parts = str(row).split(",")
        if len(parts) < 6:
            continue
        day, op, close, hi, lo, vol = (
            parts[0],
            float(parts[1]),
            float(parts[2]),
            float(parts[3]),
            float(parts[4]),
            int(float(parts[5])),
        )
        closes.append(close)
        window = closes[-20:]
        ma5 = round(statistics.mean(closes[-5:]), 4) if i >= 4 else None
        ma10 = round(statistics.mean(closes[-10:]), 4) if i >= 9 else None
        ma20 = round(statistics.mean(window), 4) if i >= 19 else None
        sd = statistics.pstdev(window) if i >= 19 else None
        diffs = [closes[j] - closes[j - 1] for j in range(max(1, i - 13), i + 1)]
        gains = sum(max(0.0, d) for d in diffs)
        losses = sum(max(0.0, -d) for d in diffs)
        rsi = (100 * gains / (gains + losses) if gains + losses else 50.0) if i >= 14 else None
        ema12 = close if ema12 is None else ema12 * 11 / 13 + close * 2 / 13
        ema26 = close if ema26 is None else ema26 * 25 / 27 + close * 2 / 27
        dif = ema12 - ema26
        dea = dif if dea is None else dea * 8 / 10 + dif * 2 / 10
        hist = 2 * (dif - dea)
        bars.append(
            dict(
                date=day,
                open=round(op, 2),
                high=round(hi, 2),
                low=round(lo, 2),
                close=round(close, 2),
                volume=vol,
                ma5=ma5,
                ma10=ma10,
                ma20=ma20,
                boll_upper=round(ma20 + 2 * sd, 4) if sd is not None else None,
                boll_lower=round(ma20 - 2 * sd, 4) if sd is not None else None,
                rsi=round(rsi, 2) if rsi is not None else None,
                macd_dif=round(dif, 4),
                macd_dea=round(dea, 4),
                macd_hist=round(hist, 4),
            )
        )
    return bars if bars else None


def live_timestamp() -> str:
    return datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")
