import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  DEFAULT_INDICATOR_CONFIG,
  type MarketDataMode,
  type Timeframe,
} from '../shared/types.ts';
import { AgentOrchestrator, type AgentOrchestratorConfig } from './agent/orchestrator.ts';
import { ControlledToolExecutor } from './agent/tools.ts';
import { BacktestingService } from './backtest/engine.ts';
import type { IndicatorDatabase } from './db/database.ts';
import {
  analyzeMarketTrend,
  calculateAllIndicators,
  indicatorRegistry,
} from './indicators/engine.ts';
import { MarketDataService, sanitizeSymbol } from './market/provider.ts';
import { OPENAPI_SPEC } from './openapi.ts';
import { PaperTradingEngine } from './paper/engine.ts';

// ============================================================================
// Validation Schemas
// ============================================================================

const TimeframeEnum = z.enum(['15m', '1h', '4h', '1d']);
const DataModeEnum = z.enum(['demo', 'csv', 'external']);

const ImportCsvBodySchema = z.object({
  symbol: z.string().min(1).max(20),
  timeframe: TimeframeEnum.default('1h'),
  csvText: z.string().min(10).max(1_800_000),
});

const CalculateIndicatorsBodySchema = z.object({
  symbol: z.string().min(1).max(20),
  timeframe: TimeframeEnum.default('1h'),
  limit: z.number().int().min(10).max(1000).default(260),
  mode: DataModeEnum.optional(),
  config: z
    .object({
      smaPeriods: z.array(z.number().int().min(2).max(500)).max(6).optional(),
      emaPeriods: z.array(z.number().int().min(2).max(500)).max(6).optional(),
      rsiPeriod: z.number().int().min(2).max(100).optional(),
      macdFast: z.number().int().min(2).max(100).optional(),
      macdSlow: z.number().int().min(3).max(200).optional(),
      macdSignal: z.number().int().min(2).max(100).optional(),
      bbPeriod: z.number().int().min(2).max(200).optional(),
      bbStdDev: z.number().min(0.5).max(5).optional(),
      atrPeriod: z.number().int().min(2).max(100).optional(),
      adxPeriod: z.number().int().min(2).max(100).optional(),
      stochRsiPeriod: z.number().int().min(2).max(100).optional(),
      cciPeriod: z.number().int().min(2).max(100).optional(),
      volumeSmaPeriod: z.number().int().min(2).max(200).optional(),
    })
    .optional(),
});

const AgentChatBodySchema = z.object({
  conversationId: z.string().max(64).optional(),
  symbol: z.string().min(1).max(20),
  timeframe: TimeframeEnum.default('1h'),
  message: z.string().min(1).max(2000),
  modeOverride: z.enum(['analysis_only', 'confirm_before_execution', 'paper_autonomy']).optional(),
});

const CreateOrderBodySchema = z.object({
  symbol: z.string().min(1).max(20),
  side: z.enum(['buy', 'sell']),
  orderType: z.enum(['market', 'limit']),
  quantity: z.number().positive(),
  limitPrice: z.number().positive().nullable().optional(),
  stopLoss: z.number().positive().nullable().optional(),
  takeProfit: z.number().positive().nullable().optional(),
  reason: z.string().max(400).optional(),
  idempotencyKey: z.string().max(80).nullable().optional(),
});

const ModifyOrderBodySchema = z.object({
  quantity: z.number().positive().optional(),
  limitPrice: z.number().positive().optional(),
  stopLoss: z.number().positive().nullable().optional(),
  takeProfit: z.number().positive().nullable().optional(),
});

const BacktestBodySchema = z.object({
  symbol: z.string().min(1).max(20),
  timeframe: TimeframeEnum.default('1h'),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  initialBalance: z.number().min(1000).max(10_000_000).default(100000),
  strategy: z.object({
    type: z.enum(['ema_crossover', 'rsi_mean_reversion', 'macd_crossover', 'bollinger_breakout']),
    fastPeriod: z.number().int().min(2).max(100).optional(),
    slowPeriod: z.number().int().min(5).max(300).optional(),
    rsiPeriod: z.number().int().min(2).max(100).optional(),
    rsiOversold: z.number().min(5).max(50).optional(),
    rsiOverbought: z.number().min(50).max(95).optional(),
    macdFast: z.number().int().min(2).max(100).optional(),
    macdSlow: z.number().int().min(5).max(200).optional(),
    macdSignal: z.number().int().min(2).max(100).optional(),
    bbPeriod: z.number().int().min(5).max(150).optional(),
    bbStdDev: z.number().min(0.5).max(4).optional(),
    positionSizePct: z.number().min(5).max(100).default(50),
    stopLossPct: z.number().min(0).max(50).optional(),
    takeProfitPct: z.number().min(0).max(200).optional(),
    feeBps: z.number().min(0).max(500).default(10),
    slippageBps: z.number().min(0).max(500).default(5),
  }),
});

const SettingsPatchSchema = z.object({
  agentMode: z.enum(['analysis_only', 'confirm_before_execution', 'paper_autonomy']).optional(),
  agentPaused: z.boolean().optional(),
  marketDataProvider: DataModeEnum.optional(),
  demoSeed: z.number().int().min(1).max(2_147_483_647).optional(),
  paperConfig: z
    .object({
      feeBps: z.number().min(0).max(500).optional(),
      slippageBps: z.number().min(0).max(500).optional(),
    })
    .optional(),
  riskLimits: z
    .object({
      maxPositionSizePct: z.number().min(1).max(100).optional(),
      maxInstrumentExposurePct: z.number().min(1).max(100).optional(),
      maxOpenPositions: z.number().int().min(1).max(50).optional(),
      maxOrderValue: z.number().min(100).max(10_000_000).optional(),
      maxDailyLoss: z.number().min(50).max(10_000_000).optional(),
      maxQuantity: z.number().min(1).max(10_000_000).optional(),
      cooldownSeconds: z.number().int().min(0).max(3600).optional(),
    })
    .optional(),
  indicatorConfig: z
    .object({
      rsiPeriod: z.number().int().min(2).max(100).optional(),
      macdFast: z.number().int().min(2).max(100).optional(),
      macdSlow: z.number().int().min(3).max(200).optional(),
      macdSignal: z.number().int().min(2).max(100).optional(),
      bbPeriod: z.number().int().min(2).max(200).optional(),
      bbStdDev: z.number().min(0.5).max(5).optional(),
      atrPeriod: z.number().int().min(2).max(100).optional(),
      adxPeriod: z.number().int().min(2).max(100).optional(),
      volumeSmaPeriod: z.number().int().min(2).max(200).optional(),
    })
    .optional(),
});

// ============================================================================
// Simple Sliding-Window Rate Limiter (In-Memory)
// ============================================================================

function createRateLimiter(maxRequests: number, windowMs: number) {
  const buckets = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip || 'local';
    const now = Date.now();
    const history = (buckets.get(key) ?? []).filter((ts) => now - ts < windowMs);

    if (history.length >= maxRequests) {
      res.status(429).json({
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Too many requests. Please wait a moment and try again.',
          requestId: res.locals.requestId,
        },
      });
      return;
    }

    history.push(now);
    buckets.set(key, history);
    next();
  };
}

// ============================================================================
// Express API Router Factory
// ============================================================================

export interface ApiContext {
  db: IndicatorDatabase;
  marketService: MarketDataService;
  paperEngine: PaperTradingEngine;
  backtestService: BacktestingService;
  toolExecutor: ControlledToolExecutor;
  orchestrator: AgentOrchestrator;
}

export function createApiApp(
  db: IndicatorDatabase,
  orchestratorConfig?: AgentOrchestratorConfig
): { app: express.Express; context: ApiContext } {
  const marketService = new MarketDataService(db);
  const paperEngine = new PaperTradingEngine(db, marketService);
  const backtestService = new BacktestingService(db, marketService);
  const toolExecutor = new ControlledToolExecutor(db, marketService, paperEngine, backtestService);
  const orchestrator = new AgentOrchestrator(db, marketService, paperEngine, toolExecutor, orchestratorConfig);

  const app = express();
  app.disable('x-powered-by');

  // Request ID & safe security headers
  app.use((req, res, next) => {
    const requestId = `req_${crypto.randomUUID().slice(0, 12)}`;
    res.locals.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Body parsing with explicit size limit (2MB for CSV payloads)
  app.use('/api/market/import-csv', express.json({ limit: '2mb' }));
  app.use('/api', express.json({ limit: '256kb' }));

  const generalLimiter = createRateLimiter(240, 60_000);
  const agentLimiter = createRateLimiter(24, 60_000);

  app.use('/api', generalLimiter);

  const sendError = (res: Response, status: number, code: string, message: string, details?: unknown) => {
    res.status(status).json({
      error: {
        code,
        message,
        ...(details ? { details } : {}),
        requestId: res.locals.requestId,
      },
    });
  };

  // ---- Health & OpenAPI ----
  app.get('/api/health', (_req, res) => {
    const settings = db.getApplicationSettings();
    res.json({
      status: 'healthy',
      service: 'IndicatorPilot',
      timestamp: new Date().toISOString(),
      database: 'sqlite_connected',
      marketDataProvider: settings.marketDataProvider,
      geminiConfigured: settings.geminiConfigured,
      geminiModel: settings.geminiModel,
      simulationModeOnly: true,
    });
  });

  app.get('/api/openapi.json', (_req, res) => {
    res.json(OPENAPI_SPEC);
  });

  // ---- Market Data ----
  app.get('/api/market/symbols', (_req, res) => {
    const settings = db.getApplicationSettings();
    res.json({
      activeMode: settings.marketDataProvider,
      symbols: marketService.getAllSymbols(),
    });
  });

  app.get('/api/market/candles', (req, res) => {
    try {
      const rawSymbol = String(req.query.symbol ?? 'NVDA');
      const symbol = sanitizeSymbol(rawSymbol);
      const tfParsed = TimeframeEnum.safeParse(req.query.timeframe ?? '1h');
      const timeframe: Timeframe = tfParsed.success ? tfParsed.data : '1h';
      const limit = Math.max(10, Math.min(1000, Number(req.query.limit ?? 260) || 260));
      const modeParsed = req.query.mode ? DataModeEnum.safeParse(req.query.mode) : null;
      const mode = modeParsed?.success ? (modeParsed.data as MarketDataMode) : undefined;

      const dataset = marketService.getCandles(symbol, timeframe, limit, mode);
      res.json(dataset);
    } catch (err) {
      sendError(res, 400, 'INVALID_MARKET_REQUEST', err instanceof Error ? err.message : 'Invalid request');
    }
  });

  app.post('/api/market/import-csv', (req, res) => {
    const parsed = ImportCsvBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid CSV import payload.', parsed.error.issues);
      return;
    }

    try {
      const result = marketService.csvProvider.importCsv(
        parsed.data.symbol,
        parsed.data.timeframe,
        parsed.data.csvText
      );
      res.json(result);
    } catch (err) {
      sendError(res, 400, 'CSV_IMPORT_FAILED', err instanceof Error ? err.message : 'Failed to parse CSV');
    }
  });

  // ---- Technical Indicators ----
  app.get('/api/indicators/registry', (_req, res) => {
    res.json({ indicators: indicatorRegistry.list() });
  });

  app.post('/api/indicators/calculate', (req, res) => {
    const parsed = CalculateIndicatorsBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid indicator calculation request.', parsed.error.issues);
      return;
    }

    try {
      const symbol = sanitizeSymbol(parsed.data.symbol);
      const settings = db.getApplicationSettings();
      const dataset = marketService.getCandles(
        symbol,
        parsed.data.timeframe,
        parsed.data.limit,
        parsed.data.mode
      );

      const calc = calculateAllIndicators(
        dataset.symbol,
        dataset.timeframe,
        dataset.dataMode,
        dataset.candles,
        {
          ...settings.indicatorConfig,
          ...(parsed.data.config ?? {}),
        }
      );

      const trendContext = analyzeMarketTrend(calc);
      res.json({
        dataset: {
          symbol: dataset.symbol,
          timeframe: dataset.timeframe,
          provider: dataset.provider,
          dataMode: dataset.dataMode,
          isDemo: dataset.isDemo,
          lastUpdated: dataset.lastUpdated,
          freshness: dataset.freshness,
          staleWarning: dataset.staleWarning,
          candleCount: dataset.candleCount,
        },
        indicators: calc,
        trendContext,
      });
    } catch (err) {
      sendError(res, 400, 'INDICATOR_CALC_ERROR', err instanceof Error ? err.message : 'Indicator calculation failed');
    }
  });

  // ---- Gemini AI Agent ----
  app.post('/api/agent/chat', agentLimiter, async (req, res) => {
    const parsed = AgentChatBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid agent chat request.', parsed.error.issues);
      return;
    }

    try {
      const run = await orchestrator.runTurn({
        conversationId: parsed.data.conversationId,
        symbol: parsed.data.symbol,
        timeframe: parsed.data.timeframe,
        message: parsed.data.message,
        modeOverride: parsed.data.modeOverride,
      });
      res.json(run);
    } catch (err) {
      sendError(res, 500, 'AGENT_EXECUTION_ERROR', err instanceof Error ? err.message : 'Agent run failed');
    }
  });

  app.get('/api/agent/runs', (req, res) => {
    const limit = Math.max(1, Math.min(100, Number(req.query.limit ?? 25) || 25));
    res.json({ runs: orchestrator.listRuns(limit) });
  });

  app.get('/api/agent/runs/:id', (req, res) => {
    const run = orchestrator.getRunById(req.params.id);
    if (!run) {
      sendError(res, 404, 'RUN_NOT_FOUND', 'Agent run not found.');
      return;
    }
    res.json(run);
  });

  app.post('/api/agent/runs/:id/approve', (req, res) => {
    try {
      const result = orchestrator.approveProposedOrder(req.params.id);
      res.json(result);
    } catch (err) {
      sendError(res, 400, 'APPROVAL_FAILED', err instanceof Error ? err.message : 'Failed to approve order');
    }
  });

  app.post('/api/agent/runs/:id/reject', (req, res) => {
    try {
      const run = orchestrator.rejectProposedOrder(req.params.id);
      res.json({ run });
    } catch (err) {
      sendError(res, 400, 'REJECTION_FAILED', err instanceof Error ? err.message : 'Failed to reject order');
    }
  });

  app.get('/api/agent/tool-calls', (req, res) => {
    const limit = Math.max(1, Math.min(100, Number(req.query.limit ?? 50) || 50));
    res.json({ toolCalls: orchestrator.listRecentToolCalls(limit) });
  });

  // ---- Paper Trading Engine ----
  app.get('/api/paper/account', (_req, res) => {
    res.json(paperEngine.getPortfolio());
  });

  app.get('/api/paper/orders', (_req, res) => {
    const portfolio = paperEngine.getPortfolio();
    res.json({
      pendingOrders: portfolio.pendingOrders,
      orders: portfolio.recentOrders,
    });
  });

  app.post('/api/paper/orders/preview', (req, res) => {
    const parsed = CreateOrderBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid order preview payload.', parsed.error.issues);
      return;
    }
    try {
      const risk = paperEngine.previewOrderRisk({
        symbol: parsed.data.symbol,
        side: parsed.data.side,
        orderType: parsed.data.orderType,
        quantity: parsed.data.quantity,
        limitPrice: parsed.data.limitPrice ?? null,
        stopLoss: parsed.data.stopLoss ?? null,
        takeProfit: parsed.data.takeProfit ?? null,
      });
      res.json(risk);
    } catch (err) {
      sendError(res, 400, 'RISK_PREVIEW_ERROR', err instanceof Error ? err.message : 'Risk preview failed');
    }
  });

  app.post('/api/paper/orders', (req, res) => {
    const parsed = CreateOrderBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid paper order payload.', parsed.error.issues);
      return;
    }
    try {
      const result = paperEngine.createOrder({
        symbol: parsed.data.symbol,
        side: parsed.data.side,
        orderType: parsed.data.orderType,
        quantity: parsed.data.quantity,
        limitPrice: parsed.data.limitPrice ?? null,
        stopLoss: parsed.data.stopLoss ?? null,
        takeProfit: parsed.data.takeProfit ?? null,
        reason: parsed.data.reason ?? 'Manual paper order',
        source: 'manual',
        idempotencyKey: parsed.data.idempotencyKey ?? null,
      });

      const status = result.riskValidation.approved ? 201 : 422;
      res.status(status).json(result);
    } catch (err) {
      sendError(res, 400, 'ORDER_CREATION_ERROR', err instanceof Error ? err.message : 'Order creation failed');
    }
  });

  app.patch('/api/paper/orders/:id', (req, res) => {
    const parsed = ModifyOrderBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid order modification payload.', parsed.error.issues);
      return;
    }
    try {
      const result = paperEngine.modifyOrder(req.params.id, parsed.data);
      res.json(result);
    } catch (err) {
      sendError(res, 400, 'ORDER_MODIFY_ERROR', err instanceof Error ? err.message : 'Order modification failed');
    }
  });

  app.post('/api/paper/orders/:id/cancel', (req, res) => {
    try {
      const result = paperEngine.cancelOrder(req.params.id);
      res.json(result);
    } catch (err) {
      sendError(res, 400, 'ORDER_CANCEL_ERROR', err instanceof Error ? err.message : 'Order cancellation failed');
    }
  });

  app.post('/api/paper/positions/:id/close', (req, res) => {
    try {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 300) : 'Manual position close';
      const result = paperEngine.closePosition(req.params.id, reason);
      res.json(result);
    } catch (err) {
      sendError(res, 400, 'POSITION_CLOSE_ERROR', err instanceof Error ? err.message : 'Position close failed');
    }
  });

  app.post('/api/paper/reset', (req, res) => {
    const balance = typeof req.body?.initialBalance === 'number' ? req.body.initialBalance : undefined;
    const portfolio = paperEngine.resetAccount(balance);
    res.json(portfolio);
  });

  // ---- Backtesting Engine ----
  app.post('/api/backtest/run', (req, res) => {
    const parsed = BacktestBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid backtest configuration.', parsed.error.issues);
      return;
    }
    try {
      const result = backtestService.runAndPersist({
        symbol: sanitizeSymbol(parsed.data.symbol),
        timeframe: parsed.data.timeframe,
        startDate: parsed.data.startDate,
        endDate: parsed.data.endDate,
        initialBalance: parsed.data.initialBalance,
        strategy: parsed.data.strategy,
      });
      res.json(result);
    } catch (err) {
      sendError(res, 400, 'BACKTEST_ERROR', err instanceof Error ? err.message : 'Backtest execution failed');
    }
  });

  app.get('/api/backtest', (_req, res) => {
    res.json({ runs: backtestService.listRecentRuns(25) });
  });

  app.get('/api/backtest/:id', (req, res) => {
    const run = backtestService.getRunById(req.params.id);
    if (!run) {
      sendError(res, 404, 'BACKTEST_NOT_FOUND', 'Backtest run not found.');
      return;
    }
    res.json(run);
  });

  // ---- Settings ----
  app.get('/api/settings', (_req, res) => {
    res.json(db.getApplicationSettings());
  });

  app.patch('/api/settings', (req, res) => {
    const parsed = SettingsPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid settings update.', parsed.error.issues);
      return;
    }

    const data = parsed.data;
    if (data.agentMode !== undefined) {
      db.setSetting('agentMode', data.agentMode);
    }
    if (data.agentPaused !== undefined) {
      db.setSetting('agentPaused', data.agentPaused);
    }
    if (data.marketDataProvider !== undefined) {
      db.setSetting('marketDataProvider', data.marketDataProvider);
    }
    if (data.demoSeed !== undefined) {
      db.setSetting('demoSeed', data.demoSeed);
    }
    if (data.paperConfig) {
      paperEngine.updateAccountConfig(data.paperConfig);
    }
    if (data.riskLimits) {
      paperEngine.updateRiskLimits(data.riskLimits);
    }
    if (data.indicatorConfig) {
      const current = db.getApplicationSettings().indicatorConfig;
      const merged = { ...DEFAULT_INDICATOR_CONFIG, ...current, ...data.indicatorConfig };
      db.run(
        `UPDATE indicator_configurations SET config_json = ?, updated_at = ? WHERE id = 'default-indicators'`,
        [JSON.stringify(merged), new Date().toISOString()]
      );
    }

    res.json(db.getApplicationSettings());
  });

  // Safe catch-all API error handler (never expose stack traces)
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'Internal server error';
    res.status(500).json({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: message.slice(0, 240),
        requestId: res.locals.requestId,
      },
    });
  });

  return {
    app,
    context: {
      db,
      marketService,
      paperEngine,
      backtestService,
      toolExecutor,
      orchestrator,
    },
  };
}
