import asyncio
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
from .live_market import fetch_live_bars, fetch_live_stock, live_timestamp
from .research import (
    bars_for,
    news_for,
    analysis_for,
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
                    "price_type": "live_quote",
                    "open": float(last_b["open"]),
                    "high": float(last_b["high"]),
                    "low": float(last_b["low"]),
                    "volume": int(last_b["volume"]),
                    "market_cap": base.market_cap if base else "—",
                    "pe_ttm": base.pe_ttm if base else 0.0,
                    "pb": base.pb if base else 0.0,
                    "turnover_rate": base.turnover_rate if base else 0.0,
                }
        if live is not None:
            return {
                "data": StockData(**live),
                "request_id": request.state.request_id,
                "meta": {"source": "东方财富公开行情（实时）", "updated_at": live_timestamp(), "is_mock": False},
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


# Static search route must be registered before /stocks/{code}.
@api.get("/api/stocks/search")
def search_stocks(request: Request, q: str = ""):
    term = q.strip().lower()
    items = []
    for stock in STOCKS.values():
        if not term or term in f'{stock.code} {stock.name} {stock.industry}'.lower():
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
                "data": {"code": code, "bars": sliced, "volume_unit": "手", "adjustment": "前复权（实时）", "data_version": "live-daily-v1"},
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


@api.get("/api/stocks/{code}/news")
def news(code: str, request: Request):
    error = stock_exists(code, request)
    return error if error is not None else envelope(request, news_for(code))


@api.get("/api/stocks/{code}/analysis")
def analysis_preview(code: str, request: Request):
    error = stock_exists(code, request)
    return error if error is not None else envelope(request, analysis_for(code))


@api.post("/api/stocks/{code}/analysis")
def create_analysis(code: str, request: Request):
    error = stock_exists(code, request)
    return error if error is not None else envelope(request, save_record(code, 'analysis', analysis_for(code), now()))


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


@api.get("/api/backtests/{record_id}")
def get_backtest(record_id: str, request: Request):
    record = next((r for r in read_records() if r['id'] == record_id and r['kind'] == 'backtest'), None)
    return envelope(request, record) if record else fail(request, 404, "NOT_FOUND", "未找到该模拟回测记录。")


@api.get("/api/records")
def records(request: Request, code: str | None = None):
    return envelope(request, read_records(code))


@api.get("/api/screener")
def screener(request: Request):
    return envelope(request, screener_items())


class HoldingInput(BaseModel):
    code: str
    shares: int = Field(ge=0, le=100000000)
    avg_cost: float = Field(gt=0, le=1000000)
    name: str | None = None
    industry: str | None = None


@api.get("/api/portfolio")
def get_portfolio(request: Request):
    rows = read_holdings()
    enriched = []
    for h in rows:
        s = STOCKS.get(h['code'])
        price = s.price if s else h['avg_cost']
        prev = s.previous_close if s else price
        market_value = round(price * h['shares'], 2)
        cost_value = round(h['avg_cost'] * h['shares'], 2)
        pnl = round(market_value - cost_value, 2)
        pnl_pct = round((pnl / cost_value) * 100, 2) if cost_value else 0.0
        day_pnl = round((price - prev) * h['shares'], 2)
        enriched.append({**h, "price": price, "market_value": market_value, "cost_value": cost_value, "pnl": pnl, "pnl_pct": pnl_pct, "day_pnl": day_pnl})
    return envelope(request, enriched)


@api.post("/api/portfolio")
def save_holding(body: HoldingInput, request: Request):
    if not re.fullmatch(r"[0-9]{6}", body.code):
        return fail(request, 400, "INVALID_STOCK_CODE", "请输入六位数字股票代码。")
    s = STOCKS.get(body.code)
    name = body.name or (s.name if s else body.code)
    industry = body.industry or (s.industry if s else "A股")
    upsert_holding(body.code, name, industry, body.shares, body.avg_cost, now())
    return get_portfolio(request)


@api.delete("/api/portfolio/{code}")
def remove_holding(code: str, request: Request):
    delete_holding(code)
    return get_portfolio(request)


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
    if body.mode == "live":
        stock_dict = fetch_live_stock(body.code)
        bars = fetch_live_bars(body.code)
    if stock_dict is None or bars is None:
        if body.code not in STOCKS:
            return fail(request, 404, "STOCK_NOT_FOUND", "未找到该股票数据，请先在行情页查询有效股票。")
        s = STOCKS[body.code]
        stock_dict = {**vars(s), "change_percent": round((s.price / s.previous_close - 1) * 100, 2)}
        bars = bars_for(body.code)
    return envelope(request, diagnose_stock(stock_dict, bars, body.question))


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
        "meta": {"source": "SQLite 真实场外情报库", "updated_at": now(), "is_mock": False},
        "error": None,
    }


@api.get("/api/intel/subscriptions")
def intel_subscriptions_get(request: Request):
    return {
        "data": list_subscriptions(),
        "request_id": request.state.request_id,
        "meta": {"source": "SQLite 订阅管理", "updated_at": now(), "is_mock": False},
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
        "meta": {"source": "SQLite 订阅管理", "updated_at": now(), "is_mock": False},
        "error": None,
    }


@api.delete("/api/intel/subscriptions/{sub_id}")
def intel_subscriptions_delete(sub_id: int, request: Request):
    subs = delete_subscription(sub_id)
    return {
        "data": subs,
        "request_id": request.state.request_id,
        "meta": {"source": "SQLite 订阅管理", "updated_at": now(), "is_mock": False},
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

