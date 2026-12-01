import { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, CandlestickChart, Download, LineChart, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { download, formatVolume, money, type Bar, type Quotes } from '../api';

export type ChartSettings = {
  period: string;
  type: 'candle' | 'area';
  ma5: boolean;
  ma10: boolean;
  ma20: boolean;
  boll: boolean;
  subPane: 'macd' | 'rsi' | 'none';
};

export function KLineChart({
  quotes,
  settings,
  onChange,
  onPeriodChange,
  theme,
  loading,
}: {
  quotes: Quotes;
  settings: ChartSettings;
  onChange: (patch: Partial<ChartSettings>) => void;
  onPeriodChange: (period: string) => void;
  theme: 'dark' | 'light';
  loading?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [width, setWidth] = useState(760);
  const [zoom, setZoom] = useState(100);
  const [offset, setOffset] = useState(0);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const dragRef = useRef<{ active: boolean; startX: number; startOffset: number }>({
    active: false,
    startX: 0,
    startOffset: 0,
  });

  // Reset viewport when stock or period changes
  useEffect(() => {
    setZoom(100);
    setOffset(0);
    setHoverIdx(null);
  }, [quotes.code, quotes.bars.length]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const next = Math.floor(entries[0].contentRect.width);
      if (next > 120) setWidth(next);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const visibleBars = useMemo(() => {
    const total = quotes.bars.length;
    if (total === 0) return [];
    const count = Math.max(10, Math.min(total, Math.round((total * zoom) / 100)));
    const clampedOffset = Math.max(0, Math.min(total - count, offset));
    const end = total - clampedOffset;
    const start = Math.max(0, end - count);
    return quotes.bars.slice(start, end);
  }, [quotes.bars, zoom, offset]);

  const focused: Bar | undefined =
    hoverIdx !== null && visibleBars[hoverIdx] ? visibleBars[hoverIdx] : visibleBars[visibleBars.length - 1];

  const hasSub = settings.subPane !== 'none';
  const canvasHeight = hasSub ? 470 : 365;

  // High-DPI Retina Canvas Renderer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || visibleBars.length === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = canvasHeight * dpr;
    canvas.style.height = `${canvasHeight}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const isDark = theme === 'dark';
    const colors = {
      up: isDark ? '#ff4d5a' : '#e11d48',
      upFill: isDark ? 'rgba(255, 77, 90, 0.88)' : 'rgba(225, 29, 72, 0.88)',
      upVol: isDark ? 'rgba(255, 77, 90, 0.36)' : 'rgba(225, 29, 72, 0.28)',
      down: isDark ? '#2dd4a0' : '#059669',
      downFill: isDark ? 'rgba(45, 212, 160, 0.88)' : 'rgba(5, 150, 105, 0.88)',
      downVol: isDark ? 'rgba(45, 212, 160, 0.36)' : 'rgba(5, 150, 105, 0.28)',
      grid: isDark ? 'rgba(255, 255, 255, 0.065)' : 'rgba(15, 23, 42, 0.065)',
      axis: isDark ? 'rgba(210, 222, 248, 0.52)' : 'rgba(15, 23, 42, 0.52)',
      crosshair: isDark ? 'rgba(255, 255, 255, 0.35)' : 'rgba(15, 23, 42, 0.35)',
      accent: isDark ? '#38bdf8' : '#0071e3',
      ma5: isDark ? '#fbbf24' : '#d97706',
      ma10: isDark ? '#38bdf8' : '#0284c7',
      ma20: isDark ? '#c084fc' : '#7c3aed',
      bollLine: isDark ? 'rgba(129, 140, 248, 0.65)' : 'rgba(99, 102, 241, 0.55)',
      bollFill: isDark ? 'rgba(129, 140, 248, 0.09)' : 'rgba(99, 102, 241, 0.07)',
      badgeBg: isDark ? '#1e293b' : '#0f172a',
      badgeText: '#f8fafc',
    };

    ctx.clearRect(0, 0, width, canvasHeight);

    const padLeft = 14;
    const padRight = 68;
    const plotW = Math.max(60, width - padLeft - padRight);
    const priceTop = 18;
    const priceH = hasSub ? 236 : 254;
    const volTop = priceTop + priceH + 14;
    const volH = 56;
    const subTop = volTop + volH + 18;
    const subH = 88;
    const dateY = canvasHeight - 10;

    const n = visibleBars.length;
    const step = plotW / Math.max(1, n);
    const xAt = (i: number) => padLeft + step * (i + 0.5);

    // Price bounds
    const priceVals: number[] = [];
    for (const b of visibleBars) {
      priceVals.push(b.high, b.low);
      if (settings.boll) {
        if (b.boll_upper != null) priceVals.push(b.boll_upper);
        if (b.boll_lower != null) priceVals.push(b.boll_lower);
      }
      if (settings.ma5 && b.ma5 != null) priceVals.push(b.ma5);
      if (settings.ma10 && b.ma10 != null) priceVals.push(b.ma10);
      if (settings.ma20 && b.ma20 != null) priceVals.push(b.ma20);
    }
    const rawMin = Math.min(...priceVals);
    const rawMax = Math.max(...priceVals);
    const padRange = Math.max((rawMax - rawMin) * 0.08, rawMax * 0.004, 0.05);
    const minP = rawMin - padRange;
    const maxP = rawMax + padRange;
    const yPrice = (v: number) => priceTop + ((maxP - v) / (maxP - minP)) * priceH;

    // Gridlines (Price pane)
    ctx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= 4; i++) {
      const y = priceTop + (priceH * i) / 4;
      const val = maxP - ((maxP - minP) * i) / 4;
      ctx.strokeStyle = colors.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, Math.round(y) + 0.5);
      ctx.lineTo(padLeft + plotW, Math.round(y) + 0.5);
      ctx.stroke();

      ctx.fillStyle = colors.axis;
      ctx.fillText(val.toFixed(2), padLeft + plotW + 8, y);
    }

    // Bollinger Bands Shaded Channel
    if (settings.boll) {
      const upperPts: [number, number][] = [];
      const lowerPts: [number, number][] = [];
      visibleBars.forEach((b, i) => {
        if (b.boll_upper != null && b.boll_lower != null) {
          upperPts.push([xAt(i), yPrice(b.boll_upper)]);
          lowerPts.push([xAt(i), yPrice(b.boll_lower)]);
        }
      });
      if (upperPts.length > 1) {
        ctx.beginPath();
        upperPts.forEach(([x, y], idx) => (idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
        for (let i = lowerPts.length - 1; i >= 0; i--) {
          ctx.lineTo(lowerPts[i][0], lowerPts[i][1]);
        }
        ctx.closePath();
        ctx.fillStyle = colors.bollFill;
        ctx.fill();

        ctx.strokeStyle = colors.bollLine;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        upperPts.forEach(([x, y], idx) => (idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
        ctx.stroke();
        ctx.beginPath();
        lowerPts.forEach(([x, y], idx) => (idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Main Series: Candlestick or Area Curve
    if (settings.type === 'candle') {
      const candleW = Math.max(2.5, Math.min(14, step * 0.68));
      visibleBars.forEach((b, i) => {
        const cx = xAt(i);
        const isUp = b.close >= b.open;
        const color = isUp ? colors.up : colors.down;
        const yH = yPrice(b.high);
        const yL = yPrice(b.low);
        const yO = yPrice(b.open);
        const yC = yPrice(b.close);

        // Wick
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(cx, yH);
        ctx.lineTo(cx, yL);
        ctx.stroke();

        // Body
        const bodyTop = Math.min(yO, yC);
        const bodyH = Math.max(1.5, Math.abs(yO - yC));
        ctx.fillStyle = isUp ? colors.upFill : colors.downFill;
        ctx.fillRect(cx - candleW / 2, bodyTop, candleW, bodyH);
      });
    } else {
      const grad = ctx.createLinearGradient(0, priceTop, 0, priceTop + priceH);
      grad.addColorStop(0, isDark ? 'rgba(56, 189, 248, 0.34)' : 'rgba(0, 113, 227, 0.24)');
      grad.addColorStop(1, 'rgba(56, 189, 248, 0.0)');

      ctx.beginPath();
      visibleBars.forEach((b, i) => {
        const x = xAt(i);
        const y = yPrice(b.close);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.lineTo(xAt(n - 1), priceTop + priceH);
      ctx.lineTo(xAt(0), priceTop + priceH);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.beginPath();
      visibleBars.forEach((b, i) => {
        const x = xAt(i);
        const y = yPrice(b.close);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 2.2;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }

    // Moving Averages
    const drawMA = (key: 'ma5' | 'ma10' | 'ma20', stroke: string) => {
      ctx.beginPath();
      let started = false;
      visibleBars.forEach((b, i) => {
        const val = b[key];
        if (val == null) {
          started = false;
          return;
        }
        const x = xAt(i);
        const y = yPrice(val);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      });
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.45;
      ctx.stroke();
    };

    if (settings.ma5) drawMA('ma5', colors.ma5);
    if (settings.ma10) drawMA('ma10', colors.ma10);
    if (settings.ma20) drawMA('ma20', colors.ma20);

    // Latest Close Reference Line
    const lastBar = visibleBars[n - 1];
    const lastY = yPrice(lastBar.close);
    ctx.strokeStyle = lastBar.close >= lastBar.open ? colors.up : colors.down;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(padLeft, lastY);
    ctx.lineTo(padLeft + plotW, lastY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Latest price pill on Y-axis
    const pillY = Math.max(priceTop + 9, Math.min(priceTop + priceH - 9, lastY));
    ctx.fillStyle = lastBar.close >= lastBar.open ? colors.up : colors.down;
    ctx.beginPath();
    ctx.roundRect(padLeft + plotW + 4, pillY - 9, 60, 18, 5);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 10.5px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(lastBar.close.toFixed(2), padLeft + plotW + 8, pillY);

    // Volume Separator & Histogram
    ctx.strokeStyle = colors.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padLeft, volTop - 6);
    ctx.lineTo(padLeft + plotW, volTop - 6);
    ctx.stroke();

    ctx.fillStyle = colors.axis;
    ctx.font = '600 10px "Inter", sans-serif';
    ctx.fillText('VOL', padLeft + plotW + 8, volTop + 6);

    const maxVol = Math.max(...visibleBars.map((b) => b.volume), 1);
    const barW = Math.max(2, Math.min(12, step * 0.65));
    visibleBars.forEach((b, i) => {
      const h = (b.volume / maxVol) * volH;
      const cx = xAt(i);
      ctx.fillStyle = b.close >= b.open ? colors.upVol : colors.downVol;
      ctx.fillRect(cx - barW / 2, volTop + volH - h, barW, h);
    });

    // Sub-indicator Pane (MACD / RSI)
    if (hasSub) {
      ctx.strokeStyle = colors.grid;
      ctx.beginPath();
      ctx.moveTo(padLeft, subTop - 8);
      ctx.lineTo(padLeft + plotW, subTop - 8);
      ctx.stroke();

      if (settings.subPane === 'macd') {
        const vals: number[] = [0];
        visibleBars.forEach((b) => {
          if (b.macd_dif != null) vals.push(b.macd_dif);
          if (b.macd_dea != null) vals.push(b.macd_dea);
          if (b.macd_hist != null) vals.push(b.macd_hist);
        });
        const absMax = Math.max(...vals.map((v) => Math.abs(v)), 0.01) * 1.15;
        const yMacd = (v: number) => subTop + ((absMax - v) / (2 * absMax)) * subH;
        const zeroY = yMacd(0);

        ctx.strokeStyle = colors.grid;
        ctx.beginPath();
        ctx.moveTo(padLeft, zeroY);
        ctx.lineTo(padLeft + plotW, zeroY);
        ctx.stroke();

        // MACD Histogram
        visibleBars.forEach((b, i) => {
          if (b.macd_hist == null) return;
          const yVal = yMacd(b.macd_hist);
          ctx.fillStyle = b.macd_hist >= 0 ? colors.upVol : colors.downVol;
          ctx.fillRect(xAt(i) - barW / 2, Math.min(zeroY, yVal), barW, Math.max(1, Math.abs(yVal - zeroY)));
        });

        // DIF & DEA Lines
        const drawSubLine = (key: 'macd_dif' | 'macd_dea', stroke: string) => {
          ctx.beginPath();
          let started = false;
          visibleBars.forEach((b, i) => {
            const v = b[key];
            if (v == null) return;
            const x = xAt(i);
            const y = yMacd(v);
            if (!started) {
              ctx.moveTo(x, y);
              started = true;
            } else ctx.lineTo(x, y);
          });
          ctx.strokeStyle = stroke;
          ctx.lineWidth = 1.4;
          ctx.stroke();
        };
        drawSubLine('macd_dif', colors.ma10);
        drawSubLine('macd_dea', colors.ma5);

        ctx.fillStyle = colors.axis;
        ctx.font = '600 10px "Inter", sans-serif';
        ctx.fillText('MACD', padLeft + plotW + 8, subTop + 8);
      } else if (settings.subPane === 'rsi') {
        const yRsi = (v: number) => subTop + ((100 - v) / 100) * subH;
        // 30-70 reference band
        ctx.fillStyle = isDark ? 'rgba(56, 189, 248, 0.06)' : 'rgba(0, 113, 227, 0.06)';
        ctx.fillRect(padLeft, yRsi(70), plotW, yRsi(30) - yRsi(70));

        [70, 50, 30].forEach((lvl) => {
          const y = yRsi(lvl);
          ctx.strokeStyle = colors.grid;
          ctx.setLineDash(lvl === 50 ? [2, 4] : []);
          ctx.beginPath();
          ctx.moveTo(padLeft, y);
          ctx.lineTo(padLeft + plotW, y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = colors.axis;
          ctx.font = '500 10px "JetBrains Mono", monospace';
          ctx.fillText(String(lvl), padLeft + plotW + 8, y);
        });

        ctx.beginPath();
        let started = false;
        visibleBars.forEach((b, i) => {
          if (b.rsi == null) return;
          const x = xAt(i);
          const y = yRsi(b.rsi);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = colors.ma20;
        ctx.lineWidth = 1.75;
        ctx.stroke();
      }
    }

    // X-axis Date Labels
    ctx.fillStyle = colors.axis;
    ctx.font = '500 10.5px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    const ticks = Math.min(6, n);
    for (let t = 0; t < ticks; t++) {
      const idx = Math.round(((n - 1) * t) / Math.max(1, ticks - 1));
      ctx.fillText(visibleBars[idx].date.slice(5), xAt(idx), dateY);
    }

    // Interactive Crosshair
    if (hoverIdx !== null && visibleBars[hoverIdx]) {
      const hb = visibleBars[hoverIdx];
      const hx = xAt(hoverIdx);
      const hy = yPrice(hb.close);

      ctx.strokeStyle = colors.crosshair;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(hx, priceTop);
      ctx.lineTo(hx, dateY - 10);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(padLeft, hy);
      ctx.lineTo(padLeft + plotW, hy);
      ctx.stroke();
      ctx.setLineDash([]);

      // Glowing focus dot
      ctx.fillStyle = colors.accent;
      ctx.beginPath();
      ctx.arc(hx, hy, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Date badge at bottom
      ctx.fillStyle = colors.badgeBg;
      const bw = 78;
      const bx = Math.max(padLeft, Math.min(padLeft + plotW - bw, hx - bw / 2));
      ctx.beginPath();
      ctx.roundRect(bx, dateY - 10, bw, 18, 5);
      ctx.fill();
      ctx.fillStyle = colors.badgeText;
      ctx.textAlign = 'center';
      ctx.fillText(hb.date, bx + bw / 2, dateY - 1);
    }
  }, [visibleBars, width, canvasHeight, settings, theme, hoverIdx, hasSub]);

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const padLeft = 14;
    const padRight = 68;
    const plotW = Math.max(60, width - padLeft - padRight);

    if (dragRef.current.active && visibleBars.length > 0) {
      const dx = e.clientX - dragRef.current.startX;
      const barsPerPx = visibleBars.length / plotW;
      const deltaBars = Math.round(dx * barsPerPx);
      const maxOffset = Math.max(0, quotes.bars.length - visibleBars.length);
      setOffset(Math.max(0, Math.min(maxOffset, dragRef.current.startOffset + deltaBars)));
    }

    const ratio = (x - padLeft) / plotW;
    const idx = Math.max(0, Math.min(visibleBars.length - 1, Math.floor(ratio * visibleBars.length)));
    setHoverIdx(idx);
  }

  function handleWheel(e: React.WheelEvent<HTMLCanvasElement>) {
    if (Math.abs(e.deltaY) < 4) return;
    e.preventDefault();
    setZoom((z) => Math.max(18, Math.min(100, z + (e.deltaY > 0 ? 10 : -10))));
  }

  const isUpFocused = focused ? focused.close >= focused.open : true;

  return (
    <article className="glass-card card-pad">
      <div className="card-header">
        <div className="card-title-group">
          <h2>
            <CandlestickChart size={18} style={{ color: 'var(--accent)' }} />
            专业行情图表
          </h2>
          <p>
            日线 {quotes.adjustment} · 滚轮缩放 · 拖拽平移 · 悬停查看精确 OHLCV 与指标
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <div className="mini-seg" role="group" aria-label="图表类型">
            <button
              type="button"
              className={settings.type === 'candle' ? 'active' : ''}
              onClick={() => onChange({ type: 'candle' })}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <CandlestickChart size={13} /> K线
              </span>
            </button>
            <button
              type="button"
              className={settings.type === 'area' ? 'active' : ''}
              onClick={() => onChange({ type: 'area' })}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <LineChart size={13} /> 走势
              </span>
            </button>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="导出行情 JSON"
            title="导出行情 JSON"
            onClick={() => download(`${quotes.code}-quotes.json`, quotes)}
          >
            <Download size={16} />
          </button>
        </div>
      </div>

      <div className="chart-toolbar">
        <div className="mini-seg" role="group" aria-label="周期切换">
          {[
            ['1m', '近 1 月'],
            ['3m', '近 3 月'],
            ['1y', '近 1 年'],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={settings.period === key ? 'active' : ''}
              disabled={loading}
              onClick={() => onPeriodChange(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="indicator-chips">
          {(
            [
              ['ma5', 'MA5', 'var(--ma5)'],
              ['ma10', 'MA10', 'var(--ma10)'],
              ['ma20', 'MA20', 'var(--ma20)'],
              ['boll', 'BOLL', 'var(--accent-2)'],
            ] as const
          ).map(([key, label, color]) => (
            <button
              key={key}
              type="button"
              className={`ind-chip ${settings[key] ? 'active' : ''}`}
              onClick={() => onChange({ [key]: !settings[key] })}
            >
              <i style={{ background: color }} />
              {label}
            </button>
          ))}

          <div className="mini-seg" style={{ marginLeft: 4 }}>
            {(
              [
                ['macd', 'MACD'],
                ['rsi', 'RSI'],
                ['none', '极简'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={settings.subPane === key ? 'active' : ''}
                onClick={() => onChange({ subPane: key })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Live Glass HUD Readout */}
      {focused && (
        <div className="chart-hud mono" aria-live="polite">
          <span className="chart-hud-date">{focused.date}</span>
          <span className="chart-hud-item">
            开 <strong>{money(focused.open)}</strong>
          </span>
          <span className="chart-hud-item">
            高 <strong className="up-text">{money(focused.high)}</strong>
          </span>
          <span className="chart-hud-item">
            低 <strong className="down-text">{money(focused.low)}</strong>
          </span>
          <span className="chart-hud-item">
            收 <strong className={isUpFocused ? 'up-text' : 'down-text'}>{money(focused.close)}</strong>
          </span>
          <span className="chart-hud-item">
            量 <strong>{formatVolume(focused.volume)}</strong>
          </span>
          {settings.ma5 && focused.ma5 != null && (
            <span className="chart-hud-item" style={{ color: 'var(--ma5)' }}>
              MA5 {focused.ma5.toFixed(2)}
            </span>
          )}
          {settings.ma20 && focused.ma20 != null && (
            <span className="chart-hud-item" style={{ color: 'var(--ma20)' }}>
              MA20 {focused.ma20.toFixed(2)}
            </span>
          )}
          {settings.subPane === 'macd' && focused.macd_dif != null && (
            <span className="chart-hud-item" style={{ color: 'var(--accent)' }}>
              DIF {focused.macd_dif.toFixed(2)} / DEA {focused.macd_dea?.toFixed(2)}
            </span>
          )}
          {settings.subPane === 'rsi' && focused.rsi != null && (
            <span className="chart-hud-item" style={{ color: 'var(--ma20)' }}>
              RSI14 {focused.rsi.toFixed(1)}
            </span>
          )}
        </div>
      )}

      <div ref={containerRef} className="canvas-shell">
        <canvas
          ref={canvasRef}
          onPointerMove={handlePointerMove}
          onPointerDown={(e) => {
            dragRef.current = { active: true, startX: e.clientX, startOffset: offset };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerUp={() => {
            dragRef.current.active = false;
          }}
          onPointerLeave={() => {
            dragRef.current.active = false;
            setHoverIdx(null);
          }}
          onWheel={handleWheel}
        />
      </div>

      <div className="chart-footer-bar">
        <div className="chart-zoom-controls">
          <button
            type="button"
            className="icon-btn"
            style={{ width: 30, height: 30 }}
            aria-label="放大"
            disabled={zoom <= 18}
            onClick={() => setZoom((z) => Math.max(18, z - 18))}
          >
            <ZoomIn size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 30, height: 30 }}
            aria-label="缩小"
            disabled={zoom >= 100}
            onClick={() => {
              setZoom((z) => Math.min(100, z + 18));
              setOffset(0);
            }}
          >
            <ZoomOut size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 30, height: 30 }}
            aria-label="重置视图"
            onClick={() => {
              setZoom(100);
              setOffset(0);
              setHoverIdx(null);
            }}
          >
            <RotateCcw size={13} />
          </button>
          <span className="mono" style={{ marginLeft: 4 }}>
            显示 {visibleBars.length} / {quotes.bars.length} 根 K 线
          </span>
        </div>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <Activity size={13} style={{ color: 'var(--accent)' }} />
          后端实时计算 · {quotes.data_version}
        </span>
      </div>
    </article>
  );
}
