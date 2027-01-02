"""Live A-share market data adapter (AkShare optional + EastMoney public endpoints).
Supports:
- Real-time stock quote (OHLCV, PE/PB, market cap, turnover)
- Daily K-line bars with technical indicators (MA5/10/20, BOLL, RSI14, MACD)
  + quant anomaly flags (volume surge >= 1.8x MA20 volume, limit-up/down, log return)
- Intraday 1-minute trend & VWAP (分时行情)
- Capital flow (主力/超大单/大单/中单/小单净流入)
- Benchmark index comparison (上证指数 / 沪深300 vs 个股超额收益)
All network calls have strict timeouts and fall back gracefully when offline.
"""
from __future__ import annotations

import json
import math
import statistics
import time
import urllib.request
from datetime import datetime, timedelta, timezone

try:
    import akshare as ak  # type: ignore
    HAS_AKSHARE = True
except Exception:
    ak = None
    HAS_AKSHARE = False

DATA_ENGINE = "AkShare + EastMoney" if HAS_AKSHARE else "EastMoney Direct (AkShare-compatible)"

_JSON_CACHE: dict[str, tuple[float, dict]] = {}
_CACHE_TTL_SEC = 30.0


def _secid(code: str) -> str:
    prefix = "1" if code.startswith(("6", "5", "9")) else "0"
    return f"{prefix}.{code}"


def _fetch_json(url: str, timeout: float = 5.0) -> dict | None:
    now = time.monotonic()
    cached = _JSON_CACHE.get(url)
    if cached and (now - cached[0]) < _CACHE_TTL_SEC:
        return cached[1]

    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            "Referer": "https://quote.eastmoney.com/",
        },
    )
    for attempt in range(2):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                if isinstance(data, dict):
                    _JSON_CACHE[url] = (time.monotonic(), data)
                    return data
        except Exception:
            if attempt == 0:
                time.sleep(0.15)
    return None


def _fmt_cap(raw_yuan: float | None) -> str:
    if not raw_yuan or raw_yuan <= 0:
        return "—"
    if raw_yuan >= 1e12:
        return f"{raw_yuan / 1e12:.2f} 万亿"
    return f"{raw_yuan / 1e8:,.0f} 亿"


def enrich_bars(raw_bars: list[dict], code: str) -> list[dict]:
    """Compute MA5/10/20, BOLL, RSI14, MACD, log returns, volume surge, and limit-up/down flags."""
    is_20_board = code.startswith(("300", "301", "688", "689"))
    limit_thresh = 0.195 if is_20_board else 0.097

    bars: list[dict] = []
    closes: list[float] = []
    volumes: list[int] = []
    ema12 = None
    ema26 = None
    dea = None

    for i, row in enumerate(raw_bars):
        op = round(float(row["open"]), 2)
        close = round(float(row["close"]), 2)
        hi = round(float(row["high"]), 2)
        lo = round(float(row["low"]), 2)
        vol = int(row["volume"])
        prev_close = closes[-1] if closes else op

        closes.append(close)
        volumes.append(vol)
        window = closes[-20:]
        ma5 = round(statistics.mean(closes[-5:]), 4) if i >= 4 else None
        ma10 = round(statistics.mean(closes[-10:]), 4) if i >= 9 else None
        ma20 = round(statistics.mean(window), 4) if i >= 19 else None
        sd = statistics.pstdev(window) if i >= 19 else None

        diffs = [closes[j] - closes[j - 1] for j in range(max(1, i - 13), i + 1)]
        gains = sum(max(0.0, d) for d in diffs)
        losses = sum(max(0.0, -d) for d in diffs)
        rsi = (100.0 * gains / (gains + losses) if gains + losses else 50.0) if i >= 14 else None

        ema12 = close if ema12 is None else ema12 * 11 / 13 + close * 2 / 13
        ema26 = close if ema26 is None else ema26 * 25 / 27 + close * 2 / 27
        dif = ema12 - ema26
        dea = dif if dea is None else dea * 8 / 10 + dif * 2 / 10
        hist = 2 * (dif - dea)

        # Quant features (inspired by KiT relative log-encoding + anomaly detection)
        pct_change = (close / prev_close - 1.0) if prev_close > 0 else 0.0
        log_ret = math.log(close / prev_close) if (prev_close > 0 and close > 0) else 0.0
        vol_ma20 = statistics.mean(volumes[-20:]) if len(volumes) >= 5 else max(vol, 1)
        vol_ratio = vol / max(vol_ma20, 1.0)
        vol_surge = i >= 10 and vol_ratio >= 1.8

        limit_flag = None
        if i >= 1:
            if pct_change >= limit_thresh:
                limit_flag = "UP"
            elif pct_change <= -limit_thresh:
                limit_flag = "DOWN"

        bars.append(
            dict(
                date=str(row["date"]),
                open=op,
                high=hi,
                low=lo,
                close=close,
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
                pct_change=round(pct_change * 100, 2),
                log_ret=round(log_ret, 5),
                vol_ratio=round(vol_ratio, 2),
                vol_surge=vol_surge,
                limit_flag=limit_flag,
            )
        )
    return bars


def _fetch_live_stock_tencent(code: str) -> dict | None:
    """Fallback real-time quote & valuation from Tencent Finance (qt.gtimg.cn)."""
    prefix = "sh" if code.startswith(("6", "5", "9")) else "sz"
    url = f"https://qt.gtimg.cn/q={prefix}{code}"
    now = time.monotonic()
    cached = _JSON_CACHE.get(url)
    if cached and (now - cached[0]) < _CACHE_TTL_SEC:
        return dict(cached[1])

    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            "Referer": "https://gu.qq.com/",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=5.0) as resp:
            raw = resp.read().decode("gbk", errors="ignore")
        if "~" not in raw:
            return None
        parts = raw.split("~")
        if len(parts) < 47 or not parts[3]:
            return None
        price = float(parts[3])
        if price <= 0:
            return None
        prev = float(parts[4]) if parts[4] else price
        op = float(parts[5]) if parts[5] else price
        vol = int(float(parts[6])) if parts[6] else 0
        if code.startswith(("688", "689")) and vol >= 100:
            vol = vol // 100  # Tencent returns shares (股) for STAR board; normalize to lots (手)
        hi = float(parts[33]) if parts[33] else price
        lo = float(parts[34]) if parts[34] else price
        turn = float(parts[38]) if parts[38] else 0.0
        pe = float(parts[39]) if parts[39] else 0.0
        cap_yi = float(parts[45]) if parts[45] else 0.0
        pb = float(parts[46]) if parts[46] else 0.0
        change = round(price - prev, 2)
        pct = round((change / prev) * 100, 2) if prev else 0.0
        market = "上海证券交易所" if code.startswith("6") else "深圳证券交易所"
        name = str(parts[1]).replace(" ", "").strip() or code
        from .provider import STOCKS as _DEFAULT_STOCKS
        default_industry = _DEFAULT_STOCKS[code].industry if code in _DEFAULT_STOCKS else "A股"
        res = {
            "code": code,
            "name": name,
            "market": market,
            "industry": default_industry,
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
            "market_cap": _fmt_cap(cap_yi * 1e8),
            "pe_ttm": round(pe, 2),
            "pb": round(pb, 2),
            "turnover_rate": round(turn, 2),
        }
        _JSON_CACHE[url] = (time.monotonic(), res)
        return dict(res)
    except Exception:
        return None


def fetch_live_stock(code: str) -> dict | None:
    secid = _secid(code)
    url = (
        "https://push2.eastmoney.com/api/qt/stock/get"
        f"?secid={secid}&fields=f57,f58,f43,f44,f45,f46,f47,f60,f116,f162,f167,f168,f127"
    )
    payload = _fetch_json(url)
    d = (payload or {}).get("data")
    if not isinstance(d, dict) or not d.get("f58") or d.get("f43") in (None, "-"):
        return _fetch_live_stock_tencent(code)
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
        from .provider import STOCKS as _DEFAULT_STOCKS
        default_industry = _DEFAULT_STOCKS[code].industry if code in _DEFAULT_STOCKS else "A股"
        raw_ind = str(d.get("f127") or "").strip()
        return {
            "code": code,
            "name": str(d["f58"]),
            "market": market,
            "industry": raw_ind if (raw_ind and raw_ind != "-") else default_industry,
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
        return _fetch_live_stock_tencent(code)


def _fetch_bars_akshare(code: str, limit: int = 260) -> list[dict] | None:
    """Optional AkShare primary engine for A-share daily K-line (前复权)."""
    if not HAS_AKSHARE or ak is None:
        return None
    try:
        end_dt = datetime.now(timezone(timedelta(hours=8)))
        start_dt = end_dt - timedelta(days=int(limit * 1.7))
        df = ak.stock_zh_a_hist(
            symbol=code,
            period="daily",
            start_date=start_dt.strftime("%Y%m%d"),
            end_date=end_dt.strftime("%Y%m%d"),
            adjust="qfq",
        )
        if df is None or len(df) < 5:
            return None
        raw_rows = []
        for _, row in df.tail(limit).iterrows():
            raw_rows.append(
                dict(
                    date=str(row["日期"])[:10],
                    open=float(row["开盘"]),
                    close=float(row["收盘"]),
                    high=float(row["最高"]),
                    low=float(row["最低"]),
                    volume=int(float(row["成交量"])),
                )
            )
        return enrich_bars(raw_rows, code) if raw_rows else None
    except Exception:
        return None


def _tencent_symbol(code: str, secid_override: str | None = None) -> str:
    if secid_override:
        mkt, sym = secid_override.split(".", 1)
        return ("sh" if mkt == "1" else "sz") + sym
    prefix = "sh" if code.startswith(("6", "5", "9")) else "sz"
    return f"{prefix}{code}"


def fetch_live_bars_30m(code: str, limit: int = 640) -> list[dict] | None:
    """Step 3 Slide 8–9: Real A-share 30-minute K-lines (up to 640 bars) from EastMoney + Tencent backup."""
    secid = _secid(code)
    url = (
        "https://push2his.eastmoney.com/api/qt/stock/kline/get"
        f"?secid={secid}&fields1=f1,f2,f3,f4,f5,f6"
        f"&fields2=f51,f52,f53,f54,f55,f56&klt=30&fqt=1&end=20500101&lmt={limit}"
    )
    payload = _fetch_json(url, timeout=6.0)
    klines = ((payload or {}).get("data") or {}).get("klines")
    if isinstance(klines, list) and len(klines) >= 20:
        raw_rows = []
        for row in klines[-limit:]:
            parts = str(row).split(",")
            if len(parts) >= 6:
                raw_rows.append(
                    dict(
                        date=parts[0][:16],  # YYYY-MM-DD HH:MM
                        open=float(parts[1]),
                        close=float(parts[2]),
                        high=float(parts[3]),
                        low=float(parts[4]),
                        volume=int(float(parts[5])),
                    )
                )
        if raw_rows:
            return enrich_bars(raw_rows, code)

    # Tencent Finance m30 fallback
    sym = _tencent_symbol(code)
    t_url = f"https://ifzq.gtimg.cn/appstock/app/kline/mkline?param={sym},m30,,{min(limit, 320)}"
    t_payload = _fetch_json(t_url, timeout=6.0)
    node = ((t_payload or {}).get("data") or {}).get(sym) or {}
    rows = node.get("m30") or []
    if isinstance(rows, list) and len(rows) >= 20:
        raw_rows = []
        for r in rows[-limit:]:
            if isinstance(r, list) and len(r) >= 6:
                ts_raw = str(r[0])
                ts_fmt = f"{ts_raw[:4]}-{ts_raw[4:6]}-{ts_raw[6:8]} {ts_raw[8:10]}:{ts_raw[10:12]}" if len(ts_raw) >= 12 else ts_raw
                raw_vol = int(float(r[5]))
                if code.startswith(("688", "689")) and raw_vol >= 100:
                    raw_vol = raw_vol // 100
                raw_rows.append(
                    dict(
                        date=ts_fmt,
                        open=float(r[1]),
                        close=float(r[2]),
                        high=float(r[3]),
                        low=float(r[4]),
                        volume=raw_vol,
                    )
                )
        if raw_rows:
            return enrich_bars(raw_rows, code)
    return None


def _fetch_bars_tencent(code: str, limit: int = 260, secid_override: str | None = None) -> list[dict] | None:
    """Zero-drop live A-share daily K-line backup via Tencent Finance (supports stocks & indices)."""
    sym = _tencent_symbol(code, secid_override)
    qtype = "" if secid_override else "qfq"
    url = f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={sym},day,,,{limit},{qtype}"
    payload = _fetch_json(url, timeout=5.0)
    node = ((payload or {}).get("data") or {}).get(sym)
    if not isinstance(node, dict):
        return None
    rows = node.get("qfqday") or node.get("day")
    if not isinstance(rows, list) or len(rows) < 5:
        return None
    raw_rows = []
    for r in rows:
        if not isinstance(r, list) or len(r) < 6:
            continue
        raw_vol = int(float(r[5]))
        if code.startswith(("688", "689")) and not secid_override and raw_vol >= 100:
            raw_vol = raw_vol // 100  # Tencent returns shares (股) for STAR board; normalize to lots (手)
        raw_rows.append(
            dict(
                date=str(r[0])[:10],
                open=float(r[1]),
                close=float(r[2]),
                high=float(r[3]),
                low=float(r[4]),
                volume=raw_vol,
            )
        )
    return enrich_bars(raw_rows, code) if raw_rows else None


def fetch_live_bars(code: str, limit: int = 260, secid_override: str | None = None) -> list[dict] | None:
    if not secid_override and HAS_AKSHARE:
        ak_bars = _fetch_bars_akshare(code, limit=limit)
        if ak_bars:
            return ak_bars

    secid = secid_override or _secid(code)
    url = (
        "https://push2his.eastmoney.com/api/qt/stock/kline/get"
        f"?secid={secid}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56"
        f"&klt=101&fqt=1&end=20500101&lmt={limit}"
    )
    payload = _fetch_json(url)
    klines = ((payload or {}).get("data") or {}).get("klines")
    if isinstance(klines, list) and len(klines) >= 5:
        raw_rows = []
        for row in klines:
            parts = str(row).split(",")
            if len(parts) < 6:
                continue
            raw_rows.append(
                dict(
                    date=parts[0],
                    open=float(parts[1]),
                    close=float(parts[2]),
                    high=float(parts[3]),
                    low=float(parts[4]),
                    volume=int(float(parts[5])),
                )
            )
        if raw_rows:
            return enrich_bars(raw_rows, code)

    # Secondary live source: Tencent Finance (rock-solid when EastMoney closes connections)
    return _fetch_bars_tencent(code, limit=limit, secid_override=secid_override)


def fetch_live_intraday(code: str) -> dict | None:
    """Fetch real 1-minute intraday trend & VWAP (分时行情) from EastMoney."""
    secid = _secid(code)
    url = (
        "https://push2his.eastmoney.com/api/qt/stock/trends2/get"
        f"?secid={secid}&fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13"
        "&fields2=f51,f52,f53,f54,f55,f56,f57,f58&ndays=1"
    )
    payload = _fetch_json(url)
    data = (payload or {}).get("data")
    trends = (data or {}).get("trends")
    if not isinstance(trends, list) or len(trends) < 5:
        return None

    pre_close = float(data.get("preClose") or 0)
    points = []
    for row in trends:
        parts = str(row).split(",")
        if len(parts) < 8:
            continue
        ts = parts[0]  # "2026-12-10 09:30"
        price = round(float(parts[2]), 2)
        vol = int(float(parts[5]))
        avg = round(float(parts[7]), 2)
        points.append(
            dict(
                time=ts[-5:],
                datetime=ts,
                price=price,
                avg=avg,
                volume=vol,
            )
        )
    if not points:
        return None
    return {
        "code": code,
        "name": str(data.get("name") or code),
        "pre_close": round(pre_close, 2) if pre_close > 0 else points[0]["price"],
        "points": points,
        "is_mock": False,
    }


def fetch_live_capital_flow(code: str, limit: int = 10) -> list[dict] | None:
    """Fetch real recent daily capital flow (主力/超大单/大单/中单/小单净流入, 单位: 万元)."""
    secid = _secid(code)
    url = (
        "https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get"
        f"?secid={secid}&lmt={limit}&klt=101&fields1=f1,f2,f3,f7"
        "&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63"
    )
    payload = _fetch_json(url)
    klines = ((payload or {}).get("data") or {}).get("klines")
    if not isinstance(klines, list) or len(klines) == 0:
        return None

    rows = []
    for row in klines[-limit:]:
        parts = str(row).split(",")
        if len(parts) < 6:
            continue
        # Values are in Yuan -> convert to 万元 (1e4)
        rows.append(
            dict(
                date=parts[0],
                main_net=round(float(parts[1]) / 1e4, 2),       # 主力净流入（万元）
                small_net=round(float(parts[2]) / 1e4, 2),      # 小单净流入
                medium_net=round(float(parts[3]) / 1e4, 2),     # 中单净流入
                large_net=round(float(parts[4]) / 1e4, 2),      # 大单净流入
                super_net=round(float(parts[5]) / 1e4, 2),      # 超大单净流入
                main_ratio=round(float(parts[6]), 2) if len(parts) > 6 else 0.0,
            )
        )
    return rows if rows else None


def live_timestamp() -> str:
    return datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")
