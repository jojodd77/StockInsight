import { useState, type FormEvent } from 'react';
import { Download, Play, RefreshCw, ShieldAlert, TrendingUp } from 'lucide-react';
import { api, download, money, signed, type Backtest, type RecordItem } from '../api';

export function BacktestStudio({
  code,
  stockName,
  onNotify,
  onSaved,
}: {
  code: string;
  stockName: string;
  onNotify: (msg: string) => void;
  onSaved: () => void;
}) {
  const [params, setParams] = useState({
    start: '2026-01-05',
    end: '2026-11-24',
    capital: 500000,
    position: 0.8,
    stop_loss: 0.08,
    take_profit: 0.2,
    fee_bps: 3,
    slippage_bps: 5,
  });
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Backtest | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  async function handleRun(e: FormEvent) {
    e.preventDefault();
    setRunning(true);
    setError('');
    try {
      const res = await api<RecordItem>('/api/backtests', {
        method: 'POST',
        body: JSON.stringify({ code, ...params }),
      });
      setResult(res.data.payload as Backtest);
      setHoverIdx(null);
      onNotify(`已完成 ${stockName} (${code}) 模拟回测并保存记录。`);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : '回测执行失败，请检查参数。');
    } finally {
      setRunning(false);
    }
  }

  // Equity curve geometry
  const curve = result?.equity ?? [];
  const width = 720;
  const height = 240;
  const pad = { l: 48, r: 16, t: 18, b: 28 };
  const plotW = width - pad.l - pad.r;
  const plotH = height - pad.t - pad.b;

  let minV = 0.95;
  let maxV = 1.05;
  if (curve.length > 0) {
    const allVals = curve.flatMap((p) => [p.strategy, p.benchmark]);
    minV = Math.min(...allVals) * 0.99;
    maxV = Math.max(...allVals) * 1.01;
    if (maxV - minV < 0.01) {
      minV -= 0.02;
      maxV += 0.02;
    }
  }

  const xAt = (i: number) => pad.l + (i / Math.max(1, curve.length - 1)) * plotW;
  const yAt = (v: number) => pad.t + ((maxV - v) / (maxV - minV)) * plotH;
  const pathFor = (key: 'strategy' | 'benchmark') =>
    curve.map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(p[key]).toFixed(1)}`).join(' ');

  const focused = hoverIdx !== null && curve[hoverIdx] ? curve[hoverIdx] : curve[curve.length - 1];

  return (
    <section className="backtest-grid">
      {/* Left: Parameter Form */}
      <article className="glass-card card-pad">
        <div className="card-header">
          <div className="card-title-group">
            <h2>
              <TrendingUp size={17} style={{ color: 'var(--accent)' }} />
              策略参数配置
            </h2>
            <p>MA5 / MA20 均线趋势 · 因果次日开盘撮合</p>
          </div>
        </div>

        <form onSubmit={handleRun}>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="bt-start">开始日期</label>
              <input
                id="bt-start"
                type="date"
                value={params.start}
                onChange={(e) => setParams({ ...params, start: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="bt-end">结束日期</label>
              <input
                id="bt-end"
                type="date"
                max="2026-11-24"
                value={params.end}
                onChange={(e) => setParams({ ...params, end: e.target.value })}
              />
            </div>
            <div className="field full">
              <label htmlFor="bt-capital">初始资金 (CNY)</label>
              <input
                id="bt-capital"
                type="number"
                min={1000}
                max={100000000}
                step={10000}
                value={params.capital}
                onChange={(e) => setParams({ ...params, capital: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label htmlFor="bt-pos">单次仓位比例</label>
              <input
                id="bt-pos"
                type="number"
                min={0.1}
                max={1}
                step={0.1}
                value={params.position}
                onChange={(e) => setParams({ ...params, position: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label htmlFor="bt-sl">止损阈值 (如 0.08)</label>
              <input
                id="bt-sl"
                type="number"
                min={0.01}
                max={0.5}
                step={0.01}
                value={params.stop_loss}
                onChange={(e) => setParams({ ...params, stop_loss: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label htmlFor="bt-tp">止盈阈值 (如 0.20)</label>
              <input
                id="bt-tp"
                type="number"
                min={0.02}
                max={2}
                step={0.02}
                value={params.take_profit}
                onChange={(e) => setParams({ ...params, take_profit: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label htmlFor="bt-fee">双边手续费 (bps)</label>
              <input
                id="bt-fee"
                type="number"
                min={0}
                max={100}
                step={1}
                value={params.fee_bps}
                onChange={(e) => setParams({ ...params, fee_bps: Number(e.target.value) })}
              />
            </div>
          </div>

          {error && (
            <div className="dropdown-error" style={{ marginTop: 12 }} role="alert">
              {error}
            </div>
          )}

          <button
            type="submit"
            className="glass-btn primary"
            disabled={running}
            style={{ width: '100%', justifyContent: 'center', marginTop: 16, padding: '11px 16px' }}
          >
            {running ? <RefreshCw size={15} className="spin" /> : <Play size={15} />}
            {running ? '后端正在执行回测…' : '运行模拟策略回测'}
          </button>
        </form>

        <p style={{ margin: '14px 0 0', fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.5 }}>
          提示：高价股（如贵州茅台）一手 100 股约需 15 万元以上资金，建议使用 50 万或以上初始资金以便顺利触发建仓。
        </p>
      </article>

      {/* Right: Results, Equity Chart & Trade Ledger */}
      <div className="bento-stack">
        {!result ? (
          <article className="glass-card card-pad" style={{ textAlign: 'center', padding: '56px 24px' }}>
            <TrendingUp size={34} style={{ color: 'var(--accent)', marginBottom: 12 }} />
            <h2 style={{ margin: '0 0 8px', fontSize: 19 }}>准备就绪 · 一键验证均线策略</h2>
            <p style={{ margin: '0 auto 20px', maxWidth: 420, fontSize: 13.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              配置左侧资金与止盈止损参数，点击「运行模拟策略回测」，后端将实时计算净值曲线、最大回撤、胜率及逐笔成交明细。
            </p>
          </article>
        ) : (
          <>
            <article className="glass-card card-pad">
              <div className="card-header">
                <div className="card-title-group">
                  <h2>回测绩效总览 · {result.name}</h2>
                  <p>
                    {result.start} 至 {result.end} · 快照 {result.snapshot}
                  </p>
                </div>
                <button
                  type="button"
                  className="glass-btn"
                  onClick={() => download(`${result.code}-backtest.json`, result)}
                >
                  <Download size={14} /> 导出结果
                </button>
              </div>

              <div className="kpi-grid">
                <div className="kpi-card">
                  <span>策略总收益率</span>
                  <strong className={`mono ${result.metrics.total_return >= 0 ? 'up-text' : 'down-text'}`}>
                    {signed(result.metrics.total_return)}%
                  </strong>
                </div>
                <div className="kpi-card">
                  <span>买入持有基准</span>
                  <strong className={`mono ${result.metrics.benchmark_return >= 0 ? 'up-text' : 'down-text'}`}>
                    {signed(result.metrics.benchmark_return)}%
                  </strong>
                </div>
                <div className="kpi-card">
                  <span>最大回撤</span>
                  <strong className="mono down-text">-{result.metrics.max_drawdown.toFixed(2)}%</strong>
                </div>
                <div className="kpi-card">
                  <span>期末总资产</span>
                  <strong className="mono">¥{money(result.metrics.final_assets)}</strong>
                </div>
              </div>

              {result.no_trade_reason && (
                <div className="error-banner" style={{ marginBottom: 14 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
                    <ShieldAlert size={18} />
                    <span>{result.no_trade_reason}</span>
                  </div>
                </div>
              )}

              {focused && (
                <div className="chart-hud mono" style={{ marginBottom: 10 }}>
                  <span className="chart-hud-date">{focused.date}</span>
                  <span className="chart-hud-item">
                    策略净值 <strong style={{ color: 'var(--accent)' }}>{focused.strategy.toFixed(4)}</strong>
                  </span>
                  <span className="chart-hud-item">
                    基准净值 <strong style={{ color: 'var(--text-secondary)' }}>{focused.benchmark.toFixed(4)}</strong>
                  </span>
                </div>
              )}

              <div className="canvas-shell" style={{ padding: 8 }}>
                <svg
                  viewBox={`0 0 ${width} ${height}`}
                  width="100%"
                  style={{ display: 'block' }}
                  onPointerMove={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const rx = ((e.clientX - rect.left) / rect.width) * width;
                    const idx = Math.max(
                      0,
                      Math.min(curve.length - 1, Math.round(((rx - pad.l) / plotW) * (curve.length - 1))),
                    );
                    setHoverIdx(idx);
                  }}
                  onPointerLeave={() => setHoverIdx(null)}
                >
                  {[0, 0.25, 0.5, 0.75, 1].map((f) => {
                    const y = pad.t + plotH * f;
                    const v = maxV - (maxV - minV) * f;
                    return (
                      <g key={f}>
                        <line x1={pad.l} x2={width - pad.r} y1={y} y2={y} stroke="var(--chart-grid)" />
                        <text x={4} y={y + 4} fill="var(--chart-axis)" fontSize="10.5" fontFamily="JetBrains Mono, monospace">
                          {v.toFixed(2)}
                        </text>
                      </g>
                    );
                  })}
                  <path
                    d={pathFor('benchmark')}
                    fill="none"
                    stroke="var(--text-muted)"
                    strokeWidth="1.6"
                    strokeDasharray="4 4"
                  />
                  <path
                    d={pathFor('strategy')}
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth="2.4"
                    strokeLinejoin="round"
                  />
                  {hoverIdx !== null && curve[hoverIdx] && (
                    <>
                      <line
                        x1={xAt(hoverIdx)}
                        x2={xAt(hoverIdx)}
                        y1={pad.t}
                        y2={height - pad.b}
                        stroke="var(--chart-crosshair)"
                        strokeDasharray="3 3"
                      />
                      <circle cx={xAt(hoverIdx)} cy={yAt(curve[hoverIdx].strategy)} r="4.5" fill="var(--accent)" stroke="#fff" strokeWidth="1.5" />
                    </>
                  )}
                </svg>
              </div>
            </article>

            {result.trades.length > 0 && (
              <article className="glass-card card-pad">
                <div className="card-header">
                  <div className="card-title-group">
                    <h2>成交明细 ({result.trades.length} 笔)</h2>
                    <p>
                      已闭环交易 {result.metrics.trades} 笔 · 胜率{' '}
                      {result.metrics.win_rate == null ? '—' : `${result.metrics.win_rate.toFixed(1)}%`}
                    </p>
                  </div>
                </div>
                <div className="data-table-wrap">
                  <table className="data-table mono">
                    <thead>
                      <tr>
                        <th>动作</th>
                        <th>信号日</th>
                        <th>成交日</th>
                        <th>成交价</th>
                        <th>数量</th>
                        <th>费用</th>
                        <th>触发原因</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.trades.map((t, i) => (
                        <tr key={`${t.date}-${i}`}>
                          <td>
                            <span className={`sentiment-pill ${t.action === '买入' ? 'pos' : 'neg'}`}>
                              {t.action}
                            </span>
                          </td>
                          <td>{t.signal_date}</td>
                          <td>{t.date}</td>
                          <td>{money(t.price)}</td>
                          <td>{t.quantity}</td>
                          <td>{money(t.cost)}</td>
                          <td style={{ fontFamily: 'inherit', color: 'var(--text-secondary)' }}>{t.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </article>
            )}
          </>
        )}
      </div>
    </section>
  );
}
