import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  type IChartApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import * as echarts from 'echarts';
import { Activity, CandlestickChart, Download, LineChart, RotateCcw, Zap, ZoomIn, ZoomOut } from 'lucide-react';
import { download, formatVolume, money, signed, type Bar, type IntradayData, type Quotes } from '../api';

export type ChartSettings = {
  period: string;
  type: 'candle' | 'area';
  ma5: boolean;
  ma10: boolean;
  ma20: boolean;
  boll: boolean;
  anomalies?: boolean;
  subPane: 'macd' | 'rsi' | 'none';
};

function intradayToTimestamp(t: string, fallbackDate?: string): UTCTimestamp {
  // Format: "YYYY-MM-DD HH:MM" or "HH:MM"
  const parts = t.trim().split(' ');
  const datePart = parts.length > 1 ? parts[0] : (fallbackDate || new Date().toISOString().slice(0, 10));
  const timePart = parts.length > 1 ? parts[1] : parts[0];
  const [yStr, moStr, dStr] = datePart.split('-');
  const [hStr, mStr] = timePart.split(':');
  const y = Number(yStr) || new Date().getFullYear();
  const mo = (Number(moStr) || 1) - 1;
  const d = Number(dStr) || 1;
  const h = Number(hStr) || 9;
  const m = Number(mStr) || 30;
  return (Date.UTC(y, mo, d, h, m, 0) / 1000) as UTCTimestamp;
}

export function KLineChart({
  quotes,
  intraday,
  settings,
  onChange,
  onPeriodChange,
  theme,
  loading,
}: {
  quotes: Quotes;
  intraday?: IntradayData | null;
  settings: ChartSettings;
  onChange: (patch: Partial<ChartSettings>) => void;
  onPeriodChange: (period: string) => void;
  theme: 'dark' | 'light';
  loading?: boolean;
}) {
  const tvContainerRef = useRef<HTMLDivElement | null>(null);
  const tvChartRef = useRef<IChartApi | null>(null);
  const subContainerRef = useRef<HTMLDivElement | null>(null);
  const subChartRef = useRef<echarts.ECharts | null>(null);

  const [hoverBar, setHoverBar] = useState<Bar | null>(null);
  const [hoverIntra, setHoverIntra] = useState<{
    time: string;
    price: number;
    avg: number;
    volume: number;
  } | null>(null);

  const isIntraday = settings.period === 'intraday';
  const showAnomalies = settings.anomalies !== false;
  const bars = quotes.bars;
  const isDark = theme === 'dark';

  const barByDate = useMemo(() => {
    const map = new Map<string, Bar>();
    for (const b of bars) map.set(b.date, b);
    return map;
  }, [bars]);

  const anomalyCounts = useMemo(() => {
    let surge = 0;
    let up = 0;
    let down = 0;
    for (const b of bars) {
      if (b.vol_surge) surge++;
      if (b.limit_flag === 'UP') up++;
      if (b.limit_flag === 'DOWN') down++;
    }
    return { surge, up, down };
  }, [bars]);

  // 1. TradingView Lightweight Charts (Main K-line / Area / Intraday + MA + BOLL + Volume + Anomaly Markers)
  useEffect(() => {
    const el = tvContainerRef.current;
    if (!el) return;

    const textColor = isDark ? 'rgba(235,235,245,0.68)' : 'rgba(28,28,30,0.68)';
    const gridColor = isDark ? 'rgba(255,255,255,0.055)' : 'rgba(15,23,42,0.065)';
    const borderColor = isDark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.12)';
    const upColor = isDark ? '#ff453a' : '#e11d48';
    const downColor = isDark ? '#30d158' : '#059669';

    const chart = createChart(el, {
      width: el.clientWidth || 720,
      height: isIntraday ? 470 : settings.subPane === 'none' ? 448 : 316,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor,
        fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
        fontSize: 11,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: gridColor },
        horzLines: { color: gridColor },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: isDark ? 'rgba(255,255,255,0.32)' : 'rgba(15,23,42,0.32)',
          style: LineStyle.Dashed,
          labelBackgroundColor: isDark ? '#1e293b' : '#0f172a',
        },
        horzLine: {
          color: isDark ? 'rgba(255,255,255,0.32)' : 'rgba(15,23,42,0.32)',
          style: LineStyle.Dashed,
          labelBackgroundColor: isDark ? '#1e293b' : '#0f172a',
        },
      },
      rightPriceScale: {
        borderColor,
        scaleMargins: { top: 0.08, bottom: 0.24 },
      },
      localization: {
        timeFormatter: (time: Time) => {
          if (typeof time === 'number') {
            const dt = new Date(time * 1000);
            const y = dt.getUTCFullYear();
            const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
            const d = String(dt.getUTCDate()).padStart(2, '0');
            const h = String(dt.getUTCHours()).padStart(2, '0');
            const m = String(dt.getUTCMinutes()).padStart(2, '0');
            return `${y}-${mo}-${d} ${h}:${m}`;
          }
          return String(time);
        },
      },
      timeScale: {
        borderColor,
        timeVisible: isIntraday,
        secondsVisible: false,
        rightOffset: 3,
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: true },
    });
    tvChartRef.current = chart;

    if (isIntraday && intraday && intraday.points.length > 1) {
      const pts = intraday.points;
      const tsMap = new Map<number, (typeof pts)[number]>();
      const seenTs = new Set<number>();
      const uniquePts: { ts: UTCTimestamp; pt: (typeof pts)[number] }[] = [];
      const fallbackDate = bars[bars.length - 1]?.date;
      for (const p of pts) {
        const ts = intradayToTimestamp(p.time, fallbackDate);
        if (!seenTs.has(ts)) {
          seenTs.add(ts);
          tsMap.set(ts, p);
          uniquePts.push({ ts, pt: p });
        }
      }
      uniquePts.sort((a, b) => a.ts - b.ts);

      const priceSeries = chart.addAreaSeries({
        lineColor: '#38bdf8',
        topColor: 'rgba(56, 189, 248, 0.34)',
        bottomColor: 'rgba(56, 189, 248, 0.0)',
        lineWidth: 2,
        priceLineVisible: false,
      });
      priceSeries.setData(uniquePts.map(({ ts, pt }) => ({ time: ts, value: pt.price })));
      priceSeries.createPriceLine({
        price: intraday.pre_close,
        color: isDark ? 'rgba(255,255,255,0.38)' : 'rgba(15,23,42,0.38)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: '昨收',
      });

      const vwapSeries = chart.addLineSeries({
        color: '#fbbf24',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      vwapSeries.setData(uniquePts.map(({ ts, pt }) => ({ time: ts, value: pt.avg })));

      const volSeries = chart.addHistogramSeries({
        priceFormat: { type: 'volume' },
        priceScaleId: 'vol',
        priceLineVisible: false,
        lastValueVisible: false,
      });
      chart.priceScale('vol').applyOptions({
        scaleMargins: { top: 0.80, bottom: 0 },
      });
      volSeries.setData(
        uniquePts.map(({ ts, pt }, idx) => {
          const prev = idx > 0 ? uniquePts[idx - 1].pt.price : intraday.pre_close;
          const up = pt.price >= prev;
          return {
            time: ts,
            value: pt.volume,
            color: up
              ? isDark
                ? 'rgba(255,69,58,0.48)'
                : 'rgba(225,29,72,0.42)'
              : isDark
                ? 'rgba(48,209,88,0.48)'
                : 'rgba(5,150,105,0.42)',
          };
        }),
      );

      chart.subscribeCrosshairMove((param) => {
        if (!param.time) {
          setHoverIntra(null);
          return;
        }
        const hit = tsMap.get(Number(param.time));
        setHoverIntra(hit || null);
      });

      chart.timeScale().fitContent();
    } else if (bars.length > 0) {
      // Main Price Series (Candlestick or Area)
      const mainSeries =
        settings.type === 'candle'
          ? chart.addCandlestickSeries({
              upColor,
              downColor,
              borderUpColor: upColor,
              borderDownColor: downColor,
              wickUpColor: upColor,
              wickDownColor: downColor,
            })
          : chart.addAreaSeries({
              lineColor: '#38bdf8',
              topColor: 'rgba(56, 189, 248, 0.34)',
              bottomColor: 'rgba(56, 189, 248, 0.0)',
              lineWidth: 2,
            });

      if (settings.type === 'candle') {
        mainSeries.setData(
          bars.map((b) => ({
            time: b.date as Time,
            open: b.open,
            high: b.high,
            low: b.low,
            close: b.close,
          })),
        );
      } else {
        mainSeries.setData(
          bars.map((b) => ({
            time: b.date as Time,
            value: b.close,
          })),
        );
      }

      // Automatic Anomaly Markers (Volume Surge + Limit-Up / Limit-Down)
      if (showAnomalies) {
        const markers: SeriesMarker<Time>[] = [];
        for (const b of bars) {
          if (b.limit_flag === 'UP') {
            markers.push({
              time: b.date as Time,
              position: 'aboveBar',
              color: upColor,
              shape: 'circle',
              text: '涨停',
            });
          } else if (b.limit_flag === 'DOWN') {
            markers.push({
              time: b.date as Time,
              position: 'belowBar',
              color: downColor,
              shape: 'circle',
              text: '跌停',
            });
          }
          if (b.vol_surge) {
            markers.push({
              time: b.date as Time,
              position: 'belowBar',
              color: theme === 'light' ? '#b45309' : '#fbbf24',
              shape: 'arrowUp',
              text: b.vol_ratio ? `放量 ${b.vol_ratio.toFixed(1)}x` : '放量',
            });
          }
        }
        mainSeries.setMarkers(markers);
      }

      // Moving Averages Overlays (clean right axis without stacked label boxes)
      const addOverlay = (key: 'ma5' | 'ma10' | 'ma20', color: string) => {
        const data = bars
          .filter((b) => b[key] != null)
          .map((b) => ({ time: b.date as Time, value: b[key] as number }));
        if (data.length === 0) return;
        const s = chart.addLineSeries({
          color,
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        s.setData(data);
      };

      if (settings.ma5) addOverlay('ma5', '#fbbf24');
      if (settings.ma10) addOverlay('ma10', '#c084fc');
      if (settings.ma20) addOverlay('ma20', '#38bdf8');

      // Bollinger Bands Overlay (Upper / Lower sleek dashed rails)
      if (settings.boll) {
        const upper = bars
          .filter((b) => b.boll_upper != null)
          .map((b) => ({ time: b.date as Time, value: b.boll_upper as number }));
        const lower = bars
          .filter((b) => b.boll_lower != null)
          .map((b) => ({ time: b.date as Time, value: b.boll_lower as number }));
        if (upper.length > 0) {
          const uSeries = chart.addLineSeries({
            color: isDark ? 'rgba(56, 189, 248, 0.58)' : 'rgba(2, 132, 199, 0.58)',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
          });
          uSeries.setData(upper);
        }
        if (lower.length > 0) {
          const lSeries = chart.addLineSeries({
            color: isDark ? 'rgba(56, 189, 248, 0.58)' : 'rgba(2, 132, 199, 0.58)',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
          });
          lSeries.setData(lower);
        }
      }

      // Integrated Volume Histogram (bottom 20%, no distracting right-axis badge)
      const volSeries = chart.addHistogramSeries({
        priceFormat: { type: 'volume' },
        priceScaleId: 'vol',
        priceLineVisible: false,
        lastValueVisible: false,
      });
      chart.priceScale('vol').applyOptions({
        scaleMargins: { top: 0.80, bottom: 0 },
      });
      volSeries.setData(
        bars.map((b) => {
          const up = b.close >= b.open;
          const color =
            showAnomalies && b.vol_surge
              ? 'rgba(251, 191, 36, 0.86)'
              : up
                ? isDark
                  ? 'rgba(255,69,58,0.44)'
                  : 'rgba(225,29,72,0.38)'
                : isDark
                  ? 'rgba(48,209,88,0.44)'
                  : 'rgba(5,150,105,0.38)';
          return { time: b.date as Time, value: b.volume, color };
        }),
      );

      chart.subscribeCrosshairMove((param) => {
        if (!param.time || typeof param.time !== 'string') {
          setHoverBar(null);
          return;
        }
        setHoverBar(barByDate.get(param.time) || null);
      });

      chart.timeScale().fitContent();
    }

    const ro = new ResizeObserver(() => {
      if (tvContainerRef.current) {
        chart.applyOptions({ width: tvContainerRef.current.clientWidth });
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
      tvChartRef.current = null;
    };
  }, [
    bars,
    barByDate,
    intraday,
    isIntraday,
    settings.type,
    settings.ma5,
    settings.ma10,
    settings.ma20,
    settings.boll,
    settings.subPane,
    showAnomalies,
    isDark,
  ]);

  // 2. Apache ECharts Technical Indicator Sub-Pane (MACD / RSI)
  useEffect(() => {
    const el = subContainerRef.current;
    if (!el || isIntraday || settings.subPane === 'none' || bars.length === 0) {
      if (subChartRef.current) {
        subChartRef.current.dispose();
        subChartRef.current = null;
      }
      return;
    }

    const chart = echarts.init(el);
    subChartRef.current = chart;

    const textColor = isDark ? 'rgba(235,235,245,0.62)' : 'rgba(28,28,30,0.62)';
    const gridColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.07)';
    const tooltipBg = isDark ? 'rgba(14, 20, 38, 0.78)' : 'rgba(255, 255, 255, 0.88)';
    const tooltipBorder = isDark ? 'rgba(255,255,255,0.15)' : 'rgba(15,23,42,0.10)';
    const tooltipCss =
      'border-radius:12px;backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);box-shadow:0 14px 32px -8px rgba(0,0,0,0.5),inset 0 1px 0 rgba(255,255,255,0.14);padding:8px 12px;';
    const dates = bars.map((b) => b.date);

    if (settings.subPane === 'macd') {
      chart.setOption({
        backgroundColor: 'transparent',
        animationDuration: 350,
        grid: { left: 10, right: 56, top: 22, bottom: 20 },
        tooltip: {
          trigger: 'axis',
          confine: true,
          backgroundColor: tooltipBg,
          borderColor: tooltipBorder,
          extraCssText: tooltipCss,
          textStyle: { color: isDark ? '#f8fafc' : '#0f172a', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' },
        },
        xAxis: {
          type: 'category',
          data: dates,
          axisLine: { lineStyle: { color: gridColor } },
          axisLabel: { color: textColor, fontSize: 10, formatter: (v: string) => v.slice(5) },
        },
        yAxis: {
          type: 'value',
          position: 'right',
          splitNumber: 2,
          splitLine: { lineStyle: { color: gridColor, type: 'dashed' } },
          axisLabel: { color: textColor, fontSize: 10 },
        },
        series: [
          {
            name: 'MACD 柱',
            type: 'bar',
            barMaxWidth: 8,
            data: bars.map((b) => ({
              value: b.macd_hist ?? 0,
              itemStyle: {
                color: (b.macd_hist ?? 0) >= 0 ? 'rgba(255,69,58,0.75)' : 'rgba(48,209,88,0.75)',
                borderRadius: (b.macd_hist ?? 0) >= 0 ? [2, 2, 0, 0] : [0, 0, 2, 2],
              },
            })),
          },
          {
            name: 'DIF',
            type: 'line',
            showSymbol: false,
            lineStyle: { width: 1.5, color: '#38bdf8' },
            data: bars.map((b) => b.macd_dif),
          },
          {
            name: 'DEA',
            type: 'line',
            showSymbol: false,
            lineStyle: { width: 1.5, color: '#fbbf24' },
            data: bars.map((b) => b.macd_dea),
          },
        ],
      });
    } else {
      chart.setOption({
        backgroundColor: 'transparent',
        animationDuration: 350,
        grid: { left: 10, right: 56, top: 22, bottom: 20 },
        tooltip: {
          trigger: 'axis',
          confine: true,
          backgroundColor: tooltipBg,
          borderColor: tooltipBorder,
          extraCssText: tooltipCss,
          textStyle: { color: isDark ? '#f8fafc' : '#0f172a', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' },
        },
        xAxis: {
          type: 'category',
          data: dates,
          axisLine: { lineStyle: { color: gridColor } },
          axisLabel: { color: textColor, fontSize: 10, formatter: (v: string) => v.slice(5) },
        },
        yAxis: {
          type: 'value',
          position: 'right',
          min: 0,
          max: 100,
          interval: 35,
          splitLine: { lineStyle: { color: gridColor, type: 'dashed' } },
          axisLabel: { color: textColor, fontSize: 10 },
        },
        series: [
          {
            name: 'RSI(14)',
            type: 'line',
            showSymbol: false,
            smooth: true,
            lineStyle: { width: 1.8, color: '#a78bfa' },
            areaStyle: {
              color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: 'rgba(167, 139, 250, 0.28)' },
                { offset: 1, color: 'rgba(167, 139, 250, 0.0)' },
              ]),
            },
            markLine: {
              silent: true,
              symbol: 'none',
              lineStyle: { type: 'dashed', width: 1 },
              label: { fontSize: 9, color: textColor, position: 'insideEndTop' },
              data: [
                { yAxis: 70, lineStyle: { color: 'rgba(255,69,58,0.55)' }, label: { formatter: '超买 70' } },
                { yAxis: 30, lineStyle: { color: 'rgba(48,209,88,0.55)' }, label: { formatter: '超卖 30' } },
              ],
            },
            data: bars.map((b) => b.rsi),
          },
        ],
      });
    }

    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.dispose();
      subChartRef.current = null;
    };
  }, [bars, isIntraday, settings.subPane, isDark]);

  function zoomChart(factor: number) {
    const ts = tvChartRef.current?.timeScale();
    if (!ts) return;
    const range = ts.getVisibleLogicalRange();
    if (!range) return;
    const span = range.to - range.from;
    const nextSpan = Math.max(10, Math.min(260, span * factor));
    ts.setVisibleLogicalRange({ from: range.to - nextSpan, to: range.to });
  }

  function resetZoom() {
    tvChartRef.current?.timeScale().fitContent();
  }

  function exportCsv() {
    if (isIntraday && intraday && intraday.points.length > 0) {
      const head = 'time,price,vwap,volume';
      const rows = intraday.points.map((p) => `${p.time},${p.price},${p.avg},${p.volume}`);
      download(`${quotes.code}_intraday.csv`, [head, ...rows].join('\n'));
      return;
    }
    const head = 'date,open,high,low,close,volume,ma5,ma10,ma20,boll_upper,boll_lower,rsi,macd_dif,macd_dea,macd_hist,vol_surge,limit_flag';
    const rows = bars.map((b) =>
      [
        b.date, b.open, b.high, b.low, b.close, b.volume,
        b.ma5 ?? '', b.ma10 ?? '', b.ma20 ?? '',
        b.boll_upper ?? '', b.boll_lower ?? '', b.rsi ?? '',
        b.macd_dif ?? '', b.macd_dea ?? '', b.macd_hist ?? '',
        b.vol_surge ? '1' : '0', b.limit_flag ?? '',
      ].join(','),
    );
    download(`${quotes.code}_quotes_${settings.period}.csv`, [head, ...rows].join('\n'));
  }

  const activeBar = hoverBar ?? bars[bars.length - 1];
  const activeIntra = hoverIntra ?? intraday?.points[intraday.points.length - 1] ?? null;

  return (
    <article
      className="glass-card card-pad chart-card"
      style={{ display: 'flex', flexDirection: 'column' }}
    >
      <div className="card-header" style={{ marginBottom: 12 }}>
        <div className="card-title-group">
          <h2 style={{ whiteSpace: 'nowrap' }}>
            <CandlestickChart size={18} style={{ color: 'var(--accent)', flexShrink: 0 }} />
            交互式金融图表
            <span className="tag-chip live">TradingView</span>
            {!isIntraday && settings.subPane !== 'none' && <span className="tag-chip">ECharts</span>}
          </h2>
          <p>
            {isIntraday
              ? `1 分钟分时走势，含均价线 VWAP（${intraday?.is_mock ? '模拟分时' : '实时 A 股分时'}）`
              : `${quotes.adjustment}，成交量单位：${quotes.volume_unit}，支持滚轮缩放与异动标注`}
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <button type="button" className="icon-btn" title="放大" aria-label="放大" onClick={() => zoomChart(0.7)}>
            <ZoomIn size={14} />
          </button>
          <button type="button" className="icon-btn" title="缩小" aria-label="缩小" onClick={() => zoomChart(1.4)}>
            <ZoomOut size={14} />
          </button>
          <button type="button" className="icon-btn" title="重置视图" aria-label="重置视图" onClick={resetZoom}>
            <RotateCcw size={14} />
          </button>
          <button type="button" className="icon-btn" title="导出 CSV" aria-label="导出 CSV" onClick={exportCsv}>
            <Download size={14} />
          </button>
        </div>
      </div>

      {/* Dedicated Frosted-Glass Toolbar Row */}
      <div className="chart-toolbar">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <div className="mini-seg" role="group" aria-label="时间周期">
            {[
              { id: 'intraday', label: '分时' },
              { id: '1m', label: '1M' },
              { id: '3m', label: '3M' },
              { id: '1y', label: '1Y' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                className={settings.period === p.id ? 'active' : ''}
                onClick={() => onPeriodChange(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>

          {!isIntraday && (
            <div className="mini-seg" role="group" aria-label="图表形态">
              <button
                type="button"
                className={settings.type === 'candle' ? 'active' : ''}
                onClick={() => onChange({ type: 'candle' })}
                title="K线蜡烛图"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
              >
                <CandlestickChart size={12} /> K线
              </button>
              <button
                type="button"
                className={settings.type === 'area' ? 'active' : ''}
                onClick={() => onChange({ type: 'area' })}
                title="面积图"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
              >
                <LineChart size={12} /> 面积
              </button>
            </div>
          )}

          {!isIntraday && (
            <div className="mini-seg" role="group" aria-label="副图指标">
              {(['macd', 'rsi', 'none'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  className={settings.subPane === s ? 'active' : ''}
                  onClick={() => onChange({ subPane: s })}
                >
                  {s === 'none' ? '关副图' : s.toUpperCase()}
                </button>
              ))}
            </div>
          )}
        </div>

        {!isIntraday && (
          <div className="indicator-chips">
            <button
              type="button"
              className={`ind-chip ${settings.ma5 ? 'active' : ''}`}
              onClick={() => onChange({ ma5: !settings.ma5 })}
            >
              <i style={{ background: '#fbbf24' }} /> MA5
            </button>
            <button
              type="button"
              className={`ind-chip ${settings.ma10 ? 'active' : ''}`}
              onClick={() => onChange({ ma10: !settings.ma10 })}
            >
              <i style={{ background: '#c084fc' }} /> MA10
            </button>
            <button
              type="button"
              className={`ind-chip ${settings.ma20 ? 'active' : ''}`}
              onClick={() => onChange({ ma20: !settings.ma20 })}
            >
              <i style={{ background: '#38bdf8' }} /> MA20
            </button>
            <button
              type="button"
              className={`ind-chip ${settings.boll ? 'active' : ''}`}
              onClick={() => onChange({ boll: !settings.boll })}
            >
              <i style={{ background: '#0ea5e9' }} /> 布林 BOLL
            </button>
            <button
              type="button"
              className={`ind-chip ${showAnomalies ? 'active' : ''}`}
              onClick={() => onChange({ anomalies: !showAnomalies })}
              title="自动标记异常放量（≥1.8倍均量）与涨跌停"
            >
              <Zap size={11} style={{ color: '#fbbf24' }} /> 异动标记
            </button>
          </div>
        )}
      </div>

      {/* Live OHLCV / Intraday HUD */}
      {isIntraday && activeIntra && intraday ? (
        <div className="chart-hud mono">
          <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{activeIntra.time}</span>
          <span>
            现价{' '}
            <b className={activeIntra.price >= intraday.pre_close ? 'up-text' : 'down-text'}>
              {money(activeIntra.price)}
            </b>
          </span>
          <span>
            涨跌{' '}
            <b className={activeIntra.price >= intraday.pre_close ? 'up-text' : 'down-text'}>
              {signed(((activeIntra.price - intraday.pre_close) / Math.max(0.01, intraday.pre_close)) * 100)}%
            </b>
          </span>
          <span style={{ color: '#fbbf24' }}>均价 <b>{money(activeIntra.avg)}</b></span>
          <span>昨收 <b>{money(intraday.pre_close)}</b></span>
          <span>分钟量 <b>{formatVolume(activeIntra.volume)}</b></span>
        </div>
      ) : activeBar ? (
        <div className="chart-hud mono">
          <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{activeBar.date}</span>
          <span>开 <b>{money(activeBar.open)}</b></span>
          <span>高 <b className="up-text">{money(activeBar.high)}</b></span>
          <span>低 <b className="down-text">{money(activeBar.low)}</b></span>
          <span>
            收 <b className={activeBar.close >= activeBar.open ? 'up-text' : 'down-text'}>{money(activeBar.close)}</b>
          </span>
          <span>量 <b>{formatVolume(activeBar.volume)}</b></span>
          {settings.ma5 && activeBar.ma5 != null && (
            <span style={{ color: '#fbbf24' }}>MA5 <b>{money(activeBar.ma5)}</b></span>
          )}
          {settings.ma20 && activeBar.ma20 != null && (
            <span style={{ color: '#38bdf8' }}>MA20 <b>{money(activeBar.ma20)}</b></span>
          )}
          {settings.boll && activeBar.boll_upper != null && activeBar.boll_lower != null && (
            <span style={{ color: '#0ea5e9' }}>
              BOLL <b>{money(activeBar.boll_upper)} / {money(activeBar.boll_lower)}</b>
            </span>
          )}
          {showAnomalies && activeBar.vol_surge && (
            <span style={{ color: '#fbbf24', fontWeight: 600 }}>
              ⚡ 异常放量 {activeBar.vol_ratio ? `(${activeBar.vol_ratio.toFixed(1)}x)` : ''}
            </span>
          )}
          {showAnomalies && activeBar.limit_flag === 'UP' && (
            <span className="up-text" style={{ fontWeight: 700 }}>🔥 涨停</span>
          )}
          {showAnomalies && activeBar.limit_flag === 'DOWN' && (
            <span className="down-text" style={{ fontWeight: 700 }}>❄️ 跌停</span>
          )}
        </div>
      ) : null}

      {/* TradingView Main Container */}
      <div
        className="chart-canvas-wrap"
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          opacity: loading ? 0.55 : 1,
          transition: 'opacity 0.2s ease',
        }}
      >
        <div
          ref={tvContainerRef}
          style={{
            width: '100%',
            minHeight: isIntraday ? 470 : settings.subPane === 'none' ? 448 : 316,
          }}
        />

        {/* Apache ECharts Indicator Sub-Pane */}
        {!isIntraday && settings.subPane !== 'none' && (
          <div
            style={{
              marginTop: 10,
              padding: '6px 4px 2px',
              borderRadius: 12,
              background: 'var(--bg-glass-subtle)',
              border: '1px solid var(--border-glass)',
              position: 'relative',
            }}
          >
            <span
              className="mono"
              style={{
                position: 'absolute',
                top: 7,
                left: 12,
                fontSize: 10.5,
                fontWeight: 600,
                color: 'var(--text-muted)',
                zIndex: 2,
                pointerEvents: 'none',
              }}
            >
              {settings.subPane === 'macd' ? 'MACD (12, 26, 9)' : 'RSI (14)'}
            </span>
            <div ref={subContainerRef} style={{ width: '100%', height: 120 }} />
          </div>
        )}
      </div>

      <div
        className="chart-footer mono"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '8px 14px',
          marginTop: 12,
          paddingTop: 10,
          borderTop: '1px solid var(--border-glass)',
          fontSize: 11.5,
          color: 'var(--text-muted)',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Activity size={13} style={{ color: 'var(--accent)' }} />
          {isIntraday
            ? `TradingView 分时视图（${intraday?.points.length ?? 0} 个分钟采样点）`
            : `TradingView K 线（共 ${bars.length} 个交易日，支持滚轮缩放与拖拽平移）`}
        </span>
        {!isIntraday && showAnomalies && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="tag-chip" style={{ color: anomalyCounts.surge > 0 ? '#fbbf24' : undefined }}>
              放量 {anomalyCounts.surge}
            </span>
            <span className="tag-chip" style={{ color: anomalyCounts.up > 0 ? 'var(--up)' : undefined }}>
              涨停 {anomalyCounts.up}
            </span>
            <span className="tag-chip" style={{ color: anomalyCounts.down > 0 ? 'var(--down)' : undefined }}>
              跌停 {anomalyCounts.down}
            </span>
          </span>
        )}
      </div>
    </article>
  );
}
