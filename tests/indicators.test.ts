import { describe, expect, it } from 'vitest';
import type { Candle } from '../shared/types.ts';
import {
  calcATR,
  calcBollingerBands,
  calcEMA,
  calcMACD,
  calcRSI,
  calcSMA,
  calculateAllIndicators,
} from '../server/indicators/engine.ts';

function makeCandles(closes: number[]): Candle[] {
  const baseTime = 1760000000;
  return closes.map((close, idx) => {
    const time = baseTime + idx * 3600;
    return {
      timestamp: new Date(time * 1000).toISOString(),
      time,
      open: close - 0.5,
      high: close + 1.5,
      low: Math.max(0.1, close - 1.5),
      close,
      volume: 10000 + idx * 100,
    };
  });
}

describe('Deterministic Technical Indicator Engine', () => {
  it('calculates SMA accurately against known arithmetic means', () => {
    const values = [10, 20, 30, 40, 50];
    const sma3 = calcSMA(values, 3);
    expect(sma3[0]).toBeNull();
    expect(sma3[1]).toBeNull();
    expect(sma3[2]).toBeCloseTo(20, 6);
    expect(sma3[3]).toBeCloseTo(30, 6);
    expect(sma3[4]).toBeCloseTo(40, 6);
  });

  it('calculates EMA accurately using SMA seed and k=2/(N+1)', () => {
    const values = [10, 12, 14, 16, 18];
    const ema3 = calcEMA(values, 3);
    // Seed SMA(10,12,14) = 12; k = 2/(3+1) = 0.5
    // idx 3: 16 * 0.5 + 12 * 0.5 = 14
    // idx 4: 18 * 0.5 + 14 * 0.5 = 16
    expect(ema3[0]).toBeNull();
    expect(ema3[1]).toBeNull();
    expect(ema3[2]).toBeCloseTo(12, 6);
    expect(ema3[3]).toBeCloseTo(14, 6);
    expect(ema3[4]).toBeCloseTo(16, 6);
  });

  it('calculates Wilder RSI accurately on monotonic gains and balanced series', () => {
    const rising = Array.from({ length: 20 }, (_, i) => 100 + i * 2);
    const rsiUp = calcRSI(rising, 14);
    expect(rsiUp[13]).toBeNull();
    expect(rsiUp[14]).toBeCloseTo(100, 4);
    expect(rsiUp[19]).toBeCloseTo(100, 4);

    // Alternating +1 / -1 produces RSI near 50
    const flatOsc = Array.from({ length: 30 }, (_, i) => (i % 2 === 0 ? 100 : 101));
    const rsiMid = calcRSI(flatOsc, 14);
    expect(rsiMid[14]).toBeCloseTo(50, 1);
  });

  it('calculates MACD line, signal, and histogram consistently', () => {
    const closes = Array.from({ length: 60 }, (_, i) => 100 + i * 0.8 + Math.sin(i / 4) * 2);
    const macd = calcMACD(closes, 12, 26, 9);
    expect(macd.macd[24]).toBeNull();
    expect(macd.macd[25]).not.toBeNull();
    expect(macd.signal[32]).toBeNull();
    expect(macd.signal[33]).not.toBeNull();
    const last = closes.length - 1;
    expect(macd.histogram[last]).toBeCloseTo(macd.macd[last]! - macd.signal[last]!, 6);
  });

  it('calculates Bollinger Bands with exact middle SMA and 2-sigma envelope', () => {
    const constant = Array.from({ length: 25 }, () => 50);
    const bbConst = calcBollingerBands(constant, 20, 2);
    expect(bbConst.middle[19]).toBeCloseTo(50, 6);
    expect(bbConst.upper[19]).toBeCloseTo(50, 6);
    expect(bbConst.lower[19]).toBeCloseTo(50, 6);

    const series = [10, 12, 14, 16, 18];
    const bb5 = calcBollingerBands(series, 5, 2);
    // Mean = 14, Variance = (16+4+0+4+16)/5 = 8, StdDev = sqrt(8) = 2.828427
    expect(bb5.middle[4]).toBeCloseTo(14, 5);
    expect(bb5.upper[4]).toBeCloseTo(14 + 2 * Math.sqrt(8), 5);
    expect(bb5.lower[4]).toBeCloseTo(14 - 2 * Math.sqrt(8), 5);
  });

  it('calculates ATR accurately on fixed true-range candles', () => {
    const candles: Candle[] = Array.from({ length: 20 }, (_, i) => {
      const time = 1760000000 + i * 3600;
      return {
        timestamp: new Date(time * 1000).toISOString(),
        time,
        open: 100,
        high: 104,
        low: 96,
        close: 100,
        volume: 5000,
      };
    });
    const atr = calcATR(candles, 14);
    expect(atr[13]).toBeNull();
    expect(atr[14]).toBeCloseTo(8, 6);
    expect(atr[19]).toBeCloseTo(8, 6);
  });

  it('handles insufficient candles by preserving nulls and emitting warnings without fabrication', () => {
    const candles = makeCandles([100, 101, 102, 103, 104]);
    const res = calculateAllIndicators('NVDA', '1h', 'demo', candles);
    expect(res.status).toBe('insufficient_data');
    expect(res.latest.rsi).toBeNull();
    expect(res.latest.macd.macd).toBeNull();
    expect(res.latest.sma['200']).toBeNull();
    expect(res.warnings.length).toBeGreaterThan(0);
  });

  it('rejects invalid candles violating OHLCV invariants', () => {
    const badCandle: Candle = {
      timestamp: '2026-10-01T00:00:00.000Z',
      time: 1790812800,
      open: 100,
      high: 95, // Invalid: high < open
      low: 90,
      close: 99,
      volume: 1000,
    };
    expect(() => calculateAllIndicators('NVDA', '1h', 'demo', [badCandle])).toThrow(/Invalid candle/);
  });
});
