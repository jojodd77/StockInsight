import { useEffect, useRef, useState } from 'react';
import * as echarts from 'echarts';
import {
  Activity,
  BarChart3,
  Clock3,
  Cpu,
  ExternalLink,
  GitBranch,
  KeyRound,
  Layers,
  RefreshCw,
  Scale,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { api, money, signed, type Bar, type MultimodalFusionData, type Stock } from '../api';
import { AdvancedMultimodalPanels } from './AdvancedMultimodalPanels';

type Props = {
  stock: Stock;
  bars: Bar[];
  dataMode: 'mock' | 'live';
  theme: 'dark' | 'light';
  onNotify?: (msg: string) => void;
  onOpenBacktest?: () => void;
};

const QUADRANTS = [
  { id: 'III', title: 'Ⅲ 盘面企稳 / 新闻偏空', desc: '观察盘面修复延续性' },
  { id: 'I', title: 'Ⅰ 盘面与新闻共振偏多', desc: '观察 q75-q95 上行空间' },
  { id: 'IV', title: 'Ⅳ 盘面与新闻共振偏空', desc: '用 q05 评估下行风险' },
  { id: 'II', title: 'Ⅱ 新闻利好 / 盘面走弱', desc: '检查是否跌破 q25 支撑' },
] as const;

export function MultimodalFusionStudio({ stock, bars, dataMode, theme, onNotify, onOpenBacktest }: Props) {
  const [data, setData] = useState<MultimodalFusionData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [anchorChoice, setAnchorChoice] = useState<string>('latest');
  const [llmOpen, setLlmOpen] = useState(false);
  const [llmKey, setLlmKey] = useState<string>(() => localStorage.getItem('si-llm-key') || '');
  const [llmUrl, setLlmUrl] = useState<string>(() => localStorage.getItem('si-llm-url') || 'https://api.deepseek.com/v1');
  const [llmModel, setLlmModel] = useState<string>(() => localStorage.getItem('si-llm-model') || 'deepseek-chat');

  const pathsElRef = useRef<HTMLDivElement | null>(null);
  const graphElRef = useRef<HTMLDivElement | null>(null);
  const ablationElRef = useRef<HTMLDivElement | null>(null);
  const reqSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const isDark = theme === 'dark';

  // Build selectable anchor timestamps from recent trading bars so user can test zero-leakage truncation!
  const anchorOptions = (() => {
    const opts: { value: string; label: string }[] = [{ value: 'latest', label: '最新交易时点（全量对齐）' }];
    if (bars.length >= 15) {
      const picks = [bars[bars.length - 1], bars[bars.length - 4], bars[bars.length - 8], bars[bars.length - 14]];
      for (const b of picks) {
        opts.push({ value: `${b.date} 11:30`, label: `${b.date} 11:30（午盘截断）` });
      }
    }
    return opts;
  })();

  async function fetchFusion(refreshNews = false, customAnchor?: string) {
    const anchor = customAnchor ?? anchorChoice;
    const seq = ++reqSeqRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ mode: dataMode });
      if (anchor && anchor !== 'latest') qs.set('anchor_time', anchor);
      if (refreshNews) qs.set('refresh_news', 'true');
      const headers: Record<string, string> = {};
      if (llmKey.trim()) {
        headers['x-llm-api-key'] = llmKey.trim();
        headers['x-llm-base-url'] = llmUrl.trim() || 'https://api.deepseek.com/v1';
        headers['x-llm-model'] = llmModel.trim() || 'deepseek-chat';
      }
      const res = await api<MultimodalFusionData>(`/api/stocks/${stock.code}/fusion?${qs.toString()}`, {
        headers,
        signal: controller.signal,
      });
      if (seq !== reqSeqRef.current) return;
      setData(res.data);
      if (refreshNews && onNotify) {
        onNotify(`已同步 ${stock.name} 最新场外情报并完成跨模态模型训练与预测`);
      }
    } catch (err) {
      if (controller.signal.aborted || seq !== reqSeqRef.current) return;
      // Clear stale previous prediction so a failed query NEVER displays an old date's green checkmark!
      setData(null);
      setError(err instanceof Error ? err.message : '跨模态融合计算失败');
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    setAnchorChoice('latest');
    void fetchFusion(false, 'latest');
    return () => {
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stock.code, dataMode]);

  // 1. ECharts: 16 Candidate Future Paths Fan Chart (Slide 07)
  useEffect(() => {
    const el = pathsElRef.current;
    if (!el || !data) return;

    const chart = echarts.init(el);
    const mp = data.market_paths;
    const xLabels = [...mp.hist_dates, ...mp.future_labels];
    const histLen = mp.hist_closes.length;
    const anchorIdx = histLen - 1;

    const textColor = isDark ? 'rgba(235,235,245,0.64)' : 'rgba(28,28,30,0.64)';
    const gridColor = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.08)';
    const tooltipBg = isDark ? 'rgba(14, 20, 38, 0.80)' : 'rgba(255, 255, 255, 0.90)';
    const tooltipBorder = isDark ? 'rgba(255,255,255,0.15)' : 'rgba(15,23,42,0.10)';

    const padNulls = (arr: number[]) => [
      ...Array(anchorIdx).fill(null),
      ...arr,
    ];

    const series: echarts.SeriesOption[] = [
      // Historical line
      {
        name: '历史收盘价',
        type: 'line',
        showSymbol: false,
        lineStyle: { width: 2.2, color: isDark ? '#e2e8f0' : '#0f172a' },
        data: [...mp.hist_closes, ...Array(mp.horizon).fill(null)],
        markLine: {
          silent: true,
          symbol: 'none',
          lineStyle: { color: '#ef4444', type: 'dashed', width: 1.5 },
          label: {
            formatter: '预测锚点',
            color: '#ef4444',
            fontSize: 10.5,
            fontWeight: 600,
            position: 'insideEndTop',
          },
          data: [{ xAxis: anchorIdx }],
        },
      },
      // 16 individual simulated candidate paths
      ...mp.paths.map((p, idx) => ({
        name: `路径 ${idx + 1}`,
        type: 'line' as const,
        showSymbol: false,
        silent: true,
        lineStyle: {
          width: 1,
          color: isDark ? 'rgba(56, 189, 248, 0.22)' : 'rgba(2, 132, 199, 0.20)',
        },
        data: padNulls(p),
      })),
      // q95 & q05 dashed outer bounds
      {
        name: 'q95 乐观上沿',
        type: 'line',
        showSymbol: false,
        lineStyle: { width: 1.3, type: 'dashed', color: isDark ? '#ff453a' : '#e11d48' },
        data: padNulls(mp.q95_path),
      },
      {
        name: 'q05 悲观下沿',
        type: 'line',
        showSymbol: false,
        lineStyle: { width: 1.3, type: 'dashed', color: isDark ? '#30d158' : '#059669' },
        data: padNulls(mp.q05_path),
      },
      // Bold median path
      {
        name: '中位预测路径 (q50)',
        type: 'line',
        showSymbol: false,
        lineStyle: { width: 2.6, color: '#38bdf8' },
        data: padNulls(mp.median_path),
      },
    ];

    chart.setOption({
      backgroundColor: 'transparent',
      animationDuration: 450,
      grid: { left: 54, right: 16, top: 24, bottom: 26 },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        extraCssText:
          'border-radius:14px;backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);box-shadow:0 16px 36px -8px rgba(0,0,0,0.55);padding:10px 13px;',
        textStyle: { color: isDark ? '#f8fafc' : '#0f172a', fontSize: 11.5, fontFamily: 'JetBrains Mono, monospace' },
        formatter: (params: unknown) => {
          const arr = (Array.isArray(params) ? params : [params]) as { seriesName: string; value: number | null; axisValueLabel: string }[];
          const visible = arr.filter((item) => item.value != null && !item.seriesName.startsWith('路径 '));
          if (!visible.length) return '';
          const head = `<div style="font-weight:700;margin-bottom:5px;">${visible[0].axisValueLabel}</div>`;
          const lines = visible.map((v) => `${v.seriesName}：<b>${money(v.value)}</b>`);
          return head + lines.join('<br/>');
        },
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: xLabels,
        axisLine: { lineStyle: { color: gridColor } },
        axisLabel: { color: textColor, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' },
      },
      yAxis: {
        type: 'value',
        scale: true,
        splitNumber: 4,
        splitLine: { lineStyle: { color: gridColor, type: 'dashed' } },
        axisLabel: { color: textColor, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' },
      },
      series,
    });

    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [data, isDark]);

  // 2. ECharts Sankey: Zero-Overlap, Zero-Clipping 3-Layer Causal Flow Diagram (Slide 12)
  useEffect(() => {
    const el = graphElRef.current;
    if (!el || !data || data.causal_graph.nodes.length === 0) return;

    const chart = echarts.init(el);
    const cg = data.causal_graph;
    const tooltipBg = isDark ? 'rgba(14, 20, 38, 0.86)' : 'rgba(255, 255, 255, 0.94)';
    const tooltipBorder = isDark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.10)';
    const mutedCss = isDark ? 'rgba(235,235,245,0.60)' : 'rgba(28,28,30,0.60)';

    const shortAnomaly = (name: string) =>
      name
        .replace('成交量显著放大 (v_t > 1.8x)', '成交量放大 >1.8x')
        .replace('实体放量上攻 (r_body > 2σ)', '实体上攻 >2σ')
        .replace('开盘跳空买盘 (r_gap > 2σ)', '开盘跳空 >2σ')
        .replace('上下影线拉长 (r_up/r_dn)', '长影线分歧')
        .replace('放量回调风险 (r_body < -2σ)', '放量回调 <-2σ')
        .replace('换手率与量能波动 (v_t)', '量能与换手波动');

    // Deduplicate node names for ECharts Sankey (Sankey keys nodes by `name`)
    const idToName = new Map<string, string>();
    const nodeMeta = new Map<string, { detail: string; category: number; polarity: number }>();
    const sankeyNodes = cg.nodes.map((n) => {
      const label = n.category === 2 ? shortAnomaly(n.name) : n.name;
      idToName.set(n.id, label);
      nodeMeta.set(label, { detail: n.detail, category: n.category, polarity: n.polarity });
      const color =
        n.category === 0
          ? n.polarity >= 0
            ? '#ff453a'
            : '#30d158'
          : n.category === 1
            ? '#38bdf8'
            : '#f59e0b';
      return {
        name: label,
        depth: n.category,
        itemStyle: {
          color,
          borderRadius: 4,
        },
        label: {
          position: n.category === 2 ? 'left' : 'right',
          color: isDark ? 'rgba(241, 245, 249, 0.90)' : '#0f172a',
          fontSize: 11,
          fontWeight: 500,
        },
      };
    });

    // Aggregate links cleanly so Sankey never has duplicate (source, target) pairs
    const linkMap = new Map<string, { source: string; target: string; value: number; lag_hours: number; intensity: number }>();
    for (const l of cg.links) {
      const s = idToName.get(l.source);
      const t = idToName.get(l.target);
      if (!s || !t || s === t) continue;
      const key = `${s}__${t}`;
      const prev = linkMap.get(key);
      if (prev) {
        prev.value = Number((prev.value + l.intensity).toFixed(2));
        prev.intensity = Math.max(prev.intensity, l.intensity);
      } else {
        linkMap.set(key, {
          source: s,
          target: t,
          value: Math.max(0.2, l.intensity),
          lag_hours: l.lag_hours,
          intensity: l.intensity,
        });
      }
    }

    chart.setOption({
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        confine: true,
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        extraCssText:
          'border-radius:14px;backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);box-shadow:0 16px 36px -8px rgba(0,0,0,0.55),inset 0 1px 0 rgba(255,255,255,0.12);padding:10px 13px;max-width:290px;white-space:normal;',
        textStyle: { color: isDark ? '#f8fafc' : '#0f172a', fontSize: 11.5 },
        formatter: (p: { dataType?: string; name?: string; data?: { source?: string; target?: string; lag_hours?: number; intensity?: number } }) => {
          if (p.dataType === 'edge' && p.data) {
            return [
              `<div style="font-weight:700;margin-bottom:5px;">${p.data.source} → ${p.data.target}</div>`,
              `<div style="color:${mutedCss};">时间间隔 Δt：<b style="color:${isDark ? '#f8fafc' : '#0f172a'}">${p.data.lag_hours} 小时</b></div>`,
              `<div style="color:${mutedCss};">规则关联强度：<b style="color:#38bdf8">${p.data.intensity}</b></div>`,
            ].join('');
          }
          const meta = p.name ? nodeMeta.get(p.name) : null;
          return `<div style="font-weight:700;margin-bottom:4px;">${p.name || ''}</div><div style="color:${mutedCss};line-height:1.5;">${meta?.detail || ''}</div>`;
        },
      },
      series: [
        {
          type: 'sankey',
          left: 12,
          right: 12,
          top: 12,
          bottom: 12,
          nodeWidth: 10,
          nodeGap: 14,
          draggable: false,
          emphasis: { focus: 'adjacency' },
          lineStyle: {
            color: 'gradient',
            curveness: 0.5,
            opacity: isDark ? 0.38 : 0.34,
          },
          data: sankeyNodes,
          links: Array.from(linkMap.values()),
        },
      ],
    });

    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [data, isDark]);

  // 3. ECharts: Expanding-Window Chronological Ablation Study (Slide 13)
  useEffect(() => {
    const el = ablationElRef.current;
    if (!el || !data || data.ablation.folds.length === 0) return;

    const chart = echarts.init(el);
    const folds = data.ablation.folds;
    const textColor = isDark ? 'rgba(235,235,245,0.64)' : 'rgba(28,28,30,0.64)';
    const gridColor = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.08)';
    const tooltipBg = isDark ? 'rgba(14, 20, 38, 0.80)' : 'rgba(255, 255, 255, 0.90)';
    const tooltipBorder = isDark ? 'rgba(255,255,255,0.15)' : 'rgba(15,23,42,0.10)';

    chart.setOption({
      backgroundColor: 'transparent',
      animationDuration: 450,
      legend: {
        top: 0,
        right: 8,
        textStyle: { color: textColor, fontSize: 11 },
        itemWidth: 10,
        itemHeight: 10,
      },
      grid: { left: 44, right: 14, top: 32, bottom: 44 },
      tooltip: {
        trigger: 'axis',
        confine: true,
        axisPointer: { type: 'shadow' },
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        extraCssText:
          'border-radius:14px;backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);box-shadow:0 16px 36px -8px rgba(0,0,0,0.55);padding:10px 13px;',
        textStyle: { color: isDark ? '#f8fafc' : '#0f172a', fontSize: 11.5, fontFamily: 'JetBrains Mono, monospace' },
      },
      xAxis: {
        type: 'category',
        data: folds.map((f) => `${f.fold}\n(${f.val_range})`),
        axisLine: { lineStyle: { color: gridColor } },
        axisTick: { show: false },
        axisLabel: { color: textColor, fontSize: 10.5, lineHeight: 15, margin: 10 },
      },
      yAxis: {
        type: 'value',
        min: 0,
        max: 100,
        interval: 25,
        splitLine: { lineStyle: { color: gridColor, type: 'dashed' } },
        axisLabel: { color: textColor, fontSize: 10, formatter: '{value}%' },
      },
      series: [
        {
          name: '仅场外新闻',
          type: 'bar',
          barMaxWidth: 18,
          itemStyle: { color: 'rgba(148, 163, 184, 0.72)', borderRadius: [5, 5, 0, 0] },
          data: folds.map((f) => f.news_only),
        },
        {
          name: '仅场内盘面',
          type: 'bar',
          barMaxWidth: 18,
          itemStyle: { color: 'rgba(245, 158, 11, 0.82)', borderRadius: [5, 5, 0, 0] },
          data: folds.map((f) => f.market_only),
        },
        {
          name: '跨模态融合',
          type: 'bar',
          barMaxWidth: 18,
          itemStyle: {
            borderRadius: [5, 5, 0, 0],
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: '#38bdf8' },
              { offset: 1, color: '#6366f1' },
            ]),
          },
          data: folds.map((f) => f.fusion),
        },
      ],
    });

    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [data, isDark]);

  const csiColor =
    !data
      ? 'var(--accent)'
      : data.fusion_score.CSI >= 55
        ? 'var(--up)'
        : data.fusion_score.CSI <= 45
          ? 'var(--down)'
          : 'var(--accent)';

  return (
    <div className="bento-stack">
      {/* Top Control & Temporal Alignment Hard-Assertion Bar */}
      <section className="glass-card card-pad">
        <div className="card-header" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 12 }}>
          <div className="card-title-group">
            <h2 style={{ whiteSpace: 'nowrap' }}>
              <Sparkles size={18} style={{ color: 'var(--accent)' }} />
              跨模态融合研判中心
              <span className="tag-chip live">决策级跨模态融合</span>
              {data && <span className="tag-chip">{data.is_mock ? '模拟行情' : '实时 A 股'}</span>}
            </h2>
            <p>场外新闻时空对齐量化 × 场内 16 路径分布统计 × 波动率门控概率融合</p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 12,
                color: 'var(--text-secondary)',
                padding: '4px 6px 4px 12px',
                borderRadius: 999,
                background: 'var(--bg-glass-subtle)',
                border: '1px solid var(--border-glass)',
              }}
            >
              <Clock3 size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
              <span style={{ whiteSpace: 'nowrap' }}>预测时点</span>
              <select
                className="mono"
                style={{
                  width: 'auto',
                  minWidth: 185,
                  padding: '5px 10px',
                  fontSize: 12,
                  borderRadius: 999,
                  border: '1px solid var(--border-glass-strong)',
                  background: isDark ? 'rgba(15, 23, 42, 0.85)' : 'rgba(255, 255, 255, 0.9)',
                  color: 'var(--text-primary)',
                  outline: 'none',
                  cursor: 'pointer',
                }}
                value={anchorChoice}
                onChange={(e) => {
                  setAnchorChoice(e.target.value);
                  void fetchFusion(false, e.target.value);
                }}
              >
                {anchorOptions.map((o) => (
                  <option
                    key={o.value}
                    value={o.value}
                    style={{ background: isDark ? '#0f172a' : '#ffffff', color: isDark ? '#f8fafc' : '#0f172a' }}
                  >
                    {o.label}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              className="glass-btn"
              onClick={() => setLlmOpen((v) => !v)}
              title="可选接入 DeepSeek / 通义千问 / OpenAI 兼容大模型 API"
            >
              <KeyRound size={14} />
              {llmKey.trim() ? 'LLM 已配置' : 'LLM API'}
            </button>

            <button
              type="button"
              className="glass-btn primary"
              disabled={loading}
              onClick={() => void fetchFusion(true)}
            >
              <RefreshCw size={14} className={loading ? 'spin' : ''} />
              {loading ? '正在训练与融合...' : '同步情报并重新预测'}
            </button>
          </div>
        </div>

        {/* Optional LLM API Config Panel */}
        {llmOpen && (
          <div
            style={{
              marginBottom: 12,
              padding: '12px 14px',
              borderRadius: 14,
              background: 'var(--bg-glass-subtle)',
              border: '1px solid var(--border-glass-strong)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 12.5 }}>可选接入外部大语言模型 API（仅存本地浏览器，不填则使用本地金融 NLP + 现场训练 ML 模型）</strong>
              <button type="button" className="icon-btn" onClick={() => setLlmOpen(false)} aria-label="关闭">
                <X size={14} />
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1.4fr 0.9fr auto', gap: 8, alignItems: 'center' }}>
              <input
                className="mono"
                style={{
                  fontSize: 12,
                  padding: '8px 12px',
                  borderRadius: 11,
                  border: '1px solid var(--border-glass-strong)',
                  background: isDark ? 'rgba(15, 23, 42, 0.72)' : 'rgba(255, 255, 255, 0.9)',
                  color: 'var(--text-primary)',
                  outline: 'none',
                }}
                placeholder="Base URL（如 https://api.deepseek.com/v1）"
                value={llmUrl}
                onChange={(e) => setLlmUrl(e.target.value)}
              />
              <input
                type="password"
                className="mono"
                style={{
                  fontSize: 12,
                  padding: '8px 12px',
                  borderRadius: 11,
                  border: '1px solid var(--border-glass-strong)',
                  background: isDark ? 'rgba(15, 23, 42, 0.72)' : 'rgba(255, 255, 255, 0.9)',
                  color: 'var(--text-primary)',
                  outline: 'none',
                }}
                placeholder="填入 API Key（留空走本地引擎）"
                value={llmKey}
                onChange={(e) => setLlmKey(e.target.value)}
              />
              <input
                className="mono"
                style={{
                  fontSize: 12,
                  padding: '8px 12px',
                  borderRadius: 11,
                  border: '1px solid var(--border-glass-strong)',
                  background: isDark ? 'rgba(15, 23, 42, 0.72)' : 'rgba(255, 255, 255, 0.9)',
                  color: 'var(--text-primary)',
                  outline: 'none',
                }}
                placeholder="模型名（如 deepseek-chat）"
                value={llmModel}
                onChange={(e) => setLlmModel(e.target.value)}
              />
              <button
                type="button"
                className="glass-btn primary"
                onClick={() => {
                  localStorage.setItem('si-llm-key', llmKey.trim());
                  localStorage.setItem('si-llm-url', llmUrl.trim());
                  localStorage.setItem('si-llm-model', llmModel.trim());
                  setLlmOpen(false);
                  void fetchFusion(false);
                }}
              >
                保存并应用
              </button>
            </div>
          </div>
        )}

        {/* Hard Assertion Verification Strip (Unified Apple Glass Strip) */}
        {data && (
          <div
            className="mono"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '8px 16px',
              padding: '9px 14px',
              borderRadius: 12,
              background: 'var(--bg-glass-subtle)',
              border: '1px solid var(--border-glass)',
              fontSize: 12,
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--text-primary)', fontWeight: 600 }}>
              <ShieldCheck size={14} style={{ color: '#34d399' }} />
              时间对齐校验通过（仅使用预测时点前情报）
            </span>
            <span style={{ display: 'flex', flexWrap: 'wrap', gap: 14, color: 'var(--text-secondary)' }}>
              <span>预测时点 <strong style={{ color: 'var(--text-primary)' }}>{data.alignment.anchor_time}</strong></span>
              {data.alignment.bar_cutoff_date && (
                <span>
                  已完成日线截止 <strong style={{ color: 'var(--text-primary)' }}>{data.alignment.bar_cutoff_date}</strong>
                  {data.alignment.is_intraday_cutoff ? '（午盘排除当日收盘）' : ''}
                </span>
              )}
              <span>已对齐情报 <strong style={{ color: 'var(--accent)' }}>{data.alignment.aligned_news_count}</strong> 条</span>
              <span>已过滤未来资讯 <strong style={{ color: '#fbbf24' }}>{data.alignment.excluded_future_count}</strong> 条</span>
              <span>历史 K 线 <strong style={{ color: 'var(--text-primary)' }}>{data.alignment.hist_bars_used}</strong> 根</span>
            </span>
          </div>
        )}

        {error && (
          <div style={{ marginTop: 10, color: 'var(--up)', fontSize: 13 }}>
            融合计算异常：{error}
          </div>
        )}
      </section>

      {data && (
        <>
          {/* Dedicated Actionable Trading Decision Signal Card (买入 / 卖出 / 观望 + 触发理由) */}
          {data.trading_signal && (() => {
            const sig = data.trading_signal;
            const sigStyle =
              sig.action === '买入'
                ? {
                    color: 'var(--up)',
                    background: 'rgba(255, 69, 58, 0.16)',
                    border: '1.5px solid rgba(255, 69, 58, 0.55)',
                    boxShadow: '0 0 22px -6px rgba(255, 69, 58, 0.55)',
                  }
                : sig.action === '卖出'
                  ? {
                      color: 'var(--down)',
                      background: 'rgba(48, 209, 88, 0.16)',
                      border: '1.5px solid rgba(48, 209, 88, 0.55)',
                      boxShadow: '0 0 22px -6px rgba(48, 209, 88, 0.55)',
                    }
                  : {
                      color: 'var(--accent)',
                      background: 'rgba(56, 189, 248, 0.16)',
                      border: '1.5px solid rgba(56, 189, 248, 0.55)',
                      boxShadow: '0 0 22px -6px rgba(56, 189, 248, 0.45)',
                    };
            return (
              <section className="glass-card card-pad">
                <div className="card-header" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
                  <div className="card-title-group">
                    <h2>
                      <Target size={17} style={{ color: 'var(--accent)' }} />
                      可溯源操作信号与结构化理由
                      <span className="tag-chip live">BUY / SELL / HOLD</span>
                    </h2>
                    <p>{sig.rule_summary}</p>
                  </div>
                  {onOpenBacktest && (
                    <button type="button" className="glass-btn" onClick={onOpenBacktest}>
                      <BarChart3 size={14} /> 前往「策略回测」检验样本外收益
                    </button>
                  )}
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'minmax(240px, 0.85fr) minmax(0, 1.85fr)',
                    gap: 14,
                    alignItems: 'stretch',
                  }}
                >
                  <div
                    style={{
                      padding: '14px 18px',
                      borderRadius: 16,
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'center',
                      gap: 8,
                      ...sigStyle,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)', fontWeight: 600 }}>当前操作信号</span>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{sig.as_of}</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                      {sig.action === '买入' ? (
                        <TrendingUp size={26} />
                      ) : sig.action === '卖出' ? (
                        <TrendingDown size={26} />
                      ) : (
                        <ShieldCheck size={26} />
                      )}
                      <span style={{ fontSize: 30, fontWeight: 800, letterSpacing: '0.04em' }}>
                        {sig.action}
                      </span>
                      <span
                        className="mono"
                        style={{
                          fontSize: 13,
                          fontWeight: 700,
                          padding: '2px 9px',
                          borderRadius: 999,
                          background: 'rgba(0,0,0,0.24)',
                          letterSpacing: '0.06em',
                        }}
                      >
                        {sig.action_en}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-primary)', opacity: 0.92 }}>
                      {sig.position_advice}
                    </div>
                  </div>

                  <div
                    style={{
                      padding: '14px 16px',
                      borderRadius: 16,
                      background: 'var(--bg-glass-subtle)',
                      border: '1px solid var(--border-glass)',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    <div style={{ fontSize: 13, lineHeight: 1.62, color: 'var(--text-primary)' }}>
                      <strong style={{ color: 'var(--accent)', marginRight: 6 }}>综合判定理由：</strong>
                      {sig.reason}
                    </div>
                    {sig.invalidation_condition && (
                      <div style={{ fontSize: 11.5, color: '#fbbf24', lineHeight: 1.5 }}>
                        {sig.invalidation_condition}
                      </div>
                    )}
                    <div className="mono" style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px', fontSize: 12, color: 'var(--text-secondary)' }}>
                      <span>融合情绪 CSI <strong style={{ color: csiColor }}>{data.fusion_score.CSI}</strong></span>
                      <span>综合上涨概率 <strong style={{ color: 'var(--text-primary)' }}>{data.forecast_headline.combined_up_prob_pct}%</strong></span>
                      <span>上沿观察位 q75 <strong className="up-text">{money(sig.take_profit_ref)}</strong></span>
                      <span>防守支撑位 q25 <strong style={{ color: '#fbbf24' }}>{money(sig.stop_loss_ref)}</strong></span>
                      <span>尾部风险位 q05 <strong className="down-text">{money(sig.tail_risk_ref)}</strong></span>
                    </div>
                  </div>
                </div>

                {/* 4-Dimension Traceable Structured Rationale Grid */}
                {sig.structured_reasons && sig.structured_reasons.length > 0 && (
                  <div
                    style={{
                      marginTop: 12,
                      display: 'grid',
                      gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                      gap: 10,
                    }}
                  >
                    {sig.structured_reasons.map((item) => {
                      const accent =
                        item.status === 'bull'
                          ? 'var(--up)'
                          : item.status === 'bear'
                            ? 'var(--down)'
                            : 'var(--accent)';
                      return (
                        <div
                          key={item.dimension}
                          style={{
                            padding: '10px 12px',
                            borderRadius: 12,
                            background: 'var(--bg-glass-subtle)',
                            border: '1px solid var(--border-glass)',
                            borderTop: `2px solid ${accent}`,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 5,
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                            <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-primary)' }}>
                              {item.dimension}
                            </span>
                            <span className="tag-chip mono" style={{ fontSize: 10, padding: '1px 6px' }}>
                              {item.evidence_ref}
                            </span>
                          </div>
                          <div className="mono" style={{ fontSize: 12, fontWeight: 700, color: accent }}>
                            {item.metric}
                          </div>
                          <div style={{ fontSize: 11, lineHeight: 1.5, color: 'var(--text-secondary)' }}>
                            {item.detail}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })()}

          {/* Row 0: Plain-Language Forecast Hero Card + Live-Trained Ridge/Logistic ML Model */}
          <section className="bento-quant-row">
            {/* Left: Clear Headline Prediction */}
            <article className="glass-card card-pad bento-stretch-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="card-header" style={{ marginBottom: 0 }}>
                <div className="card-title-group">
                  <h2>
                    <Target size={17} style={{ color: 'var(--accent)' }} />
                    未来走势综合预测结论
                  </h2>
                  <p>{stock.name}（{stock.code}）未来 5 至 10 个交易日方向与目标价区间</p>
                </div>
                <span
                  className={`change-pill mono ${data.forecast_headline.tone === 'up' ? 'up' : 'down'}`}
                  style={{ fontSize: 13, padding: '5px 12px', fontWeight: 700, whiteSpace: 'nowrap' }}
                >
                  {data.forecast_headline.verdict}
                </span>
              </div>

              <div
                className="mono"
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                  gap: 10,
                }}
              >
                <div className="flow-tier-cell" style={{ padding: '12px 13px' }}>
                  <span>5–10 日综合上涨概率</span>
                  <strong
                    className={data.forecast_headline.combined_up_prob_pct >= 50 ? 'up-text' : 'down-text'}
                    style={{ fontSize: 22 }}
                  >
                    {data.forecast_headline.combined_up_prob_pct}%
                  </strong>
                </div>
                <div className="flow-tier-cell" style={{ padding: '12px 13px' }}>
                  <span>5 日 ML 预测目标价</span>
                  {data.forecast_headline.ml_5d_ret_pct != null ? (
                    <>
                      <strong
                        className={data.forecast_headline.ml_5d_ret_pct >= 0 ? 'up-text' : 'down-text'}
                        style={{ fontSize: 18 }}
                      >
                        {money(data.forecast_headline.ml_5d_price)}
                      </strong>
                      <span className={data.forecast_headline.ml_5d_ret_pct >= 0 ? 'up-text' : 'down-text'} style={{ fontSize: 11 }}>
                        较现价 {signed(data.forecast_headline.ml_5d_ret_pct)}%
                      </span>
                    </>
                  ) : (
                    <>
                      <strong style={{ fontSize: 16, color: 'var(--text-muted)' }}>未训练</strong>
                      <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>样本不足（仅规则）</span>
                    </>
                  )}
                </div>
                <div className="flow-tier-cell" style={{ padding: '12px 13px' }}>
                  <span>10 日预测波动区间</span>
                  <strong style={{ fontSize: 14, color: 'var(--text-primary)' }}>
                    {money(data.forecast_headline.path_10d_low_price)} ~ {money(data.forecast_headline.path_10d_high_price)}
                  </strong>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    中位价 {money(data.forecast_headline.path_10d_median_price)}
                  </span>
                </div>
              </div>

              <div
                style={{
                  padding: '11px 14px',
                  borderRadius: 12,
                  background: 'var(--bg-glass-subtle)',
                  border: '1px solid var(--border-glass)',
                  fontSize: 12.5,
                  lineHeight: 1.65,
                  color: 'var(--text-secondary)',
                }}
              >
                <strong style={{ color: 'var(--text-primary)' }}>核心依据：</strong>
                {data.forecast_headline.plain_reason}
              </div>
            </article>

            {/* Right: Real Live-Trained Ridge + L2 Logistic ML Fusion Model & Feature Weights */}
            <article className="glass-card card-pad bento-stretch-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="card-header" style={{ marginBottom: 0 }}>
                <div className="card-title-group">
                  <h2>
                    <Cpu size={17} style={{ color: 'var(--accent)' }} />
                    现场训练跨模态机器学习模型
                    <span className="tag-chip live">Ridge + Logistic</span>
                  </h2>
                  <p>
                    基于 {data.ml_model.train_samples} 个历史交易日现场拟合（L2 正则 λ={data.ml_model.l2_alpha}，预测窗口 {data.ml_model.horizon_days} 日）
                  </p>
                </div>
                <span className="tag-chip mono">
                  {data.ml_model.pred_up_prob_pct != null ? `ML 概率 ${data.ml_model.pred_up_prob_pct}%` : 'ML 未训练'}
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {data.ml_model.feature_weights.map((fw) => (
                  <div key={fw.name} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--text-primary)' }}>
                        <span
                          className="tag-chip"
                          style={{
                            padding: '1px 6px',
                            fontSize: 10,
                            color: fw.modality === '场外' ? '#fbbf24' : '#38bdf8',
                            borderColor: fw.modality === '场外' ? 'rgba(251,191,36,0.35)' : 'rgba(56,189,248,0.35)',
                          }}
                        >
                          {fw.modality}
                        </span>
                        {fw.name}
                      </span>
                      <span style={{ color: 'var(--text-secondary)' }}>
                        权重 <strong className={fw.weight >= 0 ? 'up-text' : 'down-text'}>{signed(fw.weight)}</strong>（占比 {fw.importance_pct}%）
                      </span>
                    </div>
                    <div className="progress-track" style={{ height: 6 }}>
                      <div
                        className="progress-fill"
                        style={{
                          width: `${Math.max(5, Math.min(100, fw.importance_pct * 2.2))}%`,
                          background: fw.modality === '场外' ? '#fbbf24' : 'var(--accent)',
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </article>
          </section>

          {/* Row 1: CSI + Quadrant Matrix (Left) vs 16 Candidate Paths Fan Chart (Right) */}
          <section className="bento-quant-row">
            {/* Left Card: CSI Score + Transparent Formula Breakdown + 4-Quadrant Matrix */}
            <article className="glass-card card-pad bento-stretch-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="card-header" style={{ marginBottom: 0 }}>
                <div className="card-title-group">
                  <h2>
                    <Activity size={16} style={{ color: 'var(--accent)' }} />
                    综合情绪指数（CSI）与一致性矩阵
                  </h2>
                  <p>{data.fusion_score.formula}</p>
                </div>
                <span className={`change-pill mono ${data.fusion_score.CSI >= 55 ? 'up' : data.fusion_score.CSI <= 45 ? 'down' : ''}`} style={{ fontSize: 12, padding: '4px 10px' }}>
                  {data.fusion_score.csi_zone}
                </span>
              </div>

              {/* Big CSI Bar */}
              <div
                style={{
                  padding: '14px 16px',
                  borderRadius: 14,
                  background: 'var(--bg-glass-subtle)',
                  border: '1px solid var(--border-glass)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10 }}>
                  <div>
                    <span className="mono" style={{ fontSize: 34, fontWeight: 800, color: csiColor }}>
                      CSI {data.fusion_score.CSI.toFixed(1)}
                    </span>
                    <span style={{ marginLeft: 10, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      综合上涨概率 <strong className="mono" style={{ color: 'var(--text-primary)' }}>{data.fusion_score.P_fusion_pct}%</strong>
                    </span>
                  </div>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    0 极弱 — 50 中性 — 100 强多
                  </span>
                </div>

                <div style={{ position: 'relative', height: 10, borderRadius: 999, overflow: 'hidden', display: 'grid', gridTemplateColumns: '25fr 20fr 10fr 20fr 25fr', gap: 2 }}>
                  <div style={{ background: 'rgba(16,185,129,0.75)' }} />
                  <div style={{ background: 'rgba(16,185,129,0.42)' }} />
                  <div style={{ background: 'rgba(148,163,184,0.40)' }} />
                  <div style={{ background: 'rgba(244,63,94,0.48)' }} />
                  <div style={{ background: 'rgba(244,63,94,0.82)' }} />
                  <div
                    style={{
                      position: 'absolute',
                      top: -2,
                      bottom: -2,
                      left: `calc(${Math.max(2, Math.min(98, data.fusion_score.CSI))}% - 3px)`,
                      width: 6,
                      borderRadius: 999,
                      background: '#ffffff',
                      boxShadow: '0 0 10px rgba(255,255,255,0.9)',
                    }}
                  />
                </div>
              </div>

              {/* 4-cell Formula Trace */}
              <div className="flow-tier-grid mono">
                <div className="flow-tier-cell">
                  <span>场内得分</span>
                  <strong className={data.fusion_score.Z_in >= 0 ? 'up-text' : 'down-text'}>
                    {signed(data.fusion_score.Z_in)}
                  </strong>
                </div>
                <div className="flow-tier-cell">
                  <span>场外得分</span>
                  <strong className={data.fusion_score.Z_ext >= 0 ? 'up-text' : 'down-text'}>
                    {signed(data.fusion_score.Z_ext)}
                  </strong>
                </div>
                <div className="flow-tier-cell">
                  <span>波动调节系数</span>
                  <strong style={{ color: 'var(--accent)' }}>{data.fusion_score.vol_gate.toFixed(2)}</strong>
                </div>
                <div className="flow-tier-cell">
                  <span>多空分歧度</span>
                  <strong>{data.external_features.D_ext.toFixed(2)}</strong>
                </div>
              </div>

              {/* 2x2 Quadrant Matrix */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                {QUADRANTS.map((q) => {
                  const active = data.quadrant.id === q.id;
                  return (
                    <div
                      key={q.id}
                      style={{
                        padding: '9px 11px',
                        borderRadius: 11,
                        background: active ? 'rgba(56, 189, 248, 0.14)' : 'var(--bg-pill)',
                        border: active ? '1px solid rgba(56, 189, 248, 0.55)' : '1px solid var(--border-glass)',
                        opacity: active ? 1 : 0.6,
                      }}
                    >
                      <div style={{ fontSize: 12, fontWeight: 700, color: active ? 'var(--text-primary)' : 'var(--text-secondary)' }}>
                        {q.title}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{q.desc}</div>
                    </div>
                  );
                })}
              </div>

              {/* Grounded Narrative Report */}
              <div
                style={{
                  padding: '11px 13px',
                  borderRadius: 12,
                  background: 'var(--bg-glass-subtle)',
                  border: '1px solid var(--border-glass)',
                  fontSize: 12,
                  lineHeight: 1.62,
                  color: 'var(--text-secondary)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <strong style={{ color: 'var(--text-primary)', fontSize: 12.5 }}>证据约束综合研判</strong>
                  <span className="tag-chip">{data.report.engine}</span>
                </div>
                <div>{data.report.summary}</div>
              </div>
            </article>

            {/* Right Card: 16 Candidate Future Paths Fan Chart (ECharts) */}
            <article className="glass-card card-pad bento-stretch-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="card-header" style={{ marginBottom: 0 }}>
                <div className="card-title-group">
                  <h2>
                    <Layers size={16} style={{ color: 'var(--accent)' }} />
                    场内未来 16 条候选路径与收益分布
                    <span className="tag-chip">ECharts</span>
                  </h2>
                  <p>基于预测锚点之前历史 K 线生成未来 {data.market_paths.horizon} 步走势，量化上行空间与下行尾部风险</p>
                </div>
                <span className="tag-chip live mono">锚点价 {money(data.market_paths.anchor_price)}</span>
              </div>

              <div className="quant-chart-box" style={{ flex: 1, minHeight: 255 }}>
                <div ref={pathsElRef} style={{ width: '100%', height: 255 }} />
              </div>

              {/* 5 Key KiT-style Summary Stats (Slide 07) */}
              <div
                className="mono"
                style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 8 }}
              >
                <div className="flow-tier-cell">
                  <span>平均收益 μ_ret</span>
                  <strong className={data.market_paths.stats.mu_ret_pct >= 0 ? 'up-text' : 'down-text'}>
                    {signed(data.market_paths.stats.mu_ret_pct)}%
                  </strong>
                </div>
                <div className="flow-tier-cell">
                  <span>波动率 σ_vol</span>
                  <strong>{data.market_paths.stats.sigma_vol_pct}%</strong>
                </div>
                <div className="flow-tier-cell">
                  <span>上涨占比 P_up</span>
                  <strong style={{ color: 'var(--accent)' }}>{data.market_paths.stats.p_up_kit_pct}%</strong>
                </div>
                <div className="flow-tier-cell">
                  <span>较差情形 q05</span>
                  <strong className="down-text">{money(data.market_paths.stats.q05_price)}</strong>
                </div>
                <div className="flow-tier-cell">
                  <span>乐观情形 q95</span>
                  <strong className="up-text">{money(data.market_paths.stats.q95_price)}</strong>
                </div>
              </div>
            </article>
          </section>

          {/* Row 1.5: 36-Agent Heterogeneous Market Swarm Blind-Voting & Statistical Consensus */}
          {data.market_swarm && (
            <section className="glass-card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="card-header" style={{ marginBottom: 0 }}>
                <div className="card-title-group">
                  <h2>
                    <Users size={16} style={{ color: 'var(--accent)' }} />
                    异构群体盲投统计（Market Swarm 共识与分歧）
                    <span className="tag-chip mono">{data.market_swarm.agent_count} 角色独立盲投</span>
                    <span
                      className="tag-chip"
                      style={{
                        color:
                          data.market_swarm.regime_tone === 'bull'
                            ? 'var(--up)'
                            : data.market_swarm.regime_tone === 'bear'
                            ? 'var(--down)'
                            : 'var(--accent)',
                      }}
                    >
                      {data.market_swarm.regime}
                    </span>
                  </h2>
                  <p>6 类交易风格 × 3 档观察周期 × 2 档风险偏好独立盲投，确定性计算净共识、意见熵、多空极化与风控限仓</p>
                </div>
                <span className="tag-chip mono">风控仓位上限 {data.market_swarm.risk_budget_p_max_pct}%</span>
              </div>

              {/* Stacked BUY / HOLD / SELL Consensus Bar */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div
                  className="mono"
                  style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-secondary)' }}
                >
                  <span className="up-text" style={{ fontWeight: 700 }}>
                    看多 BUY {data.market_swarm.p_buy_pct}%（{data.market_swarm.buy_count} 票）
                  </span>
                  <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>
                    观望 HOLD {data.market_swarm.p_hold_pct}%（{data.market_swarm.hold_count} 票）
                  </span>
                  <span className="down-text" style={{ fontWeight: 700 }}>
                    看空 SELL {data.market_swarm.p_sell_pct}%（{data.market_swarm.sell_count} 票）
                  </span>
                </div>
                <div
                  style={{
                    display: 'flex',
                    height: 10,
                    borderRadius: 999,
                    overflow: 'hidden',
                    background: 'var(--bg-pill)',
                    border: '1px solid var(--border-glass)',
                  }}
                >
                  <div style={{ width: `${data.market_swarm.p_buy_pct}%`, background: 'var(--up)', transition: 'width 0.35s ease' }} />
                  <div
                    style={{
                      width: `${data.market_swarm.p_hold_pct}%`,
                      background: isDark ? 'rgba(148,163,184,0.45)' : 'rgba(100,116,139,0.35)',
                      transition: 'width 0.35s ease',
                    }}
                  />
                  <div style={{ width: `${data.market_swarm.p_sell_pct}%`, background: 'var(--down)', transition: 'width 0.35s ease' }} />
                </div>
              </div>

              {/* 4 Statistical Operators (Net Consensus, Entropy, Polarization, Risk-Budget Cap) */}
              <div className="flow-tier-grid mono">
                <div className="flow-tier-cell">
                  <span>加权净共识 μ</span>
                  <strong className={data.market_swarm.mu_swarm >= 0.15 ? 'up-text' : data.market_swarm.mu_swarm <= -0.15 ? 'down-text' : ''}>
                    {data.market_swarm.mu_swarm >= 0 ? `+${data.market_swarm.mu_swarm.toFixed(3)}` : data.market_swarm.mu_swarm.toFixed(3)}
                  </strong>
                </div>
                <div className="flow-tier-cell">
                  <span>归一化意见熵 H</span>
                  <strong>{data.market_swarm.h_norm.toFixed(3)}</strong>
                </div>
                <div className="flow-tier-cell">
                  <span>多空极化度 Polar</span>
                  <strong style={{ color: data.market_swarm.polar >= 0.55 ? '#f59e0b' : 'var(--text-primary)' }}>
                    {data.market_swarm.polar.toFixed(3)}
                  </strong>
                </div>
                <div className="flow-tier-cell">
                  <span>稳健仓位 / 风控上限</span>
                  <strong style={{ color: 'var(--accent)' }}>
                    {data.market_swarm.trimmed_target_pos_pct}% / {data.market_swarm.risk_budget_p_max_pct}%
                  </strong>
                </div>
              </div>

              {/* 6 Archetypes Breakdown (3 x 2 Balanced Grid) */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
                {data.market_swarm.archetypes.map((a) => (
                  <div
                    key={a.archetype}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 12,
                      background: 'var(--bg-glass-subtle)',
                      border: '1px solid var(--border-glass)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 5,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: 12.5, color: 'var(--text-primary)' }}>{a.archetype}</strong>
                      <span
                        className={`mono ${a.net_consensus >= 0.15 ? 'up-text' : a.net_consensus <= -0.15 ? 'down-text' : ''}`}
                        style={{ fontSize: 11.5, fontWeight: 700 }}
                      >
                        {a.net_consensus >= 0 ? `+${a.net_consensus.toFixed(2)}` : a.net_consensus.toFixed(2)}
                      </span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>特征视野：{a.feature_mask}</div>
                    <div className="mono" style={{ display: 'flex', gap: 10, fontSize: 11, color: 'var(--text-secondary)' }}>
                      <span className="up-text">买 {a.buy_count}</span>
                      <span>观 {a.hold_count}</span>
                      <span className="down-text">卖 {a.sell_count}</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Row 2: Multi-Role AI Debate on Shared Read-Only Evidence (Slide 11) */}
          <section className="glass-card card-pad">
            <div className="card-header" style={{ marginBottom: 14 }}>
              <div className="card-title-group">
                <h2>
                  <Scale size={17} style={{ color: 'var(--accent)' }} />
                  多角色 AI 辩论（共享只读证据库）
                  <span className="tag-chip">共核验 {data.debate.shared_evidence_count} 条对齐证据</span>
                </h2>
                <p>多头与空头严格基于同一份盘面统计与带编号新闻互相查漏，由风控裁判核定最终多空权重</p>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 14, alignItems: 'stretch' }}>
              {/* Bull Analyst */}
              <div
                style={{
                  padding: 16,
                  borderRadius: 16,
                  background: 'var(--bg-glass-subtle)',
                  border: '1px solid var(--border-glass)',
                  borderTop: '2px solid var(--up)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--up)', fontSize: 14 }}>
                    <TrendingUp size={15} /> {data.debate.bull.role}
                  </strong>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{data.debate.bull.stance}</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12, lineHeight: 1.58, color: 'var(--text-secondary)' }}>
                  {data.debate.bull.arguments.map((arg, i) => (
                    <div key={i}>{i + 1}. {arg}</div>
                  ))}
                </div>
              </div>

              {/* Bear Analyst */}
              <div
                style={{
                  padding: 16,
                  borderRadius: 16,
                  background: 'var(--bg-glass-subtle)',
                  border: '1px solid var(--border-glass)',
                  borderTop: '2px solid var(--down)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--down)', fontSize: 14 }}>
                    <TrendingDown size={15} /> {data.debate.bear.role}
                  </strong>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{data.debate.bear.stance}</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12, lineHeight: 1.58, color: 'var(--text-secondary)' }}>
                  {data.debate.bear.arguments.map((arg, i) => (
                    <div key={i}>{i + 1}. {arg}</div>
                  ))}
                </div>
              </div>

              {/* Risk Judge */}
              <div
                style={{
                  padding: 16,
                  borderRadius: 16,
                  background: 'var(--bg-glass-subtle)',
                  border: '1px solid var(--border-glass)',
                  borderTop: '2px solid var(--accent)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--accent)', fontSize: 14 }}>
                    <ShieldCheck size={15} /> {data.debate.judge.role}
                  </strong>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--text-primary)', fontWeight: 600 }}>
                    多 {data.debate.judge.bull_weight}% / 空 {data.debate.judge.bear_weight}%
                  </span>
                </div>
                <div className="pressure-track" style={{ height: 8 }}>
                  <div className="pressure-bid" style={{ width: `${data.debate.judge.bull_weight}%` }} />
                  <div className="pressure-ask" style={{ width: `${data.debate.judge.bear_weight}%` }} />
                </div>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-primary)' }}>
                  {data.debate.judge.verdict}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7, fontSize: 12, lineHeight: 1.55, color: 'var(--text-secondary)' }}>
                  {data.debate.judge.conditions.map((c, i) => (
                    <div key={i}>{i + 1}. {c}</div>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Row 3: Causal Transmission Graph (Left) + Chronological Walk-Forward Ablation (Right) */}
          <section className="bento-quant-row">
            {/* Left Card: News -> Transmission -> Anomaly Graph */}
            <article className="glass-card card-pad bento-stretch-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="card-header" style={{ marginBottom: 0 }}>
                <div className="card-title-group">
                  <h2>
                    <GitBranch size={16} style={{ color: 'var(--accent)' }} />
                    新闻事件 → 股价异动 传导流图
                    <span className="tag-chip">ECharts Sankey</span>
                  </h2>
                  <p>{data.causal_graph.note}</p>
                </div>
              </div>
              <div className="quant-chart-box" style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
                <div
                  className="mono"
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr 1fr',
                    textAlign: 'center',
                    fontSize: 11,
                    color: 'var(--text-muted)',
                    padding: '4px 8px 2px',
                    borderBottom: '1px solid var(--border-glass)',
                  }}
                >
                  <span>场外新闻事件</span>
                  <span>预期传导机制</span>
                  <span>盘面量价异动</span>
                </div>
                <div ref={graphElRef} style={{ width: '100%', height: 245, flex: 1 }} />
              </div>
            </article>

            {/* Right Card: Walk-Forward Ablation Study */}
            <article className="glass-card card-pad bento-stretch-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="card-header" style={{ marginBottom: 0 }}>
                <div className="card-title-group">
                  <h2>
                    <BarChart3 size={16} style={{ color: 'var(--accent)' }} />
                    时间滚动对照实验（消融验证）
                    <span className="tag-chip">ECharts</span>
                  </h2>
                  <p>严格按时间递增滚动（不随机打乱），验证融合模型相比单模态的 5 日方向预测准确率（仅统计实际完成训练的折）</p>
                </div>
                <span
                  className={`change-pill mono ${
                    data.ablation.summary.fusion == null
                      ? ''
                      : (data.ablation.gain_vs_market ?? 0) >= 0
                        ? 'up'
                        : 'down'
                  }`}
                  style={{ fontSize: 11.5, padding: '4px 10px', whiteSpace: 'nowrap' }}
                >
                  {data.ablation.summary.fusion != null
                    ? `融合均值 ${data.ablation.summary.fusion}%`
                    : '未评估（样本不足）'}
                </span>
              </div>

              <div className="quant-chart-box">
                {data.ablation.folds.length > 0 ? (
                  <div ref={ablationElRef} style={{ width: '100%', height: 222 }} />
                ) : (
                  <div className="quant-empty" style={{ height: 222 }}>
                    {data.ablation.reason || '历史样本不足（需 ≥ 35 个交易日），暂未开展滚动对照验证'}
                  </div>
                )}
              </div>

              <div className="flow-tier-grid bench-kpi-grid mono">
                <div className="flow-tier-cell">
                  <span>仅场外新闻均值</span>
                  <strong>{data.ablation.summary.news_only != null ? `${data.ablation.summary.news_only}%` : '未评估'}</strong>
                </div>
                <div className="flow-tier-cell">
                  <span>仅场内盘面均值</span>
                  <strong>{data.ablation.summary.market_only != null ? `${data.ablation.summary.market_only}%` : '未评估'}</strong>
                </div>
                <div className="flow-tier-cell">
                  <span>跨模态融合均值</span>
                  <strong style={{ color: 'var(--accent)' }}>
                    {data.ablation.summary.fusion != null
                      ? `${data.ablation.summary.fusion}% (${signed(data.ablation.gain_vs_market ?? 0)}%)`
                      : '未评估'}
                  </strong>
                </div>
              </div>
            </article>
          </section>

          {/* Row 4: Aligned External Evidence Table */}
          <section className="glass-card card-pad">
            <div className="card-header" style={{ marginBottom: 12 }}>
              <div className="card-title-group">
                <h2>时空对齐场外新闻量化证据库（共 {data.aligned_news.length} 条）</h2>
                <p>每条情报均记录发布时间、指数时间衰减权重、事件类型、情感极性（-1 至 +1）与影响强度</p>
              </div>
              <div className="mono" style={{ display: 'flex', gap: 10, fontSize: 12, color: 'var(--text-secondary)' }}>
                <span>窗口情绪 <strong className={data.external_features.S_ext >= 0 ? 'up-text' : 'down-text'}>{signed(data.external_features.S_ext)}</strong></span>
                <span>平均影响强度 <strong>{data.external_features.I_ext.toFixed(2)}</strong></span>
              </div>
            </div>

            <div className="data-table-wrap">
              <table className="data-table mono" style={{ fontSize: 12 }}>
                <thead>
                  <tr>
                    <th>编号</th>
                    <th>发布时间</th>
                    <th>衰减权重</th>
                    <th>事件类型</th>
                    <th>极性分</th>
                    <th>影响强度</th>
                    <th>半衰期</th>
                    <th>新闻标题（证据原文）</th>
                  </tr>
                </thead>
                <tbody>
                  {data.aligned_news.map((n) => (
                    <tr key={n.evidence_id}>
                      <td><span className="tag-chip live">{n.evidence_id}</span></td>
                      <td style={{ whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>{n.published_at}</td>
                      <td>{n.decay_w.toFixed(3)}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{n.event_label}</td>
                      <td className={n.polarity_score >= 0 ? 'up-text' : 'down-text'} style={{ fontWeight: 700 }}>
                        {signed(n.polarity_score)}
                      </td>
                      <td>{n.impact_intensity.toFixed(2)}</td>
                      <td>{n.half_life_bars} 根</td>
                      <td style={{ fontFamily: 'var(--font-sans)', color: 'var(--text-primary)', maxWidth: 420 }}>
                        {n.url ? (
                          <a
                            href={n.url}
                            target="_blank"
                            rel="noreferrer"
                            style={{ color: 'inherit', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 5 }}
                          >
                            <span>{n.title}</span>
                            <ExternalLink size={11} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                          </a>
                        ) : (
                          n.title
                        )}
                      </td>
                    </tr>
                  ))}
                  {data.aligned_news.length === 0 && (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)' }}>
                        当前截断时点前暂无场外情报，可点击右上角「同步最新情报并融合」或切换更晚的预测时点。
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Professor Step 3/4/5 Full Panels: CIO Ticket + Layered RAG + 40-Agent Hybrid Swarm + ML Suite + Control Signal */}
          <AdvancedMultimodalPanels data={data} />
        </>
      )}
    </div>
  );
}
