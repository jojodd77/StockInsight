import { useEffect, useState } from 'react';
import { Filter, Radar, RotateCcw } from 'lucide-react';
import { api, money, signed, type ScreenerItem } from '../api';

type Preset = 'all' | 'bull' | 'value' | 'active' | 'oversold';

export function ScreenerView({
  dataMode = 'live',
  onSelectStock,
}: {
  dataMode?: 'mock' | 'live';
  onSelectStock: (code: string) => void;
}) {
  const [items, setItems] = useState<ScreenerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [preset, setPreset] = useState<Preset>('all');
  const [maxPe, setMaxPe] = useState(200);
  const [minChange, setMinChange] = useState(-10);
  const [onlyGolden, setOnlyGolden] = useState(false);
  const [industry, setIndustry] = useState('全部');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const res = await api<ScreenerItem[]>(`/api/screener?mode=${dataMode}`);
        if (!cancelled) setItems(res.data);
      } catch {
        // non-fatal
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [dataMode]);

  function applyPreset(next: Preset) {
    setPreset(next);
    setIndustry('全部');
    if (next === 'all') {
      setMaxPe(200);
      setMinChange(-10);
      setOnlyGolden(false);
    } else if (next === 'bull') {
      setMaxPe(200);
      setMinChange(-10);
      setOnlyGolden(true);
    } else if (next === 'value') {
      setMaxPe(22);
      setMinChange(-10);
      setOnlyGolden(false);
    } else if (next === 'active') {
      setMaxPe(200);
      setMinChange(1);
      setOnlyGolden(false);
    } else if (next === 'oversold') {
      setMaxPe(200);
      setMinChange(-10);
      setOnlyGolden(false);
    }
  }

  const industries = ['全部', ...Array.from(new Set(items.map((i) => i.industry)))];

  const filtered = items.filter((s) => {
    if (industry !== '全部' && s.industry !== industry) return false;
    if (s.pe_ttm > maxPe) return false;
    if (s.change_percent < minChange) return false;
    if (onlyGolden && !s.golden_cross) return false;
    if (preset === 'oversold' && (s.rsi == null || s.rsi > 55)) return false;
    return true;
  });

  return (
    <div className="bento-stack">
      <article className="glass-card card-pad">
        <div className="card-header" style={{ marginBottom: 14 }}>
          <div className="card-title-group">
            <h2>
              <Radar size={18} style={{ color: 'var(--accent)' }} />
              量化条件选股雷达
            </h2>
            <p>组合估值、均线多头与量能异动条件，一键筛选目标个股</p>
          </div>
          <button type="button" className="glass-btn" onClick={() => applyPreset('all')}>
            <RotateCcw size={14} /> 重置条件
          </button>
        </div>

        {/* One-Click Strategy Presets */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
          {(
            [
              ['all', '全部个股'],
              ['bull', '均线多头 (MA5 > MA20)'],
              ['value', '低估值蓝筹 (PE ≤ 22)'],
              ['active', '强势领涨 (涨幅 ≥ 1%)'],
              ['oversold', '偏弱修复观察 (RSI ≤ 55)'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`ind-chip ${preset === id ? 'active' : ''}`}
              style={preset === id ? { borderColor: 'var(--accent)', color: 'var(--text-primary)' } : undefined}
              onClick={() => applyPreset(id)}
            >
              <Filter size={11} /> {label}
            </button>
          ))}
        </div>

        {/* Fine-Grained Filter Controls */}
        <div className="screener-filters">
          <div className="field">
            <label>市盈率 PE 上限：{maxPe}x</label>
            <input type="range" min={5} max={100} step={1} value={maxPe} onChange={(e) => setMaxPe(Number(e.target.value))} />
          </div>
          <div className="field">
            <label>最低当日涨幅：{minChange}%</label>
            <input type="range" min={-10} max={5} step={0.5} value={minChange} onChange={(e) => setMinChange(Number(e.target.value))} />
          </div>
          <div className="field">
            <label>行业板块</label>
            <select value={industry} onChange={(e) => setIndustry(e.target.value)}>
              {industries.map((ind) => (
                <option key={ind} value={ind}>
                  {ind}
                </option>
              ))}
            </select>
          </div>
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '10px 12px',
              borderRadius: 11,
              background: 'var(--bg-glass-subtle)',
              border: '1px solid var(--border-glass)',
              fontSize: 12.5,
              cursor: 'pointer',
              alignSelf: 'end',
            }}
          >
            <input type="checkbox" checked={onlyGolden} onChange={(e) => setOnlyGolden(e.target.checked)} />
            仅看 MA5 &gt; MA20 多头
          </label>
        </div>
      </article>

      {/* Screener Results */}
      <article className="glass-card card-pad">
        <div className="card-header" style={{ marginBottom: 12 }}>
          <div className="card-title-group">
            <h2>{loading ? '正在拉取实时多因子指标...' : `筛选结果 (${filtered.length} / ${items.length})`}</h2>
            <p>点击任意行即可跳转查看该股完整 K 线与 AI 诊断</p>
          </div>
        </div>

        {loading ? (
          <div className="skeleton-shimmer" style={{ height: 220 }} />
        ) : filtered.length === 0 ? (
          <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13.5 }}>
            当前组合条件下没有匹配个股，可适当放宽 PE 或涨幅限制。
          </div>
        ) : (
          <div className="data-table-wrap">
            <table className="data-table mono">
              <thead>
                <tr>
                  <th>股票</th>
                  <th>行业</th>
                  <th>最新价</th>
                  <th>涨跌幅</th>
                  <th>PE(TTM)</th>
                  <th>RSI14</th>
                  <th>均线形态</th>
                  <th>量比</th>
                  <th>规则研判</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((s) => (
                  <tr key={s.code} style={{ cursor: 'pointer' }} onClick={() => onSelectStock(s.code)}>
                    <td style={{ fontFamily: 'inherit' }}>
                      <strong>{s.name}</strong>{' '}
                      <small style={{ color: 'var(--text-muted)' }}>{s.code}</small>
                    </td>
                    <td style={{ fontFamily: 'inherit', color: 'var(--text-secondary)' }}>{s.industry}</td>
                    <td><strong>{money(s.price)}</strong></td>
                    <td
                      className={s.change_percent > 0 ? 'up-text' : s.change_percent < 0 ? 'down-text' : ''}
                      style={{ fontWeight: 700, color: s.change_percent === 0 ? 'var(--text-muted)' : undefined }}
                    >
                      {signed(s.change_percent)}%
                    </td>
                    <td>{s.pe_ttm.toFixed(1)}x</td>
                    <td>{s.rsi != null ? s.rsi.toFixed(1) : '—'}</td>
                    <td style={{ fontFamily: 'inherit' }}>
                      <span className={`sentiment-pill ${s.golden_cross ? 'pos' : 'neg'}`}>
                        {s.golden_cross ? '多头排列' : '空头整理'}
                      </span>
                    </td>
                    <td>{s.vol_ratio.toFixed(2)}</td>
                    <td style={{ fontFamily: 'inherit' }}>
                      <span className={`sentiment-pill ${s.verdict === '偏多' ? 'pos' : s.verdict === '偏空' ? 'neg' : 'neu'}`}>
                        {s.verdict} ({signed(s.score)})
                      </span>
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
