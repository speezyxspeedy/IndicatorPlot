import type {
  AgentMode,
  AgentRunRecord,
  ApplicationSettings,
  BacktestRequest,
  BacktestResult,
  CsvImportResult,
  DeterministicTrendContext,
  IndicatorCalculationResult,
  IndicatorConfig,
  InstrumentInfo,
  MarketDataMode,
  MarketDataset,
  OrderSide,
  OrderType,
  PaperOrder,
  PaperPortfolioSnapshot,
  RiskValidationResult,
  Timeframe,
  ToolCallRecord,
} from '../../shared/types.ts';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers ?? {}),
    },
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const errMsg =
      data?.error?.message ||
      data?.riskValidation?.rejectionReason ||
      `Request failed with status ${res.status}`;
    const errCode = data?.error?.code || 'HTTP_ERROR';
    throw new ApiError(res.status, errCode, errMsg);
  }
  return data as T;
}

export interface HealthResponse {
  status: string;
  service: string;
  timestamp: string;
  database: string;
  marketDataProvider: MarketDataMode;
  geminiConfigured: boolean;
  geminiModel: string;
  simulationModeOnly: boolean;
}

export interface IndicatorCalculateResponse {
  dataset: Omit<MarketDataset, 'candles'>;
  indicators: IndicatorCalculationResult;
  trendContext: DeterministicTrendContext;
}

export interface PaperOrderApiResponse {
  order: PaperOrder;
  riskValidation: RiskValidationResult;
  duplicateDetected: boolean;
  portfolio: PaperPortfolioSnapshot;
}

export interface BacktestSummaryItem {
  id: string;
  symbol: string;
  timeframe: Timeframe;
  strategyType: string;
  netReturnPct: number;
  maxDrawdownPct: number;
  winRatePct: number;
  totalTrades: number;
  createdAt: string;
}

export const api = {
  getHealth(): Promise<HealthResponse> {
    return requestJson('/api/health');
  },

  getSymbols(): Promise<{ activeMode: MarketDataMode; symbols: InstrumentInfo[] }> {
    return requestJson('/api/market/symbols');
  },

  getCandles(symbol: string, timeframe: Timeframe, limit = 260, mode?: MarketDataMode): Promise<MarketDataset> {
    const params = new URLSearchParams({
      symbol,
      timeframe,
      limit: String(limit),
      ...(mode ? { mode } : {}),
    });
    return requestJson(`/api/market/candles?${params.toString()}`);
  },

  importCsv(payload: { symbol: string; timeframe: Timeframe; csvText: string }): Promise<CsvImportResult> {
    return requestJson('/api/market/import-csv', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  calculateIndicators(payload: {
    symbol: string;
    timeframe: Timeframe;
    limit?: number;
    mode?: MarketDataMode;
    config?: Partial<IndicatorConfig>;
  }): Promise<IndicatorCalculateResponse> {
    return requestJson('/api/indicators/calculate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  sendAgentChat(payload: {
    conversationId?: string;
    symbol: string;
    timeframe: Timeframe;
    message: string;
    modeOverride?: AgentMode;
  }): Promise<AgentRunRecord> {
    return requestJson('/api/agent/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getAgentRuns(limit = 25): Promise<{ runs: AgentRunRecord[] }> {
    return requestJson(`/api/agent/runs?limit=${limit}`);
  },

  getAgentToolCalls(limit = 50): Promise<{ toolCalls: ToolCallRecord[] }> {
    return requestJson(`/api/agent/tool-calls?limit=${limit}`);
  },

  approveAgentOrder(runId: string): Promise<{ run: AgentRunRecord; execution: PaperOrderApiResponse }> {
    return requestJson(`/api/agent/runs/${encodeURIComponent(runId)}/approve`, { method: 'POST' });
  },

  rejectAgentOrder(runId: string): Promise<{ run: AgentRunRecord }> {
    return requestJson(`/api/agent/runs/${encodeURIComponent(runId)}/reject`, { method: 'POST' });
  },

  getPortfolio(): Promise<PaperPortfolioSnapshot> {
    return requestJson('/api/paper/account');
  },

  previewPaperOrder(payload: {
    symbol: string;
    side: OrderSide;
    orderType: OrderType;
    quantity: number;
    limitPrice?: number | null;
    stopLoss?: number | null;
    takeProfit?: number | null;
  }): Promise<RiskValidationResult> {
    return requestJson('/api/paper/orders/preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async createPaperOrder(payload: {
    symbol: string;
    side: OrderSide;
    orderType: OrderType;
    quantity: number;
    limitPrice?: number | null;
    stopLoss?: number | null;
    takeProfit?: number | null;
    reason?: string;
    idempotencyKey?: string;
  }): Promise<PaperOrderApiResponse> {
    const res = await fetch('/api/paper/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    // 422 returns structured riskValidation + rejected order
    if (res.status === 422 && data?.order && data?.riskValidation) {
      return data as PaperOrderApiResponse;
    }
    if (!res.ok) {
      throw new ApiError(res.status, data?.error?.code || 'ORDER_ERROR', data?.error?.message || 'Failed to submit order');
    }
    return data as PaperOrderApiResponse;
  },

  modifyPaperOrder(
    orderId: string,
    patch: { quantity?: number; limitPrice?: number; stopLoss?: number | null; takeProfit?: number | null }
  ): Promise<{ order: PaperOrder; portfolio: PaperPortfolioSnapshot }> {
    return requestJson(`/api/paper/orders/${encodeURIComponent(orderId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  cancelPaperOrder(orderId: string): Promise<{ order: PaperOrder; portfolio: PaperPortfolioSnapshot }> {
    return requestJson(`/api/paper/orders/${encodeURIComponent(orderId)}/cancel`, { method: 'POST' });
  },

  closePaperPosition(positionId: string, reason?: string): Promise<PaperOrderApiResponse> {
    return requestJson(`/api/paper/positions/${encodeURIComponent(positionId)}/close`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  resetPaperAccount(initialBalance?: number): Promise<PaperPortfolioSnapshot> {
    return requestJson('/api/paper/reset', {
      method: 'POST',
      body: JSON.stringify({ initialBalance }),
    });
  },

  runBacktest(payload: BacktestRequest): Promise<BacktestResult> {
    return requestJson('/api/backtest/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listBacktests(): Promise<{ runs: BacktestSummaryItem[] }> {
    return requestJson('/api/backtest');
  },

  getBacktestById(id: string): Promise<BacktestResult> {
    return requestJson(`/api/backtest/${encodeURIComponent(id)}`);
  },

  getSettings(): Promise<ApplicationSettings> {
    return requestJson('/api/settings');
  },

  updateSettings(patch: Record<string, unknown>): Promise<ApplicationSettings> {
    return requestJson('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },
};
