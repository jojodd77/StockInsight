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
  index_return: number;
  alpha: number;
  series: { date: string; stock_pct: number; index_pct: number; alpha: number }[];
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
    ml_5d_ret_pct: number;
    path_10d_median_price: number;
    path_10d_low_price: number;
    path_10d_high_price: number;
    plain_reason: string;
  };
  ml_model: {
    model_name: string;
    horizon_days: number;
    train_samples: number;
    l2_alpha: number;
    pred_up_prob_pct: number;
    pred_ret_pct: number;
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
  causal_graph: {
    categories: string[];
    nodes: { id: string; name: string; detail: string; category: number; polarity: number; value: number }[];
    links: { source: string; target: string; lag_hours: number; intensity: number; hit_rate: number; label: string }[];
    note: string;
  };
  ablation: {
    folds: {
      fold: string;
      train_range: string;
      val_range: string;
      samples: number;
      news_only: number;
      market_only: number;
      fusion: number;
    }[];
    summary: { news_only: number; market_only: number; fusion: number };
    gain_vs_market: number;
    gain_vs_news: number;
  };
  aligned_news: AlignedNewsItem[];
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

export type RecordItem = {
  id: string;
  code: string;
  kind: string;
  created_at: string;
  payload: Analysis | Backtest;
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

export const signed = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(2)}`;

export const stamp = (value: string) => value.replace('T', ' ').slice(0, 16);

export const formatVolume = (vol?: number | null) => {
  if (vol == null) return '—';
  if (vol >= 10000) return `${(vol / 10000).toFixed(2)} 万手`;
  return `${vol.toLocaleString('zh-CN')} 手`;
};
