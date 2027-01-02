import { useEffect, useState } from 'react';
import { GitCompareArrows, Check } from 'lucide-react';
import { api, money, signed, type CatalogStock, type Quotes } from '../api';

const SERIES_COLORS = ['#38bdf8', '#ff4d5a', '#fbbf24', '#c084fc'];

export function StockCompare({
  catalog,
  initialCode,
  dataMode = 'live',
  onSelectStock,
}: {
  catalog: CatalogStock[];
  initialCode: string;
  dataMode?: 'mock' | 'live';
  onSelectStock: (code: string) => void;
}) {
  const [selected, setSelected] = useState<string[]>(() => {
    const base = [initialCode];
    for (const fallback of ['600519', '300750', '002594']) {
      if (!base.includes(fallback) && base.length < 3) base.push(fallback);
    }
    return base;
  });
  const [seriesMap, setSeriesMap] = useState<Record<string, Quotes>>({});
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function fetchMissing() {
      const missing = selected.filter((c) => !seriesMap[c]);
      if (missing.length === 0) return;
      setLoading(true);
      try {
        const results = await Promise.all(
          missing.map((c) => api<Quotes>(`/api/stocks/${c}/quotes?period=3m&mode=${dataMode}`).then((r) => [c, r.data] as const)),
        );
        if (!cancelled) {
          setSeriesMap((prev) => {
            const next = { ...prev };
            for (const [c, q] of results) next[c] = q;
            return next;
          });
        }
      } catch {
        // non-fatal
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void fetchMissing();
    return () => {
      cancelled = true;
    };
  }, [selected, seriesMap]);

  function toggleCode(code: string) {
    setSelected((prev) => {
      if (prev.includes(code)) {
        return prev.length > 1 ? prev.filter((c) => c !== code) : prev;
      }
      if (prev.length >= 4) return [...prev.slice(1), code];
      return [...prev, code];
    });
  }

  // Build normalized % return curves
  const width = 820;
  const height = 270;
  const pad = { l: 52, r: 20, t: 20, b: 30 };
  const plotW = width - pad.l - pad.r;
  const plotH = height - pad.t - pad.b;

  const curves = selected
    .map((code, idx) => {
      const q = seriesMap[code];
      if (!q || q.bars.length < 2) return null;
      const base = q.bars[0].close;
      const pts = q.bars.map((b) => ({
        date: b.date,
        pct: ((b.close - base) / base) * 100,
      }));
      return {
        code,
        name: catalog.find((s) => s.code === code)?.name || code,
        color: SERIES_COLORS[idx % SERIES_COLORS.length],
        pts,
        lastPct: pts[pts.length - 1].pct,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const allPcts = curves.flatMap((c) => c.pts.map((p) => p.pct));
  const minPct = allPcts.length ? Math.min(...allPcts, -1) * 1.1 : -10;
  const maxPct = allPcts.length ? Math.max(...allPcts, 1) * 1.1 : 10;
  const yAt = (v: number) => pad.t + ((maxPct - v) / Math.max(0.1, maxPct - minPct)) * plotH;

  return (
    <div className="bento-stack">
      <article className="glass-card card-pad">
        <div className="card-header" style={{ marginBottom: 14 }}>
          <div className="card-title-group">
            <h2>
              <GitCompareArrows size={18} style={{ color: 'var(--accent)' }} />
              多股收益率归一化对比（近 3 月）
            </h2>
            <p>最多同时勾选 4 只个股，以区间首日为 0% 基准对比相对走势与估值指标</p>
          </div>
          {loading && <span className="mock-badge">加载曲线中…</span>}
        </div>

        {/* Stock selector pills */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
          {catalog.map((s) => {
            const idx = selected.indexOf(s.code);
            const active = idx !== -1;
            const color = active ? SERIES_COLORS[idx % SERIES_COLORS.length] : undefined;
            return (
              <button
                key={s.code}
                type="button"
                className={`ind-chip ${active ? 'active' : ''}`}
                style={active ? { borderColor: color, color: 'var(--text-primary)' } : undefined}
                onClick={() => toggleCode(s.code)}
              >
                {active ? <Check size={12} style={{ color }} /> : <i style={{ background: 'var(--text-muted)' }} />}
                {s.name} <span className="mono">{s.code}</span>
              </button>
            );
          })}
        </div>

        {/* Relative Return SVG Chart */}
        <div className="canvas-shell" style={{ padding: 10 }}>
          <svg viewBox={`0 0 ${width} ${height}`} width="100%" style={{ display: 'block' }}>
            {[0, 0.25, 0.5, 0.75, 1].map((f) => {
              const y = pad.t + plotH * f;
              const v = maxPct - (maxPct - minPct) * f;
              return (
                <g key={f}>
                  <line x1={pad.l} x2={width - pad.r} y1={y} y2={y} stroke="var(--chart-grid)" />
                  <text x={4} y={y + 4} fill="var(--chart-axis)" fontSize="10.5" fontFamily="JetBrains Mono, monospace">
                    {signed(v)}%
                  </text>
                </g>
              );
            })}
            {/* Zero baseline */}
            {minPct < 0 && maxPct > 0 && (
              <line
                x1={pad.l}
                x2={width - pad.r}
                y1={yAt(0)}
                y2={yAt(0)}
                stroke="var(--chart-crosshair)"
                strokeDasharray="4 4"
              />
            )}
            {curves.map((c) => {
              const d = c.pts
                .map((p, i) => {
                  const x = pad.l + (i / Math.max(1, c.pts.length - 1)) * plotW;
                  return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${yAt(p.pct).toFixed(1)}`;
                })
                .join(' ');
              return (
                <path key={c.code} d={d} fill="none" stroke={c.color} strokeWidth="2.3" strokeLinejoin="round" />
              );
            })}
          </svg>
        </div>

        {/* Legend & Quick Return Badges */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginTop: 12 }}>
          {curves.map((c) => (
            <span key={c.code} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12.5 }}>
              <i style={{ width: 10, height: 10, borderRadius: 99, background: c.color, display: 'inline-block' }} />
              <strong>{c.name}</strong>
              <span className={`mono ${c.lastPct >= 0 ? 'up-text' : 'down-text'}`}>
                {signed(c.lastPct)}%
              </span>
            </span>
          ))}
        </div>
      </article>

      {/* Fundamental & Valuation Comparison Table */}
      <article className="glass-card card-pad">
        <div className="card-header" style={{ marginBottom: 12 }}>
          <div className="card-title-group">
            <h2>核心估值与交易指标横向对比</h2>
          </div>
        </div>
        <div className="data-table-wrap">
          <table className="data-table mono">
            <thead>
              <tr>
                <th>股票</th>
                <th>行业</th>
                <th>最新价</th>
                <th>当日涨跌</th>
                <th>近 3 月累计</th>
                <th>总市值</th>
                <th>市盈率 PE</th>
                <th>市净率 PB</th>
                <th>换手率</th>
              </tr>
            </thead>
            <tbody>
              {selected.map((code, idx) => {
                const s = catalog.find((x) => x.code === code);
                const c = curves.find((x) => x.code === code);
                if (!s) return null;
                return (
                  <tr key={code} style={{ cursor: 'pointer' }} onClick={() => onSelectStock(code)}>
                    <td style={{ fontFamily: 'inherit' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <i
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: 99,
                            background: SERIES_COLORS[idx % SERIES_COLORS.length],
                          }}
                        />
                        <strong>{s.name}</strong>
                        <small style={{ color: 'var(--text-muted)' }}>{s.code}</small>
                      </span>
                    </td>
                    <td style={{ fontFamily: 'inherit', color: 'var(--text-secondary)' }}>{s.industry}</td>
                    <td><strong>{money(s.price)}</strong></td>
                    <td
                      className={s.change_percent > 0 ? 'up-text' : s.change_percent < 0 ? 'down-text' : ''}
                      style={{ color: s.change_percent === 0 ? 'var(--text-muted)' : undefined }}
                    >
                      {signed(s.change_percent)}%
                    </td>
                    <td
                      className={(c?.lastPct ?? 0) > 0 ? 'up-text' : (c?.lastPct ?? 0) < 0 ? 'down-text' : ''}
                      style={{ color: c?.lastPct === 0 ? 'var(--text-muted)' : undefined }}
                    >
                      {c ? `${signed(c.lastPct)}%` : '—'}
                    </td>
                    <td>{s.market_cap || '—'}</td>
                    <td>{s.pe_ttm ? `${s.pe_ttm.toFixed(1)}x` : '—'}</td>
                    <td>{s.pb ? `${s.pb.toFixed(2)}x` : '—'}</td>
                    <td>{s.turnover_rate ? `${s.turnover_rate.toFixed(2)}%` : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </article>
    </div>
  );
}
