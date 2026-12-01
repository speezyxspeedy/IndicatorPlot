import { z } from 'zod';

// ============================================================================
// Market Data & Instrument Types
// ============================================================================

export type InstrumentCategory = 'stocks' | 'crypto' | 'forex' | 'indices';
export type Timeframe = '15m' | '1h' | '4h' | '1d';
export type MarketDataMode = 'demo' | 'csv' | 'external';

export interface InstrumentInfo {
  symbol: string;
  name: string;
  category: InstrumentCategory;
  basePrice: number;
  volatility: number;
  tickSize: number;
  currency: string;
  source: MarketDataMode;
}

export interface Candle {
  timestamp: string; // ISO-8601 UTC string
  time: number;      // Unix timestamp in seconds (for Lightweight Charts)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface MarketDataset {
  symbol: string;
  timeframe: Timeframe;
  provider: string;
  dataMode: MarketDataMode;
  isDemo: boolean;
  seed?: number;
  lastUpdated: string;
  freshness: 'current' | 'historical_demo' | 'historical_csv' | 'stale';
  staleWarning: string | null;
  candleCount: number;
  candles: Candle[];
}

export interface CsvImportValidationError {
  row: number;
  message: string;
}

export interface CsvImportResult {
  symbol: string;
  timeframe: Timeframe;
  importedCount: number;
  rejectedCount: number;
  duplicateCount: number;
  errors: CsvImportValidationError[];
  firstTimestamp: string | null;
  lastTimestamp: string | null;
}

// ============================================================================
// Technical Indicator Types
// ============================================================================

export interface IndicatorConfig {
  smaPeriods: number[];
  emaPeriods: number[];
  rsiPeriod: number;
  macdFast: number;
  macdSlow: number;
  macdSignal: number;
  bbPeriod: number;
  bbStdDev: number;
  atrPeriod: number;
  adxPeriod: number;
  stochRsiPeriod: number;
  stochRsiK: number;
  stochRsiD: number;
  cciPeriod: number;
  stdDevPeriod: number;
  volumeSmaPeriod: number;
}

export const DEFAULT_INDICATOR_CONFIG: IndicatorConfig = {
  smaPeriods: [20, 50, 200],
  emaPeriods: [9, 21, 50, 200],
  rsiPeriod: 14,
  macdFast: 12,
  macdSlow: 26,
  macdSignal: 9,
  bbPeriod: 20,
  bbStdDev: 2,
  atrPeriod: 14,
  adxPeriod: 14,
  stochRsiPeriod: 14,
  stochRsiK: 3,
  stochRsiD: 3,
  cciPeriod: 20,
  stdDevPeriod: 20,
  volumeSmaPeriod: 20,
};

export interface IndicatorSeriesPoint {
  timestamp: string;
  time: number;
  value: number | null;
}

export interface MacdPoint {
  timestamp: string;
  time: number;
  macd: number | null;
  signal: number | null;
  histogram: number | null;
}

export interface BollingerPoint {
  timestamp: string;
  time: number;
  upper: number | null;
  middle: number | null;
  lower: number | null;
  bandwidth: number | null;
}

export interface StochRsiPoint {
  timestamp: string;
  time: number;
  k: number | null;
  d: number | null;
}

export interface AdxPoint {
  timestamp: string;
  time: number;
  adx: number | null;
  plusDi: number | null;
  minusDi: number | null;
}

export interface IndicatorCalculationResult {
  symbol: string;
  timeframe: Timeframe;
  dataMode: MarketDataMode;
  candleCount: number;
  latestTimestamp: string | null;
  status: 'ok' | 'partial' | 'insufficient_data';
  warnings: string[];
  series: {
    sma: Record<string, IndicatorSeriesPoint[]>;
    ema: Record<string, IndicatorSeriesPoint[]>;
    rsi: IndicatorSeriesPoint[];
    macd: MacdPoint[];
    bollinger: BollingerPoint[];
    atr: IndicatorSeriesPoint[];
    adx: AdxPoint[];
    stochRsi: StochRsiPoint[];
    cci: IndicatorSeriesPoint[];
    stdDev: IndicatorSeriesPoint[];
    vwap: IndicatorSeriesPoint[];
    obv: IndicatorSeriesPoint[];
    volumeSma: IndicatorSeriesPoint[];
  };
  latest: {
    price: number | null;
    sma: Record<string, number | null>;
    ema: Record<string, number | null>;
    rsi: number | null;
    macd: { macd: number | null; signal: number | null; histogram: number | null };
    bollinger: { upper: number | null; middle: number | null; lower: number | null; bandwidth: number | null };
    atr: number | null;
    adx: { adx: number | null; plusDi: number | null; minusDi: number | null };
    stochRsi: { k: number | null; d: number | null };
    cci: number | null;
    stdDev: number | null;
    vwap: number | null;
    obv: number | null;
    volumeSma: number | null;
    volume: number | null;
  };
}

export interface DeterministicTrendContext {
  symbol: string;
  timeframe: Timeframe;
  timestamp: string | null;
  trend: 'uptrend' | 'downtrend' | 'sideways' | 'insufficient_data';
  momentum: 'overbought' | 'bullish_momentum' | 'neutral' | 'bearish_momentum' | 'oversold' | 'insufficient_data';
  volatility: 'elevated' | 'moderate' | 'compressed' | 'insufficient_data';
  volumeRegime: 'above_average' | 'average' | 'below_average' | 'insufficient_data';
  supportingEvidence: string[];
  indicatorConflicts: string[];
  disclaimer: string;
}

// ============================================================================
// Paper Trading & Risk Types
// ============================================================================

export type OrderSide = 'buy' | 'sell';
export type OrderType = 'market' | 'limit';
export type OrderStatus = 'pending' | 'partially_filled' | 'filled' | 'cancelled' | 'rejected';

export interface RiskLimits {
  maxPositionSizePct: number;        // e.g., 25% of equity
  maxInstrumentExposurePct: number;  // e.g., 35% of equity
  maxOpenPositions: number;          // e.g., 6
  maxOrderValue: number;             // e.g., 25000 USD
  maxDailyLoss: number;              // e.g., 5000 USD
  maxQuantity: number;               // e.g., 10000 units
  cooldownSeconds: number;           // e.g., 5 seconds
}

export const DEFAULT_RISK_LIMITS: RiskLimits = {
  maxPositionSizePct: 25,
  maxInstrumentExposurePct: 35,
  maxOpenPositions: 6,
  maxOrderValue: 25000,
  maxDailyLoss: 5000,
  maxQuantity: 10000,
  cooldownSeconds: 5,
};

export interface PaperAccountConfig {
  initialBalance: number;
  feeBps: number;      // basis points (e.g., 10 = 0.10%)
  slippageBps: number; // basis points (e.g., 5 = 0.05%)
}

export const DEFAULT_PAPER_CONFIG: PaperAccountConfig = {
  initialBalance: 100000,
  feeBps: 10,
  slippageBps: 5,
};

export interface PaperOrder {
  id: string;
  accountId: string;
  symbol: string;
  side: OrderSide;
  orderType: OrderType;
  quantity: number;
  filledQuantity: number;
  limitPrice: number | null;
  fillPrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  fee: number;
  slippage: number;
  status: OrderStatus;
  source: 'manual' | 'agent_approved' | 'agent_autonomous';
  reason: string;
  rejectionReason: string | null;
  idempotencyKey: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaperPosition {
  id: string;
  accountId: string;
  symbol: string;
  side: 'long';
  quantity: number;
  avgEntryPrice: number;
  currentPrice: number;
  marketValue: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
  stopLoss: number | null;
  takeProfit: number | null;
  openedAt: string;
  updatedAt: string;
}

export interface TradeEvent {
  id: string;
  accountId: string;
  orderId: string | null;
  positionId: string | null;
  eventType:
    | 'ORDER_CREATED'
    | 'ORDER_FILLED'
    | 'ORDER_PARTIAL_FILL'
    | 'ORDER_MODIFIED'
    | 'ORDER_CANCELLED'
    | 'ORDER_REJECTED'
    | 'POSITION_OPENED'
    | 'POSITION_CLOSED'
    | 'ACCOUNT_RESET';
  symbol: string | null;
  side: OrderSide | null;
  quantity: number | null;
  price: number | null;
  fee: number;
  realizedPnl: number;
  details: string;
  createdAt: string;
}

export interface RiskCheckItem {
  rule: string;
  passed: boolean;
  message: string;
}

export interface RiskValidationResult {
  approved: boolean;
  rejectionReason: string | null;
  checks: RiskCheckItem[];
  estimatedOrderValue: number;
  estimatedFee: number;
  estimatedSlippage: number;
}

export interface PaperPortfolioSnapshot {
  accountId: string;
  initialBalance: number;
  cashBalance: number;
  positionsValue: number;
  totalEquity: number;
  realizedPnl: number;
  unrealizedPnl: number;
  dailyRealizedPnl: number;
  totalFeesPaid: number;
  openPositionsCount: number;
  pendingOrdersCount: number;
  riskUtilizationPct: number;
  positions: PaperPosition[];
  pendingOrders: PaperOrder[];
  recentOrders: PaperOrder[];
  recentEvents: TradeEvent[];
  config: PaperAccountConfig;
  riskLimits: RiskLimits;
}

// ============================================================================
// Gemini AI Agent Types
// ============================================================================

export type AgentMode = 'analysis_only' | 'confirm_before_execution' | 'paper_autonomy';

export interface ProposedOrder {
  id: string;
  symbol: string;
  side: OrderSide;
  order_type: OrderType;
  quantity: number;
  limit_price: number | null;
  stop_loss: number | null;
  take_profit: number | null;
  reason: string;
  status: 'pending_approval' | 'approved' | 'rejected' | 'executed';
  riskValidation?: RiskValidationResult;
}

export const AgentStructuredResponseSchema = z.object({
  summary: z.string().min(1),
  market_state: z.enum(['bullish', 'bearish', 'neutral', 'mixed', 'insufficient_data']),
  confidence: z.number().min(0).max(100),
  confidence_explanation: z.string().optional(),
  supporting_indicators: z.array(z.string()),
  conflicting_indicators: z.array(z.string()),
  risks: z.array(z.string()),
  suggested_action: z.enum(['hold', 'paper_buy', 'paper_sell', 'wait', 'none']),
  proposed_order: z
    .object({
      symbol: z.string(),
      side: z.enum(['buy', 'sell']),
      order_type: z.enum(['market', 'limit']),
      quantity: z.number().positive(),
      limit_price: z.number().positive().nullable().optional(),
      stop_loss: z.number().positive().nullable().optional(),
      take_profit: z.number().positive().nullable().optional(),
      reason: z.string(),
    })
    .nullable(),
  tools_used: z.array(z.string()),
  data_timestamp: z.string().nullable(),
  data_mode: z.enum(['demo', 'csv', 'external']),
  disclaimer: z.string(),
});

export type AgentStructuredResponse = z.infer<typeof AgentStructuredResponseSchema>;

export interface ToolCallRecord {
  id: string;
  runId: string;
  toolName: string;
  args: Record<string, unknown>;
  result: unknown;
  status: 'success' | 'error' | 'blocked';
  durationMs: number;
  createdAt: string;
}

export interface AgentTimelineEvent {
  id: string;
  timestamp: string;
  type: 'user_request' | 'tool_request' | 'tool_result' | 'risk_check' | 'approval_pending' | 'order_executed' | 'completed' | 'error';
  label: string;
  toolName?: string;
  status: 'info' | 'success' | 'warning' | 'error';
  durationMs?: number;
  details?: unknown;
}

export interface AgentRunRecord {
  id: string;
  conversationId: string;
  symbol: string;
  timeframe: Timeframe;
  mode: AgentMode;
  userMessage: string;
  structuredResponse: AgentStructuredResponse | null;
  proposedOrder: ProposedOrder | null;
  status: 'completed' | 'awaiting_approval' | 'error';
  errorMessage: string | null;
  toolCalls: ToolCallRecord[];
  timeline: AgentTimelineEvent[];
  createdAt: string;
  completedAt: string | null;
}

// ============================================================================
// Backtesting Engine Types
// ============================================================================

export type StrategyType =
  | 'ema_crossover'
  | 'rsi_mean_reversion'
  | 'macd_crossover'
  | 'bollinger_breakout';

export interface BacktestStrategyConfig {
  type: StrategyType;
  fastPeriod?: number;
  slowPeriod?: number;
  rsiPeriod?: number;
  rsiOversold?: number;
  rsiOverbought?: number;
  macdFast?: number;
  macdSlow?: number;
  macdSignal?: number;
  bbPeriod?: number;
  bbStdDev?: number;
  positionSizePct: number; // % of available equity per trade (e.g., 50)
  stopLossPct?: number;    // optional % stop loss
  takeProfitPct?: number;  // optional % take profit
  feeBps: number;
  slippageBps: number;
}

export interface BacktestRequest {
  symbol: string;
  timeframe: Timeframe;
  startDate?: string;
  endDate?: string;
  initialBalance: number;
  strategy: BacktestStrategyConfig;
}

export interface BacktestTrade {
  id: string;
  entryTimestamp: string;
  exitTimestamp: string;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  grossPnl: number;
  fees: number;
  netPnl: number;
  returnPct: number;
  durationBars: number;
  entryReason: string;
  exitReason: string;
}

export interface EquityPoint {
  timestamp: string;
  time: number;
  equity: number;
  drawdownPct: number;
}

export interface BacktestMetrics {
  initialBalance: number;
  finalEquity: number;
  netReturnPct: number;
  maxDrawdownPct: number;
  winRatePct: number;
  profitFactor: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  avgReturnPct: number;
  avgWinningTrade: number;
  avgLosingTrade: number;
  avgDurationBars: number;
  totalFees: number;
}

export interface BacktestResult {
  id: string;
  symbol: string;
  timeframe: Timeframe;
  dataMode: MarketDataMode;
  startDate: string | null;
  endDate: string | null;
  strategy: BacktestStrategyConfig;
  metrics: BacktestMetrics;
  equityCurve: EquityPoint[];
  trades: BacktestTrade[];
  warnings: string[];
  methodologyNote: string;
  createdAt: string;
}

// ============================================================================
// Application Settings & Health Types
// ============================================================================

export interface ApplicationSettings {
  agentMode: AgentMode;
  agentPaused: boolean;
  marketDataProvider: MarketDataMode;
  demoSeed: number;
  paperConfig: PaperAccountConfig;
  riskLimits: RiskLimits;
  indicatorConfig: IndicatorConfig;
  geminiConfigured: boolean;
  geminiModel: string;
  externalProviderConfigured: boolean;
  externalProviderName: string;
}
