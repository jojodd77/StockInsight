"""Deterministic mock market data and a causal, long-only research simulator.
Nothing in this module is a live quote, real news item or investment forecast.
"""
import hashlib
import json
import math
import os
import random
import sqlite3
import statistics
from datetime import date, timedelta
from contextlib import closing
from pathlib import Path
from uuid import uuid4

from .provider import STOCKS, MOCK_AS_OF

VERSION = 'mock-daily-v2'
RULE_VERSION = 'ma-trend-v1'
END = date.fromisoformat(MOCK_AS_OF[:10])


def bars_for(code: str) -> list[dict]:
    stock = STOCKS[code]
    rng = random.Random(int(code))
    dates = []
    cursor = END
    while len(dates) < 280:
        if cursor.weekday() < 5:
            dates.append(cursor.isoformat())
        cursor -= timedelta(days=1)
    dates.reverse()
    values = [stock.price * (.92 + .035 * math.sin(i * .11 + int(code[-2:])) + .02 * math.sin(i * .43) + .07 * i / 279 + rng.uniform(-.007, .007)) for i in range(280)]
    values[-2:] = [stock.previous_close, stock.price]
    bars = []
    closes = []
    volumes = []
    ema12 = None
    ema26 = None
    dea = None
    is_20_board = code.startswith(('300', '301', '688', '689'))
    limit_thresh = 0.195 if is_20_board else 0.097
    for i, (day, close) in enumerate(zip(dates, values)):
        previous = values[i - 1] if i else close
        op = round(previous * (1 + rng.uniform(-.006, .006)), 2)
        close = round(close, 2)
        hi = round(max(op, close) * (1 + rng.uniform(.001, .014)), 2)
        low = round(min(op, close) * (1 - rng.uniform(.001, .014)), 2)
        vol = rng.randint(20000, 120000)
        prev_c = closes[-1] if closes else op
        closes.append(close)
        volumes.append(vol)
        window = closes[-20:]
        ma5 = round(statistics.mean(closes[-5:]), 4) if i >= 4 else None
        ma10 = round(statistics.mean(closes[-10:]), 4) if i >= 9 else None
        ma20 = round(statistics.mean(window), 4) if i >= 19 else None
        sd = statistics.pstdev(window) if i >= 19 else None
        diffs = [closes[j] - closes[j - 1] for j in range(max(1, i - 13), i + 1)]
        gains, losses = sum(max(0, d) for d in diffs), sum(max(0, -d) for d in diffs)
        rsi = (100 * gains / (gains + losses) if gains + losses else 50) if i >= 14 else None
        ema12 = close if ema12 is None else ema12 * 11 / 13 + close * 2 / 13
        ema26 = close if ema26 is None else ema26 * 25 / 27 + close * 2 / 27
        dif = ema12 - ema26
        dea = dif if dea is None else dea * 8 / 10 + dif * 2 / 10
        hist = 2 * (dif - dea)
        pct_change = (close / prev_c - 1.0) if prev_c > 0 else 0.0
        vol_ma20 = statistics.mean(volumes[-20:]) if len(volumes) >= 5 else max(vol, 1)
        vol_ratio = vol / max(vol_ma20, 1.0)
        vol_surge = i >= 10 and vol_ratio >= 1.65
        limit_flag = 'UP' if (i >= 1 and pct_change >= limit_thresh) else 'DOWN' if (i >= 1 and pct_change <= -limit_thresh) else None
        bars.append(dict(date=day, open=op, high=hi, low=low, close=close,
                         volume=vol, ma5=ma5, ma10=ma10, ma20=ma20,
                         boll_upper=round(ma20 + 2 * sd, 4) if sd is not None else None,
                         boll_lower=round(ma20 - 2 * sd, 4) if sd is not None else None,
                         rsi=round(rsi, 2) if rsi is not None else None,
                         macd_dif=round(dif, 4), macd_dea=round(dea, 4), macd_hist=round(hist, 4),
                         pct_change=round(pct_change * 100, 2), vol_ratio=round(vol_ratio, 2),
                         vol_surge=vol_surge, limit_flag=limit_flag))
    return bars


def mock_intraday_for(code: str) -> dict:
    stock = STOCKS[code]
    rng = random.Random(int(code) + 99)
    points = []
    cur = stock.previous_close * (1 + rng.uniform(-0.005, 0.005))
    cum_amt = 0.0
    cum_vol = 0
    # 09:30-11:30 (121 mins) + 13:00-15:00 (120 mins) -> sample every 2 mins (~120 pts)
    slots = []
    for h, m_start, m_end in ((9, 30, 60), (10, 0, 60), (11, 0, 31), (13, 0, 60), (14, 0, 60)):
        for m in range(m_start, m_end, 2):
            slots.append(f"{h:02d}:{m:02d}")
    slots.append("15:00")
    target = stock.price
    total = len(slots)
    for idx, t in enumerate(slots):
        drift = (target - cur) / max(1, total - idx)
        cur = max(0.01, cur + drift + stock.previous_close * rng.uniform(-0.0018, 0.0018))
        if idx == total - 1:
            cur = target
        vol = rng.randint(120, 980)
        cum_amt += cur * vol
        cum_vol += vol
        points.append(dict(time=t, datetime=f"{MOCK_AS_OF[:10]} {t}", price=round(cur, 2),
                           avg=round(cum_amt / cum_vol, 2), volume=vol))
    return dict(code=code, name=stock.name, pre_close=stock.previous_close, points=points, is_mock=True)


def mock_capital_flow_for(code: str, limit: int = 10) -> list[dict]:
    bars = bars_for(code)[-limit:]
    rng = random.Random(int(code) + 777)
    rows = []
    for b in bars:
        direction = 1 if b['close'] >= b['open'] else -1
        super_net = round(direction * rng.uniform(800, 9500) + rng.uniform(-1500, 1500), 2)
        large_net = round(direction * rng.uniform(500, 6800) + rng.uniform(-1200, 1200), 2)
        main_net = round(super_net + large_net, 2)
        medium_net = round(-main_net * rng.uniform(0.2, 0.55), 2)
        small_net = round(-(main_net + medium_net), 2)
        rows.append(dict(date=b['date'], main_net=main_net, super_net=super_net, large_net=large_net,
                         medium_net=medium_net, small_net=small_net,
                         main_ratio=round(rng.uniform(1.5, 14.5) * (1 if main_net >= 0 else -1), 2)))
    return rows


def news_for(code: str) -> list[dict]:
    stock = STOCKS[code]
    templates = [
        ('公司公告', '经营信息披露示例', '模拟经营信息维持稳定，未给出盈利预测。', 0.0),
        ('行业观察', '行业需求观察示例', '模拟行业需求改善，但仍需观察持续性。', .35),
        ('财经媒体', '成本与风险观察示例', '模拟成本压力上升，可能影响经营表现。', -.25),
    ]
    result = []
    for i, (kind, title, text, score) in enumerate(templates):
        day = END - timedelta(days=i)
        raw = f'<p>【模拟内容】 {stock.name}：{text} </p>\n\n  仅用于测试，不是真实事件。'
        cleaned = f'【模拟内容】 {stock.name}：{text} 仅用于测试，不是真实事件。'
        result.append(dict(id=f'{code}-{i}', code=code, title=f'{stock.name} · {title}', type=kind,
                           summary=text, raw=raw, cleaned=cleaned, sentiment=score,
                           published_at=f'{day.isoformat()}T09:30:00+08:00', source='本地模拟文本模板',
                           content_scope='模拟摘要', original_url=None, is_mock=True))
    return result


def analysis_for(code: str) -> dict:
    bars = bars_for(code)
    latest = bars[-1]
    text = statistics.mean(n['sentiment'] for n in news_for(code))
    trend = max(-1, min(1, (latest['close'] / latest['ma20'] - 1) * 15 + (latest['ma5'] / latest['ma20'] - 1) * 10))
    volume = max(-1, min(1, (latest['volume'] / statistics.mean(b['volume'] for b in bars[-20:]) - 1) * (1 if latest['close'] >= bars[-2]['close'] else -1)))
    score = .4 * text + .4 * trend + .2 * volume
    verdict = '偏多' if score >= .2 else '偏空' if score <= -.2 else '中性'
    return dict(code=code, name=STOCKS[code].name, score=round(score, 4), verdict=verdict,
                factors=[dict(key='T', name='文本情绪', weight=.4, value=round(text, 4), contribution=round(.4 * text, 4), reason='3 条明确标识的模拟摘要，去重后取情绪均值。'),
                         dict(key='P', name='价格趋势', weight=.4, value=round(trend, 4), contribution=round(.4 * trend, 4), reason='结合收盘价 / MA20 和 MA5 / MA20；截断至 -1～1。'),
                         dict(key='V', name='量能变化', weight=.2, value=round(volume, 4), contribution=round(.2 * volume, 4), reason='成交量相对近 20 日均量变化，并结合当日涨跌方向。')],
                summary=f'基于模拟数据，规则评分为 {score:+.2f}，对应“{verdict}”。该结果是可复现的规则计算，不是预测模型输出，也不是上涨概率。',
                risks=['全部行情与文本均为模拟数据，不能用于真实投资决策。', '文本与价格分项可能存在分歧；权重是实验配置，尚未验证。', '未接入实时数据或训练预测模型，不输出未来目标价。'],
                evidence=[n['id'] for n in news_for(code)], as_of=MOCK_AS_OF,
                rule_version='fusion-0.4-0.4-0.2-v1', data_version=VERSION, is_mock=True)


def db_connect():
    path = Path(os.getenv('STOCKINSIGHT_DB', str(Path(__file__).resolve().parents[1] / 'data' / 'research.sqlite3')))
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, timeout=10)
    conn.execute('CREATE TABLE IF NOT EXISTS records (id TEXT PRIMARY KEY, code TEXT NOT NULL, kind TEXT NOT NULL, created_at TEXT NOT NULL, payload TEXT NOT NULL)')
    conn.execute('CREATE TABLE IF NOT EXISTS holdings (code TEXT PRIMARY KEY, name TEXT NOT NULL, industry TEXT NOT NULL, shares INTEGER NOT NULL, avg_cost REAL NOT NULL, updated_at TEXT NOT NULL)')
    return conn


def read_holdings() -> list[dict]:
    with closing(db_connect()) as conn, conn:
        rows = conn.execute('SELECT code, name, industry, shares, avg_cost, updated_at FROM holdings WHERE shares > 0 ORDER BY updated_at DESC').fetchall()
    return [dict(code=r[0], name=r[1], industry=r[2], shares=r[3], avg_cost=r[4], updated_at=r[5]) for r in rows]


def upsert_holding(code: str, name: str, industry: str, shares: int, avg_cost: float, updated_at: str) -> list[dict]:
    with closing(db_connect()) as conn, conn:
        if shares <= 0:
            conn.execute('DELETE FROM holdings WHERE code=?', (code,))
        else:
            conn.execute(
                'INSERT INTO holdings VALUES (?, ?, ?, ?, ?, ?) '
                'ON CONFLICT(code) DO UPDATE SET name=excluded.name, industry=excluded.industry, shares=excluded.shares, avg_cost=excluded.avg_cost, updated_at=excluded.updated_at',
                (code, name, industry, shares, round(avg_cost, 4), updated_at),
            )
    return read_holdings()


def delete_holding(code: str) -> list[dict]:
    with closing(db_connect()) as conn, conn:
        conn.execute('DELETE FROM holdings WHERE code=?', (code,))
    return read_holdings()


def screener_items() -> list[dict]:
    items = []
    for code, stock in STOCKS.items():
        bars = bars_for(code)
        latest = bars[-1]
        prev = bars[-2]
        avg_vol = statistics.mean(b['volume'] for b in bars[-20:])
        rep = analysis_for(code)
        ma5 = latest['ma5'] or latest['close']
        ma20 = latest['ma20'] or latest['close']
        change_pct = round((stock.price / stock.previous_close - 1) * 100, 2)
        items.append(dict(
            code=code,
            name=stock.name,
            industry=stock.industry,
            market=stock.market,
            price=stock.price,
            change_percent=change_pct,
            market_cap=stock.market_cap,
            pe_ttm=stock.pe_ttm,
            pb=stock.pb,
            turnover_rate=stock.turnover_rate,
            ma5=round(ma5, 2),
            ma20=round(ma20, 2),
            rsi=latest['rsi'],
            macd_hist=latest['macd_hist'],
            vol_ratio=round(latest['volume'] / max(1, avg_vol), 2),
            golden_cross=ma5 > ma20,
            above_ma20=latest['close'] > ma20,
            score=rep['score'],
            verdict=rep['verdict'],
            prev_close=prev['close'],
        ))
    return items


def diagnose_stock(stock_dict: dict, bars: list[dict], question: str) -> dict:
    """Context-aware quantitative AI diagnosis using actual indicators & valuation."""
    latest = bars[-1]
    close = float(stock_dict['price'])
    ma5 = latest.get('ma5') or close
    ma20 = latest.get('ma20') or close
    boll_u = latest.get('boll_upper') or close * 1.05
    boll_l = latest.get('boll_lower') or close * 0.95
    rsi = latest.get('rsi') if latest.get('rsi') is not None else 50.0
    macd_h = latest.get('macd_hist') if latest.get('macd_hist') is not None else 0.0
    pe = float(stock_dict.get('pe_ttm') or 0)
    pb = float(stock_dict.get('pb') or 0)
    name = stock_dict['name']
    code = stock_dict['code']
    pct = float(stock_dict.get('change_percent') or 0)

    trend_state = '短期均线多头排列（MA5 > MA20）' if ma5 > ma20 else '均线偏弱整理（MA5 ≤ MA20）'
    momentum = 'MACD 柱值翻红，多头动能延续' if macd_h > 0 else 'MACD 柱值偏弱，需留意动能消化'
    rsi_state = '处于偏热超买区（>70），追高需注意回踩风险' if rsi > 70 else '处于超卖关注区（<30），具备反弹修复潜力' if rsi < 30 else '位于中性健康区间（30~70）'
    boll_pos = (close - boll_l) / max(0.01, boll_u - boll_l) * 100
    pos_text = '逼近布林上轨压力区' if boll_pos >= 80 else '贴近布林下轨支撑区' if boll_pos <= 25 else '运行在布林中轨附近'

    q = question.strip()
    supports = sorted([v for v in (ma20, boll_l) if v <= close], reverse=True) or [min(ma20, boll_l)]
    resistances = sorted([v for v in (ma20, boll_u) if v > close]) or [max(ma20, boll_u)]
    sup_str = ' / '.join(f'¥{v:.2f}' for v in supports)
    res_str = ' / '.join(f'¥{v:.2f}' for v in resistances)
    if any(k in q for k in ('支撑', '压力', '点位', '买点')):
        headline = f'【支撑与压力位分析 · {name} ({code})】'
        bullets = [
            f'当前价 ¥{close:.2f}，处于 20 日布林带 {boll_pos:.0f}% 分位（{pos_text}）。',
            f'下方支撑位参考 {sup_str}。',
            f'上方压力位参考 {res_str}，若放量站稳可打开上行空间。',
            f'若按波段风控，跌破 ¥{min(supports) * 0.98:.2f} 建议警惕趋势走弱。',
        ]
    elif any(k in q for k in ('估值', '定投', '贵', '便宜', 'PE')):
        val_comment = '估值相对偏低，具备一定安全边际' if 0 < pe < 15 else '估值处于合理成长区间' if 15 <= pe <= 35 else '估值偏高，更依赖业绩增速兑现' if pe > 35 else '暂无有效市盈率参考'
        headline = f'【估值与配置评估 · {name} ({code})】'
        bullets = [
            f'当前 PE(TTM) 约 {pe:.1f}x，PB 约 {pb:.2f}x，整体{val_comment}。',
            f'所属板块：{stock_dict.get("industry", "A股")}，总市值 {stock_dict.get("market_cap", "—")}。',
            f'结合当前 RSI14={rsi:.1f}（{rsi_state}），若考虑中长期定投，建议分批在均线回踩时平滑成本。',
        ]
    elif any(k in q for k in ('风控', '止损', '止盈', '仓位')):
        sl_ref = round(close * 0.93, 2)
        tp_ref = round(close * 1.15, 2)
        headline = f'【交易风控与止盈止损参考 · {name} ({code})】'
        bullets = [
            f'以现价 ¥{close:.2f} 为基准，常规波段止损参考 -7%（¥{sl_ref:.2f}），止盈参考 +15%（¥{tp_ref:.2f}），盈亏比约 2.1 : 1。',
            f'技术面状态：{trend_state}，{momentum}。',
            '建议单只个股仓位控制在总资金 20%~30% 以内，避免单一标的波动过大。',
        ]
    else:
        headline = f'【AI 量化综合诊股 · {name} ({code})】'
        bullets = [
            f'最新报价 ¥{close:.2f}（当日 {pct:+.2f}%），{trend_state}。',
            f'动能与强弱：RSI14 为 {rsi:.1f}（{rsi_state}）；{momentum}。',
            f'关键区间：下方支撑关注 {sup_str}，上方压力关注 {res_str}（{pos_text}）。',
            f'估值参考：PE {pe:.1f}x，PB {pb:.2f}x，换手率 {float(stock_dict.get("turnover_rate") or 0):.2f}%。',
        ]

    return dict(
        code=code,
        name=name,
        headline=headline,
        bullets=bullets,
        disclaimer='以上诊断基于当前指标规则实时生成，仅供研究参考，不构成投资建议。',
        metrics=dict(close=close, ma5=round(ma5, 2), ma20=round(ma20, 2), rsi=round(rsi, 1), macd_hist=round(macd_h, 2), boll_upper=round(boll_u, 2), boll_lower=round(boll_l, 2)),
    )


def save_record(code: str, kind: str, payload: dict, created_at: str) -> dict:
    record = dict(id=uuid4().hex, code=code, kind=kind, created_at=created_at, payload=payload)
    with closing(db_connect()) as conn, conn:
        conn.execute('INSERT INTO records VALUES (?, ?, ?, ?, ?)', (record['id'], code, kind, created_at, json.dumps(payload, ensure_ascii=False)))
    return record


def read_records(code: str | None = None):
    with closing(db_connect()) as conn, conn:
        rows = conn.execute('SELECT id, code, kind, created_at, payload FROM records ' + ('WHERE code=? ' if code else '') + 'ORDER BY created_at DESC LIMIT 40', (code,) if code else ()).fetchall()
    return [dict(id=row[0], code=row[1], kind=row[2], created_at=row[3], payload=json.loads(row[4])) for row in rows]


def run_backtest(code: str, params: dict) -> dict:
    all_bars = bars_for(code)
    bars = [b for b in all_bars if params['start'] <= b['date'] <= params['end']]
    if len(bars) < 5:
        raise ValueError('所选区间不足 5 个模拟交易日，请扩大时间范围。')
    cash, shares, entry_cost, entry_price = params['capital'], 0, 0.0, 0.0
    commission, slip = params['fee_bps'] / 10000, params['slippage_bps'] / 10000
    pending = None
    trades, equity, completed = [], [], []
    first_open = bars[0]['open'] * (1 + slip)
    benchmark_shares = int(params['capital'] * params['position'] / (first_open * (1 + commission)) / 100) * 100
    benchmark_cash = params['capital'] - benchmark_shares * first_open * (1 + commission)
    peak, max_dd = params['capital'], 0.0
    for i, bar in enumerate(bars):
        if pending is not None:
            action, signal_date, reason = pending
            if action == '买入' and shares == 0:
                price = bar['open'] * (1 + slip)
                quantity = int(cash * params['position'] / (price * (1 + commission)) / 100) * 100
                if quantity >= 100:
                    cost = quantity * price * commission
                    entry_cost, entry_price = quantity * price + cost, price
                    cash -= entry_cost
                    shares = quantity
                    trades.append(dict(action=action, signal_date=signal_date, date=bar['date'], price=round(price, 4), quantity=quantity, cost=round(cost, 2), reason=reason))
            elif action == '卖出' and shares:
                price = bar['open'] * (1 - slip)
                cost = shares * price * commission
                proceeds = shares * price - cost
                completed.append(proceeds - entry_cost)
                cash += proceeds
                trades.append(dict(action=action, signal_date=signal_date, date=bar['date'], price=round(price, 4), quantity=shares, cost=round(cost, 2), reason=reason))
                shares, entry_price = 0, 0
            pending = None
        nav = cash + shares * bar['close']
        peak = max(peak, nav)
        max_dd = max(max_dd, (peak - nav) / peak)
        equity.append(dict(date=bar['date'], strategy=round(nav / params['capital'], 6), benchmark=round((benchmark_cash + benchmark_shares * bar['close']) / params['capital'], 6)))
        if bar['ma20'] is None:
            continue
        if shares and (bar['close'] / entry_price - 1 <= -params['stop_loss'] or bar['close'] / entry_price - 1 >= params['take_profit'] or bar['ma5'] < bar['ma20']):
            reason = '止损阈值触发' if bar['close'] / entry_price - 1 <= -params['stop_loss'] else '止盈阈值触发' if bar['close'] / entry_price - 1 >= params['take_profit'] else 'MA5 低于 MA20'
            pending = ('卖出', bar['date'], reason)
        elif not shares and bar['ma5'] > bar['ma20'] and bar['close'] > bar['ma20']:
            pending = ('买入', bar['date'], 'MA5 高于 MA20，且收盘价高于 MA20')
    final = cash + shares * bars[-1]['close']
    no_trade_reason = None
    if not trades:
        no_trade_reason = '目标仓位资金不足以买入一手（100 股），可增加初始资金或选择更低价格的演示股票。' if params['capital'] * params['position'] < min(b['open'] for b in bars) * 100 * (1 + slip) * (1 + commission) else '所选区间没有满足入场条件的可成交信号。'
    snapshot = hashlib.sha256(json.dumps(all_bars, sort_keys=True).encode()).hexdigest()[:16]
    return dict(code=code, name=STOCKS[code].name, params=params, equity=equity, trades=trades,
                metrics=dict(total_return=round((final / params['capital'] - 1) * 100, 4), max_drawdown=round(max_dd * 100, 4),
                             benchmark_return=round((equity[-1]['benchmark'] - 1) * 100, 4), win_rate=round(sum(p > 0 for p in completed) / len(completed) * 100, 2) if completed else None,
                             trades=len(completed), final_assets=round(final, 2), cash=round(cash, 2), shares=shares),
                start=bars[0]['date'], end=bars[-1]['date'], data_version=VERSION, strategy_version=RULE_VERSION,
                snapshot=snapshot, is_mock=True, pending_signal=pending, no_trade_reason=no_trade_reason,
                assumptions=['仅模拟数据；工作日序列不代表交易所真实日历。', '收盘生成信号，下一模拟交易日开盘成交；100 股为一手；单股票做多，无杠杆。', '策略与买入持有均按同一区间、仓位、费用与滑点计算；期末持仓计入市值，不强制平仓。', '费用为统一双边费率，不单列印花税；未建模涨跌停、停牌、分红、复权或真实撮合。', '回测只使用行情均线规则，不使用当前模拟文本情绪；历史结果不代表未来收益。'])
