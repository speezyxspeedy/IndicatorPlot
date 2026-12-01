import type {
  Candle,
  CsvImportResult,
  CsvImportValidationError,
  InstrumentInfo,
  MarketDataMode,
  MarketDataset,
  Timeframe,
} from '../../shared/types.ts';
import type { IndicatorDatabase } from '../db/database.ts';

export const SYMBOL_REGEX = /^[A-Z0-9._/-]{1,20}$/;

export const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  '15m': 15 * 60,
  '1h': 60 * 60,
  '4h': 4 * 60 * 60,
  '1d': 24 * 60 * 60,
};

export const DEMO_INSTRUMENTS: InstrumentInfo[] = [
  {
    symbol: 'NVDA',
    name: 'NVIDIA Corp. (DEMO)',
    category: 'stocks',
    basePrice: 138.4,
    volatility: 0.016,
    tickSize: 0.01,
    currency: 'USD',
    source: 'demo',
  },
  {
    symbol: 'AAPL',
    name: 'Apple Inc. (DEMO)',
    category: 'stocks',
    basePrice: 229.5,
    volatility: 0.009,
    tickSize: 0.01,
    currency: 'USD',
    source: 'demo',
  },
  {
    symbol: 'MSFT',
    name: 'Microsoft Corp. (DEMO)',
    category: 'stocks',
    basePrice: 428.2,
    volatility: 0.01,
    tickSize: 0.01,
    currency: 'USD',
    source: 'demo',
  },
  {
    symbol: 'BTC-USD',
    name: 'Bitcoin / USD (DEMO)',
    category: 'crypto',
    basePrice: 92400.0,
    volatility: 0.022,
    tickSize: 0.5,
    currency: 'USD',
    source: 'demo',
  },
  {
    symbol: 'ETH-USD',
    name: 'Ethereum / USD (DEMO)',
    category: 'crypto',
    basePrice: 3320.0,
    volatility: 0.025,
    tickSize: 0.1,
    currency: 'USD',
    source: 'demo',
  },
  {
    symbol: 'EUR/USD',
    name: 'Euro / US Dollar (DEMO)',
    category: 'forex',
    basePrice: 1.0845,
    volatility: 0.0028,
    tickSize: 0.0001,
    currency: 'USD',
    source: 'demo',
  },
  {
    symbol: 'GBP/USD',
    name: 'British Pound / USD (DEMO)',
    category: 'forex',
    basePrice: 1.2715,
    volatility: 0.0032,
    tickSize: 0.0001,
    currency: 'USD',
    source: 'demo',
  },
  {
    symbol: 'SPX',
    name: 'S&P 500 Index (DEMO)',
    category: 'indices',
    basePrice: 5985.0,
    volatility: 0.0065,
    tickSize: 0.25,
    currency: 'USD',
    source: 'demo',
  },
  {
    symbol: 'NDX',
    name: 'Nasdaq 100 Index (DEMO)',
    category: 'indices',
    basePrice: 21120.0,
    volatility: 0.0095,
    tickSize: 0.25,
    currency: 'USD',
    source: 'demo',
  },
];

// ============================================================================
// Candle Validation
// ============================================================================

export function validateCandle(candle: Partial<Candle>): string | null {
  if (!candle.timestamp || Number.isNaN(Date.parse(candle.timestamp))) {
    return 'Invalid or missing timestamp';
  }
  const { open, high, low, close, volume } = candle;
  if (
    typeof open !== 'number' ||
    typeof high !== 'number' ||
    typeof low !== 'number' ||
    typeof close !== 'number' ||
    typeof volume !== 'number' ||
    !Number.isFinite(open) ||
    !Number.isFinite(high) ||
    !Number.isFinite(low) ||
    !Number.isFinite(close) ||
    !Number.isFinite(volume)
  ) {
    return 'OHLCV fields must be finite numbers';
  }
  if (open <= 0 || high <= 0 || low <= 0 || close <= 0) {
    return 'OHLC prices must be strictly positive';
  }
  if (high < open || high < close) {
    return `High (${high}) must be >= open (${open}) and close (${close})`;
  }
  if (low > open || low > close) {
    return `Low (${low}) must be <= open (${open}) and close (${close})`;
  }
  if (high < low) {
    return `High (${high}) must be >= low (${low})`;
  }
  if (volume < 0) {
    return `Volume (${volume}) must not be negative`;
  }
  return null;
}

export function sanitizeSymbol(raw: string): string {
  const cleaned = raw.trim().toUpperCase();
  if (!SYMBOL_REGEX.test(cleaned)) {
    throw new Error('Invalid instrument symbol format. Use 1-20 alphanumeric characters, ., _, /, or -.');
  }
  return cleaned;
}

// ============================================================================
// Deterministic PRNG (Mulberry32)
// ============================================================================

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(baseSeed: number, key: string): number {
  let h = baseSeed ^ 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function roundToTick(value: number, tickSize: number): number {
  const decimals = tickSize < 1 ? Math.max(0, Math.ceil(-Math.log10(tickSize))) : 2;
  const rounded = Math.round(value / tickSize) * tickSize;
  return Number(rounded.toFixed(decimals));
}

// ============================================================================
// Common MarketDataProvider Interface
// ============================================================================

export interface MarketDataProvider {
  readonly name: string;
  readonly mode: MarketDataMode;
  readonly supportsStreaming: boolean;
  getSymbols(): InstrumentInfo[];
  getCandles(symbol: string, timeframe: Timeframe, limit: number): MarketDataset;
}

// ============================================================================
// 1. DemoMarketDataProvider (Deterministic Synthetic OHLCV)
// ============================================================================

export class DemoMarketDataProvider implements MarketDataProvider {
  public readonly name = 'DemoMarketDataProvider (Synthetic Deterministic)';
  public readonly mode: MarketDataMode = 'demo';
  public readonly supportsStreaming = false;
  private seed: number;

  constructor(seed = 20260401) {
    this.seed = seed;
  }

  public setSeed(seed: number): void {
    this.seed = Math.floor(Math.abs(seed)) || 20260401;
  }

  public getSeed(): number {
    return this.seed;
  }

  public getSymbols(): InstrumentInfo[] {
    return DEMO_INSTRUMENTS;
  }

  public getCandles(symbol: string, timeframe: Timeframe, limit = 260): MarketDataset {
    const cleanSymbol = sanitizeSymbol(symbol);
    const clampedLimit = Math.max(10, Math.min(1000, Math.floor(limit)));
    const info =
      DEMO_INSTRUMENTS.find((item) => item.symbol === cleanSymbol) ?? {
        symbol: cleanSymbol,
        name: `${cleanSymbol} (DEMO)`,
        category: 'stocks' as const,
        basePrice: 100,
        volatility: 0.012,
        tickSize: 0.01,
        currency: 'USD',
        source: 'demo' as const,
      };

    const rng = mulberry32(hashSeed(this.seed, `${cleanSymbol}:${timeframe}`));
    const stepSec = TIMEFRAME_SECONDS[timeframe];

    // Anchor deterministic synthetic series to a clean rounded UTC timestamp
    const anchorMs = Date.UTC(2026, 10, 30, 20, 0, 0);
    const totalBars = Math.max(clampedLimit, 320);
    const startSec = Math.floor(anchorMs / 1000) - totalBars * stepSec;

    const tfScale = Math.sqrt(stepSec / 3600);
    const sigma = info.volatility * tfScale;

    let price = info.basePrice * (0.88 + rng() * 0.16);
    let regimeDrift = 0.0004;
    let regimeCounter = 0;

    const allCandles: Candle[] = [];

    for (let i = 0; i < totalBars; i++) {
      if (regimeCounter <= 0) {
        // Switch synthetic market regimes every 25-65 bars for realistic trends & mean-reversion
        regimeCounter = 25 + Math.floor(rng() * 40);
        const r = rng();
        if (r < 0.38) regimeDrift = sigma * 0.16;
        else if (r < 0.72) regimeDrift = -sigma * 0.13;
        else regimeDrift = (rng() - 0.5) * sigma * 0.05;
      }
      regimeCounter--;

      // Box-Muller normal variate
      const u1 = Math.max(1e-7, rng());
      const u2 = rng();
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);

      const open = roundToTick(price, info.tickSize);
      const ret = regimeDrift + z * sigma;
      const rawClose = Math.max(info.tickSize * 10, open * Math.exp(ret));
      const close = roundToTick(rawClose, info.tickSize);

      const bodyHigh = Math.max(open, close);
      const bodyLow = Math.min(open, close);
      const wickUp = Math.abs(rng() * sigma * 0.85) * bodyHigh;
      const wickDown = Math.abs(rng() * sigma * 0.85) * bodyLow;

      const high = roundToTick(Math.max(bodyHigh, bodyHigh + wickUp), info.tickSize);
      const low = roundToTick(Math.max(info.tickSize, Math.min(bodyLow, bodyLow - wickDown)), info.tickSize);

      // Volume correlates positively with absolute return magnitude
      const baseVol =
        info.category === 'crypto'
          ? 1850
          : info.category === 'forex'
          ? 42000
          : info.category === 'indices'
          ? 185000
          : 650000;
      const volMultiplier = 0.55 + rng() * 0.9 + Math.min(2.5, (Math.abs(ret) / Math.max(sigma, 1e-6)) * 0.65);
      const volume = Math.round(baseVol * volMultiplier);

      const time = startSec + i * stepSec;
      const candle: Candle = {
        timestamp: new Date(time * 1000).toISOString(),
        time,
        open,
        high,
        low,
        close,
        volume,
      };

      const err = validateCandle(candle);
      if (err) {
        // Ensure strict OHLC invariants even under extreme rounding
        candle.high = Math.max(candle.open, candle.close, candle.high);
        candle.low = Math.min(candle.open, candle.close, candle.low);
      }

      allCandles.push(candle);
      price = close;
    }

    const sliced = allCandles.slice(-clampedLimit);
    const lastTs = sliced[sliced.length - 1]?.timestamp ?? new Date(anchorMs).toISOString();

    return {
      symbol: cleanSymbol,
      timeframe,
      provider: this.name,
      dataMode: 'demo',
      isDemo: true,
      seed: this.seed,
      lastUpdated: lastTs,
      freshness: 'historical_demo',
      staleWarning: 'DEMO DATA: Deterministic synthetic OHLCV series for educational simulation only. Not live exchange prices.',
      candleCount: sliced.length,
      candles: sliced,
    };
  }
}

// ============================================================================
// 2. CSVMarketDataProvider (Strict OHLCV CSV Parser & SQLite Store)
// ============================================================================

export class CSVMarketDataProvider implements MarketDataProvider {
  public readonly name = 'CSVMarketDataProvider (Imported Historical OHLCV)';
  public readonly mode: MarketDataMode = 'csv';
  public readonly supportsStreaming = false;
  private db: IndicatorDatabase;

  constructor(db: IndicatorDatabase) {
    this.db = db;
  }

  public getSymbols(): InstrumentInfo[] {
    const rows = this.db.all<{
      symbol: string;
      candles_json: string | null;
    }>(
      `SELECT DISTINCT symbol, candles_json FROM market_data_metadata WHERE data_mode = 'csv' ORDER BY symbol ASC`
    );

    const seen = new Set<string>();
    const instruments: InstrumentInfo[] = [];

    for (const row of rows) {
      if (seen.has(row.symbol)) continue;
      seen.add(row.symbol);
      let lastClose = 100;
      if (row.candles_json) {
        try {
          const parsed = JSON.parse(row.candles_json) as Candle[];
          if (parsed.length > 0) {
            lastClose = parsed[parsed.length - 1].close;
          }
        } catch {
          // ignore malformed cache
        }
      }
      instruments.push({
        symbol: row.symbol,
        name: `${row.symbol} (CSV Imported)`,
        category: 'stocks',
        basePrice: lastClose,
        volatility: 0.015,
        tickSize: 0.01,
        currency: 'USD',
        source: 'csv',
      });
    }

    return instruments;
  }

  public importCsv(symbol: string, timeframe: Timeframe, csvText: string): CsvImportResult {
    const cleanSymbol = sanitizeSymbol(symbol);
    const lines = csvText
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    if (lines.length < 2) {
      throw new Error('CSV must include a header row and at least one OHLCV candle row.');
    }

    const headerCols = lines[0].split(',').map((h) => h.trim().toLowerCase());
    const idxTs = headerCols.findIndex((h) => ['timestamp', 'date', 'time', 'datetime'].includes(h));
    const idxOpen = headerCols.indexOf('open');
    const idxHigh = headerCols.indexOf('high');
    const idxLow = headerCols.indexOf('low');
    const idxClose = headerCols.indexOf('close');
    const idxVol = headerCols.indexOf('volume');

    if (idxTs === -1 || idxOpen === -1 || idxHigh === -1 || idxLow === -1 || idxClose === -1 || idxVol === -1) {
      throw new Error(
        'Missing required CSV headers. Expected columns: timestamp (or date/time), open, high, low, close, volume.'
      );
    }

    const errors: CsvImportValidationError[] = [];
    const seenTimestamps = new Set<number>();
    const validCandles: Candle[] = [];
    let duplicateCount = 0;

    for (let i = 1; i < lines.length; i++) {
      const rowNum = i + 1;
      const cols = lines[i].split(',').map((c) => c.trim());
      if (cols.length < 6) {
        errors.push({ row: rowNum, message: `Expected at least 6 columns, found ${cols.length}` });
        continue;
      }

      const rawTs = cols[idxTs];
      let parsedMs: number;
      if (/^\d{10}$/.test(rawTs)) {
        parsedMs = Number(rawTs) * 1000;
      } else if (/^\d{13}$/.test(rawTs)) {
        parsedMs = Number(rawTs);
      } else {
        parsedMs = Date.parse(rawTs);
      }

      if (Number.isNaN(parsedMs)) {
        errors.push({ row: rowNum, message: `Invalid timestamp "${rawTs}"` });
        continue;
      }

      const time = Math.floor(parsedMs / 1000);
      if (seenTimestamps.has(time)) {
        duplicateCount++;
        errors.push({ row: rowNum, message: `Duplicate timestamp "${rawTs}" rejected` });
        continue;
      }

      const candle: Candle = {
        timestamp: new Date(time * 1000).toISOString(),
        time,
        open: Number(cols[idxOpen]),
        high: Number(cols[idxHigh]),
        low: Number(cols[idxLow]),
        close: Number(cols[idxClose]),
        volume: Number(cols[idxVol]),
      };

      const validationErr = validateCandle(candle);
      if (validationErr) {
        errors.push({ row: rowNum, message: validationErr });
        continue;
      }

      seenTimestamps.add(time);
      validCandles.push(candle);
    }

    if (validCandles.length === 0) {
      throw new Error(
        `No valid candles imported. ${errors.length} row(s) failed validation${errors[0] ? `: Row ${errors[0].row} — ${errors[0].message}` : ''}.`
      );
    }

    // Sort chronologically ascending
    validCandles.sort((a, b) => a.time - b.time);

    const firstTimestamp = validCandles[0].timestamp;
    const lastTimestamp = validCandles[validCandles.length - 1].timestamp;
    const now = new Date().toISOString();
    const id = `csv:${cleanSymbol}:${timeframe}`;

    this.db.run(
      `INSERT INTO market_data_metadata (
        id, symbol, timeframe, provider, data_mode, candle_count, first_timestamp, last_timestamp, candles_json, updated_at
      ) VALUES (?, ?, ?, ?, 'csv', ?, ?, ?, ?, ?)
      ON CONFLICT(symbol, timeframe, data_mode) DO UPDATE SET
        candle_count = excluded.candle_count,
        first_timestamp = excluded.first_timestamp,
        last_timestamp = excluded.last_timestamp,
        candles_json = excluded.candles_json,
        updated_at = excluded.updated_at`,
      [
        id,
        cleanSymbol,
        timeframe,
        this.name,
        validCandles.length,
        firstTimestamp,
        lastTimestamp,
        JSON.stringify(validCandles),
        now,
      ]
    );

    return {
      symbol: cleanSymbol,
      timeframe,
      importedCount: validCandles.length,
      rejectedCount: errors.length - duplicateCount,
      duplicateCount,
      errors: errors.slice(0, 50),
      firstTimestamp,
      lastTimestamp,
    };
  }

  public getCandles(symbol: string, timeframe: Timeframe, limit = 500): MarketDataset {
    const cleanSymbol = sanitizeSymbol(symbol);
    const clampedLimit = Math.max(1, Math.min(2000, Math.floor(limit)));

    const row = this.db.get<{
      candles_json: string | null;
      updated_at: string;
    }>(
      `SELECT candles_json, updated_at FROM market_data_metadata WHERE symbol = ? AND timeframe = ? AND data_mode = 'csv'`,
      [cleanSymbol, timeframe]
    );

    if (!row || !row.candles_json) {
      return {
        symbol: cleanSymbol,
        timeframe,
        provider: this.name,
        dataMode: 'csv',
        isDemo: false,
        lastUpdated: new Date().toISOString(),
        freshness: 'stale',
        staleWarning: `No CSV data imported for ${cleanSymbol} (${timeframe}). Upload a CSV dataset in Settings or switch to Demo mode.`,
        candleCount: 0,
        candles: [],
      };
    }

    const parsed = (JSON.parse(row.candles_json) as Candle[]).slice(-clampedLimit);
    const lastTs = parsed[parsed.length - 1]?.timestamp ?? row.updated_at;

    return {
      symbol: cleanSymbol,
      timeframe,
      provider: this.name,
      dataMode: 'csv',
      isDemo: false,
      lastUpdated: lastTs,
      freshness: 'historical_csv',
      staleWarning: 'CSV DATA: Static historical dataset imported by user. Not a live streaming market feed.',
      candleCount: parsed.length,
      candles: parsed,
    };
  }
}

// ============================================================================
// 3. ExternalMarketDataProviderAdapter (Explicitly Non-Fabricating Adapter)
// ============================================================================

export class ExternalMarketDataProviderAdapter implements MarketDataProvider {
  public readonly name = 'ExternalMarketDataProviderAdapter';
  public readonly mode: MarketDataMode = 'external';
  public readonly supportsStreaming = false;

  public isConfigured(): boolean {
    return Boolean(process.env.EXTERNAL_MARKET_API_KEY && process.env.EXTERNAL_MARKET_API_KEY.trim().length > 4);
  }

  public getSymbols(): InstrumentInfo[] {
    return [];
  }

  public getCandles(symbol: string, timeframe: Timeframe, _limit: number): MarketDataset {
    const cleanSymbol = sanitizeSymbol(symbol);
    const configured = this.isConfigured();
    return {
      symbol: cleanSymbol,
      timeframe,
      provider: this.name,
      dataMode: 'external',
      isDemo: false,
      lastUpdated: new Date().toISOString(),
      freshness: 'stale',
      staleWarning: configured
        ? 'External market provider endpoint is configured as an adapter interface. Connect a licensed OHLCV feed adapter to stream live candles; IndicatorPilot never fabricates missing external data.'
        : 'External market data credentials (EXTERNAL_MARKET_API_KEY) are not configured. Switch to Demo or CSV mode, or configure a provider adapter.',
      candleCount: 0,
      candles: [],
    };
  }
}

// ============================================================================
// MarketDataService Facade
// ============================================================================

export class MarketDataService {
  public readonly demoProvider: DemoMarketDataProvider;
  public readonly csvProvider: CSVMarketDataProvider;
  public readonly externalProvider: ExternalMarketDataProviderAdapter;
  private db: IndicatorDatabase;

  constructor(db: IndicatorDatabase) {
    this.db = db;
    const seed = db.getSetting<number>('demoSeed', 20260401);
    this.demoProvider = new DemoMarketDataProvider(seed);
    this.csvProvider = new CSVMarketDataProvider(db);
    this.externalProvider = new ExternalMarketDataProviderAdapter();
  }

  public getActiveMode(): MarketDataMode {
    return this.db.getSetting<MarketDataMode>('marketDataProvider', 'demo');
  }

  public getAllSymbols(): InstrumentInfo[] {
    const csvSymbols = this.csvProvider.getSymbols();
    const demoSymbols = this.demoProvider.getSymbols();
    return [...csvSymbols, ...demoSymbols];
  }

  public getCandles(
    symbol: string,
    timeframe: Timeframe = '1h',
    limit = 260,
    explicitMode?: MarketDataMode
  ): MarketDataset {
    const mode = explicitMode ?? this.getActiveMode();
    const seed = this.db.getSetting<number>('demoSeed', 20260401);
    this.demoProvider.setSeed(seed);

    if (mode === 'csv') {
      return this.csvProvider.getCandles(symbol, timeframe, limit);
    }
    if (mode === 'external') {
      return this.externalProvider.getCandles(symbol, timeframe, limit);
    }
    return this.demoProvider.getCandles(symbol, timeframe, limit);
  }

  /**
   * Look-ahead-safe slice helper for backtesting.
   * Ensures only candles with timestamp <= cutoffTimestamp are accessible.
   */
  public getHistoricalCandles(
    symbol: string,
    timeframe: Timeframe,
    startDate?: string,
    endDate?: string,
    explicitMode?: MarketDataMode
  ): MarketDataset {
    const dataset = this.getCandles(symbol, timeframe, 800, explicitMode);
    let filtered = dataset.candles;

    if (startDate && !Number.isNaN(Date.parse(startDate))) {
      const startSec = Math.floor(Date.parse(startDate) / 1000);
      filtered = filtered.filter((c) => c.time >= startSec);
    }
    if (endDate && !Number.isNaN(Date.parse(endDate))) {
      const endSec = Math.floor(Date.parse(endDate) / 1000);
      filtered = filtered.filter((c) => c.time <= endSec);
    }

    return {
      ...dataset,
      candleCount: filtered.length,
      candles: filtered,
      lastUpdated: filtered[filtered.length - 1]?.timestamp ?? dataset.lastUpdated,
    };
  }
}
