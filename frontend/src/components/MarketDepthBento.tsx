import { useMemo } from 'react';
import { BarChart3, Layers } from 'lucide-react';
import { formatVolume, money, signed, type Bar, type Stock } from '../api';

export function MarketDepthBento({ stock, bars }: { stock: Stock; bars: Bar[] }) {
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
    return { asks, bids, maxVol, bidRatio };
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

        <div className="pressure-wrap" style={{ marginTop: 'auto' }}>
          <div className="pressure-labels">
            <span className="up-text">买盘力量 {depth.bidRatio}%</span>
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
            <p>后端实时日线统计 · 价格区间位置</p>
          </div>
        </div>

        {stats && (
          <>
            <div className="range-box">
              <div className="range-labels mono">
                <span>区间最低 <strong className="down-text">{money(stats.periodLow)}</strong></span>
                <span>当前水位 <strong>{stats.posPct.toFixed(0)}%</strong></span>
                <span>区间最高 <strong className="up-text">{money(stats.periodHigh)}</strong></span>
              </div>
              <div className="range-track">
                <div className="range-fill" style={{ width: `${stats.posPct}%` }} />
                <div className="range-thumb" style={{ left: `${stats.posPct}%` }} />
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
        )}
      </article>
    </>
  );
}
