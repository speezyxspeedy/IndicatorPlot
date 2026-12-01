import {
  DEFAULT_INDICATOR_CONFIG,
  type AdxPoint,
  type BollingerPoint,
  type Candle,
  type DeterministicTrendContext,
  type IndicatorCalculationResult,
  type IndicatorConfig,
  type IndicatorSeriesPoint,
  type MacdPoint,
  type MarketDataMode,
  type StochRsiPoint,
  type Timeframe,
} from '../../shared/types.ts';
import { validateCandle } from '../market/provider.ts';

function roundVal(v: number | null, decimals = 4): number | null {
  if (v === null || !Number.isFinite(v)) return null;
  const factor = Math.pow(10, decimals);
  return Math.round(v * factor) / factor;
}

// ============================================================================
// Pure Deterministic Indicator Functions (No NaN leaks, Null when insufficient)
// ============================================================================

export function calcSMA(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;

  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    const val = values[i];
    if (!Number.isFinite(val)) {
      out[i] = null;
      continue;
    }
    sum += val;
    if (i >= period) {
      sum -= values[i - period];
    }
    if (i >= period - 1) {
      out[i] = sum / period;
    }
  }
  return out;
}

export function calcEMA(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;

  // Seed EMA with initial SMA of first `period` valid values
  let seedSum = 0;
  for (let i = 0; i < period; i++) {
    if (!Number.isFinite(values[i])) return out;
    seedSum += values[i];
  }

  const k = 2 / (period + 1);
  let prev = seedSum / period;
  out[period - 1] = prev;

  for (let i = period; i < values.length; i++) {
    const val = values[i];
    if (!Number.isFinite(val)) {
      out[i] = null;
      continue;
    }
    prev = val * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/**
 * Wilder's RSI (standard 14-period smoothing).
 */
export function calcRSI(closes: number[], period = 14): (number | null)[] {
  const out: (number | null)[] = new Array(closes.length).fill(null);
  if (period <= 0 || closes.length <= period) return out;

  let gainSum = 0;
  let lossSum = 0;

  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;

  out[period] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;

    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;

    if (avgLoss === 0) {
      out[i] = avgGain === 0 ? 50 : 100;
    } else {
      const rs = avgGain / avgLoss;
      out[i] = 100 - 100 / (1 + rs);
    }
  }

  return out;
}

export function calcMACD(
  closes: number[],
  fastPeriod = 12,
  slowPeriod = 26,
  signalPeriod = 9
): { macd: (number | null)[]; signal: (number | null)[]; histogram: (number | null)[] } {
  const n = closes.length;
  const macdLine: (number | null)[] = new Array(n).fill(null);
  const signalLine: (number | null)[] = new Array(n).fill(null);
  const histogram: (number | null)[] = new Array(n).fill(null);

  if (fastPeriod <= 0 || slowPeriod <= fastPeriod || signalPeriod <= 0 || n < slowPeriod) {
    return { macd: macdLine, signal: signalLine, histogram };
  }

  const fastEma = calcEMA(closes, fastPeriod);
  const slowEma = calcEMA(closes, slowPeriod);

  const validMacdValues: number[] = [];
  const validIndices: number[] = [];

  for (let i = 0; i < n; i++) {
    const f = fastEma[i];
    const s = slowEma[i];
    if (f !== null && s !== null) {
      const m = f - s;
      macdLine[i] = m;
      validMacdValues.push(m);
      validIndices.push(i);
    }
  }

  if (validMacdValues.length >= signalPeriod) {
    const signalCalc = calcEMA(validMacdValues, signalPeriod);
    for (let j = 0; j < validIndices.length; j++) {
      const idx = validIndices[j];
      const sig = signalCalc[j];
      if (sig !== null && macdLine[idx] !== null) {
        signalLine[idx] = sig;
        histogram[idx] = macdLine[idx]! - sig;
      }
    }
  }

  return { macd: macdLine, signal: signalLine, histogram };
}

export function calcStdDev(values: number[], period = 20): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (period <= 1 || values.length < period) return out;

  for (let i = period - 1; i < values.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      sum += values[j];
    }
    const mean = sum / period;
    let varianceSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = values[j] - mean;
      varianceSum += d * d;
    }
    out[i] = Math.sqrt(varianceSum / period);
  }
  return out;
}

export function calcBollingerBands(
  closes: number[],
  period = 20,
  stdDevMult = 2
): {
  upper: (number | null)[];
  middle: (number | null)[];
  lower: (number | null)[];
  bandwidth: (number | null)[];
} {
  const middle = calcSMA(closes, period);
  const sd = calcStdDev(closes, period);
  const n = closes.length;
  const upper: (number | null)[] = new Array(n).fill(null);
  const lower: (number | null)[] = new Array(n).fill(null);
  const bandwidth: (number | null)[] = new Array(n).fill(null);

  for (let i = 0; i < n; i++) {
    if (middle[i] !== null && sd[i] !== null) {
      const u = middle[i]! + stdDevMult * sd[i]!;
      const l = middle[i]! - stdDevMult * sd[i]!;
      upper[i] = u;
      lower[i] = l;
      bandwidth[i] = middle[i]! !== 0 ? ((u - l) / middle[i]!) * 100 : null;
    }
  }
  return { upper, middle, lower, bandwidth };
}

export function calcATR(candles: Candle[], period = 14): (number | null)[] {
  const n = candles.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (period <= 0 || n < period + 1) return out;

  const tr: number[] = new Array(n).fill(0);
  tr[0] = candles[0].high - candles[0].low;
  for (let i = 1; i < n; i++) {
    const hl = candles[i].high - candles[i].low;
    const hc = Math.abs(candles[i].high - candles[i - 1].close);
    const lc = Math.abs(candles[i].low - candles[i - 1].close);
    tr[i] = Math.max(hl, hc, lc);
  }

  // Wilder's smoothing seeded with simple mean of first `period` true ranges (bars 1..period)
  let sumTr = 0;
  for (let i = 1; i <= period; i++) {
    sumTr += tr[i];
  }
  let prevAtr = sumTr / period;
  out[period] = prevAtr;

  for (let i = period + 1; i < n; i++) {
    prevAtr = (prevAtr * (period - 1) + tr[i]) / period;
    out[i] = prevAtr;
  }

  return out;
}

export function calcADX(
  candles: Candle[],
  period = 14
): { adx: (number | null)[]; plusDi: (number | null)[]; minusDi: (number | null)[] } {
  const n = candles.length;
  const adx: (number | null)[] = new Array(n).fill(null);
  const plusDi: (number | null)[] = new Array(n).fill(null);
  const minusDi: (number | null)[] = new Array(n).fill(null);

  if (period <= 0 || n < period * 2) {
    return { adx, plusDi, minusDi };
  }

  const tr: number[] = new Array(n).fill(0);
  const plusDm: number[] = new Array(n).fill(0);
  const minusDm: number[] = new Array(n).fill(0);

  for (let i = 1; i < n; i++) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;

    plusDm[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDm[i] = downMove > upMove && downMove > 0 ? downMove : 0;

    const hl = candles[i].high - candles[i].low;
    const hc = Math.abs(candles[i].high - candles[i - 1].close);
    const lc = Math.abs(candles[i].low - candles[i - 1].close);
    tr[i] = Math.max(hl, hc, lc);
  }

  let smoothTr = 0;
  let smoothPlusDm = 0;
  let smoothMinusDm = 0;

  for (let i = 1; i <= period; i++) {
    smoothTr += tr[i];
    smoothPlusDm += plusDm[i];
    smoothMinusDm += minusDm[i];
  }

  const dxValues: { idx: number; dx: number }[] = [];

  for (let i = period; i < n; i++) {
    if (i > period) {
      smoothTr = smoothTr - smoothTr / period + tr[i];
      smoothPlusDm = smoothPlusDm - smoothPlusDm / period + plusDm[i];
      smoothMinusDm = smoothMinusDm - smoothMinusDm / period + minusDm[i];
    }

    const pDi = smoothTr > 0 ? (100 * smoothPlusDm) / smoothTr : 0;
    const mDi = smoothTr > 0 ? (100 * smoothMinusDm) / smoothTr : 0;
    plusDi[i] = pDi;
    minusDi[i] = mDi;

    const diSum = pDi + mDi;
    const dx = diSum > 0 ? (100 * Math.abs(pDi - mDi)) / diSum : 0;
    dxValues.push({ idx: i, dx });
  }

  if (dxValues.length >= period) {
    let adxSum = 0;
    for (let j = 0; j < period; j++) {
      adxSum += dxValues[j].dx;
    }
    let prevAdx = adxSum / period;
    adx[dxValues[period - 1].idx] = prevAdx;

    for (let j = period; j < dxValues.length; j++) {
      prevAdx = (prevAdx * (period - 1) + dxValues[j].dx) / period;
      adx[dxValues[j].idx] = prevAdx;
    }
  }

  return { adx, plusDi, minusDi };
}

export function calcStochRSI(
  closes: number[],
  rsiPeriod = 14,
  stochPeriod = 14,
  kSmooth = 3,
  dSmooth = 3
): { k: (number | null)[]; d: (number | null)[] } {
  const n = closes.length;
  const kOut: (number | null)[] = new Array(n).fill(null);
  const dOut: (number | null)[] = new Array(n).fill(null);

  const rsi = calcRSI(closes, rsiPeriod);
  const rawStoch: (number | null)[] = new Array(n).fill(null);

  for (let i = 0; i < n; i++) {
    if (i < rsiPeriod + stochPeriod - 1) continue;
    let minRsi = Infinity;
    let maxRsi = -Infinity;
    let valid = true;
    for (let j = i - stochPeriod + 1; j <= i; j++) {
      const v = rsi[j];
      if (v === null) {
        valid = false;
        break;
      }
      if (v < minRsi) minRsi = v;
      if (v > maxRsi) maxRsi = v;
    }
    if (!valid) continue;
    const range = maxRsi - minRsi;
    rawStoch[i] = range === 0 ? 50 : ((rsi[i]! - minRsi) / range) * 100;
  }

  // Smooth %K
  for (let i = 0; i < n; i++) {
    if (i < kSmooth - 1) continue;
    let sum = 0;
    let count = 0;
    for (let j = i - kSmooth + 1; j <= i; j++) {
      if (rawStoch[j] !== null) {
        sum += rawStoch[j]!;
        count++;
      }
    }
    if (count === kSmooth) {
      kOut[i] = sum / kSmooth;
    }
  }

  // Smooth %D
  for (let i = 0; i < n; i++) {
    if (i < dSmooth - 1) continue;
    let sum = 0;
    let count = 0;
    for (let j = i - dSmooth + 1; j <= i; j++) {
      if (kOut[j] !== null) {
        sum += kOut[j]!;
        count++;
      }
    }
    if (count === dSmooth) {
      dOut[i] = sum / dSmooth;
    }
  }

  return { k: kOut, d: dOut };
}

export function calcCCI(candles: Candle[], period = 20): (number | null)[] {
  const n = candles.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (period <= 0 || n < period) return out;

  const tp = candles.map((c) => (c.high + c.low + c.close) / 3);
  const smaTp = calcSMA(tp, period);

  for (let i = period - 1; i < n; i++) {
    const mean = smaTp[i];
    if (mean === null) continue;
    let devSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      devSum += Math.abs(tp[j] - mean);
    }
    const meanDev = devSum / period;
    out[i] = meanDev === 0 ? 0 : (tp[i] - mean) / (0.015 * meanDev);
  }
  return out;
}

/**
 * Session-anchored VWAP (resets at UTC day boundary for intraday, cumulative for daily).
 */
export function calcVWAP(candles: Candle[], timeframe: Timeframe = '1h'): (number | null)[] {
  const out: (number | null)[] = new Array(candles.length).fill(null);
  let cumPv = 0;
  let cumVol = 0;
  let currentDay = '';

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const dayKey = c.timestamp.slice(0, 10);
    if (timeframe !== '1d' && dayKey !== currentDay) {
      cumPv = 0;
      cumVol = 0;
      currentDay = dayKey;
    }
    const typicalPrice = (c.high + c.low + c.close) / 3;
    cumPv += typicalPrice * c.volume;
    cumVol += c.volume;
    out[i] = cumVol > 0 ? cumPv / cumVol : null;
  }
  return out;
}

export function calcOBV(candles: Candle[]): (number | null)[] {
  const out: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length === 0) return out;

  let obv = 0;
  out[0] = obv;
  for (let i = 1; i < candles.length; i++) {
    if (candles[i].close > candles[i - 1].close) {
      obv += candles[i].volume;
    } else if (candles[i].close < candles[i - 1].close) {
      obv -= candles[i].volume;
    }
    out[i] = obv;
  }
  return out;
}

// ============================================================================
// Extensible Indicator Registry
// ============================================================================

export interface IndicatorDefinition {
  id: string;
  name: string;
  category: 'trend' | 'momentum' | 'volatility' | 'volume';
  description: string;
  formulaSummary: string;
  interpretation: string;
  minCandles: (cfg: IndicatorConfig) => number;
}

export class IndicatorRegistry {
  private definitions = new Map<string, IndicatorDefinition>();

  constructor() {
    this.registerDefaults();
  }

  public register(def: IndicatorDefinition): void {
    this.definitions.set(def.id.toLowerCase(), def);
  }

  public get(id: string): IndicatorDefinition | undefined {
    return this.definitions.get(id.toLowerCase());
  }

  public list(): IndicatorDefinition[] {
    return Array.from(this.definitions.values());
  }

  private registerDefaults(): void {
    const defs: IndicatorDefinition[] = [
      {
        id: 'sma',
        name: 'Simple Moving Average (SMA)',
        category: 'trend',
        description: 'Equal-weighted arithmetic mean of closing prices over N bars.',
        formulaSummary: 'SMA(N) = Sum(Close_i) / N',
        interpretation: 'Price trading above SMA signals upward trend bias; crossovers between fast and slow SMAs highlight structural regime shifts.',
        minCandles: (c) => Math.max(...c.smaPeriods, 20),
      },
      {
        id: 'ema',
        name: 'Exponential Moving Average (EMA)',
        category: 'trend',
        description: 'Recursively weighted moving average giving higher weight to recent closing prices.',
        formulaSummary: 'EMA_t = Close_t * k + EMA_{t-1} * (1 - k), where k = 2 / (N + 1)',
        interpretation: 'Responds faster than SMA to recent price changes. Alignment of EMA 9 > 21 > 50 > 200 characterizes persistent trend structure.',
        minCandles: (c) => Math.max(...c.emaPeriods, 9),
      },
      {
        id: 'macd',
        name: 'Moving Average Convergence Divergence (MACD)',
        category: 'trend',
        description: 'Difference between fast and slow EMAs paired with a smoothed signal line and histogram.',
        formulaSummary: 'MACD = EMA(12) - EMA(26); Signal = EMA(MACD, 9); Histogram = MACD - Signal',
        interpretation: 'Positive histogram indicates bullish momentum expansion; zero-line and signal crossovers track directional shifts.',
        minCandles: (c) => c.macdSlow + c.macdSignal,
      },
      {
        id: 'adx',
        name: 'Average Directional Index (ADX)',
        category: 'trend',
        description: 'Measures trend strength regardless of direction alongside +DI and -DI directional lines.',
        formulaSummary: 'Wilder-smoothed DX derived from +DM, -DM, and True Range',
        interpretation: 'ADX < 20 suggests weak or ranging conditions; ADX > 25 indicates an established trend. Compare +DI vs -DI for direction.',
        minCandles: (c) => c.adxPeriod * 2,
      },
      {
        id: 'rsi',
        name: 'Relative Strength Index (RSI)',
        category: 'momentum',
        description: 'Bounded 0-100 momentum oscillator comparing Wilder-smoothed average gains to average losses.',
        formulaSummary: 'RSI = 100 - 100 / (1 + AvgGain / AvgLoss)',
        interpretation: 'Readings > 70 denote overbought momentum conditions; readings < 30 denote oversold conditions. Strong trends can remain extended.',
        minCandles: (c) => c.rsiPeriod + 1,
      },
      {
        id: 'stoch_rsi',
        name: 'Stochastic RSI',
        category: 'momentum',
        description: 'Applies the Stochastic oscillator formula to RSI values to measure relative momentum positioning.',
        formulaSummary: 'StochRSI = (RSI - MinRSI) / (MaxRSI - MinRSI), smoothed into %K and %D',
        interpretation: 'Sensitive to short-term momentum turns; > 80 indicates upper range exhaustion and < 20 indicates lower range compression.',
        minCandles: (c) => c.rsiPeriod + c.stochRsiPeriod + c.stochRsiK + c.stochRsiD,
      },
      {
        id: 'cci',
        name: 'Commodity Channel Index (CCI)',
        category: 'momentum',
        description: 'Measures deviation of typical price from its statistical mean scaled by mean absolute deviation.',
        formulaSummary: 'CCI = (TP - SMA(TP)) / (0.015 * MeanDeviation)',
        interpretation: 'Readings above +100 reflect strong upside statistical deviation; below -100 reflect downside statistical deviation.',
        minCandles: (c) => c.cciPeriod,
      },
      {
        id: 'bollinger',
        name: 'Bollinger Bands',
        category: 'volatility',
        description: 'Volatility envelope centered on SMA with upper and lower bands offset by N standard deviations.',
        formulaSummary: 'Middle = SMA(20); Upper/Lower = Middle ± 2 * StdDev(20)',
        interpretation: 'Narrow bandwidth indicates volatility compression; price reaching outer bands reflects relative price extremity.',
        minCandles: (c) => c.bbPeriod,
      },
      {
        id: 'atr',
        name: 'Average True Range (ATR)',
        category: 'volatility',
        description: 'Wilder-smoothed average of True Range measuring absolute price volatility per bar.',
        formulaSummary: 'TR = max(H - L, |H - PrevC|, |L - PrevC|); ATR = WilderMA(TR, 14)',
        interpretation: 'Quantifies typical price dispersion for educational stop-loss distance and risk sizing analysis.',
        minCandles: (c) => c.atrPeriod + 1,
      },
      {
        id: 'stddev',
        name: 'Standard Deviation',
        category: 'volatility',
        description: 'Population standard deviation of closing prices over a rolling window.',
        formulaSummary: 'StdDev = sqrt(Mean((Close - SMA)^2))',
        interpretation: 'Higher values indicate wider dispersion of recent closes; low values highlight quiet consolidation.',
        minCandles: (c) => c.stdDevPeriod,
      },
      {
        id: 'vwap',
        name: 'Volume Weighted Average Price (VWAP)',
        category: 'volume',
        description: 'Session-anchored cumulative volume-weighted average of typical price.',
        formulaSummary: 'VWAP = Sum(TP * Volume) / Sum(Volume)',
        interpretation: 'Institutional benchmark price; trading above VWAP suggests buyers are paying above session average value.',
        minCandles: () => 1,
      },
      {
        id: 'obv',
        name: 'On-Balance Volume (OBV)',
        category: 'volume',
        description: 'Cumulative volume flow adding volume on up-close bars and subtracting on down-close bars.',
        formulaSummary: 'OBV_t = OBV_{t-1} + sign(Close_t - Close_{t-1}) * Volume_t',
        interpretation: 'Used to assess whether cumulative volume flow confirms price direction or diverges from it.',
        minCandles: () => 2,
      },
      {
        id: 'volume_sma',
        name: 'Volume Simple Moving Average',
        category: 'volume',
        description: 'Rolling arithmetic average of trading volume over N bars.',
        formulaSummary: 'VolumeSMA(N) = Sum(Volume_i) / N',
        interpretation: 'Comparing current bar volume against Volume SMA identifies elevated participation or quiet sessions.',
        minCandles: (c) => c.volumeSmaPeriod,
      },
    ];

    for (const d of defs) {
      this.register(d);
    }
  }
}

export const indicatorRegistry = new IndicatorRegistry();

// ============================================================================
// Master Indicator Engine Calculation
// ============================================================================

export function calculateAllIndicators(
  symbol: string,
  timeframe: Timeframe,
  dataMode: MarketDataMode,
  candles: Candle[],
  partialConfig?: Partial<IndicatorConfig>
): IndicatorCalculationResult {
  const cfg: IndicatorConfig = {
    ...DEFAULT_INDICATOR_CONFIG,
    ...partialConfig,
  };

  // Strict candle validation before calculation
  for (let i = 0; i < candles.length; i++) {
    const err = validateCandle(candles[i]);
    if (err) {
      throw new Error(`Invalid candle at index ${i} (${candles[i]?.timestamp ?? 'unknown'}): ${err}`);
    }
  }

  const warnings: string[] = [];
  if (candles.length === 0) {
    return {
      symbol,
      timeframe,
      dataMode,
      candleCount: 0,
      latestTimestamp: null,
      status: 'insufficient_data',
      warnings: ['No historical candles available for indicator calculation.'],
      series: {
        sma: {},
        ema: {},
        rsi: [],
        macd: [],
        bollinger: [],
        atr: [],
        adx: [],
        stochRsi: [],
        cci: [],
        stdDev: [],
        vwap: [],
        obv: [],
        volumeSma: [],
      },
      latest: {
        price: null,
        sma: {},
        ema: {},
        rsi: null,
        macd: { macd: null, signal: null, histogram: null },
        bollinger: { upper: null, middle: null, lower: null, bandwidth: null },
        atr: null,
        adx: { adx: null, plusDi: null, minusDi: null },
        stochRsi: { k: null, d: null },
        cci: null,
        stdDev: null,
        vwap: null,
        obv: null,
        volumeSma: null,
        volume: null,
      },
    };
  }

  const closes = candles.map((c) => c.close);
  const volumes = candles.map((c) => c.volume);

  const mapSeries = (vals: (number | null)[], decimals = 4): IndicatorSeriesPoint[] =>
    candles.map((c, idx) => ({
      timestamp: c.timestamp,
      time: c.time,
      value: roundVal(vals[idx], decimals),
    }));

  const smaSeries: Record<string, IndicatorSeriesPoint[]> = {};
  const latestSma: Record<string, number | null> = {};
  for (const period of cfg.smaPeriods) {
    const raw = calcSMA(closes, period);
    smaSeries[String(period)] = mapSeries(raw);
    latestSma[String(period)] = roundVal(raw[raw.length - 1], 4);
    if (candles.length < period) {
      warnings.push(`Insufficient candles (${candles.length}) for SMA(${period}); values remain null.`);
    }
  }

  const emaSeries: Record<string, IndicatorSeriesPoint[]> = {};
  const latestEma: Record<string, number | null> = {};
  for (const period of cfg.emaPeriods) {
    const raw = calcEMA(closes, period);
    emaSeries[String(period)] = mapSeries(raw);
    latestEma[String(period)] = roundVal(raw[raw.length - 1], 4);
    if (candles.length < period) {
      warnings.push(`Insufficient candles (${candles.length}) for EMA(${period}); values remain null.`);
    }
  }

  const rsiRaw = calcRSI(closes, cfg.rsiPeriod);
  if (candles.length <= cfg.rsiPeriod) {
    warnings.push(`Insufficient candles (${candles.length}) for RSI(${cfg.rsiPeriod}).`);
  }

  const macdRaw = calcMACD(closes, cfg.macdFast, cfg.macdSlow, cfg.macdSignal);
  if (candles.length < cfg.macdSlow + cfg.macdSignal) {
    warnings.push(`Insufficient candles (${candles.length}) for full MACD(${cfg.macdFast},${cfg.macdSlow},${cfg.macdSignal}) signal line.`);
  }

  const bbRaw = calcBollingerBands(closes, cfg.bbPeriod, cfg.bbStdDev);
  const atrRaw = calcATR(candles, cfg.atrPeriod);
  const adxRaw = calcADX(candles, cfg.adxPeriod);
  const stochRaw = calcStochRSI(closes, cfg.rsiPeriod, cfg.stochRsiPeriod, cfg.stochRsiK, cfg.stochRsiD);
  const cciRaw = calcCCI(candles, cfg.cciPeriod);
  const stdDevRaw = calcStdDev(closes, cfg.stdDevPeriod);
  const vwapRaw = calcVWAP(candles, timeframe);
  const obvRaw = calcOBV(candles);
  const volSmaRaw = calcSMA(volumes, cfg.volumeSmaPeriod);

  const macdSeries: MacdPoint[] = candles.map((c, idx) => ({
    timestamp: c.timestamp,
    time: c.time,
    macd: roundVal(macdRaw.macd[idx], 5),
    signal: roundVal(macdRaw.signal[idx], 5),
    histogram: roundVal(macdRaw.histogram[idx], 5),
  }));

  const bollingerSeries: BollingerPoint[] = candles.map((c, idx) => ({
    timestamp: c.timestamp,
    time: c.time,
    upper: roundVal(bbRaw.upper[idx], 4),
    middle: roundVal(bbRaw.middle[idx], 4),
    lower: roundVal(bbRaw.lower[idx], 4),
    bandwidth: roundVal(bbRaw.bandwidth[idx], 4),
  }));

  const adxSeries: AdxPoint[] = candles.map((c, idx) => ({
    timestamp: c.timestamp,
    time: c.time,
    adx: roundVal(adxRaw.adx[idx], 2),
    plusDi: roundVal(adxRaw.plusDi[idx], 2),
    minusDi: roundVal(adxRaw.minusDi[idx], 2),
  }));

  const stochSeries: StochRsiPoint[] = candles.map((c, idx) => ({
    timestamp: c.timestamp,
    time: c.time,
    k: roundVal(stochRaw.k[idx], 2),
    d: roundVal(stochRaw.d[idx], 2),
  }));

  const lastIdx = candles.length - 1;
  const lastCandle = candles[lastIdx];

  const status: 'ok' | 'partial' | 'insufficient_data' =
    candles.length < 15 ? 'insufficient_data' : warnings.length > 0 ? 'partial' : 'ok';

  return {
    symbol,
    timeframe,
    dataMode,
    candleCount: candles.length,
    latestTimestamp: lastCandle.timestamp,
    status,
    warnings,
    series: {
      sma: smaSeries,
      ema: emaSeries,
      rsi: mapSeries(rsiRaw, 2),
      macd: macdSeries,
      bollinger: bollingerSeries,
      atr: mapSeries(atrRaw, 4),
      adx: adxSeries,
      stochRsi: stochSeries,
      cci: mapSeries(cciRaw, 2),
      stdDev: mapSeries(stdDevRaw, 4),
      vwap: mapSeries(vwapRaw, 4),
      obv: mapSeries(obvRaw, 0),
      volumeSma: mapSeries(volSmaRaw, 0),
    },
    latest: {
      price: lastCandle.close,
      sma: latestSma,
      ema: latestEma,
      rsi: roundVal(rsiRaw[lastIdx], 2),
      macd: {
        macd: roundVal(macdRaw.macd[lastIdx], 5),
        signal: roundVal(macdRaw.signal[lastIdx], 5),
        histogram: roundVal(macdRaw.histogram[lastIdx], 5),
      },
      bollinger: {
        upper: roundVal(bbRaw.upper[lastIdx], 4),
        middle: roundVal(bbRaw.middle[lastIdx], 4),
        lower: roundVal(bbRaw.lower[lastIdx], 4),
        bandwidth: roundVal(bbRaw.bandwidth[lastIdx], 4),
      },
      atr: roundVal(atrRaw[lastIdx], 4),
      adx: {
        adx: roundVal(adxRaw.adx[lastIdx], 2),
        plusDi: roundVal(adxRaw.plusDi[lastIdx], 2),
        minusDi: roundVal(adxRaw.minusDi[lastIdx], 2),
      },
      stochRsi: {
        k: roundVal(stochRaw.k[lastIdx], 2),
        d: roundVal(stochRaw.d[lastIdx], 2),
      },
      cci: roundVal(cciRaw[lastIdx], 2),
      stdDev: roundVal(stdDevRaw[lastIdx], 4),
      vwap: roundVal(vwapRaw[lastIdx], 4),
      obv: roundVal(obvRaw[lastIdx], 0),
      volumeSma: roundVal(volSmaRaw[lastIdx], 0),
      volume: lastCandle.volume,
    },
  };
}

// ============================================================================
// Deterministic Market Trend Context (TOOL 3: analyze_market_trend)
// ============================================================================

export function analyzeMarketTrend(calc: IndicatorCalculationResult): DeterministicTrendContext {
  const { latest, candleCount, symbol, timeframe, latestTimestamp } = calc;

  if (candleCount < 20 || latest.price === null) {
    return {
      symbol,
      timeframe,
      timestamp: latestTimestamp,
      trend: 'insufficient_data',
      momentum: 'insufficient_data',
      volatility: 'insufficient_data',
      volumeRegime: 'insufficient_data',
      supportingEvidence: [`Only ${candleCount} candle(s) available; at least 20 candles are required for multi-indicator regime classification.`],
      indicatorConflicts: [],
      disclaimer: 'Deterministic indicator classification for educational analysis only. Not a prediction or financial advice.',
    };
  }

  const evidence: string[] = [];
  const conflicts: string[] = [];

  const price = latest.price;
  const ema9 = latest.ema['9'] ?? null;
  const ema21 = latest.ema['21'] ?? null;
  const ema50 = latest.ema['50'] ?? null;
  const sma50 = latest.sma['50'] ?? null;
  const adxVal = latest.adx.adx;
  const rsiVal = latest.rsi;
  const macdHist = latest.macd.histogram;
  const bbBw = latest.bollinger.bandwidth;
  const atrVal = latest.atr;
  const vol = latest.volume;
  const volSma = latest.volumeSma;

  // 1. Trend Classification
  let trendScore = 0;
  if (ema9 !== null && ema21 !== null) {
    if (ema9 > ema21) {
      trendScore += 1;
      evidence.push(`EMA(9) (${ema9}) is above EMA(21) (${ema21}), indicating short-term upward alignment.`);
    } else if (ema9 < ema21) {
      trendScore -= 1;
      evidence.push(`EMA(9) (${ema9}) is below EMA(21) (${ema21}), indicating short-term downward alignment.`);
    }
  }
  if (ema50 !== null) {
    if (price > ema50) {
      trendScore += 1;
      evidence.push(`Close (${price}) is trading above EMA(50) (${ema50}).`);
    } else if (price < ema50) {
      trendScore -= 1;
      evidence.push(`Close (${price}) is trading below EMA(50) (${ema50}).`);
    }
  } else if (sma50 !== null) {
    trendScore += price > sma50 ? 1 : -1;
  }

  let trend: DeterministicTrendContext['trend'] = 'sideways';
  if (adxVal !== null && adxVal < 18) {
    trend = 'sideways';
    evidence.push(`ADX (${adxVal}) is below 18, indicating weak directional trend strength.`);
    if (Math.abs(trendScore) >= 2) {
      conflicts.push(`Moving averages show directional alignment, but ADX (${adxVal}) suggests range-bound trend strength.`);
    }
  } else if (trendScore >= 1) {
    trend = 'uptrend';
  } else if (trendScore <= -1) {
    trend = 'downtrend';
  }

  // 2. Momentum Classification
  let momentum: DeterministicTrendContext['momentum'] = 'neutral';
  if (rsiVal === null) {
    momentum = 'insufficient_data';
  } else if (rsiVal >= 70) {
    momentum = 'overbought';
    evidence.push(`RSI(14) is ${rsiVal} (>= 70 overbought zone).`);
  } else if (rsiVal <= 30) {
    momentum = 'oversold';
    evidence.push(`RSI(14) is ${rsiVal} (<= 30 oversold zone).`);
  } else if (rsiVal >= 55) {
    momentum = 'bullish_momentum';
    evidence.push(`RSI(14) is ${rsiVal}, sitting in positive momentum territory (55-70).`);
  } else if (rsiVal <= 45) {
    momentum = 'bearish_momentum';
    evidence.push(`RSI(14) is ${rsiVal}, sitting in negative momentum territory (30-45).`);
  } else {
    momentum = 'neutral';
    evidence.push(`RSI(14) is ${rsiVal}, near neutral equilibrium (45-55).`);
  }

  // Check MACD vs Trend/RSI conflicts
  if (macdHist !== null) {
    if (macdHist > 0) {
      evidence.push(`MACD histogram is positive (${macdHist}).`);
      if (trend === 'downtrend') {
        conflicts.push(`MACD histogram (${macdHist}) is positive while broader EMA trend is downward.`);
      }
    } else if (macdHist < 0) {
      evidence.push(`MACD histogram is negative (${macdHist}).`);
      if (trend === 'uptrend') {
        conflicts.push(`MACD histogram (${macdHist}) is negative while broader EMA trend is upward.`);
      }
    }
  }

  if (trend === 'uptrend' && momentum === 'overbought') {
    conflicts.push(`Price structure is in an uptrend, but RSI (${rsiVal}) is elevated in overbought territory.`);
  }
  if (trend === 'downtrend' && momentum === 'oversold') {
    conflicts.push(`Price structure is in a downtrend, but RSI (${rsiVal}) is stretched in oversold territory.`);
  }

  // 3. Volatility Classification
  let volatility: DeterministicTrendContext['volatility'] = 'moderate';
  if (atrVal === null || bbBw === null) {
    volatility = 'insufficient_data';
  } else {
    const atrPct = (atrVal / price) * 100;
    if (bbBw > 8 || atrPct > 2.2) {
      volatility = 'elevated';
      evidence.push(`Elevated volatility: Bollinger bandwidth is ${bbBw}% and ATR is ${atrVal} (${atrPct.toFixed(2)}% of price).`);
    } else if (bbBw < 2.5 && atrPct < 0.8) {
      volatility = 'compressed';
      evidence.push(`Compressed volatility: Bollinger bandwidth is ${bbBw}% and ATR is ${atrVal} (${atrPct.toFixed(2)}% of price).`);
    } else {
      volatility = 'moderate';
      evidence.push(`Moderate volatility: Bollinger bandwidth is ${bbBw}% and ATR is ${atrVal} (${atrPct.toFixed(2)}% of price).`);
    }
  }

  // 4. Volume Classification
  let volumeRegime: DeterministicTrendContext['volumeRegime'] = 'average';
  if (vol === null || volSma === null || volSma === 0) {
    volumeRegime = 'insufficient_data';
  } else {
    const volRatio = vol / volSma;
    if (volRatio >= 1.25) {
      volumeRegime = 'above_average';
      evidence.push(`Latest volume (${vol}) is ${volRatio.toFixed(2)}x the Volume SMA (${volSma}).`);
    } else if (volRatio <= 0.75) {
      volumeRegime = 'below_average';
      evidence.push(`Latest volume (${vol}) is ${volRatio.toFixed(2)}x the Volume SMA (${volSma}).`);
    } else {
      volumeRegime = 'average';
      evidence.push(`Latest volume (${vol}) is near average (${volRatio.toFixed(2)}x Volume SMA).`);
    }
  }

  return {
    symbol,
    timeframe,
    timestamp: latestTimestamp,
    trend,
    momentum,
    volatility,
    volumeRegime,
    supportingEvidence: evidence,
    indicatorConflicts: conflicts,
    disclaimer: 'Deterministic indicator classification for educational analysis only. Does not guarantee future price movement.',
  };
}

// ============================================================================
// Indicator Explainer (TOOL 10: explain_indicator)
// ============================================================================

export function explainIndicatorValue(
  indicatorId: string,
  calc: IndicatorCalculationResult
): {
  indicator: string;
  category: string;
  description: string;
  formulaSummary: string;
  currentValue: unknown;
  timestamp: string | null;
  contextualReading: string;
  limitations: string;
} {
  const key = indicatorId.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const normalizedKey =
    key === 'bollinger_bands' || key === 'bb'
      ? 'bollinger'
      : key === 'stochastic_rsi' || key === 'stochrsi'
      ? 'stoch_rsi'
      : key === 'standard_deviation' || key === 'std_dev'
      ? 'stddev'
      : key;

  const def = indicatorRegistry.get(normalizedKey);
  if (!def) {
    throw new Error(
      `Unknown indicator "${indicatorId}". Available indicators: ${indicatorRegistry
        .list()
        .map((d) => d.id)
        .join(', ')}.`
    );
  }

  const l = calc.latest;
  let currentValue: unknown = null;
  let reading = def.interpretation;

  switch (normalizedKey) {
    case 'sma':
      currentValue = l.sma;
      reading = `Latest price (${l.price}) compared to SMA levels: ${JSON.stringify(l.sma)}. ${def.interpretation}`;
      break;
    case 'ema':
      currentValue = l.ema;
      reading = `Latest price (${l.price}) compared to EMA levels: ${JSON.stringify(l.ema)}. ${def.interpretation}`;
      break;
    case 'rsi':
      currentValue = l.rsi;
      reading =
        l.rsi === null
          ? 'Insufficient historical candles to calculate RSI.'
          : l.rsi >= 70
          ? `RSI is ${l.rsi} (above 70 overbought threshold). ${def.interpretation}`
          : l.rsi <= 30
          ? `RSI is ${l.rsi} (below 30 oversold threshold). ${def.interpretation}`
          : `RSI is ${l.rsi} (within normal 30-70 band). ${def.interpretation}`;
      break;
    case 'macd':
      currentValue = l.macd;
      reading =
        l.macd.histogram === null
          ? 'Insufficient historical candles for MACD signal line.'
          : `MACD is ${l.macd.macd}, Signal is ${l.macd.signal}, Histogram is ${l.macd.histogram}. ${def.interpretation}`;
      break;
    case 'bollinger':
      currentValue = l.bollinger;
      reading =
        l.bollinger.middle === null
          ? 'Insufficient candles for Bollinger Bands.'
          : `Upper: ${l.bollinger.upper}, Middle: ${l.bollinger.middle}, Lower: ${l.bollinger.lower} (Bandwidth ${l.bollinger.bandwidth}%). ${def.interpretation}`;
      break;
    case 'atr':
      currentValue = l.atr;
      reading =
        l.atr === null
          ? 'Insufficient candles for ATR.'
          : `ATR(14) is ${l.atr}, representing average true range dispersion per bar. ${def.interpretation}`;
      break;
    case 'adx':
      currentValue = l.adx;
      reading =
        l.adx.adx === null
          ? 'Insufficient candles for ADX.'
          : `ADX is ${l.adx.adx} (+DI: ${l.adx.plusDi}, -DI: ${l.adx.minusDi}). ${def.interpretation}`;
      break;
    case 'stoch_rsi':
      currentValue = l.stochRsi;
      reading = `Stochastic RSI %K: ${l.stochRsi.k}, %D: ${l.stochRsi.d}. ${def.interpretation}`;
      break;
    case 'cci':
      currentValue = l.cci;
      reading = `CCI is ${l.cci}. ${def.interpretation}`;
      break;
    case 'stddev':
      currentValue = l.stdDev;
      reading = `Rolling Standard Deviation is ${l.stdDev}. ${def.interpretation}`;
      break;
    case 'vwap':
      currentValue = l.vwap;
      reading = `Session VWAP is ${l.vwap} vs latest close ${l.price}. ${def.interpretation}`;
      break;
    case 'obv':
      currentValue = l.obv;
      reading = `Cumulative OBV stands at ${l.obv}. ${def.interpretation}`;
      break;
    case 'volume_sma':
      currentValue = { volume: l.volume, volumeSma: l.volumeSma };
      reading = `Latest bar volume is ${l.volume} vs Volume SMA ${l.volumeSma}. ${def.interpretation}`;
      break;
  }

  return {
    indicator: def.name,
    category: def.category,
    description: def.description,
    formulaSummary: def.formulaSummary,
    currentValue,
    timestamp: calc.latestTimestamp,
    contextualReading: reading,
    limitations: 'Technical indicators are lagging mathematical transformations of historical OHLCV data and do not guarantee future outcomes.',
  };
}
