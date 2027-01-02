import { Flame, TrendingDown, TrendingUp } from 'lucide-react';
import { money, signed, type CatalogStock } from '../api';
import { Sparkline } from './Sparkline';

export function MarketHeatmap({
  catalog,
  activeCode,
  onSelect,
}: {
  catalog: CatalogStock[];
  activeCode?: string;
  onSelect: (code: string) => void;
}) {
  const sorted = [...catalog].sort((a, b) => b.change_percent - a.change_percent);
  const upCount = catalog.filter((s) => s.change_percent > 0).length;
  const flatCount = catalog.filter((s) => s.change_percent === 0).length;
  const downCount = catalog.filter((s) => s.change_percent < 0).length;

  function tileBg(pct: number) {
    if (pct >= 2) return 'linear-gradient(135deg, rgba(255, 77, 90, 0.38), rgba(225, 29, 72, 0.22))';
    if (pct > 0) return 'linear-gradient(135deg, rgba(255, 77, 90, 0.22), rgba(255, 77, 90, 0.08))';
    if (pct <= -1.5) return 'linear-gradient(135deg, rgba(45, 212, 160, 0.34), rgba(5, 150, 105, 0.18))';
    if (pct < 0) return 'linear-gradient(135deg, rgba(45, 212, 160, 0.2), rgba(45, 212, 160, 0.07))';
    return 'var(--bg-glass-subtle)';
  }

  return (
    <div className="bento-stack">
      {/* Market Breadth Summary */}
      <article className="glass-card card-pad">
        <div className="card-header" style={{ marginBottom: 14 }}>
          <div className="card-title-group">
            <h2>
              <Flame size={18} style={{ color: 'var(--up)' }} />
              市场热力图与板块全景
            </h2>
            <p>点击任意板块磁贴即可一键跳转该个股 K 线与深度分析</p>
          </div>
          <div style={{ display: 'flex', gap: 10, fontSize: 12.5, fontWeight: 600 }} className="mono">
            <span className="up-text">上涨 {upCount}</span>
            <span style={{ color: 'var(--text-muted)' }}>平盘 {flatCount}</span>
            <span className="down-text">下跌 {downCount}</span>
          </div>
        </div>

        <div className="heatmap-grid">
          {sorted.map((s) => {
            const isUp = s.change_percent >= 0;
            const selected = s.code === activeCode;
            return (
              <button
                key={s.code}
                type="button"
                className={`heatmap-tile ${selected ? 'selected' : ''}`}
                style={{ background: tileBg(s.change_percent) }}
                onClick={() => onSelect(s.code)}
              >
                <div className="heatmap-tile-top">
                  <span className="heatmap-industry">{s.industry}</span>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    {s.code}
                  </span>
                </div>
                <div className="heatmap-tile-name">{s.name}</div>
                <div className="heatmap-tile-bottom">
                  <div className="mono">
                    <div style={{ fontSize: 17, fontWeight: 700 }}>{money(s.price)}</div>
                    <div
                      style={{ fontSize: 13, fontWeight: 700, color: s.change_percent === 0 ? 'var(--text-muted)' : undefined }}
                      className={s.change_percent > 0 ? 'up-text' : s.change_percent < 0 ? 'down-text' : ''}
                    >
                      {signed(s.change_percent)}%
                    </div>
                  </div>
                  <Sparkline data={s.sparkline} positive={isUp} width={64} height={28} />
                </div>
                <div className="heatmap-tile-meta mono">
                  <span>市值 {s.market_cap || '—'}</span>
                  <span>换手 {s.turnover_rate ? `${s.turnover_rate.toFixed(2)}%` : '—'}</span>
                </div>
              </button>
            );
          })}
        </div>
      </article>

      {/* Leaders & Laggards Table */}
      <div className="bento-two-col">
        <article className="glass-card card-pad">
          <div className="card-header" style={{ marginBottom: 12 }}>
            <div className="card-title-group">
              <h2>
                <TrendingUp size={16} className="up-text" />
                涨幅领涨榜
              </h2>
            </div>
          </div>
          <div className="rank-list">
            {sorted.slice(0, 4).map((s, i) => (
              <button key={s.code} type="button" className="rank-row" onClick={() => onSelect(s.code)}>
                <span className="rank-num mono">0{i + 1}</span>
                <span className="rank-name">
                  <b>{s.name}</b>
                  <small className="mono">{s.code} · {s.industry}</small>
                </span>
                <span className="mono" style={{ fontWeight: 600 }}>{money(s.price)}</span>
                <span className={`mono ${s.change_percent >= 0 ? 'up-text' : 'down-text'}`} style={{ fontWeight: 700 }}>
                  {signed(s.change_percent)}%
                </span>
              </button>
            ))}
          </div>
        </article>

        <article className="glass-card card-pad">
          <div className="card-header" style={{ marginBottom: 12 }}>
            <div className="card-title-group">
              <h2>
                <TrendingDown size={16} className="down-text" />
                回调观察榜
              </h2>
            </div>
          </div>
          <div className="rank-list">
            {sorted.filter((s) => s.change_percent < 0).length === 0 ? (
              <div style={{ padding: '18px 8px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 12.5 }}>
                当前股票池暂无下跌标的
              </div>
            ) : (
              [...sorted]
                .filter((s) => s.change_percent < 0)
                .reverse()
                .slice(0, 4)
                .map((s, i) => (
                  <button key={s.code} type="button" className="rank-row" onClick={() => onSelect(s.code)}>
                    <span className="rank-num mono">0{i + 1}</span>
                    <span className="rank-name">
                      <b>{s.name}</b>
                      <small className="mono">{s.code} · {s.industry}</small>
                    </span>
                    <span className="mono" style={{ fontWeight: 600 }}>{money(s.price)}</span>
                    <span className="mono down-text" style={{ fontWeight: 700 }}>
                      {signed(s.change_percent)}%
                    </span>
                  </button>
                ))
            )}
          </div>
        </article>
      </div>
    </div>
  );
}
