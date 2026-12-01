import { create } from 'zustand';
import type {
  AgentMode,
  AgentRunRecord,
  ApplicationSettings,
  BacktestRequest,
  BacktestResult,
  DeterministicTrendContext,
  IndicatorCalculationResult,
  IndicatorConfig,
  InstrumentInfo,
  MarketDataset,
  PaperPortfolioSnapshot,
  Timeframe,
} from '../../shared/types.ts';
import { api, type BacktestSummaryItem, type HealthResponse } from '../lib/api.ts';

export type AppPage =
  | 'command-center'
  | 'agent-studio'
  | 'technical-analysis'
  | 'paper-trading'
  | 'strategy-lab'
  | 'settings';

interface AppState {
  activePage: AppPage;
  selectedSymbol: string;
  selectedTimeframe: Timeframe;

  // Data slices
  health: HealthResponse | null;
  settings: ApplicationSettings | null;
  symbols: InstrumentInfo[];
  marketDataset: MarketDataset | null;
  indicators: IndicatorCalculationResult | null;
  trendContext: DeterministicTrendContext | null;
  portfolio: PaperPortfolioSnapshot | null;

  // Agent state
  agentRuns: AgentRunRecord[];
  activeRunId: string | null;
  conversationId: string | null;
  agentLoading: boolean;
  agentError: string | null;

  // Backtest state
  backtestRuns: BacktestSummaryItem[];
  activeBacktest: BacktestResult | null;
  backtestLoading: boolean;
  backtestError: string | null;

  // Global loading & error states
  marketLoading: boolean;
  marketError: string | null;
  bootstrapped: boolean;

  // Actions
  setPage: (page: AppPage) => void;
  bootstrap: () => Promise<void>;
  setInstrument: (symbol: string, timeframe?: Timeframe) => Promise<void>;
  setTimeframe: (timeframe: Timeframe) => Promise<void>;
  refreshMarketAndIndicators: (configOverride?: Partial<IndicatorConfig>) => Promise<void>;
  refreshPortfolio: () => Promise<void>;
  refreshSettings: () => Promise<void>;
  refreshAgentRuns: () => Promise<void>;
  setActiveRunId: (id: string | null) => void;
  sendAgentPrompt: (message: string, modeOverride?: AgentMode) => Promise<AgentRunRecord | null>;
  approveOrderProposal: (runId: string) => Promise<void>;
  rejectOrderProposal: (runId: string) => Promise<void>;
  updateSettingsPatch: (patch: Record<string, unknown>) => Promise<void>;
  executeBacktest: (req: BacktestRequest) => Promise<BacktestResult | null>;
  loadBacktestById: (id: string) => Promise<void>;
}

export const useAppStore = create<AppState>((set, get) => ({
  activePage: 'command-center',
  selectedSymbol: 'NVDA',
  selectedTimeframe: '1h',

  health: null,
  settings: null,
  symbols: [],
  marketDataset: null,
  indicators: null,
  trendContext: null,
  portfolio: null,

  agentRuns: [],
  activeRunId: null,
  conversationId: null,
  agentLoading: false,
  agentError: null,

  backtestRuns: [],
  activeBacktest: null,
  backtestLoading: false,
  backtestError: null,

  marketLoading: false,
  marketError: null,
  bootstrapped: false,

  setPage: (page) => set({ activePage: page }),

  bootstrap: async () => {
    set({ marketLoading: true, marketError: null });
    try {
      const [health, settings, symResp, portfolio, runsResp, btResp] = await Promise.all([
        api.getHealth(),
        api.getSettings(),
        api.getSymbols(),
        api.getPortfolio(),
        api.getAgentRuns(25),
        api.listBacktests(),
      ]);

      const defaultSym =
        symResp.symbols.find((s) => s.symbol === get().selectedSymbol)?.symbol ??
        symResp.symbols[0]?.symbol ??
        'NVDA';

      set({
        health,
        settings,
        symbols: symResp.symbols,
        selectedSymbol: defaultSym,
        portfolio,
        agentRuns: runsResp.runs,
        activeRunId: runsResp.runs[0]?.id ?? null,
        backtestRuns: btResp.runs,
        bootstrapped: true,
      });

      await get().refreshMarketAndIndicators();
    } catch (err) {
      set({
        marketLoading: false,
        marketError: err instanceof Error ? err.message : 'Failed to initialize IndicatorPilot.',
      });
    }
  },

  setInstrument: async (symbol, timeframe) => {
    const nextTf = timeframe ?? get().selectedTimeframe;
    set({ selectedSymbol: symbol, selectedTimeframe: nextTf });
    await get().refreshMarketAndIndicators();
  },

  setTimeframe: async (timeframe) => {
    set({ selectedTimeframe: timeframe });
    await get().refreshMarketAndIndicators();
  },

  refreshMarketAndIndicators: async (configOverride) => {
    const { selectedSymbol, selectedTimeframe, settings } = get();
    set({ marketLoading: true, marketError: null });
    try {
      const [dataset, indResp] = await Promise.all([
        api.getCandles(selectedSymbol, selectedTimeframe, 260, settings?.marketDataProvider),
        api.calculateIndicators({
          symbol: selectedSymbol,
          timeframe: selectedTimeframe,
          limit: 260,
          mode: settings?.marketDataProvider,
          config: configOverride,
        }),
      ]);
      set({
        marketDataset: dataset,
        indicators: indResp.indicators,
        trendContext: indResp.trendContext,
        marketLoading: false,
      });
    } catch (err) {
      set({
        marketLoading: false,
        marketError: err instanceof Error ? err.message : 'Failed to load market candles and indicators.',
      });
    }
  },

  refreshPortfolio: async () => {
    try {
      const portfolio = await api.getPortfolio();
      set({ portfolio });
    } catch {
      // keep existing state on transient error
    }
  },

  refreshSettings: async () => {
    const [settings, health, symResp] = await Promise.all([
      api.getSettings(),
      api.getHealth(),
      api.getSymbols(),
    ]);
    set({ settings, health, symbols: symResp.symbols });
  },

  refreshAgentRuns: async () => {
    const { runs } = await api.getAgentRuns(25);
    set({ agentRuns: runs });
  },

  setActiveRunId: (id) => set({ activeRunId: id }),

  sendAgentPrompt: async (message, modeOverride) => {
    const { selectedSymbol, selectedTimeframe, conversationId } = get();
    set({ agentLoading: true, agentError: null });
    try {
      const run = await api.sendAgentChat({
        conversationId: conversationId ?? undefined,
        symbol: selectedSymbol,
        timeframe: selectedTimeframe,
        message,
        modeOverride,
      });

      set((state) => ({
        agentRuns: [run, ...state.agentRuns.filter((r) => r.id !== run.id)],
        activeRunId: run.id,
        conversationId: run.conversationId,
        agentLoading: false,
        agentError: run.status === 'error' ? run.errorMessage : null,
      }));

      // Refresh portfolio in case autonomous mode executed an order
      await get().refreshPortfolio();
      return run;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to reach Gemini agent endpoint.';
      set({ agentLoading: false, agentError: msg });
      return null;
    }
  },

  approveOrderProposal: async (runId) => {
    set({ agentError: null });
    try {
      const { run, execution } = await api.approveAgentOrder(runId);
      set((state) => ({
        agentRuns: state.agentRuns.map((r) => (r.id === run.id ? run : r)),
        portfolio: execution.portfolio,
      }));
    } catch (err) {
      set({ agentError: err instanceof Error ? err.message : 'Failed to approve order proposal.' });
    }
  },

  rejectOrderProposal: async (runId) => {
    set({ agentError: null });
    try {
      const { run } = await api.rejectAgentOrder(runId);
      set((state) => ({
        agentRuns: state.agentRuns.map((r) => (r.id === run.id ? run : r)),
      }));
    } catch (err) {
      set({ agentError: err instanceof Error ? err.message : 'Failed to reject order proposal.' });
    }
  },

  updateSettingsPatch: async (patch) => {
    const updated = await api.updateSettings(patch);
    const [health, symResp, portfolio] = await Promise.all([
      api.getHealth(),
      api.getSymbols(),
      api.getPortfolio(),
    ]);
    set({ settings: updated, health, symbols: symResp.symbols, portfolio });
    await get().refreshMarketAndIndicators();
  },

  executeBacktest: async (req) => {
    set({ backtestLoading: true, backtestError: null });
    try {
      const result = await api.runBacktest(req);
      const { runs } = await api.listBacktests();
      set({
        activeBacktest: result,
        backtestRuns: runs,
        backtestLoading: false,
      });
      return result;
    } catch (err) {
      set({
        backtestLoading: false,
        backtestError: err instanceof Error ? err.message : 'Backtest execution failed.',
      });
      return null;
    }
  },

  loadBacktestById: async (id) => {
    set({ backtestLoading: true, backtestError: null });
    try {
      const result = await api.getBacktestById(id);
      set({ activeBacktest: result, backtestLoading: false });
    } catch (err) {
      set({
        backtestLoading: false,
        backtestError: err instanceof Error ? err.message : 'Could not load backtest run.',
      });
    }
  },
}));
