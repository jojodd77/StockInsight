import { useState } from 'react';
import { ChevronRight, Download, Newspaper } from 'lucide-react';
import { download, stamp, type News } from '../api';
import { Modal } from './Modal';

export function NewsFeed({ code, news }: { code: string; news: News[] }) {
  const [filter, setFilter] = useState<'全部' | '正面' | '中性' | '负面'>('全部');
  const [selected, setSelected] = useState<News | null>(null);
  const [showRaw, setShowRaw] = useState(false);

  const items = news.filter((n) => {
    if (filter === '全部') return true;
    if (filter === '正面') return n.sentiment > 0;
    if (filter === '负面') return n.sentiment < 0;
    return n.sentiment === 0;
  });

  return (
    <article className="glass-card card-pad">
      <div className="card-header">
        <div className="card-title-group">
          <h2>
            <Newspaper size={18} style={{ color: 'var(--accent)' }} />
            市场情报与文本清洗
          </h2>
          <p>点击任意卡片查看原始文本与清洗后文本对照 · 共 {items.length} 条模拟摘要</p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div className="mini-seg">
            {(['全部', '正面', '中性', '负面'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                className={filter === tab ? 'active' : ''}
                onClick={() => setFilter(tab)}
              >
                {tab}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="导出情报"
            onClick={() => download(`${code}-news.json`, items)}
          >
            <Download size={16} />
          </button>
        </div>
      </div>

      <div className="news-grid">
        {items.map((n) => {
          const mood = n.sentiment > 0 ? 'pos' : n.sentiment < 0 ? 'neg' : 'neu';
          const moodLabel = n.sentiment > 0 ? '正面' : n.sentiment < 0 ? '负面' : '中性';
          return (
            <button
              key={n.id}
              type="button"
              className="news-card-item"
              onClick={() => {
                setSelected(n);
                setShowRaw(false);
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  {n.type} · {stamp(n.published_at)}
                </span>
                <span className={`sentiment-pill ${mood}`}>{moodLabel}</span>
              </div>
              <strong style={{ fontSize: 15, fontWeight: 600, lineHeight: 1.4 }}>{n.title}</strong>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>{n.summary}</p>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  width: '100%',
                  marginTop: 'auto',
                  paddingTop: 6,
                  fontSize: 11.5,
                  color: 'var(--text-muted)',
                }}
              >
                <span>{n.source}</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: 'var(--accent)' }}>
                  查看清洗对照 <ChevronRight size={13} />
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {selected && (
        <Modal title={selected.title} onClose={() => setSelected(null)}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {selected.type} · {stamp(selected.published_at)}
            </span>
            <div className="mini-seg">
              <button type="button" className={!showRaw ? 'active' : ''} onClick={() => setShowRaw(false)}>
                清洗结果
              </button>
              <button type="button" className={showRaw ? 'active' : ''} onClick={() => setShowRaw(true)}>
                原始文本
              </button>
            </div>
          </div>
          <pre
            style={{
              margin: 0,
              padding: 16,
              borderRadius: 14,
              background: 'var(--bg-glass-subtle)',
              border: '1px solid var(--border-glass)',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              fontSize: 13,
              lineHeight: 1.65,
              fontFamily: showRaw ? 'JetBrains Mono, monospace' : 'inherit',
            }}
          >
            {showRaw ? selected.raw : selected.cleaned}
          </pre>
        </Modal>
      )}
    </article>
  );
}
