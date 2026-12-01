export const OPENAPI_SPEC = {
  openapi: '3.0.3',
  info: {
    title: 'IndicatorPilot API',
    version: '1.0.0',
    description:
      'Educational AI-powered technical analysis agent, deterministic indicator engine, paper trading simulator, risk validation service, and zero-look-ahead backtesting API.',
  },
  servers: [{ url: '/api', description: 'Local IndicatorPilot Server' }],
  paths: {
    '/health': {
      get: {
        summary: 'API & Database Health Check',
        responses: { '200': { description: 'Service healthy with Gemini and market provider status' } },
      },
    },
    '/market/symbols': {
      get: {
        summary: 'List available instruments across Demo and imported CSV providers',
        responses: { '200': { description: 'Instrument catalog' } },
      },
    },
    '/market/candles': {
      get: {
        summary: 'Retrieve validated OHLCV candles for an instrument and timeframe',
        parameters: [
          { name: 'symbol', in: 'query', required: true, schema: { type: 'string' } },
          { name: 'timeframe', in: 'query', schema: { type: 'string', enum: ['15m', '1h', '4h', '1d'] } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 10, maximum: 1000 } },
          { name: 'mode', in: 'query', schema: { type: 'string', enum: ['demo', 'csv', 'external'] } },
        ],
        responses: { '200': { description: 'Market dataset with OHLCV candles and data provenance' } },
      },
    },
    '/market/import-csv': {
      post: {
        summary: 'Validate and import historical OHLCV candles from CSV text',
        responses: { '200': { description: 'Import validation summary' }, '400': { description: 'Validation error' } },
      },
    },
    '/indicators/calculate': {
      post: {
        summary: 'Calculate all deterministic technical indicators and trend context',
        responses: { '200': { description: 'Timestamp-aligned indicator series and latest readings' } },
      },
    },
    '/agent/chat': {
      post: {
        summary: 'Run a Gemini AI agent turn with server-side allowlisted tool calling',
        responses: { '200': { description: 'Structured agent analysis, tool calls, timeline, and optional order proposal' } },
      },
    },
    '/agent/runs': {
      get: {
        summary: 'List recent AI agent execution runs',
        responses: { '200': { description: 'Array of agent runs' } },
      },
    },
    '/agent/runs/{id}': {
      get: {
        summary: 'Get a single agent run with tool calls and event timeline',
        responses: { '200': { description: 'Agent run details' }, '404': { description: 'Run not found' } },
      },
    },
    '/agent/runs/{id}/approve': {
      post: {
        summary: 'Explicitly approve and execute a pending AI-proposed simulated paper order',
        responses: { '200': { description: 'Order execution and risk validation result' } },
      },
    },
    '/agent/runs/{id}/reject': {
      post: {
        summary: 'Reject a pending AI-proposed simulated paper order',
        responses: { '200': { description: 'Updated agent run' } },
      },
    },
    '/agent/tool-calls': {
      get: {
        summary: 'List recent logged tool calls across agent runs',
        responses: { '200': { description: 'Tool call audit log' } },
      },
    },
    '/paper/account': {
      get: {
        summary: 'Retrieve simulated paper trading portfolio, balances, positions, orders, and ledger',
        responses: { '200': { description: 'Paper portfolio snapshot' } },
      },
    },
    '/paper/orders': {
      get: {
        summary: 'List paper trading orders',
        responses: { '200': { description: 'Orders list' } },
      },
      post: {
        summary: 'Submit a simulated paper order (validated by RiskValidationService)',
        responses: { '201': { description: 'Order accepted or filled' }, '422': { description: 'Rejected by risk limits' } },
      },
    },
    '/paper/orders/{id}': {
      patch: {
        summary: 'Modify an eligible pending paper order',
        responses: { '200': { description: 'Updated paper order' } },
      },
    },
    '/paper/orders/{id}/cancel': {
      post: {
        summary: 'Cancel an eligible pending paper order',
        responses: { '200': { description: 'Cancelled paper order' } },
      },
    },
    '/paper/positions/{id}/close': {
      post: {
        summary: 'Close an open simulated paper position at current reference price',
        responses: { '200': { description: 'Closing order execution result' } },
      },
    },
    '/backtest/run': {
      post: {
        summary: 'Execute a deterministic, zero-look-ahead historical strategy backtest',
        responses: { '200': { description: 'Backtest performance metrics, equity curve, and trade log' } },
      },
    },
    '/backtest/{id}': {
      get: {
        summary: 'Retrieve a persisted historical backtest run',
        responses: { '200': { description: 'Backtest result' }, '404': { description: 'Backtest not found' } },
      },
    },
  },
} as const;
