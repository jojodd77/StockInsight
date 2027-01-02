import { useState } from 'react';
import { BarChart3, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { signed } from '../api';

/* eslint-disable @typescript-eslint/no-explicit-any */
export function PortfolioEvalPanel({
  result,
  dataMode = 'live',
}: {
  result: any;
  dataMode?: 'mock' | 'live';
}) {
  const [loading, setLoading] = useState(false);
  const [evalData, setEvalData] = useState<any>(null);
  const [err, setErr] = useState('');

  async function runCrossStockEval() {
    setLoading(true);
    setErr('');
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 90000);
    try {
      const resp = await fetch('/api/backtests/portfolio-eval', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: dataMode, position: 0.9 }),
        signal: ctrl.signal,
      });
      const body = await resp.json();
      if (!resp.ok || !body?.data) {
        throw new Error(body?.error?.message || '多股实证运行失败');
      }
      setEvalData(body.data);
    } catch (e) {
      setErr(e instanceof Error ? e.message : '多股实证运行失败');
    } finally {
      window.clearTimeout(timer);
      setLoading(false);
    }
  }

  const fb = result?.feedback_loop;
  const m = result?.metrics;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Walk-Forward Feedback Loop & A-Share Tradability Audit */}
      {fb && m && (
        <section className="glass-card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="card-header" style={{ marginBottom: 0 }}>
            <div className="card-title-group">
              <h2>
                <ShieldCheck size={16} style={{ color: 'var(--accent)' }} />
                Walk-Forward 在线反馈闭环与 A 股制度摩擦审计（Step 5）
              </h2>
              <p>严格隔离训练/验证窗与样本外盲测窗：按已实现 5 日损益在线更新信誉权重，止损案例自动写入深层 RAG 反思记忆</p>
            </div>
            <span className="tag-chip live mono">Calmar {m.calmar_ratio ?? '—'}</span>
          </div>

          <div className="mono" style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 8 }}>
            <div className="flow-tier-cell">
              <span>信誉权重更新</span>
              <strong>{fb.credibility_updates} 次</strong>
            </div>
            <div className="flow-tier-cell">
              <span>ML / Swarm / CSI 权重</span>
              <strong>
                {Math.round(fb.final_ml_weight * 100)}% / {Math.round((fb.final_swarm_weight ?? 0) * 100)}% / {Math.round(fb.final_csi_weight * 100)}%
              </strong>
            </div>
            <div className="flow-tier-cell">
              <span>RAG反思 / 极化否决</span>
              <strong>{fb.reflection_cards_written} 条 / {fb.swarm_polar_vetoes ?? 0} 次</strong>
            </div>
            <div className="flow-tier-cell">
              <span>涨跌停拦截委托</span>
              <strong>{m.limit_blocked_orders ?? 0} 次</strong>
            </div>
            <div className="flow-tier-cell">
              <span>过户费 / 印花税</span>
              <strong>¥{(m.transfer_fee_total ?? 0).toFixed(1)} / ¥{(m.stamp_duty_total ?? 0).toFixed(0)}</strong>
            </div>
          </div>

          {fb.before_vs_after_oos && fb.before_vs_after_oos.n_eval > 0 && (
            <div
              className="mono"
              style={{
                padding: '10px 12px',
                borderRadius: 10,
                background: 'var(--bg-glass-subtle)',
                border: '1px solid var(--border-glass)',
                fontSize: 12,
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <span>
                <strong>回测错例加权重训：</strong>
                累计强化 <b style={{ color: 'var(--accent)' }}>{fb.hard_examples_reweighted ?? 0}</b> 个历史误判样本（1.8× 权重）
              </span>
              <span>
                <strong>同窗校准误差 Brier（越低越好）：</strong>
                反馈前 {fb.before_vs_after_oos.before_brier} → 反馈后{' '}
                <b className={(fb.before_vs_after_oos.after_brier ?? 1) <= (fb.before_vs_after_oos.before_brier ?? 1) ? 'up-text' : 'down-text'}>
                  {fb.before_vs_after_oos.after_brier}
                </b>
              </span>
              <span>
                <strong>同窗 OOS 方向准确率：</strong>
                反馈前 {fb.before_vs_after_oos.before_acc_pct}% → 反馈后{' '}
                <b className={(fb.before_vs_after_oos.after_acc_pct ?? 0) >= (fb.before_vs_after_oos.before_acc_pct ?? 0) ? 'up-text' : 'down-text'}>
                  {fb.before_vs_after_oos.after_acc_pct}%
                </b>
              </span>
            </div>
          )}
        </section>
      )}

      {/* Multi-Stock Cross-Sector Walk-Forward Benchmark */}
      <section className="glass-card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="card-header" style={{ marginBottom: 0 }}>
          <div className="card-title-group">
            <h2>
              <BarChart3 size={16} style={{ color: 'var(--accent)' }} />
              跨行业 6 股池样本外批量实证（对比买入持有 Buy &amp; Hold）
            </h2>
            <p>避免单只牛股幸存者偏差：在白酒、新能源、汽车、银行、保险 5 大行业共 6 只龙头标的同一 120 交易日样本外窗口上统一检验收益与回撤</p>
          </div>
          <button
            type="button"
            className="glass-btn primary"
            disabled={loading}
            onClick={() => void runCrossStockEval()}
          >
            {loading ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
            {loading ? '正在滚动训练 6 只标的...' : evalData ? '重新运行 6 股实证' : '一键运行 6 股跨行业实证'}
          </button>
        </div>

        {err && <div style={{ color: 'var(--down)', fontSize: 12 }}>{err}</div>}

        {evalData && (
          <>
            <div className="mono" style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 8 }}>
              <div className="flow-tier-cell">
                <span>6 股平均策略收益</span>
                <strong className={evalData.summary.avg_strategy_return_pct >= 0 ? 'up-text' : 'down-text'}>
                  {signed(evalData.summary.avg_strategy_return_pct)}%
                </strong>
              </div>
              <div className="flow-tier-cell">
                <span>6 股平均买入持有</span>
                <strong className={evalData.summary.avg_buy_hold_return_pct >= 0 ? 'up-text' : 'down-text'}>
                  {signed(evalData.summary.avg_buy_hold_return_pct)}%
                </strong>
              </div>
              <div className="flow-tier-cell">
                <span>平均超额 vs 持有</span>
                <strong className={evalData.summary.avg_excess_vs_bh_pct >= 0 ? 'up-text' : 'down-text'}>
                  {signed(evalData.summary.avg_excess_vs_bh_pct)}%
                </strong>
              </div>
              <div className="flow-tier-cell">
                <span>平均最大回撤</span>
                <strong className="down-text">{evalData.summary.avg_max_drawdown_pct}%</strong>
              </div>
              <div className="flow-tier-cell">
                <span>平均夏普比率</span>
                <strong style={{ color: 'var(--accent)' }}>{evalData.summary.avg_sharpe_ratio}</strong>
              </div>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }} className="mono">
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border-glass)', color: 'var(--text-muted)', textAlign: 'left' }}>
                    <th style={{ padding: '7px 6px' }}>标的</th>
                    <th style={{ padding: '7px 6px' }}>策略收益</th>
                    <th style={{ padding: '7px 6px' }}>买入持有</th>
                    <th style={{ padding: '7px 6px' }}>超额 vs 持有</th>
                    <th style={{ padding: '7px 6px' }}>最大回撤</th>
                    <th style={{ padding: '7px 6px' }}>夏普</th>
                    <th style={{ padding: '7px 6px' }}>Calmar</th>
                    <th style={{ padding: '7px 6px' }}>ML RankIC / AUC</th>
                  </tr>
                </thead>
                <tbody>
                  {(evalData.stocks || []).map((row: any) => (
                    <tr key={row.code} style={{ borderBottom: '1px solid var(--border-glass)' }}>
                      <td style={{ padding: '7px 6px', fontWeight: 700 }}>{row.name} ({row.code})</td>
                      <td style={{ padding: '7px 6px' }} className={row.strategy_return_pct >= 0 ? 'up-text' : 'down-text'}>
                        {signed(row.strategy_return_pct)}%
                      </td>
                      <td style={{ padding: '7px 6px' }} className={row.buy_hold_return_pct >= 0 ? 'up-text' : 'down-text'}>
                        {signed(row.buy_hold_return_pct)}%
                      </td>
                      <td style={{ padding: '7px 6px', fontWeight: 700 }} className={row.excess_vs_bh_pct >= 0 ? 'up-text' : 'down-text'}>
                        {signed(row.excess_vs_bh_pct)}%
                      </td>
                      <td style={{ padding: '7px 6px' }} className="down-text">{row.max_drawdown_pct}%</td>
                      <td style={{ padding: '7px 6px' }}>{row.sharpe_ratio}</td>
                      <td style={{ padding: '7px 6px' }}>{row.calmar_ratio}</td>
                      <td style={{ padding: '7px 6px' }}>
                        {row.ml_rank_ic ?? '—'} / {row.ml_auc ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
