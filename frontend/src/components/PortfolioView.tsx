import { useEffect, useState, type FormEvent } from 'react';
import { Briefcase, PieChart, Plus, Trash2 } from 'lucide-react';
import { api, money, signed, type CatalogStock, type Holding } from '../api';

const DONUT_COLORS = ['#38bdf8', '#ff4d5a', '#fbbf24', '#c084fc', '#2dd4a0', '#f97316', '#818cf8', '#ec4899'];

export function PortfolioView({
  catalog,
  dataMode = 'live',
  onSelectStock,
  onNotify,
}: {
  catalog: CatalogStock[];
  dataMode?: 'mock' | 'live';
  onSelectStock: (code: string) => void;
  onNotify: (msg: string) => void;
}) {
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [loading, setLoading] = useState(true);
  const [code, setCode] = useState(catalog[0]?.code || '600519');
  const [shares, setShares] = useState(300);
  const [avgCost, setAvgCost] = useState(() => catalog[0]?.price || 1500);
  const [saving, setSaving] = useState(false);

  async function refresh() {
    setLoading(true);
    try {
      const res = await api<Holding[]>(`/api/portfolio?mode=${dataMode}`);
      setHoldings(res.data);
    } catch {
      // handled gracefully
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, [dataMode]);

  function handleCodeChange(nextCode: string) {
    setCode(nextCode);
    const match = catalog.find((s) => s.code === nextCode);
    if (match) setAvgCost(match.price);
  }

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    if (!shares || !avgCost) return;
    setSaving(true);
    try {
      const match = catalog.find((s) => s.code === code);
      const res = await api<Holding[]>(`/api/portfolio?mode=${dataMode}`, {
        method: 'POST',
        body: JSON.stringify({
          code,
          shares,
          avg_cost: avgCost,
          name: match?.name,
          industry: match?.industry,
        }),
      });
      setHoldings(res.data);
      onNotify(`已更新持仓：${match?.name || code} (${shares} 股)`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存持仓失败');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(targetCode: string) {
    try {
      const res = await api<Holding[]>(`/api/portfolio/${targetCode}?mode=${dataMode}`, { method: 'DELETE' });
      setHoldings(res.data);
      onNotify(`已清仓移除 ${targetCode}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除失败');
    }
  }

  const totalValue = holdings.reduce((s, h) => s + h.market_value, 0);
  const totalCost = holdings.reduce((s, h) => s + h.cost_value, 0);
  const totalPnl = totalValue - totalCost;
  const totalPnlPct = totalCost > 0 ? (totalPnl / totalCost) * 100 : 0;
  const totalDayPnl = holdings.reduce((s, h) => s + h.day_pnl, 0);

  // Donut segments
  const radius = 68;
  const circumference = 2 * Math.PI * radius;
  let offsetAcc = 0;
  const segments = holdings.map((h, idx) => {
    const pct = totalValue > 0 ? h.market_value / totalValue : 0;
    const len = pct * circumference;
    const seg = {
      ...h,
      pct: pct * 100,
      color: DONUT_COLORS[idx % DONUT_COLORS.length],
      dashArray: `${len} ${circumference - len}`,
      dashOffset: -offsetAcc,
    };
    offsetAcc += len;
    return seg;
  });

  return (
    <div className="bento-stack">
      {/* Top 4 KPI Cards */}
      <div className="kpi-grid" style={{ marginBottom: 0 }}>
        <article className="glass-card card-pad" style={{ padding: '18px 20px' }}>
          <span style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 6 }}>模拟持仓总市值</span>
          <strong className="mono" style={{ fontSize: 24 }}>¥{money(totalValue)}</strong>
        </article>
        <article className="glass-card card-pad" style={{ padding: '18px 20px' }}>
          <span style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 6 }}>持仓总成本</span>
          <strong className="mono" style={{ fontSize: 24 }}>¥{money(totalCost)}</strong>
        </article>
        <article className="glass-card card-pad" style={{ padding: '18px 20px', overflow: 'hidden' }}>
          <span style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 6 }}>累计浮动盈亏</span>
          <strong className={`mono ${totalPnl >= 0 ? 'up-text' : 'down-text'}`} style={{ fontSize: 20, display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 6 }}>
            <span>{totalPnl >= 0 ? '+' : ''}¥{money(totalPnl)}</span>
            <small style={{ fontSize: 12.5 }}>({signed(totalPnlPct)}%)</small>
          </strong>
        </article>
        <article className="glass-card card-pad" style={{ padding: '18px 20px' }}>
          <span style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 6 }}>当日参考盈亏</span>
          <strong className={`mono ${totalDayPnl >= 0 ? 'up-text' : 'down-text'}`} style={{ fontSize: 24 }}>
            {totalDayPnl >= 0 ? '+' : ''}¥{money(totalDayPnl)}
          </strong>
        </article>
      </div>

      {/* Main Equal-Height Row: Add/Edit Holding + Allocation Donut */}
      <section className="bento-two-col bento-equal-row">
        <article className="glass-card card-pad bento-stretch-card">
          <div className="card-header" style={{ marginBottom: 14 }}>
            <div className="card-title-group">
              <h2>
                <Briefcase size={17} style={{ color: 'var(--accent)' }} />
                记一笔持仓
              </h2>
              <p>选择股票录入持股数量与成本价，自动计算组合收益与仓位占比</p>
            </div>
          </div>

          <form onSubmit={handleAdd} style={{ display: 'flex', flexDirection: 'column', gap: 14, flex: 1 }}>
            <div className="form-grid">
              <div className="field full">
                <label htmlFor="pf-stock">选择股票</label>
                <select id="pf-stock" value={code} onChange={(e) => handleCodeChange(e.target.value)}>
                  {catalog.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.name} ({s.code}) 现价 ¥{money(s.price)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="pf-shares">持股数量 (股)</label>
                <input
                  id="pf-shares"
                  type="number"
                  min={100}
                  step={100}
                  value={shares}
                  onChange={(e) => setShares(Number(e.target.value))}
                />
              </div>
              <div className="field">
                <label htmlFor="pf-cost">持仓成本价 (元)</label>
                <input
                  id="pf-cost"
                  type="number"
                  min={0.01}
                  step={0.01}
                  value={avgCost}
                  onChange={(e) => setAvgCost(Number(e.target.value))}
                />
              </div>
            </div>

            <button
              type="submit"
              className="glass-btn primary"
              disabled={saving}
              style={{ justifyContent: 'center', marginTop: 'auto', padding: '11px 16px' }}
            >
              <Plus size={15} /> {saving ? '保存中…' : '保存 / 更新该股持仓'}
            </button>
          </form>
        </article>

        <article className="glass-card card-pad bento-stretch-card">
          <div className="card-header" style={{ marginBottom: 12 }}>
            <div className="card-title-group">
              <h2>
                <PieChart size={17} style={{ color: 'var(--accent)' }} />
                仓位分布环形图
              </h2>
              <p>实时按个股市值权重可视化展示</p>
            </div>
          </div>

          {holdings.length === 0 ? (
            <div style={{ flex: 1, display: 'grid', placeItems: 'center', padding: 24, color: 'var(--text-muted)', fontSize: 13 }}>
              {loading ? '正在读取持仓…' : '暂无持仓记录，请在左侧添加你的第一笔模拟持仓。'}
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-around', gap: 18, flexWrap: 'wrap', flex: 1 }}>
              <svg width="176" height="176" viewBox="0 0 180 180" aria-label="持仓分布图">
                <circle cx="90" cy="90" r={radius} fill="none" stroke="var(--border-glass)" strokeWidth="18" />
                {segments.map((seg) => (
                  <circle
                    key={seg.code}
                    cx="90"
                    cy="90"
                    r={radius}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth="18"
                    strokeDasharray={seg.dashArray}
                    strokeDashoffset={seg.dashOffset}
                    transform="rotate(-90 90 90)"
                    style={{ transition: 'stroke-dasharray 0.45s ease' }}
                  />
                ))}
                <text x="90" y="86" textAnchor="middle" fill="var(--text-primary)" fontSize="18" fontWeight="700" fontFamily="JetBrains Mono, monospace">
                  {holdings.length} 只
                </text>
                <text x="90" y="105" textAnchor="middle" fill="var(--text-muted)" fontSize="11">
                  当前持仓
                </text>
              </svg>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 165 }}>
                {segments.map((seg) => (
                  <div key={seg.code} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, fontSize: 12.5 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                      <i style={{ width: 9, height: 9, borderRadius: 99, background: seg.color }} />
                      <strong>{seg.name}</strong>
                    </span>
                    <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                      {seg.pct.toFixed(1)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </article>
      </section>

      {/* Holdings Table */}
      <article className="glass-card card-pad">
        <div className="card-header" style={{ marginBottom: 12 }}>
          <div className="card-title-group">
            <h2>持仓明细账本 ({holdings.length})</h2>
          </div>
        </div>
        {holdings.length === 0 ? (
          <p style={{ margin: '10px 0', color: 'var(--text-muted)', fontSize: 13 }}>
            添加持仓后，可在此实时追踪每只股票的成本、市值与盈亏比例。
          </p>
        ) : (
          <div className="data-table-wrap">
            <table className="data-table mono">
              <thead>
                <tr>
                  <th>股票</th>
                  <th>持股数</th>
                  <th>成本价</th>
                  <th>现价</th>
                  <th>持仓市值</th>
                  <th>浮动盈亏</th>
                  <th>盈亏率</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {holdings.map((h) => (
                  <tr key={h.code}>
                    <td style={{ fontFamily: 'inherit', cursor: 'pointer' }} onClick={() => onSelectStock(h.code)}>
                      <strong>{h.name}</strong>{' '}
                      <small style={{ color: 'var(--text-muted)' }}>{h.code}</small>
                    </td>
                    <td>{h.shares}</td>
                    <td>{money(h.avg_cost)}</td>
                    <td><strong>{money(h.price)}</strong></td>
                    <td>¥{money(h.market_value)}</td>
                    <td className={h.pnl >= 0 ? 'up-text' : 'down-text'}>
                      {h.pnl >= 0 ? '+' : ''}¥{money(h.pnl)}
                    </td>
                    <td className={h.pnl_pct >= 0 ? 'up-text' : 'down-text'} style={{ fontWeight: 700 }}>
                      {signed(h.pnl_pct)}%
                    </td>
                    <td>
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ width: 28, height: 28 }}
                        aria-label={`清仓 ${h.name}`}
                        onClick={() => void handleDelete(h.code)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </article>
    </div>
  );
}
