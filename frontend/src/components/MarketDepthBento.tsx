import { useEffect, useMemo, useState } from 'react';
import { BarChart3, Layers, RotateCcw } from 'lucide-react';
import { formatVolume, money, signed, type Bar, type Stock } from '../api';

export function MarketDepthBento({ stock, bars }: { stock: Stock; bars: Bar[] }) {
  const [dragPct, setDragPct] = useState<number | null>(null);

  useEffect(() => {
    setDragPct(null);
  }, [stock.code, bars.length]);
  // Deterministic 5-level simulated order book around current stock price
  const depth = useMemo(() => {
    const step = stock.price >= 500 ? 0.5 : stock.price >= 50 ? 0.1 : 0.01;
    const seed = Number(stock.code) || 600519;
    const pseudo = (n: number) => {
      const x = Math.sin(seed * 0.013 + n * 12.9898) * 43758.5453;
      return x - Math.floor(x);
    };
    const asks = Array.from({ length: 5 }, (_, idx) => {
      const level = 5 - idx;
      return {
        label: `卖${level}`,
        price: Number((stock.price + step * level).toFixed(2)),
        vol: Math.round(80 + pseudo(level) * 520),
      };
    });
    const bids = Array.from({ length: 5 }, (_, idx) => {
      const level = idx + 1;
      return {
        label: `买${level}`,
        price: Number((stock.price - step * level).toFixed(2)),
        vol: Math.round(90 + pseudo(level + 10) * 560),
      };
    });
    const maxVol = Math.max(...asks.map((a) => a.vol), ...bids.map((b) => b.vol), 1);
    const totalBid = bids.reduce((s, b) => s + b.vol, 0);
    const totalAsk = asks.reduce((s, a) => s + a.vol, 0);
    const bidRatio = Math.round((totalBid / Math.max(1, totalBid + totalAsk)) * 100);
    const spread = Number((asks[asks.length - 1].price - bids[0].price).toFixed(2));
    return { asks, bids, maxVol, bidRatio, totalBid, totalAsk, spread };
  }, [stock.code, stock.price]);

  // Real backend stats from bars
  const stats = useMemo(() => {
    if (bars.length === 0) return null;
    const recent = bars.slice(-6);
    const rows = recent
      .slice(1)
      .map((b, i) => {
        const prev = recent[i];
        const pct = ((b.close - prev.close) / prev.close) * 100;
        const amp = ((b.high - b.low) / prev.close) * 100;
        return { ...b, pct, amp };
      })
      .reverse();
    const periodHigh = Math.max(...bars.map((b) => b.high));
    const periodLow = Math.min(...bars.map((b) => b.low));
    const posPct = Math.max(
      0,
      Math.min(100, ((stock.price - periodLow) / Math.max(0.01, periodHigh - periodLow)) * 100),
    );
    return { rows, periodHigh, periodLow, posPct };
  }, [bars, stock.price]);

  return (
    <>
      {/* Card 1: 5-Level Order Book & Buy/Sell Pressure */}
      <article className="glass-card card-pad bento-stretch-card">
        <div className="card-header" style={{ marginBottom: 12 }}>
          <div className="card-title-group">
            <h2>
              <Layers size={16} style={{ color: 'var(--accent)' }} />
              五档盘口深度
            </h2>
            <p>模拟买卖盘挂单与委比力量分布</p>
          </div>
          <span className="mock-badge">委比 {depth.bidRatio >= 50 ? '+' : ''}{depth.bidRatio * 2 - 100}%</span>
        </div>

        <div className="depth-columns mono">
          <div className="depth-list">
            {depth.asks.map((row) => (
              <div className="depth-row" key={row.label}>
                <div
                  className="depth-bar ask"
                  style={{ width: `${Math.round((row.vol / depth.maxVol) * 100)}%` }}
                />
                <span className="depth-label">{row.label}</span>
                <span className="down-text">{money(row.price)}</span>
                <span className="depth-vol">{row.vol}</span>
              </div>
            ))}
          </div>

          <div className="depth-divider" />

          <div className="depth-list">
            {depth.bids.map((row) => (
              <div className="depth-row" key={row.label}>
                <div
                  className="depth-bar bid"
                  style={{ width: `${Math.round((row.vol / depth.maxVol) * 100)}%` }}
                />
                <span className="depth-label">{row.label}</span>
                <span className="up-text">{money(row.price)}</span>
                <span className="depth-vol">{row.vol}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="flow-tier-grid bench-kpi-grid mono" style={{ marginTop: 14 }}>
          <div className="flow-tier-cell">
            <span>委差（买-卖）</span>
            <strong className={depth.totalBid >= depth.totalAsk ? 'up-text' : 'down-text'}>
              {depth.totalBid >= depth.totalAsk ? '+' : ''}
              {depth.totalBid - depth.totalAsk} 手
            </strong>
          </div>
          <div className="flow-tier-cell">
            <span>五档买盘总量</span>
            <strong className="up-text">{depth.totalBid} 手</strong>
          </div>
          <div className="flow-tier-cell">
            <span>五档卖盘总量</span>
            <strong className="down-text">{depth.totalAsk} 手</strong>
          </div>
        </div>

        <div className="pressure-wrap" style={{ marginTop: 14 }}>
          <div className="pressure-labels">
            <span className="up-text">买盘力量 {depth.bidRatio}%</span>
            <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>盘口价差 {depth.spread.toFixed(2)}</span>
            <span className="down-text">卖盘力量 {100 - depth.bidRatio}%</span>
          </div>
          <div className="pressure-track">
            <div className="pressure-bid" style={{ width: `${depth.bidRatio}%` }} />
            <div className="pressure-ask" style={{ width: `${100 - depth.bidRatio}%` }} />
          </div>
        </div>
      </article>

      {/* Card 2: Recent 5 Sessions & Period Price Range */}
      <article className="glass-card card-pad bento-stretch-card">
        <div className="card-header" style={{ marginBottom: 12 }}>
          <div className="card-title-group">
            <h2>
              <BarChart3 size={16} style={{ color: 'var(--accent)' }} />
              近 5 日量价与区间水位
            </h2>
            <p>后端实时日线统计，支持拖动滑块模拟价位</p>
          </div>
        </div>

        {stats && (() => {
          const activePct = dragPct ?? stats.posPct;
          const isSim = dragPct !== null && Math.abs(dragPct - stats.posPct) >= 0.5;
          const simPrice = stats.periodLow + (activePct / 100) * (stats.periodHigh - stats.periodLow);
          const diffPct = ((simPrice - stock.price) / Math.max(0.01, stock.price)) * 100;
          return (
            <>
              <div className="range-box">
                <div
                  className="range-labels mono"
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}
                >
                  <span style={{ whiteSpace: 'nowrap' }}>
                    区间最低 <strong className="down-text">{money(stats.periodLow)}</strong>
                  </span>
                  <span style={{ whiteSpace: 'nowrap' }}>
                    区间最高 <strong className="up-text">{money(stats.periodHigh)}</strong>
                  </span>
                </div>
                <div
                  className="mono"
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 11.5,
                    color: 'var(--text-secondary)',
                    marginBottom: 8,
                  }}
                >
                  {isSim ? (
                    <>
                      <span style={{ whiteSpace: 'nowrap' }}>
                        模拟价 <strong style={{ color: 'var(--text-primary)' }}>{money(simPrice)}</strong>{' '}
                        <span className={diffPct >= 0 ? 'up-text' : 'down-text'}>
                          ({signed(diffPct)}%)
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setDragPct(null)}
                        title="复位至当前价格水位"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 3,
                          padding: '2px 8px',
                          borderRadius: 999,
                          border: '1px solid var(--border-glass-strong)',
                          background: 'var(--bg-pill)',
                          color: 'var(--text-secondary)',
                          fontSize: 11,
                          whiteSpace: 'nowrap',
                          flexShrink: 0,
                          cursor: 'pointer',
                        }}
                      >
                        <RotateCcw size={10} /> 复位
                      </button>
                    </>
                  ) : (
                    <>
                      <span style={{ whiteSpace: 'nowrap' }}>
                        当前水位 <strong style={{ color: 'var(--text-primary)' }}>{activePct.toFixed(0)}%</strong>
                      </span>
                      <span style={{ fontSize: 10.5, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                        拖动圆点可模拟价位
                      </span>
                    </>
                  )}
                </div>
                <div className="range-track" style={{ position: 'relative' }}>
                  <div className="range-fill" style={{ width: `${activePct}%` }} />
                  <div
                    className="range-thumb"
                    style={{
                      left: `${activePct}%`,
                      pointerEvents: 'none',
                      transition: dragPct !== null ? 'none' : undefined,
                    }}
                  />
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={0.5}
                    value={activePct}
                    aria-label="拖动模拟价格区间水位"
                    onChange={(e) => setDragPct(Number(e.target.value))}
                    style={{
                      position: 'absolute',
                      inset: '-10px 0',
                      width: '100%',
                      height: '26px',
                      margin: 0,
                      opacity: 0,
                      cursor: 'grab',
                      zIndex: 2,
                    }}
                  />
                </div>
              </div>

              <div className="data-table-wrap" style={{ marginTop: 12 }}>
                <table className="data-table mono" style={{ fontSize: 12 }}>
                  <thead>
                    <tr>
                      <th>日期</th>
                      <th>收盘</th>
                      <th>涨跌幅</th>
                      <th>振幅</th>
                      <th>成交量</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.rows.map((r) => (
                      <tr key={r.date}>
                        <td style={{ color: 'var(--text-secondary)' }}>{r.date.slice(5)}</td>
                        <td><strong>{money(r.close)}</strong></td>
                        <td className={r.pct >= 0 ? 'up-text' : 'down-text'}>{signed(r.pct)}%</td>
                        <td style={{ color: 'var(--text-secondary)' }}>{r.amp.toFixed(2)}%</td>
                        <td style={{ color: 'var(--text-secondary)' }}>{formatVolume(r.volume)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          );
        })()}
      </article>
    </>
  );
}
