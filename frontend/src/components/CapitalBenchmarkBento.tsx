import { useEffect, useRef, useState } from 'react';
import * as echarts from 'echarts';
import { Banknote, Compass } from 'lucide-react';
import { signed, type BenchmarkData, type CapitalFlowData } from '../api';

type Props = {
  capitalFlow: CapitalFlowData | null;
  benchmark: BenchmarkData | null;
  stockName: string;
  theme?: 'dark' | 'light';
  benchIndex?: 'sh' | 'hs300' | 'cyb';
  onBenchIndexChange?: (idx: 'sh' | 'hs300' | 'cyb') => void;
};

function fmtWan(v: number): string {
  const abs = Math.abs(v);
  const sign = v > 0 ? '+' : v < 0 ? '-' : '';
  if (abs >= 10000) return `${sign}${(abs / 10000).toFixed(2)} 亿`;
  return `${sign}${abs.toFixed(0)} 万`;
}

export function CapitalBenchmarkBento({
  capitalFlow,
  benchmark,
  stockName,
  theme = 'dark',
  benchIndex = 'sh',
  onBenchIndexChange,
}: Props) {
  const flowElRef = useRef<HTMLDivElement | null>(null);
  const benchElRef = useRef<HTMLDivElement | null>(null);
  const [flowIdx, setFlowIdx] = useState<number | null>(null);

  const days = capitalFlow?.days ?? [];
  const activeDay = days.length > 0 ? days[flowIdx ?? days.length - 1] : null;
  const series = benchmark?.series ?? [];
  const isDark = theme === 'dark';

  // 1. ECharts: 10-Day Main Capital Flow Diverging Bar Chart
  useEffect(() => {
    const el = flowElRef.current;
    if (!el || days.length === 0) return;

    const chart = echarts.init(el);
    const textColor = isDark ? 'rgba(235,235,245,0.65)' : 'rgba(28,28,30,0.65)';
    const gridColor = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.08)';
    const tooltipBg = isDark ? 'rgba(14, 20, 38, 0.78)' : 'rgba(255, 255, 255, 0.88)';
    const tooltipBorder = isDark ? 'rgba(255,255,255,0.15)' : 'rgba(15,23,42,0.10)';
    const upColor = isDark ? '#ff453a' : '#e11d48';
    const downColor = isDark ? '#30d158' : '#059669';
    const mutedCss = isDark ? 'rgba(235,235,245,0.58)' : 'rgba(28,28,30,0.58)';
    const lineCss = isDark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.08)';
    const colorOf = (v: number) => (v >= 0 ? upColor : downColor);

    chart.setOption({
      backgroundColor: 'transparent',
      animationDuration: 450,
      grid: { left: 48, right: 14, top: 18, bottom: 26 },
      tooltip: {
        trigger: 'axis',
        confine: true,
        axisPointer: {
          type: 'shadow',
          shadowStyle: { color: isDark ? 'rgba(56, 189, 248, 0.08)' : 'rgba(2, 132, 199, 0.08)' },
        },
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        padding: 0,
        extraCssText:
          'border-radius:14px;backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);box-shadow:0 16px 36px -8px rgba(0,0,0,0.55),inset 0 1px 0 rgba(255,255,255,0.14);',
        textStyle: {
          color: isDark ? '#f8fafc' : '#0f172a',
          fontSize: 11.5,
          fontFamily: 'JetBrains Mono, monospace',
        },
        formatter: (params: unknown) => {
          const arr = Array.isArray(params) ? params : [params];
          const idx = (arr[0] as { dataIndex?: number })?.dataIndex ?? days.length - 1;
          const d = days[idx];
          if (!d) return '';
          return `
            <div style="padding:11px 14px;min-width:210px;">
              <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:7px;margin-bottom:8px;border-bottom:1px solid ${lineCss};">
                <span style="font-weight:700;font-size:12px;">${d.date}</span>
                <span style="font-size:10.5px;padding:1px 7px;border-radius:999px;background:rgba(56,189,248,0.14);color:${colorOf(d.main_ratio)};font-weight:600;">净占比 ${signed(d.main_ratio)}%</span>
              </div>
              <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:8px;">
                <span style="color:${mutedCss};font-size:11px;">主力净流入</span>
                <span style="font-weight:700;font-size:13.5px;color:${colorOf(d.main_net)};">${fmtWan(d.main_net)}</span>
              </div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px 14px;font-size:11px;">
                <div style="display:flex;justify-content:space-between;gap:6px;"><span style="color:${mutedCss};">超大单</span><b style="color:${colorOf(d.super_net)};">${fmtWan(d.super_net)}</b></div>
                <div style="display:flex;justify-content:space-between;gap:6px;"><span style="color:${mutedCss};">大单</span><b style="color:${colorOf(d.large_net)};">${fmtWan(d.large_net)}</b></div>
                <div style="display:flex;justify-content:space-between;gap:6px;"><span style="color:${mutedCss};">中单</span><b style="color:${colorOf(d.medium_net)};">${fmtWan(d.medium_net)}</b></div>
                <div style="display:flex;justify-content:space-between;gap:6px;"><span style="color:${mutedCss};">小单</span><b style="color:${colorOf(d.small_net)};">${fmtWan(d.small_net)}</b></div>
              </div>
            </div>
          `;
        },
      },
      xAxis: {
        type: 'category',
        data: days.map((d) => d.date.slice(5)),
        axisLine: { lineStyle: { color: gridColor } },
        axisTick: { show: false },
        axisLabel: { color: textColor, fontSize: 10.5, fontFamily: 'JetBrains Mono, monospace' },
      },
      yAxis: {
        type: 'value',
        splitNumber: 3,
        splitLine: { lineStyle: { color: gridColor, type: 'dashed' } },
        axisLabel: {
          color: textColor,
          fontSize: 10,
          fontFamily: 'JetBrains Mono, monospace',
          formatter: (v: number) => (Math.abs(v) >= 10000 ? `${(v / 10000).toFixed(1)}亿` : `${v.toFixed(0)}万`),
        },
      },
      series: [
        {
          name: '主力净流入',
          type: 'bar',
          barMaxWidth: 22,
          data: days.map((d) => ({
            value: d.main_net,
            itemStyle: {
              borderRadius: d.main_net >= 0 ? [5, 5, 0, 0] : [0, 0, 5, 5],
              color:
                d.main_net >= 0
                  ? new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                      { offset: 0, color: upColor },
                      { offset: 1, color: 'rgba(255, 69, 58, 0.35)' },
                    ])
                  : new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                      { offset: 0, color: 'rgba(48, 209, 88, 0.35)' },
                      { offset: 1, color: downColor },
                    ]),
            },
          })),
        },
      ],
    });

    chart.on('mouseover', (p: { dataIndex?: number }) => {
      if (typeof p.dataIndex === 'number') setFlowIdx(p.dataIndex);
    });
    chart.on('globalout', () => setFlowIdx(null));

    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [days, isDark]);

  // 2. ECharts: Stock vs Shanghai Index Dual-Line Relative Return Chart
  useEffect(() => {
    const el = benchElRef.current;
    if (!el || series.length < 2 || !benchmark) return;

    const chart = echarts.init(el);
    const textColor = isDark ? 'rgba(235,235,245,0.65)' : 'rgba(28,28,30,0.65)';
    const gridColor = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.08)';
    const tooltipBg = isDark ? 'rgba(14, 20, 38, 0.78)' : 'rgba(255, 255, 255, 0.88)';
    const tooltipBorder = isDark ? 'rgba(255,255,255,0.15)' : 'rgba(15,23,42,0.10)';
    const upColor = isDark ? '#ff453a' : '#e11d48';
    const downColor = isDark ? '#30d158' : '#059669';
    const mutedCss = isDark ? 'rgba(235,235,245,0.58)' : 'rgba(28,28,30,0.58)';
    const lineCss = isDark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.08)';
    const colorOf = (v: number) => (v >= 0 ? upColor : downColor);

    chart.setOption({
      backgroundColor: 'transparent',
      animationDuration: 450,
      grid: { left: 48, right: 14, top: 18, bottom: 26 },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        padding: 0,
        extraCssText:
          'border-radius:14px;backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);box-shadow:0 16px 36px -8px rgba(0,0,0,0.55),inset 0 1px 0 rgba(255,255,255,0.14);',
        textStyle: {
          color: isDark ? '#f8fafc' : '#0f172a',
          fontSize: 11.5,
          fontFamily: 'JetBrains Mono, monospace',
        },
        formatter: (params: unknown) => {
          const arr = Array.isArray(params) ? params : [params];
          const idx = (arr[0] as { dataIndex?: number })?.dataIndex ?? series.length - 1;
          const p = series[idx];
          if (!p) return '';
          return `
            <div style="padding:11px 14px;min-width:196px;">
              <div style="font-weight:700;font-size:12px;padding-bottom:6px;margin-bottom:7px;border-bottom:1px solid ${lineCss};">${p.date}</div>
              <div style="display:flex;flex-direction:column;gap:5px;font-size:11.5px;">
                <div style="display:flex;justify-content:space-between;gap:14px;">
                  <span style="color:${mutedCss};"><span style="color:#38bdf8;">●</span> ${stockName}</span>
                  <b style="color:${colorOf(p.stock_pct)};">${signed(p.stock_pct)}%</b>
                </div>
                <div style="display:flex;justify-content:space-between;gap:14px;">
                  <span style="color:${mutedCss};"><span style="color:#f59e0b;">●</span> ${benchmark.benchmark_name.split(' ')[0]}</span>
                  <b style="color:${p.index_pct != null ? colorOf(p.index_pct) : mutedCss};">${p.index_pct != null ? `${signed(p.index_pct)}%` : '缺失'}</b>
                </div>
                <div style="display:flex;justify-content:space-between;gap:14px;padding-top:5px;margin-top:2px;border-top:1px solid ${lineCss};">
                  <span style="color:${mutedCss};">超额 Alpha</span>
                  <b style="color:${p.alpha != null ? colorOf(p.alpha) : mutedCss};">${p.alpha != null ? `${signed(p.alpha)}%` : '—'}</b>
                </div>
              </div>
            </div>
          `;
        },
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: series.map((p) => p.date.slice(5)),
        axisLine: { lineStyle: { color: gridColor } },
        axisTick: { show: false },
        axisLabel: { color: textColor, fontSize: 10.5, fontFamily: 'JetBrains Mono, monospace' },
      },
      yAxis: {
        type: 'value',
        splitNumber: 3,
        splitLine: { lineStyle: { color: gridColor, type: 'dashed' } },
        axisLabel: {
          color: textColor,
          fontSize: 10,
          fontFamily: 'JetBrains Mono, monospace',
          formatter: (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(0)}%`,
        },
      },
      series: [
        {
          name: stockName,
          type: 'line',
          showSymbol: false,
          smooth: 0.2,
          lineStyle: { width: 2.2, color: '#38bdf8' },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: 'rgba(56, 189, 248, 0.30)' },
              { offset: 1, color: 'rgba(56, 189, 248, 0.0)' },
            ]),
          },
          markLine: {
            silent: true,
            symbol: 'none',
            lineStyle: { color: isDark ? 'rgba(255,255,255,0.28)' : 'rgba(15,23,42,0.28)', type: 'dashed', width: 1 },
            label: { show: false },
            data: [{ yAxis: 0 }],
          },
          data: series.map((p) => p.stock_pct),
        },
        {
          name: benchmark.benchmark_name,
          type: 'line',
          showSymbol: false,
          smooth: 0.2,
          lineStyle: { width: 1.8, color: '#f59e0b', type: 'dashed' },
          data: series.map((p) => p.index_pct),
        },
      ],
    });

    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [series, benchmark, stockName, isDark]);

  return (
    <section className="bento-quant-row" aria-label="资金流向与大盘对比分析">
      {/* Left Card: Capital Flow (Apache ECharts) */}
      <article className="glass-card card-pad bento-stretch-card">
        <div className="card-header" style={{ marginBottom: 12 }}>
          <div className="card-title-group">
            <h2>
              <Banknote size={16} style={{ color: 'var(--accent)' }} />
              主力资金流向
              <span className="tag-chip">ECharts</span>
              {capitalFlow && (
                <span className={`tag-chip ${capitalFlow.is_mock ? '' : 'live'}`}>
                  {capitalFlow.is_mock ? '模拟' : '实时'}
                </span>
              )}
            </h2>
            <p>
              {activeDay
                ? `选中交易日 ${activeDay.date}，主力净占比 ${signed(activeDay.main_ratio)}%`
                : '近 10 个交易日主力与分单资金净流入'}
            </p>
          </div>
          {capitalFlow && (
            <div
              className={`change-pill mono ${capitalFlow.total_main_net >= 0 ? 'up' : 'down'}`}
              style={{ fontSize: 12, padding: '4px 10px' }}
              title="近 10 个交易日主力累计净流入"
            >
              10日累计 {fmtWan(capitalFlow.total_main_net)}
            </div>
          )}
        </div>

        {days.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1 }}>
            <div className="quant-chart-box">
              <div ref={flowElRef} style={{ width: '100%', height: 170 }} />
            </div>

            {activeDay && (
              <div className="flow-tier-grid mono">
                {[
                  { label: '超大单', val: activeDay.super_net },
                  { label: '大单', val: activeDay.large_net },
                  { label: '中单', val: activeDay.medium_net },
                  { label: '小单', val: activeDay.small_net },
                ].map((tier) => (
                  <div key={tier.label} className="flow-tier-cell">
                    <span>{tier.label}</span>
                    <strong className={tier.val >= 0 ? 'up-text' : 'down-text'}>
                      {fmtWan(tier.val)}
                    </strong>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="quant-empty">正在拉取主力资金流向数据...</div>
        )}
      </article>

      {/* Right Card: Benchmark Comparison (Apache ECharts) */}
      <article className="glass-card card-pad bento-stretch-card">
        <div className="card-header" style={{ marginBottom: 10 }}>
          <div className="card-title-group">
            <h2 style={{ whiteSpace: 'nowrap' }}>
              <Compass size={16} style={{ color: 'var(--accent)' }} />
              大盘相对强弱对比
              <span className="tag-chip">ECharts</span>
              {benchmark && (
                <span className={`tag-chip ${benchmark.is_mock ? '' : 'live'}`}>
                  {benchmark.is_mock ? '模拟' : '实时'}
                </span>
              )}
            </h2>
          </div>
          {benchmark && (
            <div
              className={`change-pill mono ${benchmark.alpha == null ? '' : benchmark.alpha >= 0 ? 'up' : 'down'}`}
              style={{ fontSize: 12, padding: '4px 10px', whiteSpace: 'nowrap', flexShrink: 0 }}
              title="个股区间收益减去基准指数区间收益"
            >
              {benchmark.alpha != null ? `Alpha ${signed(benchmark.alpha)}%` : '基准缺失'}
            </div>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            marginBottom: 12,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
            {`${stockName} vs ${benchmark?.benchmark_name || '上证指数'} 归一化收益`}
          </span>
          {onBenchIndexChange && (
            <div className="mini-seg" role="group" aria-label="对比大盘指数切换">
              {(
                [
                  { id: 'sh', label: '上证' },
                  { id: 'hs300', label: '沪深300' },
                  { id: 'cyb', label: '创业板' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={benchIndex === item.id ? 'active' : ''}
                  onClick={() => onBenchIndexChange(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {series.length > 1 && benchmark ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1 }}>
            <div className="quant-chart-box">
              <div ref={benchElRef} style={{ width: '100%', height: 170 }} />
            </div>

            <div className="flow-tier-grid bench-kpi-grid mono">
              <div className="flow-tier-cell">
                <span>
                  <i className="legend-dot" style={{ background: '#38bdf8' }} />
                  {stockName}
                </span>
                <strong className={benchmark.stock_return >= 0 ? 'up-text' : 'down-text'}>
                  {signed(benchmark.stock_return)}%
                </strong>
              </div>
              <div className="flow-tier-cell">
                <span>
                  <i className="legend-dot" style={{ background: '#f59e0b' }} />
                  {benchmark.benchmark_name}
                </span>
                <strong className={benchmark.index_return == null ? '' : benchmark.index_return >= 0 ? 'up-text' : 'down-text'}>
                  {benchmark.index_return != null ? `${signed(benchmark.index_return)}%` : '缺失'}
                </strong>
              </div>
              <div className="flow-tier-cell">
                <span>超额 Alpha</span>
                <strong className={benchmark.alpha == null ? '' : benchmark.alpha >= 0 ? 'up-text' : 'down-text'}>
                  {benchmark.alpha != null ? `${signed(benchmark.alpha)}%` : '—'}
                </strong>
              </div>
            </div>
          </div>
        ) : (
          <div className="quant-empty">正在拉取大盘对比数据...</div>
        )}
      </article>
    </section>
  );
}
