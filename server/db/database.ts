import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database, type SqlValue } from 'sql.js';
import {
  DEFAULT_INDICATOR_CONFIG,
  DEFAULT_PAPER_CONFIG,
  DEFAULT_RISK_LIMITS,
  type ApplicationSettings,
} from '../../shared/types.ts';

export interface DbRow {
  [column: string]: SqlValue;
}

/**
 * SQLite database abstraction backed by sql.js (pure WASM SQLite).
 * Uses strictly parameterized queries, foreign keys, indexes, transactions,
 * and atomic disk persistence structured cleanly for future PostgreSQL migration.
 */
export class IndicatorDatabase {
  private db: Database;
  private filePath: string | null;
  private inTransaction = false;

  private constructor(db: Database, filePath: string | null) {
    this.db = db;
    this.filePath = filePath;
  }

  static async create(dbPath?: string): Promise<IndicatorDatabase> {
    const SQL = await initSqlJs();
    let db: Database;
    let resolvedPath: string | null = null;

    if (dbPath && dbPath !== ':memory:') {
      resolvedPath = path.resolve(dbPath);
      const dir = path.dirname(resolvedPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      if (fs.existsSync(resolvedPath)) {
        const buffer = fs.readFileSync(resolvedPath);
        db = new SQL.Database(buffer);
      } else {
        db = new SQL.Database();
      }
    } else {
      db = new SQL.Database();
    }

    const instance = new IndicatorDatabase(db, resolvedPath);
    instance.runMigrations();
    instance.seedDefaults();
    return instance;
  }

  private persist(): void {
    if (!this.filePath || this.inTransaction) return;
    const data = this.db.export();
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(data));
    fs.renameSync(tmpPath, this.filePath);
  }

  public exec(sql: string): void {
    this.db.exec(sql);
    this.persist();
  }

  public run(sql: string, params: SqlValue[] = []): void {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      stmt.step();
    } finally {
      stmt.free();
    }
    this.persist();
  }

  public get<T extends DbRow = DbRow>(sql: string, params: SqlValue[] = []): T | null {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      if (stmt.step()) {
        return stmt.getAsObject() as T;
      }
      return null;
    } finally {
      stmt.free();
    }
  }

  public all<T extends DbRow = DbRow>(sql: string, params: SqlValue[] = []): T[] {
    const stmt = this.db.prepare(sql);
    const rows: T[] = [];
    try {
      stmt.bind(params);
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as T);
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  public transaction<T>(fn: () => T): T {
    this.inTransaction = true;
    this.db.exec('BEGIN TRANSACTION');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      this.inTransaction = false;
      this.persist();
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      this.inTransaction = false;
      throw err;
    }
  }

  public close(): void {
    this.persist();
    this.db.close();
  }

  private runMigrations(): void {
    this.db.exec('PRAGMA foreign_keys = ON;');

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        display_name TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        structured_json TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS agent_runs (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        mode TEXT NOT NULL,
        user_message TEXT NOT NULL,
        structured_response_json TEXT,
        proposed_order_json TEXT,
        timeline_json TEXT NOT NULL,
        status TEXT NOT NULL,
        error_message TEXT,
        created_at TEXT NOT NULL,
        completed_at TEXT,
        FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS tool_calls (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        args_json TEXT NOT NULL,
        result_json TEXT NOT NULL,
        status TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (run_id) REFERENCES agent_runs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS market_data_metadata (
        id TEXT PRIMARY KEY,
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        provider TEXT NOT NULL,
        data_mode TEXT NOT NULL,
        candle_count INTEGER NOT NULL,
        first_timestamp TEXT,
        last_timestamp TEXT,
        candles_json TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(symbol, timeframe, data_mode)
      );

      CREATE TABLE IF NOT EXISTS indicator_configurations (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        config_json TEXT NOT NULL,
        is_default INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS paper_accounts (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        initial_balance REAL NOT NULL,
        cash_balance REAL NOT NULL,
        realized_pnl REAL NOT NULL DEFAULT 0,
        total_fees_paid REAL NOT NULL DEFAULT 0,
        fee_bps REAL NOT NULL DEFAULT 10,
        slippage_bps REAL NOT NULL DEFAULT 5,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS paper_orders (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        order_type TEXT NOT NULL,
        quantity REAL NOT NULL,
        filled_quantity REAL NOT NULL DEFAULT 0,
        limit_price REAL,
        fill_price REAL,
        stop_loss REAL,
        take_profit REAL,
        fee REAL NOT NULL DEFAULT 0,
        slippage REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        source TEXT NOT NULL,
        reason TEXT NOT NULL,
        rejection_reason TEXT,
        idempotency_key TEXT UNIQUE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (account_id) REFERENCES paper_accounts(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS paper_positions (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        quantity REAL NOT NULL,
        avg_entry_price REAL NOT NULL,
        stop_loss REAL,
        take_profit REAL,
        opened_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(account_id, symbol),
        FOREIGN KEY (account_id) REFERENCES paper_accounts(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS trade_events (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        order_id TEXT,
        position_id TEXT,
        event_type TEXT NOT NULL,
        symbol TEXT,
        side TEXT,
        quantity REAL,
        price REAL,
        fee REAL NOT NULL DEFAULT 0,
        realized_pnl REAL NOT NULL DEFAULT 0,
        details TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (account_id) REFERENCES paper_accounts(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS strategy_configurations (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        strategy_type TEXT NOT NULL,
        config_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS backtest_runs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        data_mode TEXT NOT NULL,
        start_date TEXT,
        end_date TEXT,
        strategy_json TEXT NOT NULL,
        metrics_json TEXT NOT NULL,
        equity_curve_json TEXT NOT NULL,
        warnings_json TEXT NOT NULL,
        methodology_note TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS backtest_trades (
        id TEXT PRIMARY KEY,
        backtest_run_id TEXT NOT NULL,
        entry_timestamp TEXT NOT NULL,
        exit_timestamp TEXT NOT NULL,
        entry_price REAL NOT NULL,
        exit_price REAL NOT NULL,
        quantity REAL NOT NULL,
        gross_pnl REAL NOT NULL,
        fees REAL NOT NULL,
        net_pnl REAL NOT NULL,
        return_pct REAL NOT NULL,
        duration_bars INTEGER NOT NULL,
        entry_reason TEXT NOT NULL,
        exit_reason TEXT NOT NULL,
        FOREIGN KEY (backtest_run_id) REFERENCES backtest_runs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS application_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_agent_runs_created ON agent_runs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_tool_calls_run ON tool_calls(run_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_paper_orders_account_status ON paper_orders(account_id, status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_trade_events_account_created ON trade_events(account_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_backtest_runs_created ON backtest_runs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_backtest_trades_run ON backtest_trades(backtest_run_id);
    `);

    this.persist();
  }

  private seedDefaults(): void {
    const now = new Date().toISOString();

    const defaultUser = this.get('SELECT id FROM users WHERE id = ?', ['default-user']);
    if (!defaultUser) {
      this.run(
        'INSERT INTO users (id, email, display_name, created_at) VALUES (?, ?, ?, ?)',
        ['default-user', 'analyst@indicatorpilot.local', 'Quantitative Analyst', now]
      );
    }

    const defaultAccount = this.get('SELECT id FROM paper_accounts WHERE id = ?', ['default-paper-account']);
    if (!defaultAccount) {
      this.run(
        `INSERT INTO paper_accounts (
          id, user_id, initial_balance, cash_balance, realized_pnl, total_fees_paid, fee_bps, slippage_bps, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          'default-paper-account',
          'default-user',
          DEFAULT_PAPER_CONFIG.initialBalance,
          DEFAULT_PAPER_CONFIG.initialBalance,
          0,
          0,
          DEFAULT_PAPER_CONFIG.feeBps,
          DEFAULT_PAPER_CONFIG.slippageBps,
          now,
          now,
        ]
      );
    }

    const defaultIndicatorRow = this.get('SELECT id FROM indicator_configurations WHERE id = ?', ['default-indicators']);
    if (!defaultIndicatorRow) {
      this.run(
        'INSERT INTO indicator_configurations (id, user_id, name, config_json, is_default, updated_at) VALUES (?, ?, ?, ?, 1, ?)',
        ['default-indicators', 'default-user', 'Standard Institutional Defaults', JSON.stringify(DEFAULT_INDICATOR_CONFIG), now]
      );
    }

    const initialSettings: Record<string, unknown> = {
      agentMode: 'confirm_before_execution',
      agentPaused: false,
      marketDataProvider: process.env.MARKET_DATA_PROVIDER || 'demo',
      demoSeed: 20260401,
      riskLimits: DEFAULT_RISK_LIMITS,
    };

    for (const [key, value] of Object.entries(initialSettings)) {
      const existing = this.get('SELECT key FROM application_settings WHERE key = ?', [key]);
      if (!existing) {
        this.run(
          'INSERT INTO application_settings (key, value_json, updated_at) VALUES (?, ?, ?)',
          [key, JSON.stringify(value), now]
        );
      }
    }
  }

  public getSetting<T>(key: string, fallback: T): T {
    const row = this.get<{ value_json: string }>('SELECT value_json FROM application_settings WHERE key = ?', [key]);
    if (!row || typeof row.value_json !== 'string') return fallback;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return fallback;
    }
  }

  public setSetting(key: string, value: unknown): void {
    const now = new Date().toISOString();
    this.run(
      `INSERT INTO application_settings (key, value_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      [key, JSON.stringify(value), now]
    );
  }

  public getApplicationSettings(): ApplicationSettings {
    const account = this.get<{
      initial_balance: number;
      fee_bps: number;
      slippage_bps: number;
    }>('SELECT initial_balance, fee_bps, slippage_bps FROM paper_accounts WHERE id = ?', ['default-paper-account']);

    const indicatorRow = this.get<{ config_json: string }>(
      'SELECT config_json FROM indicator_configurations WHERE id = ?',
      ['default-indicators']
    );

    const indicatorConfig = indicatorRow
      ? { ...DEFAULT_INDICATOR_CONFIG, ...JSON.parse(indicatorRow.config_json) }
      : DEFAULT_INDICATOR_CONFIG;

    const riskLimits = {
      ...DEFAULT_RISK_LIMITS,
      ...this.getSetting('riskLimits', DEFAULT_RISK_LIMITS),
    };

    return {
      agentMode: this.getSetting('agentMode', 'confirm_before_execution'),
      agentPaused: this.getSetting('agentPaused', false),
      marketDataProvider: this.getSetting('marketDataProvider', 'demo'),
      demoSeed: this.getSetting('demoSeed', 20260401),
      paperConfig: {
        initialBalance: Number(account?.initial_balance ?? DEFAULT_PAPER_CONFIG.initialBalance),
        feeBps: Number(account?.fee_bps ?? DEFAULT_PAPER_CONFIG.feeBps),
        slippageBps: Number(account?.slippage_bps ?? DEFAULT_PAPER_CONFIG.slippageBps),
      },
      riskLimits,
      indicatorConfig,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 10 && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
      geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen',
      externalProviderConfigured: Boolean(process.env.EXTERNAL_MARKET_API_KEY && process.env.EXTERNAL_MARKET_API_KEY.trim().length > 4),
      externalProviderName: 'External Market Adapter (Custom REST)',
    };
  }
}
