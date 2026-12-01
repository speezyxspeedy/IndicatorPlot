import type { GenerateContentResponse } from '@google/genai';
import { beforeEach, describe, expect, it } from 'vitest';
import { AgentOrchestrator, type GeminiClientAdapter } from '../server/agent/orchestrator.ts';
import { ControlledToolExecutor } from '../server/agent/tools.ts';
import { BacktestingService } from '../server/backtest/engine.ts';
import { IndicatorDatabase } from '../server/db/database.ts';
import { MarketDataService } from '../server/market/provider.ts';
import { PaperTradingEngine } from '../server/paper/engine.ts';

function fakeStructuredJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    summary: 'Observed EMA alignment and neutral RSI on synthetic demo data.',
    market_state: 'mixed',
    confidence: 58,
    confidence_explanation: 'Moderate alignment between trend and momentum indicators.',
    supporting_indicators: ['EMA(9) vs EMA(21) inspected via engine'],
    conflicting_indicators: ['RSI remains near neutral'],
    risks: ['Synthetic demo OHLCV data only'],
    suggested_action: 'hold',
    proposed_order: null,
    tools_used: ['get_market_snapshot'],
    data_timestamp: '2026-11-30T19:00:00.000Z',
    data_mode: 'demo',
    disclaimer: 'Educational simulation only. Not financial advice.',
    ...overrides,
  });
}

describe('Gemini AI Agent Orchestration & Controlled Tool Executor', () => {
  let db: IndicatorDatabase;
  let market: MarketDataService;
  let paper: PaperTradingEngine;
  let backtest: BacktestingService;
  let executor: ControlledToolExecutor;

  beforeEach(async () => {
    db = await IndicatorDatabase.create(':memory:');
    market = new MarketDataService(db);
    paper = new PaperTradingEngine(db, market);
    paper.updateRiskLimits({ cooldownSeconds: 0 });
    backtest = new BacktestingService(db, market);
    executor = new ControlledToolExecutor(db, market, paper, backtest);
  });

  it('rejects unknown tools and invalid tool arguments strictly', () => {
    const ctx = {
      runId: 'run_test',
      agentMode: 'confirm_before_execution' as const,
      agentPaused: false,
      stagedProposedOrder: null,
      orderFingerprintsUsed: new Set<string>(),
    };

    const unknown = executor.execute('execute_shell_command', { cmd: 'ls' }, ctx);
    expect(unknown.status).toBe('blocked');

    const badArgs = executor.execute(
      'create_paper_order',
      { symbol: 'NVDA', side: 'buy', order_type: 'market', quantity: -10, reason: 'bad' },
      ctx
    );
    expect(badArgs.status).toBe('error');
  });

  it('prevents duplicate paper order requests within the same agent turn', () => {
    const ctx = {
      runId: 'run_dup',
      agentMode: 'confirm_before_execution' as const,
      agentPaused: false,
      stagedProposedOrder: null,
      orderFingerprintsUsed: new Set<string>(),
    };

    const args = {
      symbol: 'NVDA',
      side: 'buy',
      order_type: 'market',
      quantity: 5,
      reason: 'Momentum confirmation on demo candles',
    };

    const first = executor.execute('create_paper_order', args, ctx);
    const second = executor.execute('create_paper_order', args, ctx);

    expect(first.status).toBe('success');
    expect(second.status).toBe('blocked');
  });

  it('enforces maximum tool-call count per agent turn', async () => {
    let calls = 0;
    const loopingAdapter: GeminiClientAdapter = {
      async generateContent({ useTools }) {
        calls++;
        if (useTools) {
          return {
            functionCalls: [
              {
                id: `fc_${calls}`,
                name: 'get_market_snapshot',
                args: { symbol: 'NVDA', timeframe: '1h', candle_limit: 50 },
              },
            ],
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [
                    {
                      functionCall: {
                        id: `fc_${calls}`,
                        name: 'get_market_snapshot',
                        args: { symbol: 'NVDA', timeframe: '1h', candle_limit: 50 },
                      },
                    },
                  ],
                },
              },
            ],
          } as unknown as GenerateContentResponse;
        }
        return { text: fakeStructuredJson() } as unknown as GenerateContentResponse;
      },
    };

    const orchestrator = new AgentOrchestrator(db, market, paper, executor, {
      maxToolCalls: 2,
      clientFactory: () => loopingAdapter,
    });

    const run = await orchestrator.runTurn({
      symbol: 'NVDA',
      timeframe: '1h',
      message: 'Analyze NVDA',
    });

    expect(run.toolCalls.length).toBe(2);
    expect(run.status).toBe('completed');
  });

  it('handles Gemini timeouts and malformed responses gracefully without crashing', async () => {
    const timeoutAdapter: GeminiClientAdapter = {
      async generateContent() {
        await new Promise((resolve) => setTimeout(resolve, 120));
        return { text: fakeStructuredJson() } as unknown as GenerateContentResponse;
      },
    };

    const timeoutOrchestrator = new AgentOrchestrator(db, market, paper, executor, {
      timeoutMs: 25,
      clientFactory: () => timeoutAdapter,
    });

    const timeoutRun = await timeoutOrchestrator.runTurn({
      symbol: 'NVDA',
      timeframe: '1h',
      message: 'Check NVDA',
    });
    expect(timeoutRun.status).toBe('error');
    expect(timeoutRun.errorMessage).toMatch(/timed out/i);

    const malformedAdapter: GeminiClientAdapter = {
      async generateContent() {
        return { text: 'This is not JSON at all!' } as unknown as GenerateContentResponse;
      },
    };
    const malformedOrchestrator = new AgentOrchestrator(db, market, paper, executor, {
      clientFactory: () => malformedAdapter,
    });
    const malformedRun = await malformedOrchestrator.runTurn({
      symbol: 'NVDA',
      timeframe: '1h',
      message: 'Check NVDA',
    });
    expect(malformedRun.status).toBe('error');
    expect(malformedRun.errorMessage).toMatch(/Malformed Gemini response/i);
  });

  it('stages a proposed paper order in confirm_before_execution mode and executes only after explicit approval', async () => {
    let step = 0;
    const proposalAdapter: GeminiClientAdapter = {
      async generateContent() {
        step++;
        if (step === 1) {
          return {
            functionCalls: [
              {
                id: 'fc_1',
                name: 'create_paper_order',
                args: {
                  symbol: 'NVDA',
                  side: 'buy',
                  order_type: 'market',
                  quantity: 5,
                  reason: 'Educational test proposal',
                },
              },
            ],
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [
                    {
                      functionCall: {
                        id: 'fc_1',
                        name: 'create_paper_order',
                        args: {
                          symbol: 'NVDA',
                          side: 'buy',
                          order_type: 'market',
                          quantity: 5,
                          reason: 'Educational test proposal',
                        },
                      },
                    },
                  ],
                },
              },
            ],
          } as unknown as GenerateContentResponse;
        }
        return {
          text: fakeStructuredJson({
            suggested_action: 'paper_buy',
            proposed_order: {
              symbol: 'NVDA',
              side: 'buy',
              order_type: 'market',
              quantity: 5,
              limit_price: null,
              stop_loss: null,
              take_profit: null,
              reason: 'Educational test proposal',
            },
          }),
        } as unknown as GenerateContentResponse;
      },
    };

    const orchestrator = new AgentOrchestrator(db, market, paper, executor, {
      clientFactory: () => proposalAdapter,
    });

    const run = await orchestrator.runTurn({
      symbol: 'NVDA',
      timeframe: '1h',
      message: 'Propose a small paper buy on NVDA',
      modeOverride: 'confirm_before_execution',
    });

    expect(run.status).toBe('awaiting_approval');
    expect(run.proposedOrder?.status).toBe('pending_approval');
    // Must NOT execute before approval
    expect(paper.getPortfolio().positions.length).toBe(0);

    const approved = orchestrator.approveProposedOrder(run.id);
    expect(approved.execution.order.status).toBe('filled');
    expect(approved.execution.portfolio.positions.length).toBe(1);
    expect(approved.run.proposedOrder?.status).toBe('executed');
  });
});
