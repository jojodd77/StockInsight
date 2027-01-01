import { useEffect, useRef, useState, type FormEvent } from 'react';
import * as echarts from 'echarts';
import {
  AlertTriangle,
  Download,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SkipForward,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react';
import {
  api,
  download,
  money,
  signed,
  type MultimodalBacktestData,
  type RecordItem,
} from '../api';
import { PortfolioEvalPanel } from './PortfolioEvalPanel';

export function BacktestStudio({
  code,
  stockName,
  dataMode = 'live',
  theme = 'dark',
  onNotify,
  onSaved,
  onOpenInsight,
}: {
  code: string;
  stockName: string;
  dataMode?: 'mock' | 'live';
  theme?: 'dark' | 'light';
  onNotify: (msg: string) => void;
  onSaved: () => void;
  onOpenInsight?: () => void;
}) {
  const [params, setParams] = useState({
    start: '',
    end: '',
    capital: 500000,
    position: 0.8,
    position_mode: 'fixed' as 'fixed' | 'vol_target',
    buy_csi_threshold: 55,
    sell_csi_threshold: 45,
    stop_loss: 0.08,
    take_profit: 0.18,
    fee_bps: 3,
    slippage_bps: 5,
  });

  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<MultimodalBacktestData | null>(null);

  // Daily paper-trading replay state (simulated daily playback)
  const [replayIdx, setReplayIdx] = useState<number>(0);
  const [playing, setPlaying] = useState(false);
  // Toggle between Return (%) and CNY Account Equity (¥)
  const [chartMode, setChartMode] = useState<'pct' | 'cny'>('pct');

  const equityElRef = useRef<HTMLDivElement | null>(null);
  const ddElRef = useRef<HTMLDivElement | null>(null);
  const reqSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const isDark = theme === 'dark';

  const fmtCny = (v: number) =>
    `¥${Math.round(v).toLocaleString('zh-CN')}`;
  const fmtSignedCny = (v: number) =>
    `${v >= 0 ? '+' : '-'}¥${Math.round(Math.abs(v)).toLocaleString('zh-CN')}`;
  const fmtAxisCny = (v: number) => {
    if (Math.abs(v) >= 10000) return `¥${(v / 10000).toFixed(1)}万`;
    return `¥${Math.round(v)}`;
  };

  async function runStrategy(customParams?: typeof params, silent = false) {
    const p = customParams ?? params;
    const seq = ++reqSeqRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setRunning(true);
    setPlaying(false);
    setError('');
    try {
      const res = await api<RecordItem>('/api/backtests/multimodal', {
        method: 'POST',
        body: JSON.stringify({ code, mode: dataMode, ...p }),
        signal: controller.signal,
      });
      if (seq !== reqSeqRef.current) return;
      const payload = res.data.payload as MultimodalBacktestData;
      setResult(payload);
      setReplayIdx(Math.max(0, payload.equity.length - 1));
      setParams((prev) => ({
        ...prev,
        start: prev.start || payload.start,
        end: prev.end || payload.end,
      }));
      if (!silent) {
        onNotify(`已完成 ${payload.name} (${code}) 多模态因果回测并保存记录`);
      }
      onSaved();
    } catch (err) {
      if (controller.signal.aborted || seq !== reqSeqRef.current) return;
      setResult(null);
      setError(err instanceof Error ? err.message : '回测执行失败，请检查参数范围');
    } finally {
      if (seq === reqSeqRef.current) {
        setRunning(false);
      }
    }
  }

  // Auto-run when switching stock or data mode
  useEffect(() => {
    const fresh = { ...params, start: '', end: '' };
    setParams(fresh);
    void runStrategy(fresh, true);
    return () => {
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, dataMode]);

  // Daily replay timer
  useEffect(() => {
    if (!playing || !result || result.equity.length === 0) return;
    const timer = window.setInterval(() => {
      setReplayIdx((cur) => {
        if (cur >= result.equity.length - 1) {
          setPlaying(false);
          return result.equity.length - 1;
        }
        return cur + 1;
      });
    }, 180);
    return () => window.clearInterval(timer);
  }, [playing, result]);

  const visibleCurve = result ? result.equity.slice(0, Math.max(1, replayIdx + 1)) : [];
  const currentDay = visibleCurve.length > 0 ? visibleCurve[visibleCurve.length - 1] : null;

  // 1. ECharts: 3-Curve Equity Comparison (Strategy vs HS300 vs Buy & Hold) + Buy/Sell Markers
  useEffect(() => {
    const el = equityElRef.current;
    if (!el || !result || visibleCurve.length === 0) return;

    const chart = echarts.init(el);
    const textColor = isDark ? 'rgba(235,235,245,0.64)' : 'rgba(28,28,30,0.64)';
    const gridColor = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.08)';
    const tooltipBg = isDark ? 'rgba(14, 20, 38, 0.84)' : 'rgba(255, 255, 255, 0.94)';
    const tooltipBorder = isDark ? 'rgba(255,255,255,0.15)' : 'rgba(15,23,42,0.10)';
    const upColor = isDark ? '#ff453a' : '#e11d48';
    const downColor = isDark ? '#30d158' : '#059669';

    const dates = visibleCurve.map((p) => p.date);
    const isCny = chartMode === 'cny';
    const hasHs300 = Boolean(result.has_real_hs300 && result.metrics.hs300_return_pct != null);
    const stratData = visibleCurve.map((p) => (isCny ? p.strategy_equity : p.strategy_ret_pct));
    const hsData = visibleCurve.map((p) => (isCny ? p.hs300_equity : p.hs300_ret_pct));
    const bhData = visibleCurve.map((p) => (isCny ? p.buy_hold_equity : p.buy_hold_ret_pct));

    const markPoints = visibleCurve
      .filter((p) => p.executed)
      .map((p) => ({
        name: p.executed || '',
        coord: [p.date, isCny ? p.strategy_equity : p.strategy_ret_pct],
        value: p.executed === '买入' ? '买' : '卖',
        itemStyle: { color: p.executed === '买入' ? upColor : downColor },
        label: { color: '#fff', fontSize: 9.5, fontWeight: 700 },
        symbolSize: 24,
      }));

    const chartSeries: echarts.SeriesOption[] = [
      {
        name: '多模态策略',
        type: 'line',
        showSymbol: false,
        smooth: 0.15,
        lineStyle: { width: 2.4, color: '#38bdf8' },
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: 'rgba(56, 189, 248, 0.28)' },
            { offset: 1, color: 'rgba(56, 189, 248, 0.0)' },
          ]),
        },
        markPoint: { data: markPoints },
        data: stratData,
      },
      ...(hasHs300
        ? [
            {
              name: '沪深300基准',
              type: 'line' as const,
              showSymbol: false,
              smooth: 0.15,
              lineStyle: { width: 1.7, color: '#f59e0b', type: 'dashed' as const },
              data: hsData,
            },
          ]
        : []),
      {
        name: '买入持有',
        type: 'line',
        showSymbol: false,
        smooth: 0.15,
        lineStyle: { width: 1.5, color: '#a78bfa', type: 'dotted' },
        data: bhData,
      },
    ];

    chart.setOption({
      backgroundColor: 'transparent',
      animation: !playing,
      animationDuration: 360,
      legend: {
        top: 0,
        right: 8,
        textStyle: { color: textColor, fontSize: 11 },
        itemWidth: 14,
        itemHeight: 8,
      },
      grid: { left: isCny ? 68 : 48, right: 16, top: 32, bottom: 26 },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        extraCssText:
          'border-radius:14px;backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);box-shadow:0 16px 36px -8px rgba(0,0,0,0.55);padding:10px 13px;',
        textStyle: { color: isDark ? '#f8fafc' : '#0f172a', fontSize: 11.5, fontFamily: 'JetBrains Mono, monospace' },
        formatter: (items: unknown) => {
          const arr = Array.isArray(items) ? items : [items];
          const idx = (arr[0] as { dataIndex?: number })?.dataIndex ?? visibleCurve.length - 1;
          const pt = visibleCurve[idx];
          if (!pt) return '';
          const lines = [
            `<div style="font-weight:700;margin-bottom:5px;">${pt.date}（收盘 ${money(pt.close)}）</div>`,
            `<span style="color:#38bdf8">●</span> 多模态策略：<b>${signed(pt.strategy_ret_pct)}%</b>（${fmtCny(pt.strategy_equity)}）`,
          ];
          if (hasHs300 && pt.hs300_ret_pct != null && pt.hs300_equity != null) {
            lines.push(`<span style="color:#f59e0b">●</span> 沪深300基准：<b>${signed(pt.hs300_ret_pct)}%</b>（${fmtCny(pt.hs300_equity)}）`);
          }
          lines.push(`<span style="color:#a78bfa">●</span> 买入持有：<b>${signed(pt.buy_hold_ret_pct)}%</b>（${fmtCny(pt.buy_hold_equity)}）`);
          lines.push(`同源信号：<b>${pt.signal}</b>（CSI ${pt.csi} / ${pt.ml_prob_pct != null ? `ML ${pt.ml_prob_pct}%` : '规则信号'} / ${pt.news_status}）`);
          return lines.join('<br/>');
        },
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: dates,
        axisLine: { lineStyle: { color: gridColor } },
        axisLabel: { color: textColor, fontSize: 10, formatter: (v: string) => v.slice(5) },
      },
      yAxis: {
        type: 'value',
        scale: isCny,
        splitNumber: 4,
        splitLine: { lineStyle: { color: gridColor, type: 'dashed' } },
        axisLabel: {
          color: textColor,
          fontSize: 10,
          formatter: (v: number) => (isCny ? fmtAxisCny(v) : `${v > 0 ? '+' : ''}${v.toFixed(0)}%`),
        },
      },
      series: chartSeries,
    });

    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [result, visibleCurve, playing, isDark, chartMode]);

  // 2. ECharts: Dynamic Underwater Drawdown Curve
  useEffect(() => {
    const el = ddElRef.current;
    if (!el || !result || visibleCurve.length === 0) return;

    const chart = echarts.init(el);
    const textColor = isDark ? 'rgba(235,235,245,0.60)' : 'rgba(28,28,30,0.60)';
    const gridColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.07)';
    const tooltipBg = isDark ? 'rgba(14, 20, 38, 0.84)' : 'rgba(255, 255, 255, 0.94)';
    const tooltipBorder = isDark ? 'rgba(255,255,255,0.15)' : 'rgba(15,23,42,0.10)';

    chart.setOption({
      backgroundColor: 'transparent',
      animation: !playing,
      grid: { left: 48, right: 16, top: 20, bottom: 22 },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        extraCssText: 'border-radius:12px;backdrop-filter:blur(18px);padding:7px 11px;',
        textStyle: { color: isDark ? '#f8fafc' : '#0f172a', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' },
        formatter: (items: unknown) => {
          const arr = Array.isArray(items) ? items : [items];
          const first = arr[0] as { axisValueLabel?: string; value?: number };
          return `${first.axisValueLabel} 动态回撤：<b>${Number(first.value || 0).toFixed(2)}%</b>`;
        },
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: visibleCurve.map((p) => p.date),
        axisLine: { lineStyle: { color: gridColor } },
        axisLabel: { color: textColor, fontSize: 9.5, formatter: (v: string) => v.slice(5) },
      },
      yAxis: {
        type: 'value',
        max: 0,
        splitNumber: 2,
        splitLine: { lineStyle: { color: gridColor, type: 'dashed' } },
        axisLabel: { color: textColor, fontSize: 9.5, formatter: (v: number) => `${v.toFixed(0)}%` },
      },
      series: [
        {
          name: '动态回撤',
          type: 'line',
          showSymbol: false,
          lineStyle: { width: 1.5, color: '#ef4444' },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: 'rgba(239, 68, 68, 0.04)' },
              { offset: 1, color: 'rgba(239, 68, 68, 0.30)' },
            ]),
          },
          data: visibleCurve.map((p) => p.drawdown_pct),
        },
      ],
    });

    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [result, visibleCurve, playing, isDark]);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void runStrategy(params, false);
  }

  function exportTradesCsv() {
    if (!result) return;
    const head = 'action,signal_date,exec_date,price,quantity,fee,pnl,pnl_pct,csi,s_ext,reason';
    const rows = result.trades.map((t) =>
      [
        t.action_label,
        t.signal_date,
        t.date,
        t.price,
        t.quantity,
        t.fee,
        t.pnl ?? '',
        t.pnl_pct ?? '',
        t.csi,
        t.s_ext,
        `"${t.reason.replace(/"/g, '""')}"`,
      ].join(','),
    );
    download(`${result.code}_step5_backtest_trades.csv`, [head, ...rows].join('\n'));
  }

  return (
    <div className="bento-stack">
      {/* Compact Independent Historical Backtest Header Bar */}
      <section className="glass-card card-pad" style={{ paddingTop: 14, paddingBottom: 14 }}>
        <div className="card-header" style={{ marginBottom: 0, flexWrap: 'wrap', gap: 12 }}>
          <div className="card-title-group">
            <h2 style={{ whiteSpace: 'nowrap' }}>
              <TrendingUp size={18} style={{ color: 'var(--accent)' }} />
              同源跨模态 Walk-Forward 历史回测
              {result && (
                <span className={`tag-chip ${result.is_mock ? '' : 'live'}`}>
                  {result.is_mock
                    ? '模拟快照'
                    : result.has_real_hs300
                      ? '真实 A 股 + 沪深300'
                      : '真实 A 股（沪深300暂缺）'}
                </span>
              )}
            </h2>
            <p>
              {result
                ? `预热训练 ${result.train_warmup_start || '—'} ~ ${result.train_warmup_end || '—'} ｜ 样本外检验 ${result.start} ~ ${result.end}（滚动更新 ${result.metrics.walkforward_retrains} 次，舆情覆盖 ${result.metrics.news_coverage_days}/${result.equity.length} 日）`
                : '全程复用「智能研判」同源跨模态模型，在真实历史行情中独立验证收益与风险'}
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-secondary)', padding: '5px 11px', borderRadius: 999, background: 'var(--bg-glass-subtle)', border: '1px solid var(--border-glass)' }}>
              <ShieldCheck size={14} style={{ color: '#34d399' }} />
              零未来泄露（T→T+1 开盘）{result?.repro_hash ? ` ｜ 可复现 #${result.repro_hash}` : ''}
            </span>
            {onOpenInsight && (
              <button type="button" className="glass-btn" onClick={onOpenInsight}>
                查看当日预测与操作信号
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Row 1: Parameter Form (Left) + ECharts 3-Curve Equity & Daily Paper-Trading Replay (Right) */}
      <section className="backtest-grid" style={{ alignItems: 'stretch' }}>
        {/* Left: Custom Strategy Parameters */}
        <article className="glass-card card-pad" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="card-header" style={{ marginBottom: 14 }}>
            <div className="card-title-group">
              <h2>
                <SlidersHorizontal size={16} style={{ color: 'var(--accent)' }} />
                策略规则与自定义调参
              </h2>
              <p>调节情感阈值、仓位比例与止盈止损线，实时重算真实历史回测</p>
            </div>
          </div>

          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1 }}>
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
                  value={params.end}
                  onChange={(e) => setParams({ ...params, end: e.target.value })}
                />
              </div>
              <div className="field full">
                <label htmlFor="bt-capital">初始资金 (CNY)</label>
                <input
                  id="bt-capital"
                  type="number"
                  min={10000}
                  max={100000000}
                  step="any"
                  value={params.capital}
                  onChange={(e) => setParams({ ...params, capital: Number(e.target.value) })}
                />
              </div>
            </div>

            {/* Interactive Sliders for Sentiment Thresholds, Position & Stop-Loss/Take-Profit */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 11, padding: '12px 13px', borderRadius: 14, background: 'var(--bg-glass-subtle)', border: '1px solid var(--border-glass)' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
                  <span>情感融合买入阈值（CSI ≥）</span>
                  <strong style={{ color: 'var(--up)' }}>{params.buy_csi_threshold}</strong>
                </div>
                <input
                  type="range"
                  min={40}
                  max={80}
                  step={1}
                  value={params.buy_csi_threshold}
                  onChange={(e) => setParams({ ...params, buy_csi_threshold: Number(e.target.value) })}
                  style={{ width: '100%', accentColor: 'var(--up)', cursor: 'pointer' }}
                />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
                  <span>情感融合卖出阈值（CSI ≤）</span>
                  <strong style={{ color: 'var(--down)' }}>{params.sell_csi_threshold}</strong>
                </div>
                <input
                  type="range"
                  min={20}
                  max={60}
                  step={1}
                  value={params.sell_csi_threshold}
                  onChange={(e) => setParams({ ...params, sell_csi_threshold: Number(e.target.value) })}
                  style={{ width: '100%', accentColor: 'var(--down)', cursor: 'pointer' }}
                />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5 }}>
                  <span>仓位管理模式</span>
                  <div style={{ display: 'inline-flex', gap: 4 }}>
                    <button
                      type="button"
                      onClick={() => setParams({ ...params, position_mode: 'fixed' })}
                      style={{
                        border: '1px solid var(--border-glass-strong)',
                        borderRadius: 7,
                        padding: '2px 8px',
                        fontSize: 11,
                        cursor: 'pointer',
                        background: params.position_mode === 'fixed' ? 'var(--accent)' : 'transparent',
                        color: params.position_mode === 'fixed' ? '#08101e' : 'var(--text-secondary)',
                        fontWeight: 600,
                      }}
                    >
                      固定仓位
                    </button>
                    <button
                      type="button"
                      onClick={() => setParams({ ...params, position_mode: 'vol_target' })}
                      style={{
                        border: '1px solid var(--border-glass-strong)',
                        borderRadius: 7,
                        padding: '2px 8px',
                        fontSize: 11,
                        cursor: 'pointer',
                        background: params.position_mode === 'vol_target' ? 'var(--accent)' : 'transparent',
                        color: params.position_mode === 'vol_target' ? '#08101e' : 'var(--text-secondary)',
                        fontWeight: 600,
                      }}
                    >
                      波动率动态仓位
                    </button>
                  </div>
                </div>
                <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
                  <span>{params.position_mode === 'vol_target' ? '动态仓位上限（高波动自动降仓）' : '单次建仓比例'}</span>
                  <strong style={{ color: 'var(--accent)' }}>{Math.round(params.position * 100)}%</strong>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={1.0}
                  step={0.1}
                  value={params.position}
                  onChange={(e) => setParams({ ...params, position: Number(e.target.value) })}
                  style={{ width: '100%', accentColor: 'var(--accent)', cursor: 'pointer' }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
                    <span>止损线</span>
                    <strong className="down-text">-{Math.round(params.stop_loss * 100)}%</strong>
                  </div>
                  <input
                    type="range"
                    min={0.02}
                    max={0.25}
                    step={0.01}
                    value={params.stop_loss}
                    onChange={(e) => setParams({ ...params, stop_loss: Number(e.target.value) })}
                    style={{ width: '100%', accentColor: 'var(--down)', cursor: 'pointer' }}
                  />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
                    <span>止盈线</span>
                    <strong className="up-text">+{Math.round(params.take_profit * 100)}%</strong>
                  </div>
                  <input
                    type="range"
                    min={0.05}
                    max={0.60}
                    step={0.01}
                    value={params.take_profit}
                    onChange={(e) => setParams({ ...params, take_profit: Number(e.target.value) })}
                    style={{ width: '100%', accentColor: 'var(--up)', cursor: 'pointer' }}
                  />
                </div>
              </div>
            </div>

            <div className="form-grid">
              <div className="field">
                <label htmlFor="bt-fee">手续费 (万分比)</label>
                <input
                  id="bt-fee"
                  type="number"
                  min={0}
                  max={50}
                  step="any"
                  value={params.fee_bps}
                  onChange={(e) => setParams({ ...params, fee_bps: Number(e.target.value) })}
                />
              </div>
              <div className="field">
                <label htmlFor="bt-slip">滑点 (万分比)</label>
                <input
                  id="bt-slip"
                  type="number"
                  min={0}
                  max={50}
                  step="any"
                  value={params.slippage_bps}
                  onChange={(e) => setParams({ ...params, slippage_bps: Number(e.target.value) })}
                />
              </div>
            </div>

            {/* Explicit Live Trading Rules Card (Eliminates Left Whitespace & Clarifies Buy/Sell/Hold Rules) */}
            <div
              style={{
                padding: '11px 13px',
                borderRadius: 13,
                background: 'var(--bg-glass-subtle)',
                border: '1px solid var(--border-glass)',
                fontSize: 11.5,
                lineHeight: 1.65,
                color: 'var(--text-secondary)',
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
              }}
            >
              <strong style={{ color: 'var(--text-primary)', fontSize: 12 }}>当前生效交易规则（次日开盘撮合）</strong>
              <div>
                <span className="up-text" style={{ fontWeight: 700 }}>买入信号：</span>
                空仓且 CSI ≥ {params.buy_csi_threshold} 且均线/MACD 偏多 → 建仓 {Math.round(params.position * 100)}%
              </div>
              <div>
                <span className="down-text" style={{ fontWeight: 700 }}>卖出信号：</span>
                持仓且 CSI ≤ {params.sell_csi_threshold} 走弱，或触及止损 -{Math.round(params.stop_loss * 100)}% / 止盈 +{Math.round(params.take_profit * 100)}%
              </div>
              <div>
                <span style={{ color: 'var(--accent)', fontWeight: 700 }}>观望信号：</span>
                其余区间维持当前仓位，不频繁换手
              </div>
            </div>

            {error && <div style={{ color: 'var(--up)', fontSize: 12.5 }}>{error}</div>}

            <button
              type="submit"
              className="glass-btn primary"
              style={{ width: '100%', justifyContent: 'center', marginTop: 'auto', padding: '11px 16px' }}
              disabled={running}
            >
              {running ? <RefreshCw size={15} className="spin" /> : <Play size={15} />}
              {running ? '正在执行因果回测...' : '运行多模态历史回测'}
            </button>
          </form>
        </article>

        {/* Right: KPI Strip + ECharts 3-Curve Comparison + Drawdown + Daily Auto-Replay */}
        <article className="glass-card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="card-header" style={{ marginBottom: 0, flexWrap: 'wrap', gap: 10 }}>
            <div className="card-title-group">
              <h2>
                回测收益曲线与基准对比（{result?.name || stockName}）
                <span className="tag-chip">ECharts</span>
              </h2>
              <p>
                {result
                  ? `回测区间 ${result.start} 至 ${result.end}（共 ${result.equity.length} 个交易日，对比沪深300与买入持有）`
                  : '正在加载真实历史行情与沪深300基准...'}
              </p>
            </div>
            {result && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <div
                  role="group"
                  aria-label="曲线显示口径"
                  style={{
                    display: 'inline-flex',
                    padding: 3,
                    borderRadius: 10,
                    background: 'var(--bg-glass-subtle)',
                    border: '1px solid var(--border-glass)',
                    gap: 2,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setChartMode('pct')}
                    style={{
                      border: 'none',
                      borderRadius: 7,
                      padding: '4px 10px',
                      fontSize: 11.5,
                      fontWeight: 600,
                      cursor: 'pointer',
                      background: chartMode === 'pct' ? 'var(--accent)' : 'transparent',
                      color: chartMode === 'pct' ? '#08101e' : 'var(--text-secondary)',
                    }}
                  >
                    收益率 (%)
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartMode('cny')}
                    style={{
                      border: 'none',
                      borderRadius: 7,
                      padding: '4px 10px',
                      fontSize: 11.5,
                      fontWeight: 600,
                      cursor: 'pointer',
                      background: chartMode === 'cny' ? 'var(--accent)' : 'transparent',
                      color: chartMode === 'cny' ? '#08101e' : 'var(--text-secondary)',
                    }}
                  >
                    账户资金 (¥)
                  </button>
                </div>
                <button type="button" className="glass-btn" style={{ padding: '6px 11px', fontSize: 12 }} onClick={exportTradesCsv}>
                  <Download size={13} /> CSV
                </button>
                <button
                  type="button"
                  className="glass-btn"
                  style={{ padding: '6px 11px', fontSize: 12 }}
                  onClick={() => download(`${result.code}_step5_backtest.json`, result)}
                >
                  JSON
                </button>
              </div>
            )}
          </div>

          {result ? (
            <>
              {/* 8 Performance KPI Tiles (2x4 Bento Grid — includes Net Profit ¥, Final Equity ¥, and P/L Ratio) */}
              <div className="mono" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
                <div className="flow-tier-cell">
                  <span>策略总收益 / 盈亏</span>
                  <strong className={result.metrics.total_return_pct >= 0 ? 'up-text' : 'down-text'}>
                    {signed(result.metrics.total_return_pct)}%
                  </strong>
                  <span style={{ fontSize: 10.5, color: result.metrics.net_profit >= 0 ? 'var(--up)' : 'var(--down)' }}>
                    {fmtSignedCny(result.metrics.net_profit)}
                  </span>
                </div>
                <div className="flow-tier-cell">
                  <span>期末账户净值</span>
                  <strong style={{ color: 'var(--text-primary)' }}>
                    {fmtCny(result.metrics.final_equity)}
                  </strong>
                  <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                    初始 {fmtCny(result.params.capital)}
                  </span>
                </div>
                <div className="flow-tier-cell">
                  <span>超额 vs 沪深300</span>
                  {result.has_real_hs300 && result.metrics.excess_vs_hs300_pct != null && result.metrics.hs300_return_pct != null ? (
                    <>
                      <strong className={result.metrics.excess_vs_hs300_pct >= 0 ? 'up-text' : 'down-text'}>
                        {signed(result.metrics.excess_vs_hs300_pct)}%
                      </strong>
                      <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                        沪深300 {signed(result.metrics.hs300_return_pct)}%
                      </span>
                    </>
                  ) : (
                    <>
                      <strong style={{ color: 'var(--text-muted)' }}>—</strong>
                      <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>沪深300缺失</span>
                    </>
                  )}
                </div>
                <div className="flow-tier-cell">
                  <span>超额 vs 买入持有</span>
                  <strong className={result.metrics.excess_vs_buy_hold_pct >= 0 ? 'up-text' : 'down-text'}>
                    {signed(result.metrics.excess_vs_buy_hold_pct)}%
                  </strong>
                  <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                    持有 {signed(result.metrics.buy_hold_return_pct)}%
                  </span>
                </div>
                <div className="flow-tier-cell">
                  <span>最大回撤</span>
                  <strong className="down-text">{result.metrics.max_drawdown_pct.toFixed(2)}%</strong>
                </div>
                <div className="flow-tier-cell">
                  <span>闭环胜率</span>
                  <strong style={{ color: 'var(--accent)' }}>
                    {result.metrics.win_rate_pct != null ? `${result.metrics.win_rate_pct}%` : '—'}
                  </strong>
                </div>
                <div className="flow-tier-cell">
                  <span>盈亏比</span>
                  <strong style={{ color: 'var(--text-primary)' }}>
                    {result.metrics.profit_loss_ratio != null
                      ? result.metrics.profit_loss_ratio.toFixed(2)
                      : result.metrics.win_rate_pct === 100
                        ? '全胜'
                        : '—'}
                  </strong>
                </div>
                <div className="flow-tier-cell">
                  <span>夏普比率</span>
                  <strong>{result.metrics.sharpe_ratio.toFixed(2)}</strong>
                </div>
              </div>

              {/* ECharts 3-Curve Equity Chart */}
              <div className="quant-chart-box">
                <div ref={equityElRef} style={{ width: '100%', height: 248 }} />
              </div>

              {/* ECharts Underwater Drawdown Chart */}
              <div className="quant-chart-box" style={{ position: 'relative' }}>
                <span
                  className="mono"
                  style={{ position: 'absolute', top: 6, left: 12, fontSize: 10.5, color: 'var(--text-muted)', zIndex: 2, pointerEvents: 'none' }}
                >
                  策略动态回撤曲线（Underwater Drawdown）
                </span>
                <div ref={ddElRef} style={{ width: '100%', height: 96 }} />
              </div>

              {/* Simulated Daily Paper-Trading Auto-Replay Console (Stretch Goal) */}
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 14,
                  background: 'var(--bg-glass-subtle)',
                  border: '1px solid var(--border-glass)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <strong style={{ fontSize: 12.5 }}>模拟盘每日自动推演</strong>
                    {currentDay && (
                      <span className="tag-chip live mono">
                        第 {replayIdx + 1} / {result.equity.length} 日（{currentDay.date}）
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      className="glass-btn primary"
                      style={{ padding: '5px 11px', fontSize: 11.5 }}
                      onClick={() => {
                        if (replayIdx >= result.equity.length - 1) setReplayIdx(0);
                        setPlaying((p) => !p);
                      }}
                    >
                      {playing ? <Pause size={12} /> : <Play size={12} />}
                      {playing ? '暂停推演' : '自动推演'}
                    </button>
                    <button
                      type="button"
                      className="glass-btn"
                      style={{ padding: '5px 9px', fontSize: 11.5 }}
                      onClick={() => {
                        setPlaying(false);
                        setReplayIdx((cur) => Math.min(result.equity.length - 1, cur + 1));
                      }}
                    >
                      <SkipForward size={12} /> 推演一日
                    </button>
                    <button
                      type="button"
                      className="glass-btn"
                      style={{ padding: '5px 9px', fontSize: 11.5 }}
                      onClick={() => {
                        setPlaying(false);
                        setReplayIdx(result.equity.length - 1);
                      }}
                    >
                      <RotateCcw size={12} /> 全景
                    </button>
                  </div>
                </div>

                <input
                  type="range"
                  min={0}
                  max={Math.max(0, result.equity.length - 1)}
                  value={replayIdx}
                  aria-label="模拟盘每日推演进度"
                  onChange={(e) => {
                    setPlaying(false);
                    setReplayIdx(Number(e.target.value));
                  }}
                  style={{ width: '100%', accentColor: 'var(--accent)', cursor: 'pointer' }}
                />

                {currentDay && (
                  <div className="mono" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '6px 12px', fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    <span>
                      收盘 <strong style={{ color: 'var(--text-primary)' }}>{money(currentDay.close)}</strong>
                    </span>
                    <span>
                      账户 <strong style={{ color: 'var(--text-primary)' }}>{fmtCny(currentDay.strategy_equity)}</strong>
                    </span>
                    <span>
                      策略 <strong className={currentDay.strategy_ret_pct >= 0 ? 'up-text' : 'down-text'}>{signed(currentDay.strategy_ret_pct)}%</strong>
                    </span>
                    <span>
                      CSI <strong style={{ color: 'var(--accent)' }}>{currentDay.csi}</strong> / {currentDay.ml_prob_pct != null ? <>ML <strong>{currentDay.ml_prob_pct}%</strong></> : <strong>规则信号</strong>}
                    </span>
                    <span>
                      信号 <strong className={currentDay.signal === '买入' ? 'up-text' : currentDay.signal === '卖出' ? 'down-text' : ''}>{currentDay.signal} ({currentDay.signal_en || (currentDay.signal === '买入' ? 'BUY' : currentDay.signal === '卖出' ? 'SELL' : 'HOLD')})</strong>（仓位 {currentDay.position_pct}%）
                    </span>
                    <span className="tag-chip" style={{ fontSize: 10.5, padding: '1px 7px' }}>
                      {currentDay.news_status}
                    </span>
                    <span style={{ width: '100%', fontFamily: 'var(--font-sans)', color: 'var(--text-muted)' }}>
                      推演日志：{currentDay.reason}
                    </span>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="quant-empty">正在执行因果回测，请稍候...</div>
          )}
        </article>
      </section>

      {/* Row 2: Trade Execution Ledger (Left) + Risk Management & Compliance Alerts (Right) */}
      {result && (
        <section className="bento-main bento-equal-row">
          {/* Trade Ledger */}
          <article className="glass-card card-pad bento-stretch-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="card-header" style={{ marginBottom: 0 }}>
              <div className="card-title-group">
                <h2>
                  因果成交明细账本（共 {result.trades.length} 笔委托 / {result.metrics.trades} 笔闭环）
                </h2>
                <p>每笔成交均满足 成交日 &gt; 信号日（次日开盘撮合），按 A 股 100 股整数倍计入真实手续费与印花税</p>
              </div>
              <span className="tag-chip mono">期末净值 ¥{result.metrics.final_equity.toLocaleString()}</span>
            </div>

            <div className="data-table-wrap" style={{ flex: 1 }}>
              <table className="data-table mono" style={{ fontSize: 12, width: '100%', tableLayout: 'fixed' }}>
                <colgroup>
                  <col style={{ width: '58px' }} />
                  <col style={{ width: '108px' }} />
                  <col style={{ width: '88px' }} />
                  <col style={{ width: '74px' }} />
                  <col style={{ width: '76px' }} />
                  <col />
                </colgroup>
                <thead>
                  <tr>
                    <th style={{ padding: '10px 6px' }}>动作</th>
                    <th style={{ padding: '10px 6px' }}>信号 → 成交</th>
                    <th style={{ padding: '10px 6px' }}>成交价 / 股数</th>
                    <th style={{ padding: '10px 6px' }}>单笔盈亏</th>
                    <th style={{ padding: '10px 6px' }}>CSI / ML</th>
                    <th style={{ padding: '10px 8px' }}>触发理由与情报口径</th>
                  </tr>
                </thead>
                <tbody>
                  {result.trades.map((tr, i) => (
                    <tr key={`${tr.date}-${tr.action}-${i}`}>
                      <td style={{ padding: '10px 6px', verticalAlign: 'top' }}>
                        <span
                          className={`tag-chip ${tr.action === 'BUY' ? 'live' : ''}`}
                          style={{
                            color: tr.action === 'BUY' ? 'var(--up)' : 'var(--down)',
                            background: tr.action === 'BUY' ? 'rgba(239,68,68,0.14)' : 'rgba(16,185,129,0.14)',
                            borderColor: tr.action === 'BUY' ? 'rgba(239,68,68,0.35)' : 'rgba(16,185,129,0.35)',
                          }}
                        >
                          {tr.action_label}
                        </span>
                      </td>
                      <td style={{ padding: '10px 6px', verticalAlign: 'top', lineHeight: 1.45 }}>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>信 {tr.signal_date}</div>
                        <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>成 {tr.date}</div>
                      </td>
                      <td style={{ padding: '10px 6px', verticalAlign: 'top', lineHeight: 1.45 }}>
                        <div style={{ color: 'var(--text-primary)' }}>{money(tr.price)}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{tr.quantity} 股</div>
                      </td>
                      <td
                        className={tr.pnl == null ? '' : tr.pnl >= 0 ? 'up-text' : 'down-text'}
                        style={{ padding: '10px 6px', verticalAlign: 'top', whiteSpace: 'nowrap', fontWeight: 700 }}
                      >
                        <div>{tr.pnl == null ? '建仓' : `${signed(tr.pnl_pct ?? 0)}%`}</div>
                        {tr.pnl != null && (
                          <div style={{ fontSize: 10.5, opacity: 0.85 }}>{fmtSignedCny(tr.pnl)}</div>
                        )}
                      </td>
                      <td style={{ padding: '10px 6px', verticalAlign: 'top', lineHeight: 1.45 }}>
                        <div style={{ fontWeight: 700, color: 'var(--accent)' }}>{tr.csi}</div>
                        <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                          {tr.ml_prob_pct != null ? `ML ${tr.ml_prob_pct}%` : '规则信号'}
                        </div>
                      </td>
                      <td
                        style={{
                          padding: '10px 8px',
                          verticalAlign: 'top',
                          fontFamily: 'var(--font-sans)',
                          color: 'var(--text-secondary)',
                          whiteSpace: 'normal',
                          wordBreak: 'break-word',
                          lineHeight: 1.55,
                        }}
                      >
                        {tr.news_status && (
                          <span
                            className={`tag-chip ${tr.news_status.startsWith('舆情') ? 'live' : ''}`}
                            style={{ fontSize: 10.5, padding: '1px 6px', marginRight: 6, verticalAlign: 'middle' }}
                          >
                            {tr.news_status}
                          </span>
                        )}
                        {tr.reason}
                      </td>
                    </tr>
                  ))}
                  {result.trades.length === 0 && (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)' }}>
                        当前参数阈值下未触发买卖成交，可适当调低「买入阈值」或放宽回测区间重新运行。
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </article>

          {/* Tiered Risk Hints & Compliance Module (分级风险提示) */}
          <article className="glass-card card-pad bento-stretch-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="card-header" style={{ marginBottom: 0 }}>
              <div className="card-title-group">
                <h2>
                  <ShieldAlert size={16} style={{ color: '#fbbf24' }} />
                  分级风险提示与合规校验
                </h2>
                <p>按高 / 中 / 低风险自动分级评估回撤、新闻覆盖率、样本量与交易摩擦</p>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1 }}>
              {result.risk_alerts.map((alert, idx) => {
                const borderAccent =
                  alert.level === 'high'
                    ? 'var(--up)'
                    : alert.level === 'medium'
                      ? '#fbbf24'
                      : alert.level === 'low'
                        ? 'var(--down)'
                        : 'var(--accent)';
                const levelText =
                  alert.level_label ||
                  (alert.level === 'high'
                    ? '高风险'
                    : alert.level === 'medium'
                      ? '中风险'
                      : alert.level === 'low'
                        ? '低风险'
                        : '合规说明');
                return (
                  <div
                    key={idx}
                    style={{
                      padding: '11px 13px',
                      borderRadius: 12,
                      background: 'var(--bg-glass-subtle)',
                      border: '1px solid var(--border-glass)',
                      borderLeft: `3px solid ${borderAccent}`,
                      fontSize: 12,
                      lineHeight: 1.58,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, color: 'var(--text-primary)' }}>
                        <AlertTriangle size={12} style={{ color: borderAccent, flexShrink: 0 }} />
                        {alert.title}
                      </span>
                      <span
                        className="mono"
                        style={{
                          fontSize: 10.5,
                          fontWeight: 700,
                          padding: '1px 7px',
                          borderRadius: 999,
                          color: borderAccent,
                          border: `1px solid ${borderAccent}`,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {levelText}
                      </span>
                    </div>
                    <div style={{ color: 'var(--text-secondary)' }}>{alert.detail}</div>
                  </div>
                );
              })}
            </div>
          </article>
        </section>
      )}

      {/* Walk-Forward Feedback Loop Audit + Cross-Sector 6-Stock Out-of-Sample Benchmark */}
      <PortfolioEvalPanel result={result} dataMode={dataMode} />
    </div>
  );
}
