import crypto from 'node:crypto';
import type {
  BacktestMetrics,
  BacktestRequest,
  BacktestResult,
  BacktestStrategyConfig,
  BacktestTrade,
  Candle,
  EquityPoint,
  MarketDataMode,
  Timeframe,
} from '../../shared/types.ts';
import type { IndicatorDatabase } from '../db/database.ts';
import { calcBollingerBands, calcEMA, calcMACD, calcRSI } from '../indicators/engine.ts';
import type { MarketDataService } from '../market/provider.ts';
import { validateCandle } from '../market/provider.ts';

function round(v: number, decimals = 4): number {
  const f = Math.pow(10, decimals);
  return Math.round(v * f) / f;
}

export interface DeterministicBacktestInput {
  symbol: string;
  timeframe: Timeframe;
  dataMode: MarketDataMode;
  candles: Candle[];
  initialBalance: number;
  strategy: BacktestStrategyConfig;
}

/**
 * Pure deterministic backtest executor with strict zero look-ahead bias.
 *
 * Execution rules:
 * 1. Signals are evaluated ONLY after candle `t` closes using strictly candles `[0..t]`.
 * 2. Signals generated at bar `t` submit a market order that fills strictly at bar `t + 1` OPEN
 *    (plus/minus configured slippage and fees). Never fills at bar `t` close.
 * 3. No overlapping positions (one long position at a time).
 * 4. If stop-loss and take-profit are both touched within the same candle, stop-loss is
 *    applied first (conservative assumption).
 */
export function runDeterministicBacktest(input: DeterministicBacktestInput): BacktestResult {
  const { symbol, timeframe, dataMode, candles, initialBalance, strategy } = input;
  const warnings: string[] = [];

  if (!Number.isFinite(initialBalance) || initialBalance <= 0) {
    throw new Error('Initial balance must be a strictly positive number.');
  }

  for (let i = 0; i < candles.length; i++) {
    const err = validateCandle(candles[i]);
    if (err) {
      throw new Error(`Invalid historical candle at index ${i}: ${err}`);
    }
  }

  const now = new Date().toISOString();
  const id = `bt_${crypto.randomUUID().slice(0, 12)}`;
  const methodologyNote =
    'Zero look-ahead execution: indicator signals computed on bar t close submit simulated market orders executed at bar t+1 open with configured fees and slippage. Historical simulation does not guarantee future performance.';

  if (candles.length < 30) {
    warnings.push(
      `Insufficient historical candles (${candles.length}). At least 30 candles are required for reliable indicator warm-up and signal evaluation.`
    );
    return {
      id,
      symbol,
      timeframe,
      dataMode,
      startDate: candles[0]?.timestamp ?? null,
      endDate: candles[candles.length - 1]?.timestamp ?? null,
      strategy,
      metrics: {
        initialBalance,
        finalEquity: initialBalance,
        netReturnPct: 0,
        maxDrawdownPct: 0,
        winRatePct: 0,
        profitFactor: 0,
        totalTrades: 0,
        winningTrades: 0,
        losingTrades: 0,
        avgReturnPct: 0,
        avgWinningTrade: 0,
        avgLosingTrade: 0,
        avgDurationBars: 0,
        totalFees: 0,
      },
      equityCurve: candles.map((c) => ({
        timestamp: c.timestamp,
        time: c.time,
        equity: initialBalance,
        drawdownPct: 0,
      })),
      trades: [],
      warnings,
      methodologyNote,
      createdAt: now,
    };
  }

  const closes = candles.map((c) => c.close);

  // Precompute strictly causal indicators (value at index i uses only indices 0..i)
  const fastP = strategy.fastPeriod ?? 9;
  const slowP = strategy.slowPeriod ?? 21;
  const rsiP = strategy.rsiPeriod ?? 14;
  const rsiOversold = strategy.rsiOversold ?? 30;
  const rsiOverbought = strategy.rsiOverbought ?? 70;
  const macdFast = strategy.macdFast ?? 12;
  const macdSlow = strategy.macdSlow ?? 26;
  const macdSignal = strategy.macdSignal ?? 9;
  const bbPeriod = strategy.bbPeriod ?? 20;
  const bbStdDev = strategy.bbStdDev ?? 2;

  const fastEma = strategy.type === 'ema_crossover' ? calcEMA(closes, fastP) : [];
  const slowEma = strategy.type === 'ema_crossover' ? calcEMA(closes, slowP) : [];
  const rsi = strategy.type === 'rsi_mean_reversion' ? calcRSI(closes, rsiP) : [];
  const macd = strategy.type === 'macd_crossover' ? calcMACD(closes, macdFast, macdSlow, macdSignal) : null;
  const bb = strategy.type === 'bollinger_breakout' ? calcBollingerBands(closes, bbPeriod, bbStdDev) : null;

  const posSizeFraction = Math.max(0.05, Math.min(1, (strategy.positionSizePct || 50) / 100));
  const feeRate = Math.max(0, strategy.feeBps) / 10000;
  const slipRate = Math.max(0, strategy.slippageBps) / 10000;

  let cash = initialBalance;
  let totalFees = 0;
  let peakEquity = initialBalance;
  let maxDrawdownPct = 0;

  interface OpenPositionState {
    entryIndex: number;
    entryTimestamp: string;
    entryPrice: number;
    quantity: number;
    entryFee: number;
    entryReason: string;
    stopLossPrice: number | null;
    takeProfitPrice: number | null;
  }

  let openPos: OpenPositionState | null = null;
  let pendingAction: { type: 'enter' | 'exit'; reason: string } | null = null;

  const trades: BacktestTrade[] = [];
  const equityCurve: EquityPoint[] = [];

  for (let i = 0; i < candles.length; i++) {
    const bar = candles[i];

    // Step 1: Execute any pending order queued from bar i-1 strictly at bar i OPEN
    if (pendingAction) {
      if (pendingAction.type === 'enter' && !openPos) {
        const fillPrice = round(bar.open * (1 + slipRate), 4);
        const budget = cash * posSizeFraction;
        const maxQty = budget / (fillPrice * (1 + feeRate));
        const quantity = round(maxQty, 6);

        if (quantity > 0) {
          const notional = quantity * fillPrice;
          const entryFee = round(notional * feeRate, 4);
          if (notional + entryFee <= cash + 1e-6) {
            cash = Math.max(0, cash - notional - entryFee);
            totalFees += entryFee;
            openPos = {
              entryIndex: i,
              entryTimestamp: bar.timestamp,
              entryPrice: fillPrice,
              quantity,
              entryFee,
              entryReason: pendingAction.reason,
              stopLossPrice:
                strategy.stopLossPct && strategy.stopLossPct > 0
                  ? round(fillPrice * (1 - strategy.stopLossPct / 100), 4)
                  : null,
              takeProfitPrice:
                strategy.takeProfitPct && strategy.takeProfitPct > 0
                  ? round(fillPrice * (1 + strategy.takeProfitPct / 100), 4)
                  : null,
            };
          }
        }
      } else if (pendingAction.type === 'exit' && openPos) {
        const exitPrice = round(bar.open * (1 - slipRate), 4);
        const exitNotional = openPos.quantity * exitPrice;
        const exitFee = round(exitNotional * feeRate, 4);
        cash += exitNotional - exitFee;
        totalFees += exitFee;

        const grossPnl = (exitPrice - openPos.entryPrice) * openPos.quantity;
        const tradeFees = openPos.entryFee + exitFee;
        const netPnl = grossPnl - tradeFees;
        const costBasis = openPos.entryPrice * openPos.quantity;
        const returnPct = costBasis > 0 ? (netPnl / costBasis) * 100 : 0;

        trades.push({
          id: `tr_${trades.length + 1}`,
          entryTimestamp: openPos.entryTimestamp,
          exitTimestamp: bar.timestamp,
          entryPrice: openPos.entryPrice,
          exitPrice,
          quantity: openPos.quantity,
          grossPnl: round(grossPnl, 2),
          fees: round(tradeFees, 2),
          netPnl: round(netPnl, 2),
          returnPct: round(returnPct, 2),
          durationBars: i - openPos.entryIndex,
          entryReason: openPos.entryReason,
          exitReason: pendingAction.reason,
        });
        openPos = null;
      }
      pendingAction = null;
    }

    // Step 2: Check intra-bar stop-loss / take-profit (conservative: stop-loss checked first)
    if (openPos && i > openPos.entryIndex) {
      let triggeredPrice: number | null = null;
      let triggeredReason = '';

      if (openPos.stopLossPrice !== null && bar.low <= openPos.stopLossPrice) {
        triggeredPrice = Math.min(bar.open, openPos.stopLossPrice);
        triggeredReason = `Stop-loss (${strategy.stopLossPct}%) hit`;
      } else if (openPos.takeProfitPrice !== null && bar.high >= openPos.takeProfitPrice) {
        triggeredPrice = Math.max(bar.open, openPos.takeProfitPrice);
        triggeredReason = `Take-profit (${strategy.takeProfitPct}%) hit`;
      }

      if (triggeredPrice !== null) {
        const exitPrice = round(triggeredPrice * (1 - slipRate), 4);
        const exitNotional = openPos.quantity * exitPrice;
        const exitFee = round(exitNotional * feeRate, 4);
        cash += exitNotional - exitFee;
        totalFees += exitFee;

        const grossPnl = (exitPrice - openPos.entryPrice) * openPos.quantity;
        const tradeFees = openPos.entryFee + exitFee;
        const netPnl = grossPnl - tradeFees;
        const costBasis = openPos.entryPrice * openPos.quantity;

        trades.push({
          id: `tr_${trades.length + 1}`,
          entryTimestamp: openPos.entryTimestamp,
          exitTimestamp: bar.timestamp,
          entryPrice: openPos.entryPrice,
          exitPrice,
          quantity: openPos.quantity,
          grossPnl: round(grossPnl, 2),
          fees: round(tradeFees, 2),
          netPnl: round(netPnl, 2),
          returnPct: round(costBasis > 0 ? (netPnl / costBasis) * 100 : 0, 2),
          durationBars: i - openPos.entryIndex,
          entryReason: openPos.entryReason,
          exitReason: triggeredReason,
        });
        openPos = null;
      }
    }

    // Step 3: Evaluate strategy signal on bar i CLOSE (to be queued for bar i+1 OPEN)
    if (i > 0 && i < candles.length - 1) {
      if (strategy.type === 'ema_crossover') {
        const prevFast = fastEma[i - 1];
        const prevSlow = slowEma[i - 1];
        const curFast = fastEma[i];
        const curSlow = slowEma[i];

        if (prevFast !== null && prevSlow !== null && curFast !== null && curSlow !== null) {
          if (!openPos && prevFast <= prevSlow && curFast > curSlow) {
            pendingAction = { type: 'enter', reason: `EMA(${fastP}) crossed above EMA(${slowP}) on bar close` };
          } else if (openPos && prevFast >= prevSlow && curFast < curSlow) {
            pendingAction = { type: 'exit', reason: `EMA(${fastP}) crossed below EMA(${slowP}) on bar close` };
          }
        }
      } else if (strategy.type === 'rsi_mean_reversion') {
        const prevRsi = rsi[i - 1];
        const curRsi = rsi[i];
        if (prevRsi !== null && curRsi !== null) {
          if (!openPos && prevRsi < rsiOversold && curRsi >= rsiOversold) {
            pendingAction = { type: 'enter', reason: `RSI(${rsiP}) recovered above ${rsiOversold}` };
          } else if (openPos && curRsi >= rsiOverbought) {
            pendingAction = { type: 'exit', reason: `RSI(${rsiP}) reached ${rsiOverbought} overbought zone` };
          }
        }
      } else if (strategy.type === 'macd_crossover' && macd) {
        const prevH = macd.histogram[i - 1];
        const curH = macd.histogram[i];
        if (prevH !== null && curH !== null) {
          if (!openPos && prevH <= 0 && curH > 0) {
            pendingAction = { type: 'enter', reason: 'MACD histogram crossed above zero' };
          } else if (openPos && prevH >= 0 && curH < 0) {
            pendingAction = { type: 'exit', reason: 'MACD histogram crossed below zero' };
          }
        }
      } else if (strategy.type === 'bollinger_breakout' && bb) {
        const upper = bb.upper[i];
        const middle = bb.middle[i];
        if (upper !== null && middle !== null) {
          if (!openPos && bar.close > upper) {
            pendingAction = { type: 'enter', reason: `Close broke above upper Bollinger Band (${round(upper, 2)})` };
          } else if (openPos && bar.close < middle) {
            pendingAction = { type: 'exit', reason: `Close reverted below middle Bollinger Band (${round(middle, 2)})` };
          }
        }
      }
    }

    // Step 4: Mark-to-market equity at bar i close
    const posValue = openPos ? openPos.quantity * bar.close : 0;
    const equity = round(cash + posValue, 2);
    if (equity > peakEquity) peakEquity = equity;
    const drawdownPct = peakEquity > 0 ? round(((peakEquity - equity) / peakEquity) * 100, 2) : 0;
    if (drawdownPct > maxDrawdownPct) maxDrawdownPct = drawdownPct;

    equityCurve.push({
      timestamp: bar.timestamp,
      time: bar.time,
      equity,
      drawdownPct,
    });
  }

  // Close any open position on the final bar for clean accounting
  if (openPos) {
    const lastBar = candles[candles.length - 1];
    const exitPrice = round(lastBar.close * (1 - slipRate), 4);
    const exitNotional = openPos.quantity * exitPrice;
    const exitFee = round(exitNotional * feeRate, 4);
    cash += exitNotional - exitFee;
    totalFees += exitFee;

    const grossPnl = (exitPrice - openPos.entryPrice) * openPos.quantity;
    const tradeFees = openPos.entryFee + exitFee;
    const netPnl = grossPnl - tradeFees;
    const costBasis = openPos.entryPrice * openPos.quantity;

    trades.push({
      id: `tr_${trades.length + 1}`,
      entryTimestamp: openPos.entryTimestamp,
      exitTimestamp: lastBar.timestamp,
      entryPrice: openPos.entryPrice,
      exitPrice,
      quantity: openPos.quantity,
      grossPnl: round(grossPnl, 2),
      fees: round(tradeFees, 2),
      netPnl: round(netPnl, 2),
      returnPct: round(costBasis > 0 ? (netPnl / costBasis) * 100 : 0, 2),
      durationBars: candles.length - 1 - openPos.entryIndex,
      entryReason: openPos.entryReason,
      exitReason: 'End-of-test mark-to-market close',
    });
    openPos = null;
    warnings.push('An open position remained at the end of the dataset and was closed at the final candle close.');
  }

  const finalEquity = round(cash, 2);
  const netReturnPct = round(((finalEquity - initialBalance) / initialBalance) * 100, 2);

  const winners = trades.filter((t) => t.netPnl > 0);
  const losers = trades.filter((t) => t.netPnl <= 0);
  const grossProfit = winners.reduce((s, t) => s + t.netPnl, 0);
  const grossLoss = Math.abs(losers.reduce((s, t) => s + t.netPnl, 0));

  const profitFactor =
    grossLoss > 0 ? round(grossProfit / grossLoss, 2) : grossProfit > 0 ? 99.99 : 0;

  const winRatePct = trades.length > 0 ? round((winners.length / trades.length) * 100, 2) : 0;
  const avgReturnPct =
    trades.length > 0 ? round(trades.reduce((s, t) => s + t.returnPct, 2) / trades.length, 2) : 0;
  const avgWinningTrade =
    winners.length > 0 ? round(grossProfit / winners.length, 2) : 0;
  const avgLosingTrade =
    losers.length > 0 ? round(losers.reduce((s, t) => s + t.netPnl, 0) / losers.length, 2) : 0;
  const avgDurationBars =
    trades.length > 0 ? round(trades.reduce((s, t) => s + t.durationBars, 0) / trades.length, 1) : 0;

  if (trades.length === 0) {
    warnings.push('No strategy entry signals triggered during the selected historical window.');
  }

  const metrics: BacktestMetrics = {
    initialBalance,
    finalEquity,
    netReturnPct,
    maxDrawdownPct,
    winRatePct,
    profitFactor,
    totalTrades: trades.length,
    winningTrades: winners.length,
    losingTrades: losers.length,
    avgReturnPct,
    avgWinningTrade,
    avgLosingTrade,
    avgDurationBars,
    totalFees: round(totalFees, 2),
  };

  return {
    id,
    symbol,
    timeframe,
    dataMode,
    startDate: candles[0].timestamp,
    endDate: candles[candles.length - 1].timestamp,
    strategy,
    metrics,
    equityCurve,
    trades,
    warnings,
    methodologyNote,
    createdAt: now,
  };
}

export class BacktestingService {
  private db: IndicatorDatabase;
  private marketService: MarketDataService;

  constructor(db: IndicatorDatabase, marketService: MarketDataService) {
    this.db = db;
    this.marketService = marketService;
  }

  public runAndPersist(req: BacktestRequest): BacktestResult {
    const dataset = this.marketService.getHistoricalCandles(
      req.symbol,
      req.timeframe,
      req.startDate,
      req.endDate
    );

    const result = runDeterministicBacktest({
      symbol: dataset.symbol,
      timeframe: dataset.timeframe,
      dataMode: dataset.dataMode,
      candles: dataset.candles,
      initialBalance: req.initialBalance,
      strategy: req.strategy,
    });

    this.db.transaction(() => {
      this.db.run(
        `INSERT INTO backtest_runs (
          id, user_id, symbol, timeframe, data_mode, start_date, end_date,
          strategy_json, metrics_json, equity_curve_json, warnings_json, methodology_note, created_at
        ) VALUES (?, 'default-user', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          result.id,
          result.symbol,
          result.timeframe,
          result.dataMode,
          result.startDate,
          result.endDate,
          JSON.stringify(result.strategy),
          JSON.stringify(result.metrics),
          JSON.stringify(result.equityCurve),
          JSON.stringify(result.warnings),
          result.methodologyNote,
          result.createdAt,
        ]
      );

      for (const tr of result.trades) {
        this.db.run(
          `INSERT INTO backtest_trades (
            id, backtest_run_id, entry_timestamp, exit_timestamp, entry_price, exit_price,
            quantity, gross_pnl, fees, net_pnl, return_pct, duration_bars, entry_reason, exit_reason
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            `${result.id}_${tr.id}`,
            result.id,
            tr.entryTimestamp,
            tr.exitTimestamp,
            tr.entryPrice,
            tr.exitPrice,
            tr.quantity,
            tr.grossPnl,
            tr.fees,
            tr.netPnl,
            tr.returnPct,
            tr.durationBars,
            tr.entryReason,
            tr.exitReason,
          ]
        );
      }
    });

    return result;
  }

  public getRunById(id: string): BacktestResult | null {
    const row = this.db.get('SELECT * FROM backtest_runs WHERE id = ?', [id]);
    if (!row) return null;

    const tradeRows = this.db.all('SELECT * FROM backtest_trades WHERE backtest_run_id = ? ORDER BY entry_timestamp ASC', [id]);
    const trades: BacktestTrade[] = tradeRows.map((t) => ({
      id: String(t.id),
      entryTimestamp: String(t.entry_timestamp),
      exitTimestamp: String(t.exit_timestamp),
      entryPrice: Number(t.entry_price),
      exitPrice: Number(t.exit_price),
      quantity: Number(t.quantity),
      grossPnl: Number(t.gross_pnl),
      fees: Number(t.fees),
      netPnl: Number(t.net_pnl),
      returnPct: Number(t.return_pct),
      durationBars: Number(t.duration_bars),
      entryReason: String(t.entry_reason),
      exitReason: String(t.exit_reason),
    }));

    return {
      id: String(row.id),
      symbol: String(row.symbol),
      timeframe: row.timeframe as Timeframe,
      dataMode: row.data_mode as MarketDataMode,
      startDate: row.start_date ? String(row.start_date) : null,
      endDate: row.end_date ? String(row.end_date) : null,
      strategy: JSON.parse(String(row.strategy_json)),
      metrics: JSON.parse(String(row.metrics_json)),
      equityCurve: JSON.parse(String(row.equity_curve_json)),
      trades,
      warnings: JSON.parse(String(row.warnings_json)),
      methodologyNote: String(row.methodology_note),
      createdAt: String(row.created_at),
    };
  }

  public listRecentRuns(limit = 20): Array<{
    id: string;
    symbol: string;
    timeframe: Timeframe;
    strategyType: string;
    netReturnPct: number;
    maxDrawdownPct: number;
    winRatePct: number;
    totalTrades: number;
    createdAt: string;
  }> {
    const rows = this.db.all('SELECT * FROM backtest_runs ORDER BY created_at DESC LIMIT ?', [limit]);
    return rows.map((row) => {
      const strat = JSON.parse(String(row.strategy_json)) as BacktestStrategyConfig;
      const m = JSON.parse(String(row.metrics_json)) as BacktestMetrics;
      return {
        id: String(row.id),
        symbol: String(row.symbol),
        timeframe: row.timeframe as Timeframe,
        strategyType: strat.type,
        netReturnPct: m.netReturnPct,
        maxDrawdownPct: m.maxDrawdownPct,
        winRatePct: m.winRatePct,
        totalTrades: m.totalTrades,
        createdAt: String(row.created_at),
      };
    });
  }
}
