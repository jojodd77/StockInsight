export type Stock = {
  code: string;
  name: string;
  market: string;
  industry: string;
  price: number;
  previous_close: number;
  change: number;
  change_percent: number;
  open: number;
  high: number;
  low: number;
  volume: number;
  market_cap?: string;
  pe_ttm?: number;
  pb?: number;
  turnover_rate?: number;
};

export type CatalogStock = Stock & {
  sparkline?: number[];
};

export type Meta = {
  source: string;
  updated_at: string;
  is_mock: boolean;
};

export type Bar = {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  ma5: number | null;
  ma10?: number | null;
  ma20: number | null;
  boll_upper: number | null;
  boll_lower: number | null;
  rsi: number | null;
  macd_dif?: number | null;
  macd_dea?: number | null;
  macd_hist?: number | null;
  pct_change?: number;
  vol_ratio?: number;
  vol_surge?: boolean;
  limit_flag?: 'UP' | 'DOWN' | null;
};

export type IntradayPoint = {
  time: string;
  datetime: string;
  price: number;
  avg: number;
  volume: number;
};

export type IntradayData = {
  code: string;
  name: string;
  pre_close: number;
  points: IntradayPoint[];
  is_mock: boolean;
};

export type CapitalFlowDay = {
  date: string;
  main_net: number;
  super_net: number;
  large_net: number;
  medium_net: number;
  small_net: number;
  main_ratio: number;
};

export type CapitalFlowData = {
  code: string;
  days: CapitalFlowDay[];
  total_main_net: number;
  unit: string;
  is_mock: boolean;
};

export type BenchmarkData = {
  code: string;
  benchmark_name: string;
  period: string;
  stock_return: number;
  index_return: number | null;
  alpha: number | null;
  has_reliable_benchmark?: boolean;
  series: { date: string; stock_pct: number; index_pct: number | null; alpha: number | null }[];
  is_mock: boolean;
};

export type AlignedNewsItem = {
  evidence_id: string;
  title: string;
  source: string;
  published_at: string;
  delta_hours: number;
  decay_w: number;
  event: string;
  event_label: string;
  polarity_score: number;
  impact_intensity: number;
  half_life_bars: number;
  url: string;
};

export type MultimodalFusionData = {
  code: string;
  name: string;
  is_mock: boolean;
  forecast_headline: {
    verdict: string;
    tone: 'up' | 'down';
    combined_up_prob_pct: number;
    current_price: number;
    ml_5d_price: number;
    ml_5d_ret_pct: number | null;
    path_10d_median_price: number;
    path_10d_low_price: number;
    path_10d_high_price: number;
    plain_reason: string;
  };
  ml_model: {
    model_name: string;
    model_trained?: boolean;
    horizon_days: number;
    train_samples: number;
    l2_alpha: number;
    pred_up_prob_pct: number | null;
    pred_ret_pct: number | null;
    pred_target_price: number;
    pred_direction: string;
    feature_weights: {
      name: string;
      modality: '场内' | '场外';
      weight: number;
      importance_pct: number;
    }[];
  };
  alignment: {
    anchor_time: string;
    anchor_date: string;
    bar_cutoff_date?: string;
    is_intraday_cutoff?: boolean;
    assertion_passed: boolean;
    assertion_rule: string;
    aligned_news_count: number;
    excluded_future_count: number;
    hist_bars_used: number;
    decay_lambda: number;
  };
  external_features: {
    S_ext: number;
    I_ext: number;
    D_ext: number;
    bull_news_ratio: number;
    news_count: number;
  };
  market_paths: {
    anchor_price: number;
    horizon: number;
    n_paths: number;
    hist_dates: string[];
    hist_closes: number[];
    future_labels: string[];
    paths: number[][];
    median_path: number[];
    q05_path: number[];
    q25_path: number[];
    q75_path: number[];
    q95_path: number[];
    stats: {
      mu_ret: number;
      mu_ret_pct: number;
      sigma_vol: number;
      sigma_vol_pct: number;
      p_up_kit: number;
      p_up_kit_pct: number;
      q05_pct: number;
      q25_pct: number;
      q50_pct: number;
      q75_pct: number;
      q95_pct: number;
      q05_price: number;
      q25_price: number;
      q75_price: number;
      q95_price: number;
    };
  };
  fusion_score: {
    Z_in: number;
    Z_ext: number;
    vol_gate: number;
    P_fusion: number;
    P_fusion_pct: number;
    CSI: number;
    csi_zone: string;
    formula: string;
  };
  quadrant: {
    id: 'I' | 'II' | 'III' | 'IV';
    title: string;
    action: string;
    tone: string;
  };
  debate: {
    shared_evidence_count: number;
    bull: { role: string; stance: string; evidence_ids: string[]; arguments: string[] };
    bear: { role: string; stance: string; evidence_ids: string[]; arguments: string[] };
    judge: { role: string; bull_weight: number; bear_weight: number; verdict: string; conditions: string[] };
  };
  market_swarm?: {
    agent_count: number;
    protocol: string;
    as_of: string;
    mu_swarm: number;
    h_norm: number;
    polar: number;
    p_buy_pct: number;
    p_hold_pct: number;
    p_sell_pct: number;
    buy_count: number;
    hold_count: number;
    sell_count: number;
    trimmed_target_pos_pct: number;
    risk_budget_p_max_pct: number;
    regime: string;
    regime_tone: 'bull' | 'bear' | 'neutral';
    archetypes: {
      archetype: string;
      feature_mask: string;
      buy_count: number;
      hold_count: number;
      sell_count: number;
      net_consensus: number;
    }[];
  };
  causal_graph: {
    categories: string[];
    nodes: { id: string; name: string; detail: string; category: number; polarity: number; value: number }[];
    links: { source: string; target: string; lag_hours: number; intensity: number; label: string }[];
    note: string;
  };
  ablation: {
    evaluated?: boolean;
    reason?: string | null;
    folds: {
      fold: string;
      train_range: string;
      val_range: string;
      samples: number;
      news_only: number;
      market_only: number;
      fusion: number;
    }[];
    summary: { news_only: number | null; market_only: number | null; fusion: number | null };
    gain_vs_market: number | null;
    gain_vs_news: number | null;
  };
  aligned_news: AlignedNewsItem[];
  trading_signal?: {
    action: '买入' | '卖出' | '观望';
    action_en: 'BUY' | 'SELL' | 'HOLD';
    position_advice: string;
    reason: string;
    structured_reasons?: {
      dimension: string;
      status: 'bull' | 'bear' | 'neutral';
      metric: string;
      detail: string;
      evidence_ref: string;
    }[];
    invalidation_condition?: string;
    rule_summary: string;
    stop_loss_ref: number;
    take_profit_ref: number;
    tail_risk_ref: number;
    as_of: string;
  };
  report: {
    summary: string;
    engine: string;
    disclaimer: string;
  };
};

export type Quotes = {
  code: string;
  bars: Bar[];
  volume_unit: string;
  adjustment: string;
  data_version: string;
};

export type News = {
  id: string;
  code: string;
  title: string;
  type: string;
  summary: string;
  raw: string;
  cleaned: string;
  sentiment: number;
  source: string;
  published_at: string;
  content_scope: string;
  original_url: null;
  is_mock: boolean;
};

export type Analysis = {
  code: string;
  name: string;
  score: number;
  verdict: string;
  summary: string;
  factors: {
    key: string;
    name: string;
    weight: number;
    value: number;
    contribution: number;
    reason: string;
  }[];
  risks: string[];
  as_of: string;
  data_version: string;
  rule_version: string;
};

export type Backtest = {
  code: string;
  name: string;
  params: Record<string, number | string>;
  equity: { date: string; strategy: number; benchmark: number }[];
  trades: {
    action: string;
    signal_date: string;
    date: string;
    price: number;
    quantity: number;
    cost: number;
    reason: string;
  }[];
  metrics: {
    total_return: number;
    max_drawdown: number;
    benchmark_return: number;
    win_rate: number | null;
    trades: number;
    final_assets: number;
    cash: number;
    shares: number;
  };
  start: string;
  end: string;
  assumptions: string[];
  data_version: string;
  strategy_version: string;
  snapshot: string;
  no_trade_reason: string | null;
};

export type MultimodalBacktestPoint = {
  date: string;
  close: number;
  strategy: number;
  buy_hold: number;
  hs300: number | null;
  strategy_equity: number;
  buy_hold_equity: number;
  hs300_equity: number | null;
  strategy_ret_pct: number;
  buy_hold_ret_pct: number;
  hs300_ret_pct: number | null;
  drawdown_pct: number;
  csi: number;
  s_ext: number;
  ml_prob_pct: number | null;
  combined_prob_pct: number;
  news_count: number;
  news_status: string;
  position_pct: number;
  signal: '买入' | '卖出' | '观望';
  signal_en?: 'BUY' | 'SELL' | 'HOLD';
  executed: '买入' | '卖出' | null;
  reason: string;
};

export type MultimodalBacktestTrade = {
  action: 'BUY' | 'SELL';
  action_label: '买入' | '卖出';
  signal_date: string;
  date: string;
  price: number;
  quantity: number;
  fee: number;
  pnl: number | null;
  pnl_pct: number | null;
  csi: number;
  s_ext: number;
  ml_prob_pct?: number;
  news_status?: string;
  reason: string;
};

export type MultimodalBacktestData = {
  code: string;
  name: string;
  is_mock: boolean;
  has_real_hs300: boolean;
  causal_verified: boolean;
  repro_hash?: string;
  train_warmup_start?: string;
  train_warmup_end?: string;
  unified_engine?: string;
  start: string;
  end: string;
  trading_days?: number;
  params: {
    capital: number;
    position: number;
    position_mode?: 'fixed' | 'vol_target';
    stop_loss: number;
    take_profit: number;
    buy_csi_threshold: number;
    sell_csi_threshold: number;
    fee_bps: number;
    slippage_bps: number;
  };
  latest_signal: {
    action: '买入' | '卖出' | '观望';
    date: string;
    price: number;
    csi: number;
    s_ext: number;
    ml_prob_pct?: number;
    combined_prob_pct?: number;
    sentiment_source: string;
    ma5: number;
    ma20: number;
    rsi: number;
    macd: number;
    position_advice: string;
    reason: string;
  };
  metrics: {
    total_return_pct: number;
    net_profit: number;
    final_equity: number;
    annualized_return_pct: number;
    buy_hold_return_pct: number;
    hs300_return_pct: number | null;
    excess_vs_hs300_pct: number | null;
    excess_vs_buy_hold_pct: number;
    max_drawdown_pct: number;
    win_rate_pct: number | null;
    profit_loss_ratio: number | null;
    sharpe_ratio: number;
    trades: number;
    total_orders: number;
    total_fees: number;
    news_coverage_days: number;
    walkforward_retrains: number;
  };
  equity: MultimodalBacktestPoint[];
  trades: MultimodalBacktestTrade[];
  risk_alerts: { level: 'high' | 'medium' | 'low' | 'info'; level_label?: string; title: string; detail: string }[];
};

export type RecordItem = {
  id: string;
  code: string;
  kind: string;
  created_at: string;
  payload: Analysis | Backtest | MultimodalBacktestData;
};

export type Holding = {
  code: string;
  name: string;
  industry: string;
  shares: number;
  avg_cost: number;
  updated_at: string;
  price: number;
  market_value: number;
  cost_value: number;
  pnl: number;
  pnl_pct: number;
  day_pnl: number;
};

export type ScreenerItem = {
  code: string;
  name: string;
  industry: string;
  market: string;
  price: number;
  change_percent: number;
  market_cap: string;
  pe_ttm: number;
  pb: number;
  turnover_rate: number;
  ma5: number;
  ma20: number;
  rsi: number | null;
  macd_hist: number | null;
  vol_ratio: number;
  golden_cross: boolean;
  above_ma20: boolean;
  score: number;
  verdict: string;
};

export type AiDiagnosis = {
  code: string;
  name: string;
  headline: string;
  bullets: string[];
  disclaimer: string;
  metrics: {
    close: number;
    ma5: number;
    ma20: number;
    rsi: number;
    macd_hist: number;
    boll_upper: number;
    boll_lower: number;
  };
};

export type IntelItem = {
  id: number;
  stock_code: string;
  source: string;
  media: string;
  title: string;
  raw_title: string;
  raw_content: string;
  clean_content: string;
  url: string;
  content_hash: string;
  hot_score: number;
  published_at: string;
  fetched_at: string;
};

export type IntelFetchStats = {
  query: string;
  fetched: number;
  inserted: number;
  skipped: number;
  total: number;
  fetched_at: string;
  sources: string[];
  warning?: string;
};

export type IntelSubscription = {
  id: number;
  query: string;
  label: string;
  sources: string[];
  interval_minutes: number;
  enabled: boolean;
  last_fetched_at: string;
  created_at: string;
  item_count: number;
};

export type Envelope<T> = {
  data: T;
  meta: Meta;
  error: { code: string; message: string } | null;
};

export const isRemoteApi = Boolean(import.meta.env.VITE_API_BASE_URL);
export const configuredTimeout = Number(import.meta.env.VITE_API_TIMEOUT_MS);
export const apiTimeoutMs =
  Number.isFinite(configuredTimeout) && configuredTimeout >= 1000
    ? Math.min(configuredTimeout, 120000)
    : isRemoteApi
      ? 90000
      : 12000;

export async function api<T>(path: string, options: RequestInit = {}): Promise<Envelope<T>> {
  const root = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
  const timeout = AbortSignal.timeout(apiTimeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  try {
    const response = await fetch(`${root}${path}`, {
      ...options,
      signal,
      headers: {
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
    });
    const result = (await response.json()) as Envelope<T>;
    if (!response.ok || result.data === null) {
      throw new Error(result.error?.message || `服务返回错误（${response.status}）`);
    }
    return result;
  } catch (err) {
    if (options.signal?.aborted) throw err;
    if (timeout.aborted) {
      throw new Error(
        isRemoteApi
          ? '云端服务响应超时，可能正在唤醒，请稍后点击重试。'
          : '请求超时，请检查后端服务并重试。',
      );
    }
    if (err instanceof TypeError || err instanceof SyntaxError) {
      throw new Error(
        isRemoteApi
          ? '云端服务暂未就绪或连接失败，可能正在唤醒，请稍后点击重试。'
          : '无法连接后端服务，请确认 API（8000 端口）已启动后重试。',
      );
    }
    throw err;
  }
}

export function download(name: string, data: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const money = (value?: number | null) =>
  value == null
    ? '—'
    : value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const signed = (value: number) => {
  const clean = Math.abs(value) < 0.005 ? 0 : value;
  return `${clean > 0 ? '+' : ''}${clean.toFixed(2)}`;
};

export const stamp = (value: string) => value.replace('T', ' ').slice(0, 16);

export const formatVolume = (vol?: number | null) => {
  if (vol == null) return '—';
  if (vol >= 10000) return `${(vol / 10000).toFixed(2)} 万手`;
  return `${vol.toLocaleString('zh-CN')} 手`;
};
