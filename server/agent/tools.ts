import crypto from 'node:crypto';
import { Type, type FunctionDeclaration } from '@google/genai';
import { z } from 'zod';
import type {
  AgentMode,
  ProposedOrder,
  StrategyType,
  Timeframe,
} from '../../shared/types.ts';
import type { BacktestingService } from '../backtest/engine.ts';
import type { IndicatorDatabase } from '../db/database.ts';
import {
  analyzeMarketTrend,
  calculateAllIndicators,
  explainIndicatorValue,
} from '../indicators/engine.ts';
import type { MarketDataService } from '../market/provider.ts';
import { sanitizeSymbol } from '../market/provider.ts';
import type { PaperTradingEngine } from '../paper/engine.ts';

// ============================================================================
// Strict Zod Schemas for All 10 Controlled Tools (Never Trust Model Arguments)
// ============================================================================

const TimeframeSchema = z.enum(['15m', '1h', '4h', '1d']);

export const ToolSchemas = {
  get_market_snapshot: z.object({
    symbol: z.string().min(1).max(20),
    timeframe: TimeframeSchema.default('1h'),
    candle_limit: z.number().int().min(5).max(500).default(100),
  }),
  calculate_indicators: z.object({
    symbol: z.string().min(1).max(20),
    timeframe: TimeframeSchema.default('1h'),
    indicators: z.array(z.string().min(1).max(32)).min(1).max(15),
    rsi_period: z.number().int().min(2).max(100).optional(),
    bb_period: z.number().int().min(2).max(100).optional(),
  }),
  analyze_market_trend: z.object({
    symbol: z.string().min(1).max(20),
    timeframe: TimeframeSchema.default('1h'),
  }),
  get_paper_portfolio: z.object({}),
  create_paper_order: z.object({
    symbol: z.string().min(1).max(20),
    side: z.enum(['buy', 'sell']),
    order_type: z.enum(['market', 'limit']),
    quantity: z.number().positive(),
    limit_price: z.number().positive().nullable().optional(),
    stop_loss: z.number().positive().nullable().optional(),
    take_profit: z.number().positive().nullable().optional(),
    reason: z.string().min(3).max(400),
  }),
  modify_paper_order: z.object({
    order_id: z.string().min(4).max(64),
    quantity: z.number().positive().optional(),
    limit_price: z.number().positive().optional(),
    stop_loss: z.number().positive().nullable().optional(),
    take_profit: z.number().positive().nullable().optional(),
  }),
  cancel_paper_order: z.object({
    order_id: z.string().min(4).max(64),
  }),
  close_paper_position: z.object({
    position_id_or_symbol: z.string().min(1).max(64),
    reason: z.string().min(3).max(300).default('AI agent requested simulated position close'),
  }),
  run_backtest: z.object({
    symbol: z.string().min(1).max(20),
    timeframe: TimeframeSchema.default('1h'),
    strategy_type: z.enum(['ema_crossover', 'rsi_mean_reversion', 'macd_crossover', 'bollinger_breakout']),
    fast_period: z.number().int().min(2).max(100).optional(),
    slow_period: z.number().int().min(5).max(300).optional(),
    initial_balance: z.number().min(1000).max(10_000_000).default(100000),
    position_size_pct: z.number().min(5).max(100).default(50),
    start_date: z.string().optional(),
    end_date: z.string().optional(),
  }),
  explain_indicator: z.object({
    symbol: z.string().min(1).max(20),
    timeframe: TimeframeSchema.default('1h'),
    indicator: z.string().min(1).max(40),
  }),
} as const;

export type AllowedToolName = keyof typeof ToolSchemas;

export const ALLOWED_TOOL_NAMES = new Set<string>(Object.keys(ToolSchemas));

// ============================================================================
// Gemini FunctionDeclarations (Passed to @google/genai tools config)
// ============================================================================

export const GEMINI_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'get_market_snapshot',
    description:
      'Retrieve the latest available market candle, data source, freshness status, and recent OHLCV summary for an instrument.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: { type: Type.STRING, description: 'Instrument ticker symbol, e.g. NVDA, BTC-USD, AAPL, EUR/USD, SPX.' },
        timeframe: { type: Type.STRING, description: 'Candle timeframe: 15m, 1h, 4h, or 1d.' },
        candle_limit: { type: Type.INTEGER, description: 'Number of candles to inspect (5 to 500).' },
      },
      required: ['symbol', 'timeframe'],
    },
  },
  {
    name: 'calculate_indicators',
    description:
      'Calculate deterministic technical indicators from the backend calculation engine (sma, ema, macd, adx, rsi, stoch_rsi, cci, bollinger, atr, stddev, vwap, obv, volume_sma).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: { type: Type.STRING, description: 'Instrument symbol.' },
        timeframe: { type: Type.STRING, description: 'Timeframe: 15m, 1h, 4h, or 1d.' },
        indicators: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'List of indicator names to return, e.g. ["rsi", "ema", "macd", "bollinger", "atr"].',
        },
        rsi_period: { type: Type.INTEGER, description: 'Optional RSI period override (default 14).' },
        bb_period: { type: Type.INTEGER, description: 'Optional Bollinger Bands period override (default 20).' },
      },
      required: ['symbol', 'timeframe', 'indicators'],
    },
  },
  {
    name: 'analyze_market_trend',
    description:
      'Run the deterministic multi-indicator regime classifier returning trend, momentum, volatility, volume regime, supporting evidence, and indicator conflicts.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: { type: Type.STRING, description: 'Instrument symbol.' },
        timeframe: { type: Type.STRING, description: 'Timeframe: 15m, 1h, 4h, or 1d.' },
      },
      required: ['symbol', 'timeframe'],
    },
  },
  {
    name: 'get_paper_portfolio',
    description:
      'Retrieve current simulated paper trading account cash, equity, open positions, pending orders, realized/unrealized P&L, and active risk limits.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'create_paper_order',
    description:
      'Propose or submit a simulated educational paper trade order. Subject to agent mode (analysis_only blocks, confirm_before_execution stages for user approval, paper_autonomy executes) and strict server-side risk limits.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: { type: Type.STRING, description: 'Instrument symbol.' },
        side: { type: Type.STRING, description: 'buy or sell.' },
        order_type: { type: Type.STRING, description: 'market or limit.' },
        quantity: { type: Type.NUMBER, description: 'Positive order quantity.' },
        limit_price: { type: Type.NUMBER, description: 'Required when order_type is limit.' },
        stop_loss: { type: Type.NUMBER, description: 'Optional simulated stop-loss price.' },
        take_profit: { type: Type.NUMBER, description: 'Optional simulated take-profit price.' },
        reason: { type: Type.STRING, description: 'Clear technical analysis rationale referencing observed indicators.' },
      },
      required: ['symbol', 'side', 'order_type', 'quantity', 'reason'],
    },
  },
  {
    name: 'modify_paper_order',
    description: 'Modify quantity, limit price, stop-loss, or take-profit of an eligible pending simulated paper order.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        order_id: { type: Type.STRING, description: 'Pending paper order ID.' },
        quantity: { type: Type.NUMBER, description: 'Updated order quantity.' },
        limit_price: { type: Type.NUMBER, description: 'Updated limit price.' },
        stop_loss: { type: Type.NUMBER, description: 'Updated stop-loss price.' },
        take_profit: { type: Type.NUMBER, description: 'Updated take-profit price.' },
      },
      required: ['order_id'],
    },
  },
  {
    name: 'cancel_paper_order',
    description: 'Cancel an eligible pending simulated paper order.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        order_id: { type: Type.STRING, description: 'Pending paper order ID to cancel.' },
      },
      required: ['order_id'],
    },
  },
  {
    name: 'close_paper_position',
    description: 'Close an existing open simulated paper position.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        position_id_or_symbol: { type: Type.STRING, description: 'Position ID or instrument symbol.' },
        reason: { type: Type.STRING, description: 'Reason for closing the simulated position.' },
      },
      required: ['position_id_or_symbol'],
    },
  },
  {
    name: 'run_backtest',
    description: 'Execute a deterministic, zero-look-ahead historical strategy simulation and return performance statistics.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: { type: Type.STRING, description: 'Instrument symbol.' },
        timeframe: { type: Type.STRING, description: 'Timeframe: 15m, 1h, 4h, or 1d.' },
        strategy_type: {
          type: Type.STRING,
          description: 'Strategy rule: ema_crossover, rsi_mean_reversion, macd_crossover, or bollinger_breakout.',
        },
        fast_period: { type: Type.INTEGER, description: 'Fast EMA period (for ema_crossover).' },
        slow_period: { type: Type.INTEGER, description: 'Slow EMA period (for ema_crossover).' },
        initial_balance: { type: Type.NUMBER, description: 'Starting simulated balance (default 100000).' },
        position_size_pct: { type: Type.NUMBER, description: 'Percentage of equity per trade (5 to 100).' },
        start_date: { type: Type.STRING, description: 'Optional ISO start date filter.' },
        end_date: { type: Type.STRING, description: 'Optional ISO end date filter.' },
      },
      required: ['symbol', 'timeframe', 'strategy_type'],
    },
  },
  {
    name: 'explain_indicator',
    description: 'Explain a technical indicator formula, interpretation, limitations, and its current calculated value.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: { type: Type.STRING, description: 'Instrument symbol.' },
        timeframe: { type: Type.STRING, description: 'Timeframe: 15m, 1h, 4h, or 1d.' },
        indicator: { type: Type.STRING, description: 'Indicator ID, e.g. rsi, macd, ema, sma, bollinger, atr, adx, vwap, obv.' },
      },
      required: ['symbol', 'timeframe', 'indicator'],
    },
  },
];

// ============================================================================
// Controlled Tool Executor
// ============================================================================

export interface ToolExecutionContext {
  runId: string;
  agentMode: AgentMode;
  agentPaused: boolean;
  stagedProposedOrder: ProposedOrder | null;
  orderFingerprintsUsed: Set<string>;
}

export interface ToolExecutionOutcome {
  status: 'success' | 'error' | 'blocked';
  result: unknown;
  proposedOrder?: ProposedOrder | null;
}

export class ControlledToolExecutor {
  private db: IndicatorDatabase;
  private marketService: MarketDataService;
  private paperEngine: PaperTradingEngine;
  private backtestService: BacktestingService;

  constructor(
    db: IndicatorDatabase,
    marketService: MarketDataService,
    paperEngine: PaperTradingEngine,
    backtestService: BacktestingService
  ) {
    this.db = db;
    this.marketService = marketService;
    this.paperEngine = paperEngine;
    this.backtestService = backtestService;
  }

  public execute(
    toolName: string,
    rawArgs: Record<string, unknown>,
    ctx: ToolExecutionContext
  ): ToolExecutionOutcome {
    // 1. Strict allowlist enforcement
    if (!ALLOWED_TOOL_NAMES.has(toolName)) {
      return {
        status: 'blocked',
        result: {
          error: `Tool "${toolName}" is not registered in the controlled allowlist.`,
        },
      };
    }

    const schema = ToolSchemas[toolName as AllowedToolName];
    const parsed = schema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return {
        status: 'error',
        result: {
          error: 'Tool argument validation failed.',
          issues: parsed.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
        },
      };
    }

    const args = parsed.data;
    const settings = this.db.getApplicationSettings();

    try {
      switch (toolName as AllowedToolName) {
        case 'get_market_snapshot': {
          const a = args as z.infer<typeof ToolSchemas.get_market_snapshot>;
          const sym = sanitizeSymbol(a.symbol);
          const dataset = this.marketService.getCandles(sym, a.timeframe as Timeframe, a.candle_limit);
          const latestCandle = dataset.candles[dataset.candles.length - 1] ?? null;
          const prevCandle = dataset.candles.length >= 2 ? dataset.candles[dataset.candles.length - 2] : null;
          const changePct =
            latestCandle && prevCandle && prevCandle.close > 0
              ? Number((((latestCandle.close - prevCandle.close) / prevCandle.close) * 100).toFixed(2))
              : null;

          return {
            status: 'success',
            result: {
              symbol: dataset.symbol,
              timeframe: dataset.timeframe,
              data_source: dataset.provider,
              data_mode: dataset.dataMode,
              is_demo: dataset.isDemo,
              freshness: dataset.freshness,
              stale_warning: dataset.staleWarning,
              latest_timestamp: latestCandle?.timestamp ?? null,
              latest_candle: latestCandle,
              bar_change_pct: changePct,
              available_candle_count: dataset.candleCount,
            },
          };
        }

        case 'calculate_indicators': {
          const a = args as z.infer<typeof ToolSchemas.calculate_indicators>;
          const sym = sanitizeSymbol(a.symbol);
          const dataset = this.marketService.getCandles(sym, a.timeframe as Timeframe, 260);
          const calc = calculateAllIndicators(sym, a.timeframe as Timeframe, dataset.dataMode, dataset.candles, {
            ...settings.indicatorConfig,
            ...(a.rsi_period ? { rsiPeriod: a.rsi_period } : {}),
            ...(a.bb_period ? { bbPeriod: a.bb_period } : {}),
          });

          const requested = new Set(a.indicators.map((x) => x.toLowerCase().trim()));
          const selectedValues: Record<string, unknown> = { price: calc.latest.price };
          const allLatest: Record<string, unknown> = {
            sma: calc.latest.sma,
            ema: calc.latest.ema,
            rsi: calc.latest.rsi,
            macd: calc.latest.macd,
            bollinger: calc.latest.bollinger,
            bollinger_bands: calc.latest.bollinger,
            bb: calc.latest.bollinger,
            atr: calc.latest.atr,
            adx: calc.latest.adx,
            stoch_rsi: calc.latest.stochRsi,
            cci: calc.latest.cci,
            stddev: calc.latest.stdDev,
            vwap: calc.latest.vwap,
            obv: calc.latest.obv,
            volume_sma: { volume: calc.latest.volume, volume_sma: calc.latest.volumeSma },
          };

          for (const key of requested) {
            if (key in allLatest) {
              selectedValues[key] = allLatest[key];
            }
          }

          return {
            status: 'success',
            result: {
              symbol: calc.symbol,
              timeframe: calc.timeframe,
              data_mode: calc.dataMode,
              latest_timestamp: calc.latestTimestamp,
              candle_count: calc.candleCount,
              calculation_status: calc.status,
              warnings: calc.warnings,
              values: selectedValues,
            },
          };
        }

        case 'analyze_market_trend': {
          const a = args as z.infer<typeof ToolSchemas.analyze_market_trend>;
          const sym = sanitizeSymbol(a.symbol);
          const dataset = this.marketService.getCandles(sym, a.timeframe as Timeframe, 260);
          const calc = calculateAllIndicators(
            sym,
            a.timeframe as Timeframe,
            dataset.dataMode,
            dataset.candles,
            settings.indicatorConfig
          );
          return {
            status: 'success',
            result: analyzeMarketTrend(calc),
          };
        }

        case 'get_paper_portfolio': {
          const p = this.paperEngine.getPortfolio();
          return {
            status: 'success',
            result: {
              simulated_cash: p.cashBalance,
              total_equity: p.totalEquity,
              realized_pnl: p.realizedPnl,
              unrealized_pnl: p.unrealizedPnl,
              daily_realized_pnl: p.dailyRealizedPnl,
              risk_utilization_pct: p.riskUtilizationPct,
              open_positions: p.positions,
              pending_orders: p.pendingOrders,
              risk_limits: p.riskLimits,
              simulation_notice: 'All balances and orders are 100% simulated paper trading.',
            },
          };
        }

        case 'create_paper_order': {
          const a = args as z.infer<typeof ToolSchemas.create_paper_order>;
          const sym = sanitizeSymbol(a.symbol);

          if (ctx.agentPaused) {
            return {
              status: 'blocked',
              result: {
                blocked: true,
                reason: 'Agent execution is currently PAUSED by the user. No simulated order was created.',
              },
            };
          }

          if (ctx.agentMode === 'analysis_only') {
            return {
              status: 'blocked',
              result: {
                blocked: true,
                mode: 'analysis_only',
                reason: 'Agent is in ANALYSIS ONLY mode. Order creation is disabled; switch to Confirm Before Paper Execution or Paper Autonomy to propose simulated orders.',
              },
            };
          }

          // Duplicate order protection within the same agent turn
          const fingerprint = `${sym}:${a.side}:${a.order_type}:${a.quantity}:${a.limit_price ?? 'mkt'}`;
          if (ctx.orderFingerprintsUsed.has(fingerprint)) {
            return {
              status: 'blocked',
              result: {
                blocked: true,
                reason: 'Duplicate paper order request detected in the same agent turn and prevented.',
              },
            };
          }
          ctx.orderFingerprintsUsed.add(fingerprint);

          const riskValidation = this.paperEngine.previewOrderRisk({
            symbol: sym,
            side: a.side,
            orderType: a.order_type,
            quantity: a.quantity,
            limitPrice: a.limit_price ?? null,
            stopLoss: a.stop_loss ?? null,
            takeProfit: a.take_profit ?? null,
          });

          if (ctx.agentMode === 'confirm_before_execution') {
            const proposed: ProposedOrder = {
              id: `prop_${crypto.randomUUID().slice(0, 10)}`,
              symbol: sym,
              side: a.side,
              order_type: a.order_type,
              quantity: a.quantity,
              limit_price: a.limit_price ?? null,
              stop_loss: a.stop_loss ?? null,
              take_profit: a.take_profit ?? null,
              reason: a.reason,
              status: 'pending_approval',
              riskValidation,
            };
            ctx.stagedProposedOrder = proposed;

            return {
              status: 'success',
              proposedOrder: proposed,
              result: {
                execution_status: 'awaiting_human_approval',
                mode: 'confirm_before_execution',
                proposed_order: proposed,
                risk_validation: riskValidation,
                message: riskValidation.approved
                  ? 'Simulated order staged for explicit human approval. It has NOT been executed yet.'
                  : `Simulated order staged with risk warning: ${riskValidation.rejectionReason}`,
              },
            };
          }

          // MODE C: paper_autonomy (still strictly enforces every risk limit)
          const execRes = this.paperEngine.createOrder({
            symbol: sym,
            side: a.side,
            orderType: a.order_type,
            quantity: a.quantity,
            limitPrice: a.limit_price ?? null,
            stopLoss: a.stop_loss ?? null,
            takeProfit: a.take_profit ?? null,
            reason: a.reason,
            source: 'agent_autonomous',
            idempotencyKey: `${ctx.runId}:${fingerprint}`,
          });

          return {
            status: execRes.riskValidation.approved ? 'success' : 'blocked',
            result: {
              execution_status: execRes.order.status,
              mode: 'paper_autonomy',
              order: execRes.order,
              risk_validation: execRes.riskValidation,
              duplicate_detected: execRes.duplicateDetected,
            },
          };
        }

        case 'modify_paper_order': {
          const a = args as z.infer<typeof ToolSchemas.modify_paper_order>;
          if (ctx.agentMode === 'analysis_only' || ctx.agentPaused) {
            return {
              status: 'blocked',
              result: { error: 'Order modification is blocked while agent is in Analysis Only mode or paused.' },
            };
          }
          const res = this.paperEngine.modifyOrder(a.order_id, {
            quantity: a.quantity,
            limitPrice: a.limit_price,
            stopLoss: a.stop_loss,
            takeProfit: a.take_profit,
          });
          return { status: 'success', result: { order: res.order } };
        }

        case 'cancel_paper_order': {
          const a = args as z.infer<typeof ToolSchemas.cancel_paper_order>;
          if (ctx.agentMode === 'analysis_only' || ctx.agentPaused) {
            return {
              status: 'blocked',
              result: { error: 'Order cancellation is blocked while agent is in Analysis Only mode or paused.' },
            };
          }
          const res = this.paperEngine.cancelOrder(a.order_id);
          return { status: 'success', result: { order: res.order } };
        }

        case 'close_paper_position': {
          const a = args as z.infer<typeof ToolSchemas.close_paper_position>;
          if (ctx.agentMode === 'analysis_only' || ctx.agentPaused) {
            return {
              status: 'blocked',
              result: { error: 'Position closing is blocked while agent is in Analysis Only mode or paused.' },
            };
          }
          const res = this.paperEngine.closePosition(a.position_id_or_symbol, a.reason);
          return {
            status: res.riskValidation.approved ? 'success' : 'blocked',
            result: { order: res.order, risk_validation: res.riskValidation },
          };
        }

        case 'run_backtest': {
          const a = args as z.infer<typeof ToolSchemas.run_backtest>;
          const sym = sanitizeSymbol(a.symbol);
          const bt = this.backtestService.runAndPersist({
            symbol: sym,
            timeframe: a.timeframe as Timeframe,
            startDate: a.start_date,
            endDate: a.end_date,
            initialBalance: a.initial_balance,
            strategy: {
              type: a.strategy_type as StrategyType,
              fastPeriod: a.fast_period ?? 9,
              slowPeriod: a.slow_period ?? 21,
              positionSizePct: a.position_size_pct,
              feeBps: settings.paperConfig.feeBps,
              slippageBps: settings.paperConfig.slippageBps,
            },
          });
          return {
            status: 'success',
            result: {
              backtest_id: bt.id,
              symbol: bt.symbol,
              timeframe: bt.timeframe,
              data_mode: bt.dataMode,
              metrics: bt.metrics,
              total_trades: bt.trades.length,
              warnings: bt.warnings,
              methodology_note: bt.methodologyNote,
            },
          };
        }

        case 'explain_indicator': {
          const a = args as z.infer<typeof ToolSchemas.explain_indicator>;
          const sym = sanitizeSymbol(a.symbol);
          const dataset = this.marketService.getCandles(sym, a.timeframe as Timeframe, 260);
          const calc = calculateAllIndicators(
            sym,
            a.timeframe as Timeframe,
            dataset.dataMode,
            dataset.candles,
            settings.indicatorConfig
          );
          return {
            status: 'success',
            result: explainIndicatorValue(a.indicator, calc),
          };
        }
      }
    } catch (err) {
      return {
        status: 'error',
        result: {
          error: err instanceof Error ? err.message : 'Tool execution error',
        },
      };
    }
  }
}
