# IndicatorPilot

**AI-Powered Technical Analysis Agent & Paper Trading Simulator**

IndicatorPilot is an educational quantitative analysis and paper-trading platform where Google's Gemini model inspects deterministic technical indicators, invokes allowlisted server-side tools, evaluates independent risk controls, proposes or manages simulated paper orders, and runs zero-look-ahead historical backtests.

> **Educational Simulation Only**: IndicatorPilot never connects to real brokerages, never executes real-money transactions, and never provides financial advice.

---

## Architecture Overview

- **Frontend (`src/`)**: React 19, TypeScript, Vite, Tailwind CSS v4, Zustand state store, Lightweight Charts v5 candlestick & synchronized RSI/MACD/Equity charts, Lucide icons.
- **Backend (`server/`, `server.ts`)**: Express API server on port `3000`, Zod request/tool validation, rate limiting, request IDs, OpenAPI 3.0.3 documentation (`/api/openapi.json`), and SQLite persistence (`sql.js` with normalized foreign-key schema structured for PostgreSQL migration).
- **Market Data Engine (`server/market/provider.ts`)**:
  - `DemoMarketDataProvider`: Deterministic synthetic OHLCV series with configurable random seed, clearly labeled `DEMO DATA`.
  - `CSVMarketDataProvider`: Strict OHLCV parser validating invariants, rejecting duplicates, and sorting chronologically.
  - `ExternalMarketDataProviderAdapter`: Non-fabricating adapter interface for future licensed external feeds.
- **Deterministic Indicator Engine (`server/indicators/engine.ts`)**: Extensible `IndicatorRegistry` calculating SMA, EMA, MACD, ADX, RSI, Stochastic RSI, CCI, Bollinger Bands, ATR, Standard Deviation, VWAP, OBV, and Volume SMA with strict null-preservation on insufficient data.
- **Gemini AI Agent Orchestrator (`server/agent/`)**: Official `@google/genai` SDK running strictly server-side with 10 allowlisted tools, Zod argument validation, max tool-call caps, timeout handling, duplicate order protection, structured JSON response validation, and 3 human-governance modes (`Analysis Only`, `Confirm Before Paper Execution` [default], `Paper Autonomy` + instant Pause).
- **Independent Risk Validation (`server/risk/validator.ts`)**: Enforces balance, position size %, instrument exposure %, max open positions, max order value, daily loss limit, max quantity, order cooldown, and SL/TP relationships identically for manual and AI orders.
- **Paper Trading Engine (`server/paper/engine.ts`)**: Deterministic market/limit orders, partial fills, order modification/cancellation, SL/TP triggers, configurable fees & slippage, unrealized/realized P&L, and an immutable `trade_events` audit ledger.
- **Zero-Look-Ahead Backtesting Engine (`server/backtest/engine.ts`)**: Signals evaluated on bar `t` close execute strictly on bar `t + 1` open with fees, slippage, equity curve, drawdown, profit factor, win rate, and CSV export.

---

## Environment Configuration

Copy `.env.example` and configure environment variables via your host's Secrets manager:

```env
GEMINI_API_KEY=
GEMINI_MODEL=gemini-4-hydrogen
DATABASE_URL=./data/indicatorpilot.db
MARKET_DATA_PROVIDER=demo
EXTERNAL_MARKET_API_KEY=
APP_URL=http://localhost:3000
```

Never commit real credentials. The app starts cleanly in **DEMO** mode without external market API keys.

---

## Development & Testing Commands

```bash
# Install dependencies
npm install

# Run full-stack development server (Express API + Vite on port 3000)
npm run dev

# Run deterministic unit & integration test suite (Vitest)
npm test

# Type-check codebase
npm run lint

# Build production frontend bundle
npm run build
```

---

## REST API Endpoints

Inspect the full OpenAPI 3.0.3 schema at `GET /api/openapi.json`:

- `GET /api/health`
- `GET /api/market/symbols`
- `GET /api/market/candles`
- `POST /api/market/import-csv`
- `POST /api/indicators/calculate`
- `POST /api/agent/chat`
- `GET /api/agent/runs` / `GET /api/agent/runs/:id`
- `POST /api/agent/runs/:id/approve` / `POST /api/agent/runs/:id/reject`
- `GET /api/agent/tool-calls`
- `GET /api/paper/account`
- `GET /api/paper/orders` / `POST /api/paper/orders` / `PATCH /api/paper/orders/:id`
- `POST /api/paper/orders/:id/cancel`
- `POST /api/paper/positions/:id/close`
- `POST /api/backtest/run` / `GET /api/backtest/:id`
- `GET /api/settings` / `PATCH /api/settings`
