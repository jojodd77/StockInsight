import { useEffect, useState, type FormEvent } from 'react';
import {
  BellPlus,
  CheckCircle2,
  Clock,
  Columns2,
  Download,
  ExternalLink,
  Flame,
  Newspaper,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import {
  api,
  download,
  type CatalogStock,
  type IntelFetchStats,
  type IntelItem,
  type IntelSubscription,
} from '../api';
import { Modal } from './Modal';

type ViewMode = 'clean' | 'raw' | 'split';

export function NewsFeed({
  code,
  stockName,
  catalog,
  onNotify,
}: {
  code: string;
  stockName?: string;
  catalog: CatalogStock[];
  onNotify: (msg: string) => void;
}) {
  const [queryInput, setQueryInput] = useState(code);
  const [activeQuery, setActiveQuery] = useState(code);
  const [sourceFilter, setSourceFilter] = useState<'all' | 'eastmoney_news' | 'cninfo_ann' | 'sina_playwright'>('all');
  const [sortBy, setSortBy] = useState<'time' | 'hot'>('time');
  const [viewMode, setViewMode] = useState<ViewMode>('clean');

  const [items, setItems] = useState<IntelItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [lastStats, setLastStats] = useState<IntelFetchStats | null>(null);
  const [selected, setSelected] = useState<IntelItem | null>(null);

  // Subscriptions state
  const [subs, setSubs] = useState<IntelSubscription[]>([]);
  const [subModalOpen, setSubModalOpen] = useState(false);
  const [subQuery, setSubQuery] = useState(code);
  const [subLabel, setSubLabel] = useState(stockName ? `${stockName} (${code})` : code);
  const [subInterval, setSubInterval] = useState(15);
  const [subEastMoney, setSubEastMoney] = useState(true);
  const [subCninfo, setSubCninfo] = useState(true);
  const [subGuba, setSubGuba] = useState(true);
  const [subSaving, setSubSaving] = useState(false);

  // Sync when user switches global stock
  useEffect(() => {
    setQueryInput(code);
    setActiveQuery(code);
    setSubQuery(code);
    setSubLabel(stockName ? `${stockName} (${code})` : code);
    setLastStats(null);
  }, [code, stockName]);

  async function loadIntel(q: string, src = sourceFilter, sort = sortBy) {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        query: q,
        source: src,
        sort,
        limit: '200',
      });
      const res = await api<{ total: number; items: IntelItem[] }>(`/api/intel?${qs.toString()}`);
      setItems(res.data.items);
      setTotal(res.data.total);
    } catch {
      // non-fatal
    } finally {
      setLoading(false);
    }
  }

  async function loadSubscriptions() {
    try {
      const res = await api<IntelSubscription[]>('/api/intel/subscriptions');
      setSubs(res.data);
    } catch {
      // non-fatal
    }
  }

  useEffect(() => {
    void loadSubscriptions();
  }, []);

  useEffect(() => {
    void loadIntel(activeQuery, sourceFilter, sortBy);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeQuery, sourceFilter, sortBy]);

  async function handleFetch(targetQuery?: string, sources?: string[]) {
    const q = (targetQuery ?? queryInput).trim();
    if (!q) return;
    setFetching(true);
    try {
      const res = await api<IntelFetchStats>('/api/intel/fetch', {
        method: 'POST',
        body: JSON.stringify({
          query: q,
          sources: sources ?? ['eastmoney_news', 'cninfo_ann', 'sina_playwright'],
          limit: 15,
        }),
      });
      setLastStats(res.data);
      setActiveQuery(res.data.query);
      setQueryInput(res.data.query);
      await Promise.all([loadIntel(res.data.query, sourceFilter, sortBy), loadSubscriptions()]);
      onNotify(
        `抓取完成：抓回 ${res.data.fetched} 条，新入库 ${res.data.inserted} 条，去重拦截 ${res.data.skipped} 条`,
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '抓取失败，请检查网络连接');
    } finally {
      setFetching(false);
    }
  }

  async function handleCreateSub(e: FormEvent) {
    e.preventDefault();
    const q = subQuery.trim();
    if (!q) return;
    const sources: string[] = [];
    if (subEastMoney) sources.push('eastmoney_news');
    if (subCninfo) sources.push('cninfo_ann');
    if (subGuba) sources.push('sina_playwright');
    if (sources.length === 0) sources.push('eastmoney_news');

    setSubSaving(true);
    try {
      const res = await api<{
        subscription: IntelSubscription;
        fetch_stats: IntelFetchStats | null;
        subscriptions: IntelSubscription[];
      }>('/api/intel/subscriptions', {
        method: 'POST',
        body: JSON.stringify({
          query: q,
          label: subLabel.trim() || q,
          sources,
          interval_minutes: subInterval,
          enabled: true,
          fetch_now: true,
        }),
      });
      setSubs(res.data.subscriptions);
      if (res.data.fetch_stats) setLastStats(res.data.fetch_stats);
      setActiveQuery(res.data.subscription.query);
      setQueryInput(res.data.subscription.query);
      setSubModalOpen(false);
      await loadIntel(res.data.subscription.query, sourceFilter, sortBy);
      onNotify(`已添加订阅「${res.data.subscription.label}」，每 ${subInterval} 分钟自动抓取`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '添加订阅失败');
    } finally {
      setSubSaving(false);
    }
  }

  async function handleDeleteSub(id: number, label: string) {
    try {
      const res = await api<IntelSubscription[]>(`/api/intel/subscriptions/${id}`, { method: 'DELETE' });
      setSubs(res.data);
      onNotify(`已取消订阅「${label}」`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除订阅失败');
    }
  }

  const sourceBadge = (src: string) =>
    src === 'cninfo_ann'
      ? '巨潮官方公告'
      : src === 'sina_playwright'
        ? '新浪财经 (Playwright)'
        : src === 'eastmoney_news'
          ? '东方财富资讯'
          : src;

  return (
    <div className="bento-stack">
      {/* Top Control & Subscription Bar */}
      <article className="glass-card card-pad">
        <div className="card-header" style={{ marginBottom: 14 }}>
          <div className="card-title-group">
            <h2>
              <Newspaper size={18} style={{ color: 'var(--accent)' }} />
              真实 A 股场外情报中心（多源抓取 / 清洗去重 / 定时订阅）
            </h2>
            <p>
              已接入东方财富财经资讯与巨潮资讯网官方公告，自动剥离 HTML 与模板噪点并按 SHA-256 幂等入库
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="glass-btn primary"
              onClick={() => {
                setSubQuery(queryInput || code);
                const match = catalog.find((s) => s.code === (queryInput || code));
                setSubLabel(match ? `${match.name} (${match.code})` : queryInput || code);
                setSubModalOpen(true);
              }}
            >
              <BellPlus size={15} /> 添加订阅
            </button>
            <button
              type="button"
              className="icon-btn"
              title="导出当前情报 JSON"
              aria-label="导出当前情报 JSON"
              onClick={() => download(`${activeQuery || 'all'}-real-intel.json`, items)}
            >
              <Download size={16} />
            </button>
          </div>
        </div>

        {/* Fetch Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleFetch();
          }}
          style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 14 }}
        >
          <div className="spotlight-form" style={{ flex: '1 1 280px', padding: '5px 8px 5px 12px' }}>
            <Search size={16} className="spotlight-icon" />
            <input
              className="spotlight-input"
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder="输入 6 位股票代码或关键词（如 600519、300750、宁德时代、白酒）"
              aria-label="输入股票代码或关键词抓取场外信息"
            />
          </div>
          <button type="submit" className="glass-btn primary" disabled={fetching}>
            <RefreshCw size={15} className={fetching ? 'spin' : ''} />
            {fetching ? '正在抓取清洗…' : '立即抓取'}
          </button>
          <button
            type="button"
            className="glass-btn"
            onClick={() => {
              setQueryInput('');
              setActiveQuery('');
            }}
          >
            查看全部入库 ({total})
          </button>
        </form>

        {/* Active Subscriptions Strip */}
        {subs.length > 0 && (
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8 }}>
              已订阅标的（后台自动定时轮询）
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {subs.map((s) => {
                const isCurrent = activeQuery === s.query;
                return (
                  <div
                    key={s.id}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '7px 11px',
                      borderRadius: 12,
                      background: isCurrent ? 'rgba(56, 189, 248, 0.14)' : 'var(--bg-glass-subtle)',
                      border: `1px solid ${isCurrent ? 'var(--accent)' : 'var(--border-glass)'}`,
                      fontSize: 12,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setQueryInput(s.query);
                        setActiveQuery(s.query);
                      }}
                      style={{ border: 'none', background: 'transparent', padding: 0, textAlign: 'left' }}
                    >
                      <strong style={{ marginRight: 6 }}>{s.label}</strong>
                      <span className="mono" style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                        每 {s.interval_minutes}m · {s.item_count} 条
                        {s.last_fetched_at ? ` · 更新 ${s.last_fetched_at.slice(11, 16)}` : ''}
                      </span>
                    </button>
                    <button
                      type="button"
                      title="立即刷新该订阅"
                      aria-label={`刷新订阅 ${s.label}`}
                      onClick={() => void handleFetch(s.query, s.sources)}
                      style={{ border: 'none', background: 'transparent', color: 'var(--accent)', padding: 2 }}
                    >
                      <RefreshCw size={12} />
                    </button>
                    <button
                      type="button"
                      title="取消订阅"
                      aria-label={`取消订阅 ${s.label}`}
                      onClick={() => void handleDeleteSub(s.id, s.label)}
                      style={{ border: 'none', background: 'transparent', color: 'var(--text-muted)', padding: 2 }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Deduplication Stats Banner (CP2 / CP3 Proof) */}
        {lastStats && (!activeQuery || lastStats.query === activeQuery) && (
          <div
            className="mono"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '10px 14px',
              borderRadius: 13,
              background: 'rgba(45, 212, 160, 0.1)',
              border: '1px solid rgba(45, 212, 160, 0.3)',
              fontSize: 12.5,
              marginBottom: 14,
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <CheckCircle2 size={15} className="down-text" />
              <span>
                标的 <strong>{lastStats.query}</strong>：本次抓回 <strong>{lastStats.fetched}</strong> 条 · 新入库{' '}
                <strong className="up-text">{lastStats.inserted}</strong> 条 · SHA-256 去重拦截{' '}
                <strong className="down-text">{lastStats.skipped}</strong> 条 · 库内累计 <strong>{lastStats.total}</strong> 条
              </span>
            </span>
            <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>更新于 {lastStats.fetched_at.slice(11, 19)}</span>
          </div>
        )}

        {/* Filter, Sort & Raw/Clean Comparison Switch */}
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <div className="mini-seg" role="group" aria-label="来源过滤">
              {(
                [
                  ['all', '全部来源'],
                  ['eastmoney_news', '东方财富新闻'],
                  ['cninfo_ann', '巨潮官方公告'],
                  ['sina_playwright', '新浪动态 (Playwright)'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  className={sourceFilter === val ? 'active' : ''}
                  onClick={() => setSourceFilter(val)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="mini-seg" role="group" aria-label="排序方式">
              <button type="button" className={sortBy === 'time' ? 'active' : ''} onClick={() => setSortBy('time')}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Clock size={12} /> 按时间
                </span>
              </button>
              <button type="button" className={sortBy === 'hot' ? 'active' : ''} onClick={() => setSortBy('hot')}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Flame size={12} /> 按热度
                </span>
              </button>
            </div>
          </div>

          <div className="mini-seg" role="group" aria-label="清洗前后对比切换">
            <button type="button" className={viewMode === 'clean' ? 'active' : ''} onClick={() => setViewMode('clean')}>
              清洗后正文
            </button>
            <button type="button" className={viewMode === 'raw' ? 'active' : ''} onClick={() => setViewMode('raw')}>
              原始未清洗
            </button>
            <button type="button" className={viewMode === 'split' ? 'active' : ''} onClick={() => setViewMode('split')}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Columns2 size={12} /> 双栏对比
              </span>
            </button>
          </div>
        </div>
      </article>

      {/* Intel Cards List */}
      <article className="glass-card card-pad">
        <div className="card-header" style={{ marginBottom: 14 }}>
          <div className="card-title-group">
            <h2>
              已入库场外情报 ({total} 条)
            </h2>
            <p>
              当前视图：
              {viewMode === 'clean'
                ? '展示去噪清洗后的纯净正文'
                : viewMode === 'raw'
                  ? '展示原始抓取的 HTML / 模板噪点文本'
                  : '左右双栏实时对比「原始未清洗」与「清洗后正文」'}
            </p>
          </div>
        </div>

        {loading && items.length === 0 ? (
          <div className="skeleton-shimmer" style={{ height: 200 }} />
        ) : items.length === 0 ? (
          <div style={{ padding: '42px 16px', textAlign: 'center' }}>
            <p style={{ margin: '0 0 14px', color: 'var(--text-secondary)', fontSize: 14 }}>
              本地数据库中暂无 <strong>{activeQuery || '该标的'}</strong> 的真实场外情报。点击下方按钮即可立即从东方财富与巨潮资讯实时抓取并入库！
            </p>
            <button type="button" className="glass-btn primary" disabled={fetching} onClick={() => void handleFetch()}>
              <RefreshCw size={15} className={fetching ? 'spin' : ''} /> 立即抓取 {activeQuery || code} 真实情报
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {items.map((item) => (
              <div
                key={item.id}
                style={{
                  padding: '16px 18px',
                  borderRadius: 16,
                  background: 'var(--bg-glass-subtle)',
                  border: '1px solid var(--border-glass)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className={`sentiment-pill ${item.source === 'cninfo_ann' ? 'pos' : 'neu'}`}>
                      {sourceBadge(item.source)}
                    </span>
                    <span className="code-badge mono" style={{ padding: '2px 7px', fontSize: 11 }}>
                      {item.stock_code}
                    </span>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {item.media} · <span className="mono">{item.published_at}</span>
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--accent)' }}>
                      热度 {item.hot_score.toFixed(1)}
                    </span>
                    <button
                      type="button"
                      className="glass-btn"
                      style={{ padding: '4px 10px', fontSize: 11.5 }}
                      onClick={() => setSelected(item)}
                    >
                      清洗详情
                    </button>
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="glass-btn"
                      style={{ padding: '4px 10px', fontSize: 11.5, textDecoration: 'none' }}
                    >
                      原文 <ExternalLink size={12} />
                    </a>
                  </div>
                </div>

                <strong style={{ fontSize: 15.5, lineHeight: 1.45 }}>
                  {viewMode === 'raw' ? item.raw_title || item.title : item.title}
                </strong>

                {viewMode === 'split' ? (
                  <div className="bento-two-col" style={{ gap: 10 }}>
                    <div
                      style={{
                        padding: '10px 12px',
                        borderRadius: 11,
                        background: 'rgba(255, 77, 90, 0.06)',
                        border: '1px solid rgba(255, 77, 90, 0.2)',
                      }}
                    >
                      <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--up)', marginBottom: 4 }}>
                        原始未清洗文本（含 HTML 标签与模板噪点）
                      </div>
                      <div className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)', wordBreak: 'break-all', lineHeight: 1.55 }}>
                        {item.raw_content}
                      </div>
                    </div>
                    <div
                      style={{
                        padding: '10px 12px',
                        borderRadius: 11,
                        background: 'rgba(45, 212, 160, 0.06)',
                        border: '1px solid rgba(45, 212, 160, 0.2)',
                      }}
                    >
                      <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--down)', marginBottom: 4 }}>
                        清洗后纯净正文（已剥离标签与来源尾注）
                      </div>
                      <div style={{ fontSize: 12.5, color: 'var(--text-primary)', lineHeight: 1.6 }}>
                        {item.clean_content}
                      </div>
                    </div>
                  </div>
                ) : (
                  <p
                    className={viewMode === 'raw' ? 'mono' : undefined}
                    style={{
                      margin: 0,
                      fontSize: viewMode === 'raw' ? 12 : 13,
                      color: 'var(--text-secondary)',
                      lineHeight: 1.6,
                      wordBreak: 'break-word',
                    }}
                  >
                    {viewMode === 'raw' ? item.raw_content : item.clean_content}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </article>

      {/* Add Subscription Modal (JuFlow-style Subscription Workflow) */}
      {subModalOpen && (
        <Modal title="添加场外情报订阅" onClose={() => setSubModalOpen(false)}>
          <form onSubmit={handleCreateSub} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="field">
              <label htmlFor="sub-query">股票代码或关键词（如 600519、300750、白酒）</label>
              <input
                id="sub-query"
                value={subQuery}
                onChange={(e) => setSubQuery(e.target.value)}
                placeholder="例如 600519 或 宁德时代"
                required
              />
            </div>
            <div className="field">
              <label htmlFor="sub-label">订阅显示名称</label>
              <input
                id="sub-label"
                value={subLabel}
                onChange={(e) => setSubLabel(e.target.value)}
                placeholder="例如 贵州茅台 (600519)"
              />
            </div>
            <div className="field">
              <label htmlFor="sub-interval">自动抓取频率</label>
              <select
                id="sub-interval"
                value={subInterval}
                onChange={(e) => setSubInterval(Number(e.target.value))}
              >
                <option value={5}>每 5 分钟自动轮询</option>
                <option value={15}>每 15 分钟自动轮询（推荐）</option>
                <option value={30}>每 30 分钟自动轮询</option>
                <option value={60}>每 60 分钟自动轮询</option>
              </select>
            </div>
            <div className="field">
              <label>聚合数据源</label>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                  <input type="checkbox" checked={subEastMoney} onChange={(e) => setSubEastMoney(e.target.checked)} />
                  东方财富个股新闻
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                  <input type="checkbox" checked={subCninfo} onChange={(e) => setSubCninfo(e.target.checked)} />
                  巨潮资讯官方公告
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                  <input type="checkbox" checked={subGuba} onChange={(e) => setSubGuba(e.target.checked)} />
                  新浪财经动态页（Playwright 无头浏览器）
                </label>
              </div>
            </div>
            <button type="submit" className="glass-btn primary" disabled={subSaving} style={{ justifyContent: 'center', padding: '11px 16px' }}>
              <BellPlus size={15} /> {subSaving ? '正在添加并首次抓取…' : '保存订阅并立即抓取'}
            </button>
          </form>
        </Modal>
      )}

      {/* Individual Item Raw vs Cleaned Modal */}
      {selected && (
        <Modal title="单条情报清洗前后对照" onClose={() => setSelected(null)}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }} className="mono">
              SHA-256 指纹：{selected.content_hash.slice(0, 24)}… · {selected.published_at}
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--up)', marginBottom: 6 }}>原始标题 & 未清洗正文</div>
              <pre
                className="mono"
                style={{
                  margin: 0,
                  padding: 12,
                  borderRadius: 12,
                  background: 'rgba(255, 77, 90, 0.07)',
                  border: '1px solid rgba(255, 77, 90, 0.22)',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  fontSize: 12,
                  lineHeight: 1.55,
                }}
              >
                {`[标题] ${selected.raw_title || selected.title}\n\n[正文] ${selected.raw_content}`}
              </pre>
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--down)', marginBottom: 6 }}>清洗后纯净正文</div>
              <pre
                style={{
                  margin: 0,
                  padding: 12,
                  borderRadius: 12,
                  background: 'rgba(45, 212, 160, 0.07)',
                  border: '1px solid rgba(45, 212, 160, 0.22)',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  fontSize: 13,
                  lineHeight: 1.65,
                  fontFamily: 'inherit',
                }}
              >
                {`[标题] ${selected.title}\n\n[正文] ${selected.clean_content}`}
              </pre>
            </div>
            <a
              href={selected.url}
              target="_blank"
              rel="noopener noreferrer"
              className="glass-btn primary"
              style={{ justifyContent: 'center', textDecoration: 'none' }}
            >
              跳转原始网页 <ExternalLink size={14} />
            </a>
          </div>
        </Modal>
      )}
    </div>
  );
}
