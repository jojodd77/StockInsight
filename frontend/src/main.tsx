import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Briefcase,
  Calculator,
  CandlestickChart,
  Clock3,
  Database,
  Download,
  FileText,
  Flame,
  GitCompareArrows,
  Menu,
  Moon,
  Newspaper,
  Radar,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Sun,
  TrendingUp,
  WalletCards,
  X,
} from 'lucide-react';
import {
  api,
  download,
  formatVolume,
  money,
  signed,
  stamp,
  type Analysis,
  type BenchmarkData,
  type CapitalFlowData,
  type CatalogStock,
  type IntradayData,
  type Meta,
  type News,
  type Quotes,
  type RecordItem,
  type Stock,
} from './api';
import { AiAssistantDrawer } from './components/AiAssistantDrawer';
import { AnimatedNumber } from './components/AnimatedNumber';
import { BacktestStudio } from './components/BacktestStudio';
import { CapitalBenchmarkBento } from './components/CapitalBenchmarkBento';
import { FusionGauge } from './components/FusionGauge';
import { InvestorTools } from './components/InvestorTools';
import { KLineChart, type ChartSettings } from './components/KLineChart';
import { MarketDepthBento } from './components/MarketDepthBento';
import { MarketHeatmap } from './components/MarketHeatmap';
import { Modal } from './components/Modal';
import { NewsFeed } from './components/NewsFeed';
import { PortfolioView } from './components/PortfolioView';
import { ScreenerView } from './components/ScreenerView';
import { Sparkline } from './components/Sparkline';
import { StockCompare } from './components/StockCompare';
import './styles.css';

type TabId = 'overview' | 'heatmap' | 'screener' | 'compare' | 'portfolio' | 'insight' | 'backtest' | 'tools' | 'news';

const RESEARCH_NAV = [
  { id: 'overview' as const, label: '全景行情', icon: CandlestickChart },
  { id: 'news' as const, label: '市场情报', icon: Newspaper, badge: 'LIVE' },
  { id: 'heatmap' as const, label: '市场热力图', icon: Flame, badge: 'HOT' },
  { id: 'screener' as const, label: '选股雷达', icon: Radar, badge: 'NEW' },
  { id: 'compare' as const, label: '多股对比', icon: GitCompareArrows },
  { id: 'insight' as const, label: '智能研判', icon: Sparkles },
];

const TOOLS_NAV = [
  { id: 'portfolio' as const, label: '模拟持仓', icon: Briefcase, badge: '账本' },
  { id: 'backtest' as const, label: '策略回测', icon: WalletCards },
  { id: 'tools' as const, label: '股民工具箱', icon: Calculator },
];

function loadSaved<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback;
  } catch {
    return fallback;
  }
}

function saveLocal(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage errors
  }
}

function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => loadSaved('si-theme', 'dark'));
  const [dataMode, setDataMode] = useState<'mock' | 'live'>(() => loadSaved('si-data-mode', 'live'));
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Stock & API state
  const [catalog, setCatalog] = useState<CatalogStock[]>([]);
  const [stock, setStock] = useState<Stock | null>(null);
  const [quotes, setQuotes] = useState<Quotes | null>(null);
  const [intraday, setIntraday] = useState<IntradayData | null>(null);
  const [capitalFlow, setCapitalFlow] = useState<CapitalFlowData | null>(null);
  const [benchmark, setBenchmark] = useState<BenchmarkData | null>(null);
  const [benchIndex, setBenchIndex] = useState<'sh' | 'hs300' | 'cyb'>('sh');
  const [news, setNews] = useState<News[]>([]);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [records, setRecords] = useState<RecordItem[]>([]);

  // Search & UI state
  const [requestedCode, setRequestedCode] = useState<string>(() => loadSaved('si-last-code', '600519'));
  const [query, setQuery] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [watch, setWatch] = useState<string[]>(() => loadSaved('si-watch', ['600519', '300750', '002594', '688981']));
  const [chartSettings, setChartSettings] = useState<ChartSettings>(() =>
    loadSaved('si-chart-v3', {
      period: '3m',
      type: 'candle',
      ma5: true,
      ma10: false,
      ma20: true,
      boll: true,
      anomalies: true,
      subPane: 'macd',
    }),
  );

  // Loading / Status / Modals
  const [loading, setLoading] = useState(false);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [savingReport, setSavingReport] = useState(false);
  const [error, setError] = useState('');
  const [health, setHealth] = useState<'connecting' | 'online' | 'offline'>('connecting');
  const [toast, setToast] = useState('');
  const [modal, setModal] = useState<'history' | 'data' | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const lookupAbort = useRef<AbortController | null>(null);
  const quoteAbort = useRef<AbortController | null>(null);
  const periodRef = useRef(chartSettings.period);
  periodRef.current = chartSettings.period;
  const modeRef = useRef(dataMode);
  modeRef.current = dataMode;

  function notify(msg: string) {
    setToast(msg);
  }

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 3600);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    saveLocal('si-theme', theme);
  }, [theme]);

  useEffect(() => {
    saveLocal('si-watch', watch);
  }, [watch]);

  useEffect(() => {
    saveLocal('si-chart-v3', chartSettings);
  }, [chartSettings]);

  // Global Cmd/Ctrl+K shortcut & outside click close
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setDropdownOpen(true);
      } else if (e.key === 'Escape') {
        setDropdownOpen(false);
        setMobileNavOpen(false);
      }
    };
    const onClickOutside = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClickOutside);
    };
  }, []);

  async function loadCatalog(signal?: AbortSignal) {
    try {
      const res = await api<CatalogStock[]>('/api/stocks/search', { signal });
      setCatalog(res.data);
      setHealth('online');
    } catch {
      if (!signal?.aborted) setHealth('offline');
    }
  }

  async function loadRecords() {
    try {
      const res = await api<RecordItem[]>('/api/records');
      setRecords(res.data);
    } catch {
      // non-fatal
    }
  }

  async function lookup(code: string, refresh = false, jumpToOverview = false) {
    const clean = code.trim();
    if (!/^\d{6}$/.test(clean)) {
      setSearchError('请输入 6 位数字股票代码（如 600519），或点击下方联想列表。');
      setDropdownOpen(true);
      return;
    }

    lookupAbort.current?.abort();
    quoteAbort.current?.abort();
    const ctrl = new AbortController();
    lookupAbort.current = ctrl;

    setRequestedCode(clean);
    setDropdownOpen(false);
    setMobileNavOpen(false);
    setSearchError('');
    setLoading(true);
    setError('');
    if (jumpToOverview) setActiveTab('overview');

    try {
      if (refresh) {
        await api(`/api/stocks/${clean}/refresh`, { method: 'POST', signal: ctrl.signal }).catch(() => null);
      }
      const modeParam = modeRef.current;
      const dailyPeriod = periodRef.current === 'intraday' ? '3m' : periodRef.current;
      const [infoRes, quotesRes] = await Promise.all([
        api<Stock>(`/api/stocks/${clean}?mode=${modeParam}`, { signal: ctrl.signal }),
        api<Quotes>(`/api/stocks/${clean}/quotes?period=${dailyPeriod}&mode=${modeParam}`, { signal: ctrl.signal }),
      ]);
      // News, rule analysis, intraday, capital flow, and benchmark are non-blocking enhancements
      const [newsRes, analysisRes, intradayRes, flowRes, benchRes] = await Promise.all([
        api<News[]>(`/api/stocks/${clean}/news`, { signal: ctrl.signal }).catch(() => ({ data: [] as News[] })),
        api<Analysis>(`/api/stocks/${clean}/analysis?mode=${modeParam}`, { signal: ctrl.signal }).catch(() => ({
          data: null as Analysis | null,
        })),
        api<IntradayData>(`/api/stocks/${clean}/intraday?mode=${modeParam}`, { signal: ctrl.signal }).catch(() => ({
          data: null as IntradayData | null,
        })),
        api<CapitalFlowData>(`/api/stocks/${clean}/capital-flow?mode=${modeParam}`, { signal: ctrl.signal }).catch(() => ({
          data: null as CapitalFlowData | null,
        })),
        api<BenchmarkData>(`/api/stocks/${clean}/benchmark?period=${dailyPeriod}&mode=${modeParam}&index=${benchIndex}`, {
          signal: ctrl.signal,
        }).catch(() => ({ data: null as BenchmarkData | null })),
      ]);
      if (ctrl.signal.aborted) return;

      setStock(infoRes.data);
      setQuotes(quotesRes.data);
      setIntraday(intradayRes.data);
      setCapitalFlow(flowRes.data);
      setBenchmark(benchRes.data);
      setNews(newsRes.data);
      setAnalysis(analysisRes.data);
      setMeta(infoRes.meta);
      setHealth('online');
      setQuery('');
      saveLocal('si-last-code', clean);
      if (refresh) notify(`已刷新 ${infoRes.data.name} (${clean}) 数据`);
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setError(err instanceof Error ? err.message : '请求失败，请检查后端服务状态。');
        setHealth('offline');
      }
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  }

  async function changePeriod(period: string) {
    if (!stock) return;
    quoteAbort.current?.abort();
    const ctrl = new AbortController();
    quoteAbort.current = ctrl;
    setChartSettings((s) => ({ ...s, period }));
    setQuoteLoading(true);
    try {
      const modeParam = modeRef.current;
      if (period === 'intraday') {
        const res = await api<IntradayData>(`/api/stocks/${stock.code}/intraday?mode=${modeParam}`, { signal: ctrl.signal });
        if (!ctrl.signal.aborted) setIntraday(res.data);
      } else {
        const [qRes, bRes] = await Promise.all([
          api<Quotes>(`/api/stocks/${stock.code}/quotes?period=${period}&mode=${modeParam}`, { signal: ctrl.signal }),
          api<BenchmarkData>(`/api/stocks/${stock.code}/benchmark?period=${period}&mode=${modeParam}&index=${benchIndex}`, {
            signal: ctrl.signal,
          }).catch(() => ({ data: null as BenchmarkData | null })),
        ]);
        if (!ctrl.signal.aborted) {
          setQuotes(qRes.data);
          if (bRes.data) setBenchmark(bRes.data);
        }
      }
    } catch (err) {
      if (!ctrl.signal.aborted) notify(err instanceof Error ? err.message : '周期切换失败');
    } finally {
      if (!ctrl.signal.aborted) setQuoteLoading(false);
    }
  }

  async function handleSaveReport() {
    if (!stock || savingReport) return;
    setSavingReport(true);
    try {
      const res = await api<RecordItem>(`/api/stocks/${stock.code}/analysis`, { method: 'POST' });
      setAnalysis(res.data.payload as Analysis);
      notify(`已将 ${stock.name} 研判报告保存至后端数据库`);
      void loadRecords();
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存报告失败');
    } finally {
      setSavingReport(false);
    }
  }

  function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    const term = query.trim();
    if (!term) {
      setSearchError('请输入股票代码（如 600519）或名称关键词（如 茅台）。');
      setDropdownOpen(true);
      return;
    }
    const exact = catalog.find((s) => s.code === term || s.name === term);
    if (exact) {
      void lookup(exact.code, false, activeTab === 'heatmap');
      return;
    }
    if (/^\d{6}$/.test(term)) {
      void lookup(term, false, activeTab === 'heatmap');
      return;
    }
    const fuzzy = catalog.filter((s) => `${s.code} ${s.name} ${s.industry}`.toLowerCase().includes(term.toLowerCase()));
    if (fuzzy.length === 1) {
      void lookup(fuzzy[0].code, false, activeTab === 'heatmap');
    } else {
      setSearchError(fuzzy.length > 1 ? '找到多只匹配个股，请点击下方列表选择。' : '未找到匹配个股，请输入 6 位数字代码。');
      setDropdownOpen(true);
    }
  }

  function toggleWatch(code: string) {
    const exists = watch.includes(code);
    setWatch((prev) => (exists ? prev.filter((c) => c !== code) : [code, ...prev]));
    notify(exists ? '已移出自选关注' : '已加入自选关注');
  }

  // Initial mount fetch
  useEffect(() => {
    const ctrl = new AbortController();
    void loadCatalog(ctrl.signal);
    void lookup(requestedCode);
    void loadRecords();
    return () => {
      ctrl.abort();
      lookupAbort.current?.abort();
      quoteAbort.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filteredCatalog = catalog.filter((s) => {
    const term = query.trim().toLowerCase();
    if (!term) return true;
    return `${s.code} ${s.name} ${s.industry}`.toLowerCase().includes(term);
  });

  const lastBar = quotes?.bars.at(-1);
  const isUp = (stock?.change ?? 0) >= 0;
  const showStockHero = !['heatmap', 'screener', 'compare', 'portfolio'].includes(activeTab);
  const currentTabTitle =
    [...RESEARCH_NAV, ...TOOLS_NAV].find((n) => n.id === activeTab)?.label || '全景行情';

  function switchDataMode(next: 'mock' | 'live') {
    setDataMode(next);
    modeRef.current = next;
    saveLocal('si-data-mode', next);
    notify(next === 'live' ? '已切换至实时 A 股行情模式（支持任意 6 位 A 股代码，离线自动降级 Mock）' : '已切换至本地 Mock 演示模式');
    if (stock) void lookup(stock.code);
  }

  return (
    <>
      {/* Ambient Apple Aurora Background */}
      <div className="aurora-bg" aria-hidden="true">
        <div className="aurora-orb aurora-orb-1" />
        <div className="aurora-orb aurora-orb-2" />
        <div className="aurora-orb aurora-orb-3" />
        <div className="aurora-grid" />
      </div>

      <div className="workspace-shell">
        {/* Left Apple Frosted-Glass Floating Sidebar */}
        <aside className={`left-sidebar ${mobileNavOpen ? 'open' : ''}`} aria-label="主导航栏">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '2px 4px 6px' }}>
            <a
              href="#top"
              className="brand-group"
              onClick={(e) => {
                e.preventDefault();
                setActiveTab('overview');
                setMobileNavOpen(false);
              }}
            >
              <span className="brand-logo">
                <TrendingUp size={20} strokeWidth={2.4} />
              </span>
              <span className="brand-text">
                <strong>股察</strong>
                <span>STOCKINSIGHT PRO</span>
              </span>
            </a>
            {mobileNavOpen && (
              <button
                type="button"
                className="icon-btn"
                aria-label="关闭侧边栏"
                onClick={() => setMobileNavOpen(false)}
              >
                <X size={16} />
              </button>
            )}
          </div>

          <div>
            <div className="sidebar-section-label">行情与研究</div>
            <nav className="sidebar-nav">
              {RESEARCH_NAV.map(({ id, label, icon: Icon, badge }) => (
                <button
                  key={id}
                  type="button"
                  className={`sidebar-nav-btn ${activeTab === id ? 'active' : ''}`}
                  onClick={() => {
                    setActiveTab(id);
                    setMobileNavOpen(false);
                  }}
                >
                  <Icon size={17} />
                  <span>{label}</span>
                  {badge && <span className="sidebar-nav-badge">{badge}</span>}
                </button>
              ))}
            </nav>
          </div>

          <div>
            <div className="sidebar-section-label">交易与实用工具</div>
            <nav className="sidebar-nav">
              {TOOLS_NAV.map(({ id, label, icon: Icon, badge }) => (
                <button
                  key={id}
                  type="button"
                  className={`sidebar-nav-btn ${activeTab === id ? 'active' : ''}`}
                  onClick={() => {
                    setActiveTab(id);
                    setMobileNavOpen(false);
                  }}
                >
                  <Icon size={17} />
                  <span>{label}</span>
                  {badge && <span className="sidebar-nav-badge">{badge}</span>}
                </button>
              ))}
            </nav>
          </div>

          <div>
            <div className="sidebar-section-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>我的自选 ({watch.length})</span>
            </div>
            <div className="sidebar-watch-list">
              {watch.map((code) => {
                const item = catalog.find((s) => s.code === code);
                const itemUp = (item?.change_percent ?? 0) >= 0;
                return (
                  <div
                    key={code}
                    className={`sidebar-watch-item ${stock?.code === code ? 'active' : ''}`}
                  >
                    <button
                      type="button"
                      className="sidebar-watch-main"
                      onClick={() => void lookup(code, false, activeTab === 'heatmap')}
                    >
                      <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                        <strong style={{ fontSize: 12.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {item?.name || code}
                        </strong>
                        <small className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                          {code}
                        </small>
                      </span>
                      <span style={{ textAlign: 'right' }} className="mono">
                        <div style={{ fontSize: 12, fontWeight: 600 }}>{item ? money(item.price) : '—'}</div>
                        <div style={{ fontSize: 10.5 }} className={itemUp ? 'up-text' : 'down-text'}>
                          {item ? `${signed(item.change_percent)}%` : '—'}
                        </div>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="sidebar-watch-remove"
                      aria-label={`移除自选 ${code}`}
                      onClick={() => toggleWatch(code)}
                    >
                      <X size={12} />
                    </button>
                  </div>
                );
              })}
              {watch.length === 0 && (
                <p style={{ margin: '4px 10px', fontSize: 11.5, color: 'var(--text-muted)' }}>
                  点击个股「加入自选」可快速收藏在此。
                </p>
              )}
            </div>
          </div>

          <div className="sidebar-footer">
            <button
              type="button"
              className="glass-btn"
              style={{ justifyContent: 'center', padding: '8px 6px', fontSize: 12 }}
              onClick={() => {
                void loadRecords();
                setModal('history');
              }}
            >
              <Clock3 size={14} /> 历史
            </button>
            <button
              type="button"
              className="glass-btn"
              style={{ justifyContent: 'center', padding: '8px 6px', fontSize: 12 }}
              onClick={() => setModal('data')}
            >
              <Database size={14} /> 口径
            </button>
          </div>
        </aside>

        {mobileNavOpen && (
          <button
            type="button"
            className="sidebar-scrim"
            aria-label="关闭导航遮罩"
            onClick={() => setMobileNavOpen(false)}
          />
        )}

        {/* Right Main Content Column */}
        <main className="main-column">
          {/* Floating Frosted Glass Top Navbar */}
          <header className="topbar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button
                type="button"
                className="icon-btn mobile-menu-btn"
                aria-label="打开左侧导航"
                onClick={() => setMobileNavOpen(true)}
              >
                <Menu size={18} />
              </button>
              <span style={{ fontSize: 14, fontWeight: 700, letterSpacing: '-0.01em' }}>{currentTabTitle}</span>
            </div>

            {/* Hero Spotlight Search Bar */}
            <div className="spotlight-wrap" ref={searchBoxRef}>
              <form className="spotlight-form" onSubmit={handleSearchSubmit}>
                <Search size={17} className="spotlight-icon" />
                <input
                  ref={searchInputRef}
                  className="spotlight-input"
                  type="text"
                  value={query}
                  onFocus={() => setDropdownOpen(true)}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setSearchError('');
                    setDropdownOpen(true);
                  }}
                  placeholder="输入 6 位股票代码或名称，如 600519、贵州茅台、宁德时代…"
                  aria-label="搜索股票代码或名称"
                  autoComplete="off"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setSearchError('');
                    }}
                    style={{ border: 'none', background: 'transparent', color: 'var(--text-muted)', padding: 2 }}
                    aria-label="清除输入"
                  >
                    <X size={14} />
                  </button>
                )}
                <span className="kbd-hint">⌘K</span>
                <button type="submit" className="spotlight-submit">
                  查询
                </button>
              </form>

              {dropdownOpen && (
                <div className="spotlight-dropdown" role="listbox" aria-label="股票搜索建议">
                  {searchError && (
                    <div className="dropdown-error" role="alert">
                      {searchError}
                    </div>
                  )}
                  <div className="dropdown-header">
                    <span>{query.trim() ? '匹配结果' : '热门演示个股 · 点击即查'}</span>
                    <span>FastAPI 实时返回</span>
                  </div>
                  <div className="dropdown-list">
                    {filteredCatalog.map((item) => {
                      const itemUp = item.change_percent >= 0;
                      return (
                        <button
                          key={item.code}
                          type="button"
                          className={`dropdown-item ${stock?.code === item.code ? 'highlighted' : ''}`}
                          onClick={() => void lookup(item.code, false, activeTab === 'heatmap')}
                        >
                          <div>
                            <div className="dropdown-item-title">
                              <b>{item.name}</b>
                              <span className="mono">{item.code}</span>
                            </div>
                            <div className="dropdown-item-sub">
                              {item.industry} / {item.market}
                            </div>
                          </div>
                          <Sparkline data={item.sparkline} positive={itemUp} width={52} height={22} />
                          <div style={{ textAlign: 'right' }} className="mono">
                            <div style={{ fontSize: 13.5, fontWeight: 600 }}>{money(item.price)}</div>
                            <div style={{ fontSize: 11.5 }} className={itemUp ? 'up-text' : 'down-text'}>
                              {signed(item.change_percent)}%
                            </div>
                          </div>
                        </button>
                      );
                    })}
                    {filteredCatalog.length === 0 && (
                      <div style={{ padding: '18px 12px', textAlign: 'center', fontSize: 13, color: 'var(--text-muted)' }}>
                        未在本地列表中找到匹配项，可直接输入 6 位代码按回车向后端查询。
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Right Controls */}
            <div className="topbar-right">
              <div className="mode-switch" role="group" aria-label="行情数据源切换">
                <button
                  type="button"
                  className={dataMode === 'mock' ? 'active' : ''}
                  onClick={() => switchDataMode('mock')}
                >
                  Mock
                </button>
                <button
                  type="button"
                  className={dataMode === 'live' ? 'active' : ''}
                  onClick={() => switchDataMode('live')}
                >
                  实时 A 股
                </button>
              </div>
              <div className="status-pill" title="FastAPI 后端通信状态">
                <span className={`pulse-dot ${health === 'offline' ? 'offline' : ''}`} />
                <span>{health === 'online' ? 'API 已连接' : health === 'connecting' ? '连接中' : 'API 离线'}</span>
              </div>
              <button
                type="button"
                className="icon-btn"
                title="刷新后端数据"
                aria-label="刷新后端数据"
                disabled={loading}
                onClick={() => void lookup(stock?.code || requestedCode, true)}
              >
                <RefreshCw size={16} className={loading ? 'spin' : ''} />
              </button>
              <button
                type="button"
                className="icon-btn"
                title={theme === 'dark' ? '切换至浅色陶瓷玻璃' : '切换至深色曜石玻璃'}
                aria-label="切换主题"
                onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              >
                {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
              </button>
            </div>
          </header>

          {/* Quick 1-Click Ticker Rail with Mini Sparklines */}
          {catalog.length > 0 && showStockHero && (
            <section className="ticker-rail" aria-label="快捷个股切换栏">
              {catalog.map((item) => {
                const active = stock?.code === item.code;
                const positive = item.change_percent >= 0;
                return (
                  <button
                    key={item.code}
                    type="button"
                    className={`ticker-pill ${active ? 'active' : ''}`}
                    onClick={() => void lookup(item.code)}
                  >
                    <div className="ticker-pill-info">
                      <div className="ticker-pill-top">
                        <b>{item.name}</b>
                        <small className="mono">{item.code}</small>
                      </div>
                      <div className="ticker-pill-price mono">
                        <strong>{money(item.price)}</strong>
                        <span className={positive ? 'up-text' : 'down-text'}>{signed(item.change_percent)}%</span>
                      </div>
                    </div>
                    <Sparkline data={item.sparkline} positive={positive} width={48} height={24} />
                  </button>
                );
              })}
            </section>
          )}

          {/* Error Banner */}
          {error && (
            <div className="error-banner" role="alert">
              <div>
                <strong style={{ display: 'block', fontSize: 14, marginBottom: 2 }}>数据请求未完成</strong>
                <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{error}</span>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="glass-btn primary"
                  onClick={() => {
                    void loadCatalog();
                    void lookup(requestedCode);
                  }}
                >
                  重试连接
                </button>
                <button type="button" className="icon-btn" aria-label="关闭提示" onClick={() => setError('')}>
                  <X size={15} />
                </button>
              </div>
            </div>
          )}

          {/* Loading Shimmer Skeleton */}
          {loading && !stock && (
            <section className="glass-card card-pad" role="status" aria-label="正在加载行情">
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 22 }}>
                <div className="skeleton-shimmer" style={{ width: 240, height: 38 }} />
                <div className="skeleton-shimmer" style={{ width: 180, height: 38 }} />
              </div>
              <div className="skeleton-shimmer" style={{ width: '100%', height: 380 }} />
            </section>
          )}

          {/* Hero Stock Banner (on stock-specific views) */}
          {stock && showStockHero && (
            <section className="glass-card hero-card" aria-label="个股核心报价">
              <div className="hero-top">
                <div className="hero-identity">
                  <div className="hero-title-row">
                    <h1>{stock.name}</h1>
                    <span className="code-badge mono">{stock.code}</span>
                    <span className="exchange-badge">{stock.code.startsWith('6') ? 'SSE 沪市' : 'SZSE 深市'}</span>
                  </div>
                  <div className="hero-meta-line">
                    <span>{stock.industry}板块</span>
                    <span>{stock.market}</span>
                    <span className="mono">
                      {meta?.is_mock === false ? '实时更新' : '模拟快照'} {meta ? stamp(meta.updated_at) : '—'}
                    </span>
                  </div>
                </div>

                <div className="hero-price-block">
                  <div className="hero-price-row">
                    <div className={`hero-price ${isUp ? 'up-text' : 'down-text'}`}>
                      <AnimatedNumber value={stock.price} />
                    </div>
                    <div className={`change-pill mono ${isUp ? 'up' : 'down'}`}>
                      {isUp ? <ArrowUpRight size={16} /> : <ArrowDownRight size={16} />}
                      <span>{signed(stock.change)}</span>
                      <span>({signed(stock.change_percent)}%)</span>
                    </div>
                  </div>
                  <div className="hero-actions">
                    <button
                      type="button"
                      className={`glass-btn ${watch.includes(stock.code) ? 'starred' : ''}`}
                      onClick={() => toggleWatch(stock.code)}
                    >
                      <Star size={14} fill={watch.includes(stock.code) ? 'currentColor' : 'none'} />
                      {watch.includes(stock.code) ? '已加自选' : '加入自选'}
                    </button>
                    <button
                      type="button"
                      className="glass-btn"
                      onClick={() => setActiveTab('tools')}
                    >
                      <Calculator size={14} /> 补仓/止盈测算
                    </button>
                  </div>
                </div>
              </div>

              <div className="metrics-strip mono">
                <div className="metric-cell">
                  <span>今开</span>
                  <strong>{money(stock.open)}</strong>
                </div>
                <div className="metric-cell">
                  <span>最高</span>
                  <strong className="up-text">{money(stock.high)}</strong>
                </div>
                <div className="metric-cell">
                  <span>最低</span>
                  <strong className="down-text">{money(stock.low)}</strong>
                </div>
                <div className="metric-cell">
                  <span>昨收</span>
                  <strong>{money(stock.previous_close)}</strong>
                </div>
                <div className="metric-cell">
                  <span>成交量</span>
                  <strong>{formatVolume(stock.volume)}</strong>
                </div>
                <div className="metric-cell">
                  <span>总市值</span>
                  <strong>{stock.market_cap || '—'}</strong>
                </div>
                <div className="metric-cell">
                  <span>市盈率 PE</span>
                  <strong>{stock.pe_ttm ? `${stock.pe_ttm.toFixed(1)}x` : '—'}</strong>
                </div>
                <div className="metric-cell">
                  <span>换手率</span>
                  <strong>{stock.turnover_rate ? `${stock.turnover_rate.toFixed(2)}%` : '—'}</strong>
                </div>
              </div>
            </section>
          )}

          {/* View 1: Overview — Pixel-Aligned Bento Grid */}
          {stock && activeTab === 'overview' && (
            <div className="bento-stack">
              <section className="bento-main bento-equal-row">
                {quotes && (
                  <KLineChart
                    quotes={quotes}
                    intraday={intraday}
                    settings={chartSettings}
                    onChange={(patch) => setChartSettings((s) => ({ ...s, ...patch }))}
                    onPeriodChange={(p) => void changePeriod(p)}
                    theme={theme}
                    loading={quoteLoading}
                  />
                )}
                {analysis && (
                  <FusionGauge analysis={analysis} compact onInspect={() => setActiveTab('insight')} />
                )}
              </section>

              <section className="bento-bottom-row">
                {quotes && <MarketDepthBento stock={stock} bars={quotes.bars} />}

                <article className="glass-card card-pad bento-stretch-card">
                  <div className="card-header" style={{ marginBottom: 12 }}>
                    <div className="card-title-group">
                      <h2>
                        <Activity size={16} style={{ color: 'var(--accent)' }} />
                        关键技术指标
                      </h2>
                      <p>基于最新交易日 {lastBar?.date || '—'} 实算</p>
                    </div>
                  </div>
                  <div className="tech-grid mono" style={{ flex: 1 }}>
                    <div className="tech-tile">
                      <div className="tech-tile-label">
                        <span>MA5 均线</span>
                        <span style={{ color: 'var(--ma5)' }}>短期</span>
                      </div>
                      <strong>{money(lastBar?.ma5)}</strong>
                    </div>
                    <div className="tech-tile">
                      <div className="tech-tile-label">
                        <span>MA20 均线</span>
                        <span style={{ color: 'var(--ma20)' }}>中期</span>
                      </div>
                      <strong>{money(lastBar?.ma20)}</strong>
                    </div>
                    <div className="tech-tile">
                      <div className="tech-tile-label">
                        <span>RSI (14)</span>
                        <span
                          style={{
                            color:
                              (lastBar?.rsi ?? 50) > 70
                                ? 'var(--up)'
                                : (lastBar?.rsi ?? 50) < 30
                                  ? 'var(--down)'
                                  : 'var(--accent)',
                          }}
                        >
                          {(lastBar?.rsi ?? 50) > 70 ? '超买' : (lastBar?.rsi ?? 50) < 30 ? '超卖' : '中性'}
                        </span>
                      </div>
                      <strong>{lastBar?.rsi != null ? lastBar.rsi.toFixed(2) : '—'}</strong>
                    </div>
                    <div className="tech-tile">
                      <div className="tech-tile-label">
                        <span>MACD 柱值</span>
                        <span className={(lastBar?.macd_hist ?? 0) >= 0 ? 'up-text' : 'down-text'}>
                          {(lastBar?.macd_hist ?? 0) >= 0 ? '多头动能' : '空头动能'}
                        </span>
                      </div>
                      <strong className={(lastBar?.macd_hist ?? 0) >= 0 ? 'up-text' : 'down-text'}>
                        {lastBar?.macd_hist != null ? signed(lastBar.macd_hist) : '—'}
                      </strong>
                    </div>
                    <div className="tech-tile">
                      <div className="tech-tile-label">
                        <span>布林上轨</span>
                        <span>+2σ</span>
                      </div>
                      <strong>{money(lastBar?.boll_upper)}</strong>
                    </div>
                    <div className="tech-tile">
                      <div className="tech-tile-label">
                        <span>布林下轨</span>
                        <span>-2σ</span>
                      </div>
                      <strong>{money(lastBar?.boll_lower)}</strong>
                    </div>
                  </div>
                </article>
              </section>

              <CapitalBenchmarkBento
                capitalFlow={capitalFlow}
                benchmark={benchmark}
                stockName={stock.name}
                theme={theme}
                benchIndex={benchIndex}
                onBenchIndexChange={(nextIdx) => {
                  setBenchIndex(nextIdx);
                  const dailyPeriod = chartSettings.period === 'intraday' ? '3m' : chartSettings.period;
                  api<BenchmarkData>(
                    `/api/stocks/${stock.code}/benchmark?period=${dailyPeriod}&mode=${modeRef.current}&index=${nextIdx}`,
                  )
                    .then((r) => setBenchmark(r.data))
                    .catch(() => null);
                }}
              />
            </div>
          )}

          {/* View 2: Market Heatmap & Sector Leaderboard */}
          {activeTab === 'heatmap' && (
            <MarketHeatmap
              catalog={catalog}
              activeCode={stock?.code}
              onSelect={(code) => void lookup(code, false, true)}
            />
          )}

          {/* View 2.5: Quantitative Stock Screener */}
          {activeTab === 'screener' && (
            <ScreenerView onSelectStock={(code) => void lookup(code, false, true)} />
          )}

          {/* View 3: Multi-Stock Relative Comparison */}
          {activeTab === 'compare' && (
            <StockCompare
              catalog={catalog}
              initialCode={stock?.code || requestedCode}
              onSelectStock={(code) => void lookup(code, false, true)}
            />
          )}

          {/* View 3.5: Portfolio Ledger & Donut Chart */}
          {activeTab === 'portfolio' && (
            <PortfolioView
              catalog={catalog}
              onSelectStock={(code) => void lookup(code, false, true)}
              onNotify={notify}
            />
          )}

          {/* View 4: Deep Analysis */}
          {stock && activeTab === 'insight' && analysis && (
            <section className="bento-main bento-equal-row">
              <FusionGauge analysis={analysis} />
              <div className="bento-stack">
                <article className="glass-card card-pad">
                  <div className="card-header">
                    <div className="card-title-group">
                      <h2>评分计算公式与持久化</h2>
                      <p>规则版本 {analysis.rule_version}</p>
                    </div>
                  </div>
                  <div
                    className="mono"
                    style={{
                      padding: '14px 16px',
                      borderRadius: 14,
                      background: 'var(--bg-glass-subtle)',
                      border: '1px solid var(--border-glass)',
                      fontSize: 13.5,
                      marginBottom: 16,
                    }}
                  >
                    S = 0.4 × T + 0.4 × P + 0.2 × V ={' '}
                    <strong style={{ color: 'var(--accent)', fontSize: 16 }}>{signed(analysis.score)}</strong>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                    <button
                      type="button"
                      className="glass-btn primary"
                      disabled={savingReport}
                      onClick={() => void handleSaveReport()}
                    >
                      <FileText size={15} />
                      {savingReport ? '正在保存…' : '保存报告到后端数据库'}
                    </button>
                    <button
                      type="button"
                      className="glass-btn"
                      onClick={() => download(`${stock.code}-analysis.json`, analysis)}
                    >
                      <Download size={15} /> 导出 JSON 报告
                    </button>
                  </div>
                </article>

                <article className="glass-card card-pad">
                  <div className="card-header">
                    <div className="card-title-group">
                      <h2>
                        <ShieldCheck size={17} style={{ color: 'var(--accent)' }} />
                        风险提示与数据边界
                      </h2>
                    </div>
                  </div>
                  <ul
                    style={{
                      margin: 0,
                      paddingLeft: 18,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                      fontSize: 13,
                      color: 'var(--text-secondary)',
                      lineHeight: 1.6,
                    }}
                  >
                    {analysis.risks.map((risk) => (
                      <li key={risk}>{risk}</li>
                    ))}
                  </ul>
                </article>
              </div>
            </section>
          )}

          {/* View 5: Strategy Backtest Studio */}
          {stock && activeTab === 'backtest' && (
            <BacktestStudio
              key={stock.code}
              code={stock.code}
              stockName={stock.name}
              onNotify={notify}
              onSaved={() => void loadRecords()}
            />
          )}

          {/* View 6: Practical A-Share Investor Toolbox */}
          {stock && activeTab === 'tools' && <InvestorTools stock={stock} onNotify={notify} />}

          {/* View 7: Real Off-Market Intelligence & Subscriptions */}
          {activeTab === 'news' && (
            <NewsFeed
              code={stock?.code || requestedCode}
              stockName={stock?.name}
              catalog={catalog}
              onNotify={notify}
            />
          )}

          <footer className="app-footer">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <ShieldCheck size={14} style={{ color: 'var(--accent)' }} />
              股察 StockInsight · 前后端分离金融演示终端（React + FastAPI）
            </span>
            <span>行情与情报均为后端 Mock 模拟数据，仅供功能演示与研究，不构成投资建议。</span>
          </footer>
        </main>
      </div>

      {/* Research History Modal */}
      {modal === 'history' && (
        <Modal title="已保存的研究与回测记录" onClose={() => setModal(null)}>
          {records.length === 0 ? (
            <p style={{ margin: '12px 0', color: 'var(--text-muted)', fontSize: 13.5, textAlign: 'center' }}>
              暂无历史记录。在「智能研判」保存报告或在「策略回测」运行回测后将自动保存在后端 SQLite 数据库中。
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {records.map((r) => (
                <div
                  key={r.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '12px 14px',
                    borderRadius: 14,
                    background: 'var(--bg-glass-subtle)',
                    border: '1px solid var(--border-glass)',
                  }}
                >
                  <div>
                    <strong style={{ display: 'block', fontSize: 13.5 }}>
                      {r.kind === 'analysis' ? '智能研判报告' : '策略模拟回测'} ·{' '}
                      {catalog.find((s) => s.code === r.code)?.name || r.code} ({r.code})
                    </strong>
                    <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      {stamp(r.created_at)}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="导出记录"
                    onClick={() => download(`${r.code}-${r.kind}.json`, r.payload)}
                  >
                    <Download size={15} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </Modal>
      )}

      {/* Data Specification Modal */}
      {modal === 'data' && (
        <Modal title="前后端架构与数据口径说明" onClose={() => setModal(null)}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
            <p style={{ margin: 0 }}>
              本项目为标准前后端分离架构：前端基于 <strong>React 19 + TypeScript + Vite</strong>，通过 <code>/api</code>{' '}
              代理与后端 <strong>FastAPI</strong> 服务实时通信。
            </p>
            <div
              style={{
                padding: 14,
                borderRadius: 14,
                background: 'var(--bg-glass-subtle)',
                border: '1px solid var(--border-glass)',
                display: 'grid',
                gap: 8,
              }}
            >
              <div>
                <strong>数据来源：</strong> {meta?.source || 'StockInsight 固定演示数据'}
              </div>
              <div>
                <strong>后端计算指标：</strong> MA5 / MA10 / MA20、布林带 BOLL、RSI14、MACD (DIF/DEA/柱值)、多因子规则评分及因果回测。
              </div>
              <div>
                <strong>持久化存储：</strong> 研判报告与回测记录持久化至后端 SQLite 数据库；主题、自选股与价格预警保存在浏览器本地。
              </div>
            </div>
            <button
              type="button"
              className="glass-btn primary"
              style={{ justifyContent: 'center' }}
              onClick={async () => {
                try {
                  await api('/api/health');
                  setHealth('online');
                  notify('后端 /api/health 健康检查通过！');
                } catch (err) {
                  setHealth('offline');
                  notify(err instanceof Error ? err.message : '后端连接异常');
                }
              }}
            >
              <RefreshCw size={14} /> 立即检测后端连通性
            </button>
          </div>
        </Modal>
      )}

      {/* Floating AI Diagnosis Assistant */}
      <AiAssistantDrawer stock={stock} mode={dataMode} />

      {/* Glass Toast Notification */}
      {toast && (
        <div className="toast" role="status">
          <Sparkles size={14} style={{ color: 'var(--accent)' }} />
          <span>{toast}</span>
        </div>
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
