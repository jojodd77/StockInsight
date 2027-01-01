import asyncio
from concurrent.futures import ThreadPoolExecutor
import logging
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Generic, List, TypeVar
from uuid import uuid4

from pathlib import Path
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, model_validator

_BACKEND_ROOT = str(Path(__file__).resolve().parents[1])
if _BACKEND_ROOT not in sys.path:
    sys.path.insert(0, _BACKEND_ROOT)

from db import (
    delete_subscription,
    fetch_and_store_intel,
    list_subscriptions,
    query_intel,
    upsert_subscription,
)
from .provider import STOCKS
from .fusion_engine import run_multimodal_fusion
from .strategy_backtest import run_multimodal_backtest
from .live_market import (
    fetch_live_bars,
    fetch_live_bars_30m,
    fetch_live_capital_flow,
    fetch_live_intraday,
    fetch_live_stock,
    live_timestamp,
)
from .research import (
    bars_for,
    news_for,
    analysis_for,
    mock_intraday_for,
    mock_capital_flow_for,
    run_backtest,
    save_record,
    read_records,
    read_holdings,
    upsert_holding,
    delete_holding,
    screener_items,
    diagnose_stock,
    VERSION,
    END,
)
from starlette.exceptions import HTTPException
from starlette.middleware.cors import CORSMiddleware

from .provider import MOCK_AS_OF, MOCK_SOURCE, MockStockProvider, get_stock_provider

load_dotenv(Path(__file__).resolve().parents[1] / '.env')
logger = logging.getLogger("stockinsight")
T = TypeVar("T")


class ApiError(BaseModel):
    code: str
    message: str


class Meta(BaseModel):
    source: str
    updated_at: str
    is_mock: bool


class Envelope(BaseModel, Generic[T]):
    data: T | None = None
    request_id: str
    meta: Meta
    error: ApiError | None = None


class StockData(BaseModel):
    code: str
    name: str
    market: str
    industry: str
    currency: str = "CNY"
    price: float
    previous_close: float
    change: float
    change_percent: float
    price_type: str = "fictional_demo"
    open: float
    high: float
    low: float
    volume: int
    market_cap: str = "—"
    pe_ttm: float = 0.0
    pb: float = 0.0
    turnover_rate: float = 0.0


class HealthData(BaseModel):
    status: str = "ok"
    service: str = "StockInsight API"
    version: str = "0.1.0"
    data_mode: str = "mock"
    storage_mode: str = "local"
    storage_note: str = "报告与回测保存在当前后端数据库；无账号隔离，请勿录入私密信息。"


api = FastAPI(title="股察 StockInsight API", version="0.1.0")


def now() -> str:
    return datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")


def metadata(mock: bool = True) -> dict:
    return {"source": MOCK_SOURCE if mock else "StockInsight API", "updated_at": MOCK_AS_OF if mock else now(), "is_mock": mock}


def fail(request: Request, status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={
        "data": None, "request_id": getattr(request.state, "request_id", uuid4().hex),
        "meta": metadata(False), "error": {"code": code, "message": message},
    })


@api.middleware("http")
async def trace_request(request: Request, call_next):
    request.state.request_id = uuid4().hex
    start = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception:
        logger.exception("request_failed request_id=%s", request.state.request_id)
        response = fail(request, 500, "INTERNAL_ERROR", "服务暂时不可用，请稍后重试。")
    response.headers["X-Request-ID"] = request.state.request_id
    response.headers["Cache-Control"] = "no-store"
    logger.info("request_id=%s method=%s path=%s status=%s duration_ms=%.1f",
                request.state.request_id, request.method, request.url.path, response.status_code,
                (time.perf_counter() - start) * 1000)
    return response


@api.exception_handler(HTTPException)
async def http_error(request: Request, exc: HTTPException):
    return fail(request, exc.status_code, "NOT_FOUND" if exc.status_code == 404 else "HTTP_ERROR",
                "请求的接口不存在。" if exc.status_code == 404 else "请求无法处理。")


@api.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    return fail(request, 400, "INVALID_INPUT", "请求参数格式不正确。")


@api.get("/api/health", response_model=Envelope[HealthData])
def health(request: Request):
    ephemeral = os.getenv('STORAGE_MODE', 'local') == 'ephemeral'
    data = HealthData(storage_mode='ephemeral' if ephemeral else 'local',
                      storage_note='免费托管实例的报告与回测可能在休眠、重启或重新部署后清空，请及时导出；无账号隔离，请勿录入私密信息。' if ephemeral else '报告与回测保存在当前后端数据库；无账号隔离，请勿录入私密信息。')
    return {"data": data, "request_id": request.state.request_id, "meta": metadata(False), "error": None}


@api.get("/api/stocks/{code}", response_model=Envelope[StockData], responses={400: {"model": Envelope[StockData]}, 404: {"model": Envelope[StockData]}})
def get_stock(code: str, request: Request, mode: str = "mock", provider: MockStockProvider = Depends(get_stock_provider)):
    if not re.fullmatch(r"[0-9]{6}", code):
        return fail(request, 400, "INVALID_STOCK_CODE", "请输入六位数字股票代码，例如 600519。")
    if mode == "live":
        live = fetch_live_stock(code)
        live_source = "东方财富公开行情（实时）"
        live_updated = live_timestamp()
        if live is None:
            live_bars = fetch_live_bars(code, limit=5)
            if live_bars and len(live_bars) >= 2:
                last_b, prev_b = live_bars[-1], live_bars[-2]
                base = provider.get(code)
                price_v = float(last_b["close"])
                prev_v = float(prev_b["close"])
                chg = round(price_v - prev_v, 2)
                pct = round((chg / prev_v) * 100, 2) if prev_v else 0.0
                live = {
                    "code": code,
                    "name": base.name if base else code,
                    "market": base.market if base else ("上海证券交易所" if code.startswith("6") else "深圳证券交易所"),
                    "industry": base.industry if base else "A股",
                    "currency": "CNY",
                    "price": round(price_v, 2),
                    "previous_close": round(prev_v, 2),
                    "change": chg,
                    "change_percent": pct,
                    "price_type": "live_daily_close",
                    "open": float(last_b["open"]),
                    "high": float(last_b["high"]),
                    "low": float(last_b["low"]),
                    "volume": int(last_b["volume"]),
                    # NEVER stitch mock valuation fields onto live daily close!
                    "market_cap": "—",
                    "pe_ttm": 0.0,
                    "pb": 0.0,
                    "turnover_rate": 0.0,
                }
                live_source = "公开日线收盘（实时报价暂不可用）"
                live_updated = f"{last_b['date']}T15:00:00+08:00"
        if live is not None:
            return {
                "data": StockData(**live),
                "request_id": request.state.request_id,
                "meta": {"source": live_source, "updated_at": live_updated, "is_mock": False},
                "error": None,
            }
    stock = provider.get(code)
    if stock is None:
        return fail(request, 404, "STOCK_NOT_FOUND", "未找到该代码的演示数据；可切换顶部「实时行情」模式查询全市场 A 股。")
    price, previous = Decimal(str(stock.price)), Decimal(str(stock.previous_close))
    change = price - previous
    percent = (change / previous * 100).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    latest = bars_for(code)[-1]
    return {"data": StockData(**vars(stock), change=float(change), change_percent=float(percent),
                             open=latest['open'], high=latest['high'], low=latest['low'], volume=latest['volume']),
            "request_id": request.state.request_id, "meta": metadata(), "error": None}


def envelope(request: Request, data):
    return {"data": data, "request_id": request.state.request_id, "meta": metadata(), "error": None}


def stock_exists(code: str, request: Request):
    if not re.fullmatch(r"[0-9]{6}", code):
        return fail(request, 400, "INVALID_STOCK_CODE", "请输入六位数字股票代码，例如 600519。")
    if code not in STOCKS:
        return fail(request, 404, "STOCK_NOT_FOUND", "未找到该代码的演示数据，请使用页面提供的示例股票。")
    return None


def _live_catalog_item(stock) -> tuple[dict, bool]:
    live_s = fetch_live_stock(stock.code)
    live_bars = fetch_live_bars(stock.code)
    is_live = live_s is not None or bool(live_bars)
    if live_s is not None:
        base = dict(live_s)
        base.setdefault("industry", stock.industry)
        base.setdefault("market", stock.market)
    elif live_bars:
        last_close = float(live_bars[-1]["close"])
        prev_close = float(live_bars[-2]["close"]) if len(live_bars) >= 2 else last_close
        base = {
            **vars(stock),
            "price": round(last_close, 2),
            "previous_close": round(prev_close, 2),
            "market_cap": "",
            "pe_ttm": 0.0,
            "pb": 0.0,
            "turnover_rate": 0.0,
        }
    else:
        base = {**vars(stock)}
    price = float(base.get("price") or 0.0)
    prev = float(base.get("previous_close") or price or 1.0)
    change = round(price - prev, 2)
    change_percent = round((price / prev - 1) * 100, 2) if prev else 0.0
    recent_bars = (live_bars[-20:] if live_bars else bars_for(stock.code)[-20:])
    sparkline = [b["close"] for b in recent_bars]
    return {
        **base,
        "change": change,
        "change_percent": change_percent,
        "sparkline": sparkline,
    }, is_live


# Static search route must be registered before /stocks/{code}.
@api.get("/api/stocks/search")
def search_stocks(request: Request, q: str = "", mode: str = "mock"):
    term = q.strip().lower()
    matched = [
        stock
        for stock in STOCKS.values()
        if not term or term in f"{stock.code} {stock.name} {stock.industry}".lower()
    ]
    if mode == "live":
        if matched:
            with ThreadPoolExecutor(max_workers=min(8, len(matched))) as pool:
                results = list(pool.map(_live_catalog_item, matched))
        else:
            results = []
        items = [item for item, _ in results]
        any_live = any(flag for _, flag in results)
        return {
            "data": items,
            "request_id": request.state.request_id,
            "meta": {
                "source": "东方财富 / 腾讯财经公开实时行情" if any_live else "StockInsight 本地快照（实时源暂不可用）",
                "updated_at": live_timestamp(),
                "is_mock": not any_live,
            },
            "error": None,
        }
    items = []
    for stock in matched:
        recent_bars = bars_for(stock.code)[-20:]
        sparkline = [b['close'] for b in recent_bars]
        items.append({
            **vars(stock),
            "change": round(stock.price - stock.previous_close, 2),
            "change_percent": round((stock.price / stock.previous_close - 1) * 100, 2),
            "sparkline": sparkline,
        })
    return envelope(request, items)


@api.get("/api/stocks/{code}/quotes")
def quotes(code: str, request: Request, period: str = "3m", start: str | None = None, end: str | None = None, mode: str = "mock"):
    if not re.fullmatch(r"[0-9]{6}", code):
        return fail(request, 400, "INVALID_STOCK_CODE", "请输入六位数字股票代码，例如 600519。")
    if period not in ('1m', '3m', '1y'):
        return fail(request, 400, "INVALID_PERIOD", "时间范围应为 1m、3m 或 1y。")
    if mode == "live":
        live_bars = fetch_live_bars(code)
        if live_bars is not None:
            sliced = live_bars[-{'1m': 22, '3m': 66, '1y': 252}[period]:]
            return {
                "data": {"code": code, "bars": sliced, "volume_unit": "手", "adjustment": "前复权（实时）", "data_version": "live-daily-v2"},
                "request_id": request.state.request_id,
                "meta": {"source": "东方财富公开日线（实时）", "updated_at": live_timestamp(), "is_mock": False},
                "error": None,
            }
    error = stock_exists(code, request)
    if error is not None:
        return error
    bars = bars_for(code)
    if start or end:
        try:
            from datetime import date
            lo = date.fromisoformat(start or bars[0]['date']).isoformat()
            hi = date.fromisoformat(end or bars[-1]['date']).isoformat()
            if lo > hi:
                raise ValueError()
        except ValueError:
            return fail(request, 400, "INVALID_DATE", "开始日期不能晚于结束日期，日期格式为 YYYY-MM-DD。")
        bars = [b for b in bars if lo <= b['date'] <= hi]
    else:
        bars = bars[-{'1m': 22, '3m': 66, '1y': 252}[period]:]
    return envelope(request, {"code": code, "bars": bars, "volume_unit": "手", "adjustment": "模拟未复权", "data_version": VERSION})


@api.get("/api/stocks/{code}/intraday")
def intraday(code: str, request: Request, mode: str = "live"):
    if not re.fullmatch(r"[0-9]{6}", code):
        return fail(request, 400, "INVALID_STOCK_CODE", "请输入六位数字股票代码，例如 600519。")
    if mode == "live":
        live = fetch_live_intraday(code)
        if live is not None:
            return {
                "data": live,
                "request_id": request.state.request_id,
                "meta": {"source": "东方财富实时分时行情", "updated_at": live_timestamp(), "is_mock": False},
                "error": None,
            }
    error = stock_exists(code, request)
    if error is not None:
        return error
    return envelope(request, mock_intraday_for(code))


@api.get("/api/stocks/{code}/capital-flow")
def capital_flow(code: str, request: Request, mode: str = "live", limit: int = 10):
    if not re.fullmatch(r"[0-9]{6}", code):
        return fail(request, 400, "INVALID_STOCK_CODE", "请输入六位数字股票代码，例如 600519。")
    lim = max(5, min(20, limit))
    if mode == "live":
        live = fetch_live_capital_flow(code, limit=lim)
        if live is not None:
            total_main = round(sum(r["main_net"] for r in live), 2)
            return {
                "data": {"code": code, "days": live, "total_main_net": total_main, "unit": "万元", "is_mock": False},
                "request_id": request.state.request_id,
                "meta": {"source": "东方财富主力资金流向（实时）", "updated_at": live_timestamp(), "is_mock": False},
                "error": None,
            }
    error = stock_exists(code, request)
    if error is not None:
        return error
    days = mock_capital_flow_for(code, limit=lim)
    return envelope(request, {"code": code, "days": days, "total_main_net": round(sum(r["main_net"] for r in days), 2), "unit": "万元", "is_mock": True})


BENCHMARKS = {
    "sh": ("1.000001", "上证指数 (000001.SH)"),
    "hs300": ("1.000300", "沪深300 (000300.SH)"),
    "cyb": ("0.399006", "创业板指 (399006.SZ)"),
}


@api.get("/api/stocks/{code}/benchmark")
def benchmark_compare(code: str, request: Request, period: str = "3m", mode: str = "live", index: str = "sh"):
    """个股 vs 大盘指数（上证指数/沪深300/创业板指）同期归一化收益对比与超额收益 Alpha。"""
    if not re.fullmatch(r"[0-9]{6}", code):
        return fail(request, 400, "INVALID_STOCK_CODE", "请输入六位数字股票代码。")
    count = {'1m': 22, '3m': 66, '1y': 252}.get(period, 66)
    secid_idx, idx_name = BENCHMARKS.get(index, BENCHMARKS["sh"])
    stock_bars = None
    index_bars = None
    is_mock = True
    if mode == "live":
        stock_bars = fetch_live_bars(code, limit=260)
        index_bars = fetch_live_bars(secid_idx.split(".")[1], limit=260, secid_override=secid_idx)
        if stock_bars and index_bars:
            is_mock = False
    if not stock_bars:
        error = stock_exists(code, request)
        if error is not None:
            return error
        stock_bars = bars_for(code)
    stock_bars = stock_bars[-count:]
    idx_map = {b["date"]: b["close"] for b in (index_bars or [])}

    # Align strictly by exact trading dates — NEVER synthesize fake index values on missing days!
    aligned = []
    s0 = stock_bars[0]["close"]
    i0 = idx_map.get(stock_bars[0]["date"])
    matched_idx_days = 0
    for b in stock_bars:
        s_pct = round((b["close"] / s0 - 1.0) * 100, 2)
        iv = idx_map.get(b["date"])
        if iv is not None and i0 is not None and i0 > 0:
            matched_idx_days += 1
            i_pct: float | None = round((iv / i0 - 1.0) * 100, 2)
            alpha_v: float | None = round(s_pct - i_pct, 2)
        else:
            i_pct = None
            alpha_v = None
        aligned.append(dict(date=b["date"], stock_pct=s_pct, index_pct=i_pct, alpha=alpha_v))

    last = aligned[-1]
    has_reliable_benchmark = (
        (i0 is not None)
        and (last["index_pct"] is not None)
        and (matched_idx_days / max(1, len(stock_bars)) >= 0.8)
    )
    return {
        "data": {
            "code": code,
            "benchmark_name": idx_name,
            "period": period,
            "stock_return": last["stock_pct"],
            "index_return": last["index_pct"] if has_reliable_benchmark else None,
            "alpha": last["alpha"] if has_reliable_benchmark else None,
            "has_reliable_benchmark": has_reliable_benchmark,
            "series": aligned,
            "is_mock": is_mock,
        },
        "request_id": request.state.request_id,
        "meta": {"source": "东方财富实时大盘对比" if not is_mock else "模拟大盘对比", "updated_at": live_timestamp() if not is_mock else MOCK_AS_OF, "is_mock": is_mock},
        "error": None,
    }


def _live_analysis_for(code: str, name: str, bars: list[dict]) -> dict:
    """Dynamically compute quantitative fusion score (-1..+1) for ANY 6-digit live A-share."""
    last = bars[-1]
    ma5 = last.get("ma5") or last["close"]
    ma20 = last.get("ma20") or last["close"]
    rsi = last.get("rsi") if last.get("rsi") is not None else 50.0
    macd_hist = last.get("macd_hist") or 0.0
    vol_ratio = last.get("vol_ratio") or 1.0

    clamp = lambda x: round(max(-1.0, min(1.0, x)), 4)
    trend_val = clamp(((ma5 - ma20) / max(0.01, ma20)) * 12.0)
    macd_val = clamp(macd_hist / max(0.05, last["close"] * 0.015))
    rsi_val = clamp((rsi - 50.0) / 30.0)
    vol_val = clamp((vol_ratio - 1.0) * 0.6 * (1.0 if last["close"] >= last["open"] else -1.0))

    factors = [
        {
            "key": "trend",
            "name": "均线趋势强度 (MA5/MA20)",
            "weight": 0.35,
            "value": trend_val,
            "contribution": round(trend_val * 0.35, 4),
            "reason": f"MA5 ({ma5:.2f}) {'高于' if ma5 >= ma20 else '低于'} MA20 ({ma20:.2f})，短期趋势{'偏强' if ma5 >= ma20 else '承压'}。",
        },
        {
            "key": "macd",
            "name": "MACD 动能柱",
            "weight": 0.25,
            "value": macd_val,
            "contribution": round(macd_val * 0.25, 4),
            "reason": f"最新 MACD 柱值 {macd_hist:+.3f}，多空动能{'偏向多头' if macd_hist >= 0 else '偏向空头'}。",
        },
        {
            "key": "rsi",
            "name": "RSI(14) 强弱动量",
            "weight": 0.20,
            "value": rsi_val,
            "contribution": round(rsi_val * 0.20, 4),
            "reason": f"RSI(14) 为 {rsi:.1f}，处于{'超买区' if rsi > 70 else '超卖区' if rsi < 30 else '健康中性区'}。",
        },
        {
            "key": "volume",
            "name": "量价协同 (量比)",
            "weight": 0.20,
            "value": vol_val,
            "contribution": round(vol_val * 0.20, 4),
            "reason": f"当日成交量为 20 日均量的 {vol_ratio:.2f} 倍{'（触发异常放量信号）' if last.get('vol_surge') else ''}。",
        },
    ]
    total = round(max(-1.0, min(1.0, sum(f["contribution"] for f in factors))), 4)
    verdict = "偏多" if total >= 0.18 else "偏空" if total <= -0.18 else "中性"
    risks = []
    if rsi > 72:
        risks.append(f"RSI(14) 达 {rsi:.1f}，短线存在技术面超买回调风险。")
    if last.get("vol_surge"):
        risks.append(f"最新交易日量比达 {vol_ratio:.2f}x，筹码换手放大，注意日内波动。")
    if ma5 < ma20:
        risks.append("MA5 位于 MA20 下方，均线尚未形成明确多头排列。")
    if not risks:
        risks.append("技术面暂无极端超买或放量破位信号，仍需关注大盘系统性波动。")

    return {
        "code": code,
        "name": name,
        "score": total,
        "verdict": verdict,
        "summary": f"基于 {last['date']} 真实 A 股日线量化特征实算：{name} ({code}) 综合因子得分 {total:+.2f}（{verdict}）。",
        "factors": factors,
        "risks": risks,
        "as_of": last["date"],
        "data_version": "live-quant-v3",
        "rule_version": "live-quant-1.0",
    }


@api.get("/api/stocks/{code}/news")
def news(code: str, request: Request):
    error = stock_exists(code, request)
    return error if error is not None else envelope(request, news_for(code))


@api.get("/api/stocks/{code}/analysis")
def analysis_preview(code: str, request: Request, mode: str = "mock"):
    if not re.fullmatch(r"[0-9]{6}", code):
        return fail(request, 400, "INVALID_STOCK_CODE", "请输入六位数字股票代码。")
    if mode == "live" or code not in STOCKS:
        live_bars = fetch_live_bars(code, limit=260)
        if live_bars:
            info = fetch_live_stock(code)
            name = (info or {}).get("name") or (STOCKS[code].name if code in STOCKS else f"A股 {code}")
            return {
                "data": _live_analysis_for(code, name, live_bars),
                "request_id": request.state.request_id,
                "meta": {"source": "实时量化因子引擎", "updated_at": live_timestamp(), "is_mock": False},
                "error": None,
            }
    error = stock_exists(code, request)
    return error if error is not None else envelope(request, analysis_for(code))


@api.post("/api/stocks/{code}/analysis")
def create_analysis(code: str, request: Request):
    error = stock_exists(code, request)
    return error if error is not None else envelope(request, save_record(code, 'analysis', analysis_for(code), now()))


@api.get("/api/stocks/{code}/fusion")
def multimodal_fusion(
    code: str,
    request: Request,
    mode: str = "live",
    anchor_time: str | None = None,
    refresh_news: bool = False,
    timescale: str = "1d",
):
    """Step 3/4/5: Cross-Modal Temporal Alignment, ML Fusion, 40-Agent Swarm, RAG CIO & Debate."""
    if not re.fullmatch(r"[0-9]{6}", code):
        return fail(request, 400, "INVALID_STOCK_CODE", "请输入六位数字股票代码。")
    ts = "30m" if timescale == "30m" else "1d"

    bars = None
    stock_name = STOCKS[code].name if code in STOCKS else f"A股 {code}"
    is_mock = True

    if mode == "live":
        live_bars = fetch_live_bars_30m(code, limit=640) if ts == "30m" else fetch_live_bars(code, limit=260)
        if live_bars:
            bars = live_bars
            is_mock = False
            info = fetch_live_stock(code)
            if info and info.get("name"):
                stock_name = info["name"]

    if not bars:
        error = stock_exists(code, request)
        if error is not None:
            return error
        bars = bars_for(code)

    # Filter by anchor_time in SQL BEFORE LIMIT so newer news never crowds out historical news!
    intel_res = query_intel(query=code, limit=30, before=anchor_time)
    intel_rows = intel_res.get("items", [])
    db_future_excluded = int(intel_res.get("future_excluded") or 0)
    if (len(intel_rows) < 3 or refresh_news) and mode == "live" and not anchor_time:
        try:
            fetch_and_store_intel(code, sources=["eastmoney_news", "cninfo_ann"], limit=10)
            intel_res = query_intel(query=code, limit=30, before=anchor_time)
            intel_rows = intel_res.get("items", [])
            db_future_excluded = int(intel_res.get("future_excluded") or 0)
        except Exception:
            pass

    if not intel_rows and db_future_excluded == 0 and code in STOCKS:
        intel_rows = news_for(code)

    payload = run_multimodal_fusion(
        code=code,
        name=stock_name,
        bars=bars,
        raw_news=intel_rows,
        anchor_time=anchor_time,
        llm_api_key=request.headers.get("x-llm-api-key"),
        llm_base_url=request.headers.get("x-llm-base-url"),
        llm_model=request.headers.get("x-llm-model"),
        timescale=ts,
    )
    if db_future_excluded > 0:
        payload["alignment"]["excluded_future_count"] = (
            payload["alignment"].get("excluded_future_count", 0) + db_future_excluded
        )
    payload["is_mock"] = is_mock

    return {
        "data": payload,
        "request_id": request.state.request_id,
        "meta": {
            "source": "跨模态融合引擎（实时行情 + 场外情报对齐）" if not is_mock else "跨模态融合引擎（模拟行情）",
            "updated_at": live_timestamp() if not is_mock else MOCK_AS_OF,
            "is_mock": is_mock,
        },
        "error": None,
    }


@api.post("/api/stocks/{code}/refresh")
def refresh(code: str, request: Request):
    error = stock_exists(code, request)
    return error if error is not None else envelope(request, {"status": "completed", "code": code, "refreshed_at": now(), "message": "已重新读取固定模拟快照，数据时间不变。"})


class BacktestInput(BaseModel):
    code: str
    start: str
    end: str
    capital: float = Field(default=100000, ge=1000, le=100000000)
    position: float = Field(default=.8, gt=0, le=1)
    stop_loss: float = Field(default=.08, gt=0, le=.5)
    take_profit: float = Field(default=.2, gt=0, le=2)
    fee_bps: float = Field(default=3, ge=0, le=100)
    slippage_bps: float = Field(default=5, ge=0, le=100)

    @model_validator(mode='after')
    def validate_dates(self):
        from datetime import date
        lo, hi = date.fromisoformat(self.start), date.fromisoformat(self.end)
        if lo > hi:
            raise ValueError('date order')
        if lo < date.fromisoformat(bars_for(next(iter(STOCKS)))[0]['date']) or hi > END:
            raise ValueError('date outside snapshot')
        return self


@api.post("/api/backtests")
def create_backtest(body: BacktestInput, request: Request):
    error = stock_exists(body.code, request)
    if error is not None:
        return error
    try:
        result = run_backtest(body.code, body.model_dump(exclude={'code'}))
    except ValueError as exc:
        return fail(request, 400, "INSUFFICIENT_DATA", str(exc))
    return envelope(request, save_record(body.code, 'backtest', result, now()))


class MultimodalBacktestInput(BaseModel):
    code: str
    mode: str = "live"
    start: str = ""
    end: str = ""
    capital: float = Field(default=500000, ge=1000, le=100000000)
    position: float = Field(default=0.8, gt=0, le=1)
    position_mode: str = "fixed"
    stop_loss: float = Field(default=0.08, ge=0.01, le=0.5)
    take_profit: float = Field(default=0.18, ge=0.02, le=2.0)
    buy_csi_threshold: float = Field(default=55.0, ge=35.0, le=85.0)
    sell_csi_threshold: float = Field(default=45.0, ge=15.0, le=65.0)
    fee_bps: float = Field(default=3.0, ge=0, le=100)
    slippage_bps: float = Field(default=5.0, ge=0, le=100)


@api.post("/api/backtests/multimodal")
def create_multimodal_backtest(body: MultimodalBacktestInput, request: Request):
    """Step 5: End-to-End Multimodal Signal & Strictly Causal Historical Backtest (vs HS300 & Buy-Hold)."""
    if not re.fullmatch(r"[0-9]{6}", body.code):
        return fail(request, 400, "INVALID_STOCK_CODE", "请输入六位数字股票代码。")

    bars = None
    hs300_bars = None
    stock_name = STOCKS[body.code].name if body.code in STOCKS else f"A股 {body.code}"
    is_mock = True

    if body.mode == "live":
        live_bars = fetch_live_bars(body.code, limit=260)
        if live_bars:
            bars = live_bars
            is_mock = False
            info = fetch_live_stock(body.code)
            if info and info.get("name"):
                stock_name = info["name"]
            hs300_bars = fetch_live_bars("000300", limit=260, secid_override="1.000300")

    if not bars:
        error = stock_exists(body.code, request)
        if error is not None:
            return error
        bars = bars_for(body.code)

    bt_before = f"{body.end} 15:00" if body.end else None
    intel_rows = query_intel(query=body.code, limit=500, before=bt_before).get("items", [])
    if len(intel_rows) < 3 and body.mode == "live" and not body.end:
        try:
            fetch_and_store_intel(body.code, sources=["eastmoney_news", "cninfo_ann"], limit=10)
            intel_rows = query_intel(query=body.code, limit=500, before=bt_before).get("items", [])
        except Exception:
            pass
    if not intel_rows and body.code in STOCKS:
        intel_rows = news_for(body.code)

    try:
        result = run_multimodal_backtest(
            code=body.code,
            name=stock_name,
            bars=bars,
            raw_news=intel_rows,
            hs300_bars=hs300_bars,
            params=body.model_dump(exclude={"code", "mode"}),
            is_mock=is_mock,
        )
    except ValueError as exc:
        return fail(request, 400, "INSUFFICIENT_DATA", str(exc))

    saved = save_record(body.code, "backtest", result, now())
    return {
        "data": saved,
        "request_id": request.state.request_id,
        "meta": {
            "source": "多模态历史回测引擎（LightGBM+融合模型 + 沪深300基准）" if not is_mock else "多模态历史回测引擎（模拟快照）",
            "updated_at": live_timestamp() if not is_mock else MOCK_AS_OF,
            "is_mock": is_mock,
        },
        "error": None,
    }


class PortfolioEvalInput(BaseModel):
    codes: List[str] = Field(default_factory=lambda: ["600519", "300750", "002594", "600036", "601318", "000858"])
    mode: str = "live"
    capital: float = Field(default=500000, ge=10000, le=100000000)
    position: float = Field(default=0.85, gt=0.1, le=1.0)
    position_mode: str = "fixed"
    stop_loss: float = Field(default=0.08, ge=0.01, le=0.5)
    take_profit: float = Field(default=0.18, ge=0.02, le=2.0)


@api.post("/api/backtests/portfolio-eval")
def portfolio_backtest_eval(body: PortfolioEvalInput, request: Request):
    """Run strictly causal Walk-Forward backtest across multiple A-share stocks for cross-stock validation."""
    codes = [c for c in body.codes if re.fullmatch(r"[0-9]{6}", c)][:8]
    if not codes:
        return fail(request, 400, "INVALID_STOCK_CODE", "请提供至少一个有效的六位股票代码。")

    hs300_bars = fetch_live_bars("000300", limit=260, secid_override="1.000300") if body.mode == "live" else None

    def _eval_one(code: str) -> dict | None:
        bars = fetch_live_bars(code, limit=260) if body.mode == "live" else None
        is_mock = False
        if not bars:
            if code not in STOCKS:
                return None
            bars = bars_for(code)
            is_mock = True
        info = fetch_live_stock(code) if not is_mock else None
        sname = (info or {}).get("name") or (STOCKS[code].name if code in STOCKS else code)
        intel_rows = query_intel(query=code, limit=300).get("items", [])
        if not intel_rows and code in STOCKS:
            intel_rows = news_for(code)
        try:
            res = run_multimodal_backtest(
                code=code,
                name=sname,
                bars=bars,
                raw_news=intel_rows,
                hs300_bars=hs300_bars,
                params={
                    "capital": body.capital,
                    "position": body.position,
                    "position_mode": body.position_mode,
                    "stop_loss": body.stop_loss,
                    "take_profit": body.take_profit,
                },
                is_mock=is_mock,
            )
            m = res["metrics"]
            return {
                "code": code,
                "name": sname,
                "start": res["start"],
                "end": res["end"],
                "trading_days": res["trading_days"],
                "strategy_return_pct": m["total_return_pct"],
                "buy_hold_return_pct": m["buy_hold_return_pct"],
                "hs300_return_pct": m["hs300_return_pct"],
                "excess_vs_bh_pct": m["excess_vs_buy_hold_pct"],
                "max_drawdown_pct": m["max_drawdown_pct"],
                "sharpe_ratio": m["sharpe_ratio"],
                "calmar_ratio": m["calmar_ratio"],
                "win_rate_pct": m["win_rate_pct"],
                "trades": m["trades"],
                "ml_rank_ic": (res.get("feedback_loop", {}).get("ml_oos_metrics") or {}).get("rank_ic"),
                "ml_auc": (res.get("feedback_loop", {}).get("ml_oos_metrics") or {}).get("auc"),
            }
        except Exception:
            return None

    with ThreadPoolExecutor(max_workers=min(6, len(codes))) as pool:
        rows = [r for r in pool.map(_eval_one, codes) if r is not None]

    if not rows:
        return fail(request, 500, "EVAL_FAILED", "多股回测未能获取足够历史行情。")

    avg_strat = round(sum(r["strategy_return_pct"] for r in rows) / len(rows), 2)
    avg_bh = round(sum(r["buy_hold_return_pct"] for r in rows) / len(rows), 2)
    avg_dd = round(sum(r["max_drawdown_pct"] for r in rows) / len(rows), 2)
    avg_sharpe = round(sum(r["sharpe_ratio"] for r in rows) / len(rows), 2)
    beat_bh_count = sum(1 for r in rows if r["strategy_return_pct"] > r["buy_hold_return_pct"])

    return {
        "data": {
            "stocks": rows,
            "summary": {
                "stock_count": len(rows),
                "avg_strategy_return_pct": avg_strat,
                "avg_buy_hold_return_pct": avg_bh,
                "avg_excess_vs_bh_pct": round(avg_strat - avg_bh, 2),
                "avg_max_drawdown_pct": avg_dd,
                "avg_sharpe_ratio": avg_sharpe,
                "beat_buy_hold_count": beat_bh_count,
            },
        },
        "request_id": request.state.request_id,
        "meta": {"source": "多股池 Walk-Forward 样本外实证引擎", "updated_at": live_timestamp(), "is_mock": False},
        "error": None,
    }


@api.get("/api/backtests/{record_id}")
def get_backtest(record_id: str, request: Request):
    record = next((r for r in read_records() if r['id'] == record_id and r['kind'] == 'backtest'), None)
    return envelope(request, record) if record else fail(request, 404, "NOT_FOUND", "未找到该模拟回测记录。")


@api.get("/api/records")
def records(request: Request, code: str | None = None):
    return envelope(request, read_records(code))


def _live_screener_item(item: dict) -> tuple[dict, bool]:
    code = item["code"]
    live_s = fetch_live_stock(code)
    live_bars = fetch_live_bars(code)
    is_live = live_s is not None or bool(live_bars)
    out = dict(item)
    if live_s is not None:
        price = float(live_s.get("price") or out["price"])
        prev = float(live_s.get("previous_close") or price or 1.0)
        out["price"] = round(price, 2)
        out["change_percent"] = round((price / prev - 1) * 100, 2) if prev else 0.0
        out["pe_ttm"] = float(live_s.get("pe_ttm") or 0.0)
        out["pb"] = float(live_s.get("pb") or 0.0)
        out["turnover_rate"] = float(live_s.get("turnover_rate") or 0.0)
        out["market_cap"] = str(live_s.get("market_cap") or "")
    elif live_bars:
        price = float(live_bars[-1]["close"])
        prev = float(live_bars[-2]["close"]) if len(live_bars) >= 2 else price
        out["price"] = round(price, 2)
        out["change_percent"] = round((price / prev - 1) * 100, 2) if prev else 0.0
        out["pe_ttm"] = 0.0
        out["pb"] = 0.0
        out["turnover_rate"] = 0.0
        out["market_cap"] = ""
    if live_bars and len(live_bars) >= 20:
        last = live_bars[-1]
        ma5 = last.get("ma5")
        ma20 = last.get("ma20")
        rsi = last.get("rsi")
        out["ma5"] = ma5
        out["ma20"] = ma20
        out["rsi"] = rsi
        out["macd_hist"] = last.get("macd_hist")
        out["vol_ratio"] = last.get("vol_ratio") or out.get("vol_ratio")
        if ma5 is not None and ma20 is not None:
            out["golden_cross"] = bool(ma5 > ma20)
            out["above_ma20"] = bool(last["close"] > ma20)
        live_rep = _live_analysis_for(code, out["name"], live_bars)
        out["score"] = live_rep["score"]
        out["verdict"] = live_rep["verdict"]
        out["sparkline"] = [b["close"] for b in live_bars[-20:]]
    return out, is_live


@api.get("/api/screener")
def screener(request: Request, mode: str = "mock"):
    base_items = screener_items()
    if mode == "live" and base_items:
        with ThreadPoolExecutor(max_workers=min(8, len(base_items))) as pool:
            results = list(pool.map(_live_screener_item, base_items))
        items = [it for it, _ in results]
        any_live = any(flag for _, flag in results)
        return {
            "data": items,
            "request_id": request.state.request_id,
            "meta": {
                "source": "东方财富 / 腾讯财经公开实时行情" if any_live else "StockInsight 本地快照（实时源暂不可用）",
                "updated_at": live_timestamp(),
                "is_mock": not any_live,
            },
            "error": None,
        }
    return envelope(request, base_items)


class HoldingInput(BaseModel):
    code: str
    shares: int = Field(ge=0, le=100000000)
    avg_cost: float = Field(gt=0, le=1000000)
    name: str | None = None
    industry: str | None = None


def _live_price_pair(code: str, fallback_price: float) -> tuple[float, float, bool]:
    live_s = fetch_live_stock(code)
    if live_s is not None:
        p = float(live_s.get("price") or fallback_price)
        prev = float(live_s.get("previous_close") or p)
        return round(p, 2), round(prev, 2), True
    live_bars = fetch_live_bars(code)
    if live_bars:
        p = float(live_bars[-1]["close"])
        prev = float(live_bars[-2]["close"]) if len(live_bars) >= 2 else p
        return round(p, 2), round(prev, 2), True
    s = STOCKS.get(code)
    if s:
        return s.price, s.previous_close, False
    return fallback_price, fallback_price, False


@api.get("/api/portfolio")
def get_portfolio(request: Request, mode: str = "mock"):
    rows = read_holdings()
    live_map: dict[str, tuple[float, float, bool]] = {}
    if mode == "live" and rows:
        unique_codes = list({h["code"]: h["avg_cost"] for h in rows}.items())
        with ThreadPoolExecutor(max_workers=min(8, len(unique_codes))) as pool:
            fetched = list(pool.map(lambda kv: (kv[0], _live_price_pair(kv[0], kv[1])), unique_codes))
        live_map = {code: pair for code, pair in fetched}

    enriched = []
    any_live = False
    for h in rows:
        if mode == "live" and h["code"] in live_map:
            price, prev, is_live = live_map[h["code"]]
            any_live = any_live or is_live
        else:
            s = STOCKS.get(h["code"])
            price = s.price if s else h["avg_cost"]
            prev = s.previous_close if s else price
        market_value = round(price * h["shares"], 2)
        cost_value = round(h["avg_cost"] * h["shares"], 2)
        pnl = round(market_value - cost_value, 2)
        pnl_pct = round((pnl / cost_value) * 100, 2) if cost_value else 0.0
        day_pnl = round((price - prev) * h["shares"], 2)
        enriched.append({**h, "price": price, "market_value": market_value, "cost_value": cost_value, "pnl": pnl, "pnl_pct": pnl_pct, "day_pnl": day_pnl})
    if mode == "live":
        return {
            "data": enriched,
            "request_id": request.state.request_id,
            "meta": {
                "source": "东方财富 / 腾讯财经公开实时行情" if any_live or not rows else "StockInsight 本地快照（实时源暂不可用）",
                "updated_at": live_timestamp(),
                "is_mock": not (any_live or not rows),
            },
            "error": None,
        }
    return envelope(request, enriched)


@api.post("/api/portfolio")
def save_holding(body: HoldingInput, request: Request, mode: str = "mock"):
    if not re.fullmatch(r"[0-9]{6}", body.code):
        return fail(request, 400, "INVALID_STOCK_CODE", "请输入六位数字股票代码。")
    s = STOCKS.get(body.code)
    name = body.name or (s.name if s else body.code)
    industry = body.industry or (s.industry if s else "A股")
    upsert_holding(body.code, name, industry, body.shares, body.avg_cost, now())
    return get_portfolio(request, mode=mode)


@api.delete("/api/portfolio/{code}")
def remove_holding(code: str, request: Request, mode: str = "mock"):
    delete_holding(code)
    return get_portfolio(request, mode=mode)


class AiChatInput(BaseModel):
    code: str
    question: str = Field(min_length=1, max_length=300)
    mode: str = "mock"


@api.post("/api/ai/chat")
def ai_chat(body: AiChatInput, request: Request):
    if not re.fullmatch(r"[0-9]{6}", body.code):
        return fail(request, 400, "INVALID_STOCK_CODE", "请输入六位数字股票代码。")
    stock_dict = None
    bars = None
    is_live = False
    if body.mode == "live":
        stock_dict = fetch_live_stock(body.code)
        bars = fetch_live_bars(body.code)
        if stock_dict is None and bars:
            last_b = bars[-1]
            prev_b = bars[-2] if len(bars) >= 2 else last_b
            price_v = float(last_b["close"])
            prev_v = float(prev_b["close"]) or price_v or 1.0
            base = STOCKS.get(body.code)
            stock_dict = {
                "code": body.code,
                "name": base.name if base else body.code,
                "market": base.market if base else ("上海证券交易所" if body.code.startswith("6") else "深圳证券交易所"),
                "industry": base.industry if base else "A股",
                "price": round(price_v, 2),
                "previous_close": round(prev_v, 2),
                "change_percent": round((price_v / prev_v - 1) * 100, 2),
                "pe_ttm": 0.0,
                "pb": 0.0,
                "turnover_rate": 0.0,
            }
        if stock_dict is not None and bars:
            is_live = True
    if not is_live:
        if body.code not in STOCKS:
            return fail(request, 404, "STOCK_NOT_FOUND", "未找到该股票数据，请先在行情页查询有效股票。")
        s = STOCKS[body.code]
        stock_dict = {**vars(s), "change_percent": round((s.price / s.previous_close - 1) * 100, 2)}
        bars = bars_for(body.code)
    return {
        "data": diagnose_stock(stock_dict, bars, body.question),
        "request_id": request.state.request_id,
        "meta": {
            "source": "实时量化诊股引擎（东方财富 / 腾讯财经）" if is_live else MOCK_SOURCE,
            "updated_at": live_timestamp() if is_live else MOCK_AS_OF,
            "is_mock": not is_live,
        },
        "error": None,
    }


# ============================================================================
# Part 2: 真实 A 股场外信息源（抓取、清洗去重入库、多源聚合、订阅与定时轮询）
# ============================================================================
class IntelFetchInput(BaseModel):
    query: str = Field(min_length=1, max_length=60)
    sources: List[str] | None = None
    limit: int = Field(default=15, ge=1, le=30)


class SubscriptionInput(BaseModel):
    query: str = Field(min_length=1, max_length=60)
    label: str | None = Field(default=None, max_length=60)
    sources: List[str] | None = None
    interval_minutes: int = Field(default=15, ge=1, le=1440)
    enabled: bool = True
    fetch_now: bool = True


@api.post("/api/intel/fetch")
def intel_fetch(body: IntelFetchInput, request: Request):
    stats = fetch_and_store_intel(body.query, sources=body.sources, limit=body.limit)
    return {
        "data": stats,
        "request_id": request.state.request_id,
        "meta": {"source": "东方财富资讯 + 巨潮资讯公告（真实场外源）", "updated_at": now(), "is_mock": False},
        "error": None,
    }


@api.get("/api/intel")
def intel_list(
    request: Request,
    query: str | None = None,
    source: str = "all",
    sort: str = "time",
    limit: int = 60,
):
    data = query_intel(query=query, source=source, sort=sort, limit=max(1, min(200, limit)))
    return {
        "data": data,
        "request_id": request.state.request_id,
        "meta": {"source": "场外公开情报库", "updated_at": now(), "is_mock": False},
        "error": None,
    }


@api.get("/api/intel/subscriptions")
def intel_subscriptions_get(request: Request):
    return {
        "data": list_subscriptions(),
        "request_id": request.state.request_id,
        "meta": {"source": "情报订阅管理", "updated_at": now(), "is_mock": False},
        "error": None,
    }


@api.post("/api/intel/subscriptions")
def intel_subscriptions_create(body: SubscriptionInput, request: Request):
    sub = upsert_subscription(
        query=body.query,
        label=body.label,
        sources=body.sources,
        interval_minutes=body.interval_minutes,
        enabled=body.enabled,
    )
    fetch_stats = None
    if body.fetch_now:
        fetch_stats = fetch_and_store_intel(sub["query"], sources=sub["sources"], limit=15)
    subs = list_subscriptions()
    updated_sub = next((s for s in subs if s["query"] == sub["query"]), sub)
    return {
        "data": {"subscription": updated_sub, "fetch_stats": fetch_stats, "subscriptions": subs},
        "request_id": request.state.request_id,
        "meta": {"source": "情报订阅管理", "updated_at": now(), "is_mock": False},
        "error": None,
    }


@api.delete("/api/intel/subscriptions/{sub_id}")
def intel_subscriptions_delete(sub_id: int, request: Request):
    subs = delete_subscription(sub_id)
    return {
        "data": subs,
        "request_id": request.state.request_id,
        "meta": {"source": "情报订阅管理", "updated_at": now(), "is_mock": False},
        "error": None,
    }


async def _subscription_scheduler_loop():
    """轻量级后台定时轮询：按每条订阅设定的 interval_minutes 自动抓取新情报。"""
    tz = timezone(timedelta(hours=8))
    while True:
        await asyncio.sleep(60)
        try:
            subs = list_subscriptions()
            current = datetime.now(tz)
            for s in subs:
                if not s.get("enabled"):
                    continue
                last = s.get("last_fetched_at") or ""
                due = True
                if last:
                    try:
                        last_dt = datetime.strptime(last[:19], "%Y-%m-%d %H:%M:%S").replace(tzinfo=tz)
                        due = (current - last_dt).total_seconds() >= int(s["interval_minutes"]) * 60
                    except Exception:
                        due = True
                if due:
                    stats = await asyncio.to_thread(
                        fetch_and_store_intel, s["query"], s["sources"], 15
                    )
                    logger.info(
                        "auto_poll query=%s fetched=%s inserted=%s skipped=%s",
                        s["query"], stats["fetched"], stats["inserted"], stats["skipped"],
                    )
        except Exception:
            logger.exception("subscription_scheduler_tick_failed")


@api.on_event("startup")
async def _start_scheduler():
    if os.getenv("DISABLE_INTEL_SCHEDULER") != "1":
        asyncio.create_task(_subscription_scheduler_loop())


# Search is a reserved static endpoint; put it ahead of /stocks/{code}.
api.router.routes.sort(key=lambda route: 0 if getattr(route, 'path', '') == '/api/stocks/search' else 1)

# Wrap the whole app so error responses also receive CORS headers.
origins = [origin.strip().rstrip('/') for origin in os.getenv("ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",") if origin.strip()]
if os.getenv('APP_ENV') == 'production' and (not os.getenv('ALLOWED_ORIGINS') or '*' in origins):
    raise RuntimeError('Production requires explicit ALLOWED_ORIGINS; wildcard origins are not permitted.')
app = CORSMiddleware(api, allow_origins=origins, allow_methods=["GET", "POST", "DELETE"],
                     allow_headers=["Accept", "Content-Type"], expose_headers=["X-Request-ID"])

