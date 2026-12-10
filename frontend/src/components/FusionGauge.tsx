import { AlertTriangle, Sparkles, TrendingDown, TrendingUp, Minus } from 'lucide-react';
import { signed, type Analysis } from '../api';

const SHORT_KEY: Record<string, string> = {
  trend: '趋',
  macd: '能',
  rsi: '强',
  volume: '量',
};

export function FusionGauge({
  analysis,
  compact = false,
  onInspect,
}: {
  analysis: Analysis;
  compact?: boolean;
  onInspect?: () => void;
}) {
  // Score ranges from -1 to +1 -> map to 0..1
  const clamped = Math.max(-1, Math.min(1, analysis.score));
  const ratio = (clamped + 1) / 2;
  const angleDeg = -180 + ratio * 180;
  const angleRad = (angleDeg * Math.PI) / 180;
  const cx = 120;
  const cy = 112;
  const r = 84;
  const dotX = cx + r * Math.cos(angleRad);
  const dotY = cy + r * Math.sin(angleRad);

  const tone =
    analysis.verdict === '偏多' ? 'bull' : analysis.verdict === '偏空' ? 'bear' : 'flat';

  return (
    <article className="glass-card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="card-header" style={{ marginBottom: 0 }}>
        <div className="card-title-group">
          <h2>
            <Sparkles size={17} style={{ color: 'var(--accent)' }} />
            多因子规则研判
          </h2>
          <p>{analysis.rule_version} / 可复现规则实算</p>
        </div>
        {onInspect && (
          <button type="button" className="glass-btn" style={{ padding: '6px 11px', fontSize: 12 }} onClick={onInspect}>
            深度拆解
          </button>
        )}
      </div>

      <div className="gauge-wrap">
        <svg viewBox="0 0 240 132" width="228" height="126" aria-label={`规则综合评分 ${signed(analysis.score)}`}>
          <defs>
            <linearGradient id="fusionArcGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="var(--down)" />
              <stop offset="50%" stopColor="var(--accent)" />
              <stop offset="100%" stopColor="var(--up)" />
            </linearGradient>
          </defs>
          {/* Background Track */}
          <path
            d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
            fill="none"
            stroke="var(--border-glass-strong)"
            strokeWidth="12"
            strokeLinecap="round"
          />
          {/* Gradient Arc */}
          <path
            d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
            fill="none"
            stroke="url(#fusionArcGrad)"
            strokeWidth="12"
            strokeLinecap="round"
            opacity="0.88"
          />
          {/* Active Glow Dot */}
          <circle cx={dotX} cy={dotY} r="9" fill="var(--accent)" opacity="0.28" />
          <circle cx={dotX} cy={dotY} r="5.5" fill="#ffffff" stroke="var(--accent)" strokeWidth="2.5" />

          {/* Center Readout */}
          <text
            x={cx}
            y={cy - 18}
            textAnchor="middle"
            fill="var(--text-primary)"
            style={{ fontSize: 28, fontWeight: 700, fontFamily: 'JetBrains Mono, monospace' }}
          >
            {signed(analysis.score)}
          </text>
          <text
            x={cx}
            y={cy + 2}
            textAnchor="middle"
            fill="var(--text-muted)"
            style={{ fontSize: 11 }}
          >
            综合评分 (-1 ~ +1)
          </text>
        </svg>

        <div className={`verdict-chip ${tone}`}>
          {tone === 'bull' ? (
            <TrendingUp size={14} />
          ) : tone === 'bear' ? (
            <TrendingDown size={14} />
          ) : (
            <Minus size={14} />
          )}
          研判结论：{analysis.verdict}
        </div>

        <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)', textAlign: 'center', lineHeight: 1.55 }}>
          {analysis.summary}
        </p>
      </div>

      <div className="factor-list" style={{ marginTop: 0 }}>
        {analysis.factors.map((f) => {
          const pct = Math.max(4, Math.min(100, ((f.value + 1) / 2) * 100));
          const barColor = f.value > 0.05 ? 'var(--up)' : f.value < -0.05 ? 'var(--down)' : 'var(--accent)';
          const tagText = SHORT_KEY[f.key] || (f.key.length <= 2 ? f.key : f.key.slice(0, 2).toUpperCase());
          return (
            <div className="factor-row" key={f.key}>
              <div className="factor-row-head">
                <span>
                  <i className="factor-tag">{tagText}</i>
                  {f.name}
                  <small style={{ color: 'var(--text-muted)', fontWeight: 400 }}>
                    ({Math.round(f.weight * 100)}%)
                  </small>
                </span>
                <strong className="mono" style={{ color: barColor }}>
                  {signed(f.value)}
                </strong>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${pct}%`, background: barColor }} />
              </div>
              {!compact && <p className="factor-desc">{f.reason}（贡献 {signed(f.contribution)}）</p>}
            </div>
          );
        })}
      </div>

      {analysis.risks.length > 0 && (
        <div
          style={{
            marginTop: 'auto',
            padding: '10px 12px',
            borderRadius: 12,
            background: 'var(--bg-glass-subtle)',
            border: '1px solid var(--border-glass)',
            fontSize: 11.5,
            lineHeight: 1.5,
            color: 'var(--text-secondary)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, color: '#fbbf24', marginBottom: 4 }}>
            <AlertTriangle size={12} /> 量化风控提示
          </div>
          {analysis.risks.slice(0, 2).map((r, i) => (
            <div key={i} style={{ marginTop: i > 0 ? 4 : 0 }}>{r}</div>
          ))}
        </div>
      )}
    </article>
  );
}
