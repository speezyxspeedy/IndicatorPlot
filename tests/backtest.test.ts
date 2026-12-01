import { describe, expect, it } from 'vitest';
import type { BacktestStrategyConfig, Candle } from '../shared/types.ts';
import { runDeterministicBacktest } from '../server/backtest/engine.ts';
import { DemoMarketDataProvider } from '../server/market/provider.ts';

function buildWaveCandles(count: number): Candle[] {
  const baseTime = 1760000000;
  const candles: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const prevPrice = i === 0 ? 100 : candles[i - 1].close;
    const wave = 100 + Math.sin(i / 8) * 18 + i * 0.15;
    const open = Number(prevPrice.toFixed(2));
    const close = Number(wave.toFixed(2));
    const high = Number((Math.max(open, close) + 1.2).toFixed(2));
    const low = Number(Math.max(1, Math.min(open, close) - 1.2).toFixed(2));
    const time = baseTime + i * 3600;
    candles.push({
      timestamp: new Date(time * 1000).toISOString(),
      time,
      open,
      high,
      low,
      close,
      volume: 50000,
    });
  }
  return candles;
}

const DEFAULT_STRATEGY: BacktestStrategyConfig = {
  type: 'ema_crossover',
  fastPeriod: 5,
  slowPeriod: 12,
  positionSizePct: 50,
  feeBps: 10,
  slippageBps: 5,
};

describe('Deterministic Backtesting Engine (Zero Look-Ahead)', () => {
  it('enforces zero look-ahead bias: altering future candles never changes earlier trade entries', () => {
    const candlesA = buildWaveCandles(140);
    const candlesB = candlesA.map((c) => ({ ...c }));

    // Drastically mutate the final 30 candles in dataset B
    for (let i = 110; i < candlesB.length; i++) {
      candlesB[i].open = 350;
      candlesB[i].high = 360;
      candlesB[i].low = 340;
      candlesB[i].close = 355;
    }

    const resA = runDeterministicBacktest({
      symbol: 'TEST',
      timeframe: '1h',
      dataMode: 'demo',
      candles: candlesA,
      initialBalance: 100000,
      strategy: DEFAULT_STRATEGY,
    });

    const resB = runDeterministicBacktest({
      symbol: 'TEST',
      timeframe: '1h',
      dataMode: 'demo',
      candles: candlesB,
      initialBalance: 100000,
      strategy: DEFAULT_STRATEGY,
    });

    const cutoffTs = candlesA[105].timestamp;
    const earlyTradesA = resA.trades.filter((t) => t.exitTimestamp < cutoffTs);
    const earlyTradesB = resB.trades.filter((t) => t.exitTimestamp < cutoffTs);

    expect(earlyTradesA.length).toBeGreaterThan(0);
    expect(earlyTradesB).toEqual(earlyTradesA);
  });

  it('executes orders strictly at bar t+1 OPEN (never bar t close) and applies fees', () => {
    const candles = buildWaveCandles(120);
    const res = runDeterministicBacktest({
      symbol: 'TEST',
      timeframe: '1h',
      dataMode: 'demo',
      candles,
      initialBalance: 100000,
      strategy: { ...DEFAULT_STRATEGY, slippageBps: 0, feeBps: 10 },
    });

    expect(res.trades.length).toBeGreaterThan(0);
    const firstTrade = res.trades[0];
    const entryBar = candles.find((c) => c.timestamp === firstTrade.entryTimestamp);
    expect(entryBar).toBeDefined();
    // With 0 slippage, entryPrice must equal exact open of the execution bar
    expect(firstTrade.entryPrice).toBeCloseTo(entryBar!.open, 4);
    expect(firstTrade.fees).toBeGreaterThan(0);
    expect(res.metrics.totalFees).toBeGreaterThan(0);
  });

  it('is 100% reproducible on identical demo datasets and computes non-negative drawdown', () => {
    const provider = new DemoMarketDataProvider(20260401);
    const dataset = provider.getCandles('NVDA', '1h', 260);

    const run1 = runDeterministicBacktest({
      symbol: 'NVDA',
      timeframe: '1h',
      dataMode: 'demo',
      candles: dataset.candles,
      initialBalance: 100000,
      strategy: DEFAULT_STRATEGY,
    });
    const run2 = runDeterministicBacktest({
      symbol: 'NVDA',
      timeframe: '1h',
      dataMode: 'demo',
      candles: dataset.candles,
      initialBalance: 100000,
      strategy: DEFAULT_STRATEGY,
    });

    expect(run1.metrics).toEqual(run2.metrics);
    expect(run1.trades).toEqual(run2.trades);
    expect(run1.metrics.maxDrawdownPct).toBeGreaterThanOrEqual(0);
  });

  it('handles empty and insufficient datasets gracefully with explicit warnings', () => {
    const emptyRes = runDeterministicBacktest({
      symbol: 'NVDA',
      timeframe: '1h',
      dataMode: 'demo',
      candles: [],
      initialBalance: 100000,
      strategy: DEFAULT_STRATEGY,
    });
    expect(emptyRes.trades.length).toBe(0);
    expect(emptyRes.metrics.finalEquity).toBe(100000);
    expect(emptyRes.warnings.length).toBeGreaterThan(0);

    const shortRes = runDeterministicBacktest({
      symbol: 'NVDA',
      timeframe: '1h',
      dataMode: 'demo',
      candles: buildWaveCandles(12),
      initialBalance: 100000,
      strategy: DEFAULT_STRATEGY,
    });
    expect(shortRes.trades.length).toBe(0);
    expect(shortRes.warnings.some((w) => /Insufficient historical candles/i.test(w))).toBe(true);
  });
});
