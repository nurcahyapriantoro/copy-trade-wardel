export type Side = 'LONG' | 'SHORT';
export type MarginType = 'CROSS' | 'ISOLATED';
export type TradingMode = 'PAPER' | 'LIVE';
export type EntryMode = 'MARKET_GUARD' | 'EXACT_LIMIT' | 'HYBRID';
export type SizingMode = 'PROPORTIONAL_MARGIN' | 'RISK_TO_SL' | 'FIXED_MARGIN';
export type LeverageMode = 'FOLLOW_MASTER' | 'CUSTOM';
export type MarginModeOverride = 'FOLLOW_MASTER' | 'CROSS' | 'ISOLATED';

export interface CoinBalance {
  asset: string;
  walletBalance: number;
  equity: number;
  locked: number;
  priceUsd: number | null;
  valueUsd: number | null;
  liveSymbol: string | null;
}

export interface WalletSnapshot {
  totalEquity: number;
  usdtUsd: number;
  totalWalletBalance: number;
  marginBalance: number;
  maintenanceMargin: number;
  availableBalance: number;
  coins: CoinBalance[];
}

export interface Position {
  symbol: string;
  side: Side;
  size: number;
  entryPrice: number;
  markPrice: number;
  unrealizedProfit: number;
  realizedPnl: number;
  initialMargin: number;
  notional: number;
  leverage: number;
  marginType: MarginType;
  liquidationPrice: number;
  settleCoin: string;
  openedAt: number | null;
  takeProfit: number | null;
  stopLoss: number | null;
}

export interface PortfolioSnapshot {
  fetchedAt: number;
  usdIdr: number | null;
  wallet: WalletSnapshot | null;
  positions: Position[] | null;
  errors: {
    wallet?: string;
    positions?: string;
  };
}

export interface CopySettings {
  enabled: boolean;
  mode: TradingMode;
  entryMode: EntryMode;
  maxUnfavorableDeviationPct: number;
  hybridWaitSeconds: number;
  syncExistingOnStart: boolean;
  sizingMode: SizingMode;
  riskMultiplier: number;
  maxMarginPerTradePct: number;
  maxTotalMarginUsagePct: number;
  riskPerTradePct: number;
  fixedMarginUsdt: number;
  leverageMode: LeverageMode;
  marginModeOverride: MarginModeOverride;
  maxLeverage: number;
  customLeverage: number;
  fallbackStopLossPct: number | null;
  fallbackToMinOrderQty: boolean;
  dailyMaxDrawdownPct: number;
  paperStartingBalance: number;
  pollIntervalMs: number;
}

export const DEFAULT_COPY_SETTINGS: CopySettings = {
  enabled: true,
  mode: 'PAPER',
  entryMode: 'MARKET_GUARD',
  maxUnfavorableDeviationPct: 0.5,
  hybridWaitSeconds: 10,
  syncExistingOnStart: true,
  sizingMode: 'PROPORTIONAL_MARGIN',
  riskMultiplier: 1.0,
  maxMarginPerTradePct: 50,
  maxTotalMarginUsagePct: 100,
  riskPerTradePct: 2,
  fixedMarginUsdt: 25,
  leverageMode: 'FOLLOW_MASTER',
  marginModeOverride: 'FOLLOW_MASTER',
  maxLeverage: 10,
  customLeverage: 5,
  fallbackStopLossPct: null,
  fallbackToMinOrderQty: true,
  dailyMaxDrawdownPct: 10,
  paperStartingBalance: 1000,
  pollIntervalMs: 2500,
};

export type MirrorStatus =
  | 'SYNCED'
  | 'PENDING_LIMIT'
  | 'SKIPPED_DEVIATION'
  | 'SKIPPED_MIN_QTY'
  | 'SKIPPED_RISK_CAP'
  | 'ERROR'
  | 'CLOSED';

export interface MirroredPositionRecord {
  key: string; // `${symbol}:${side}`
  symbol: string;
  side: Side;
  mode: TradingMode;
  status: MirrorStatus;
  skipReason: string | null;
  masterSize: number;
  masterEntryPrice: number;
  masterInitialMargin: number;
  masterTakeProfit: number | null;
  masterStopLoss: number | null;
  ourSize: number;
  ourEntryPrice: number;
  ourInitialMargin: number;
  ourTakeProfit: number | null;
  ourStopLoss: number | null;
  updatedAt: number;
}

export type ExecutionAction =
  | 'STARTUP_SYNC'
  | 'OPEN'
  | 'SCALE_IN'
  | 'PARTIAL_CLOSE'
  | 'CLOSE'
  | 'MODIFY_TPSL'
  | 'SKIP'
  | 'MANUAL_SYNC'
  | 'MANUAL_CLOSE'
  | 'EMERGENCY_STOP'
  | 'ERROR';

export interface ExecutionLogEntry {
  id?: number;
  timestamp: number;
  mode: TradingMode;
  action: ExecutionAction;
  symbol: string;
  side: Side | '-';
  status: 'OK' | 'SKIPPED' | 'FAILED';
  message: string;
  latencyMs: number | null;
  details?: Record<string, unknown>;
}

export interface ComparisonRow {
  key: string;
  symbol: string;
  side: Side;
  master: Position | null;
  ours: Position | null;
  masterMarginPct: number | null;
  ourMarginPct: number | null;
  entryDeviationPct: number | null;
  tpExactMatch: boolean;
  slExactMatch: boolean;
  mirror: MirroredPositionRecord | null;
}

export interface NewsItem {
  id: string;
  source: 'BYBIT_ANNOUNCEMENT' | 'COINTELEGRAPH' | 'COINDESK' | 'DECRYPT' | 'THEBLOCK';
  sourceLabel: string;
  title: string;
  summary: string;
  url: string;
  publishedAt: number;
  matchedSymbols: string[];
  matchedCoins: string[];
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  tags: string[];
}

export interface NewsFeedStatus {
  source: string;
  ok: boolean;
  count: number;
  error?: string;
}

export interface NewsSnapshot {
  lastFetchedAt: number | null;
  activeSymbols: string[];
  statuses: NewsFeedStatus[];
  items: NewsItem[];
}

export interface EngineHealth {
  watcherStatus: 'IDLE' | 'CONNECTING' | 'CONNECTED' | 'AUTH_ERROR' | 'ERROR';
  watcherLastSuccessAt: number | null;
  watcherLastError: string | null;
  watcherLatencyMs: number | null;
  brokerStatus: 'READY' | 'NO_KEY' | 'ERROR';
  brokerLastError: string | null;
  hasBybitCredentials: boolean;
  bybitBaseUrl: string;
  bybitTestnet: boolean;
  hasProxy: boolean;
  usdtOnlyMode: boolean;
  usdtAvailableBalance: number | null;
  usdtMarginBalance: number | null;
  apiPermissions: string[];
  killSwitchTriggered: boolean;
  killSwitchReason: string | null;
  dailyStartEquity: number | null;
  dailyDrawdownPct: number;
}

export interface EngineStateSnapshot {
  updatedAt: number;
  settings: CopySettings;
  health: EngineHealth;
  userPortfolio: PortfolioSnapshot;
  masterPortfolio: PortfolioSnapshot | null;
  comparisonRows: ComparisonRow[];
  recentLogs: ExecutionLogEntry[];
  news: NewsSnapshot;
}
