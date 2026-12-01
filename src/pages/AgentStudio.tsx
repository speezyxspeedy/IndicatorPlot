import React, { useState } from 'react';
import { Pause, Play, Send } from 'lucide-react';
import type { AgentMode } from '../../shared/types.ts';
import { AgentTimeline } from '../components/AgentTimeline.tsx';
import { OrderApprovalCard } from '../components/OrderApprovalCard.tsx';
import {
  formatCurrency,
  formatDataModeLabel,
  formatModeLabel,
  formatPrice,
  formatTimestamp,
} from '../lib/format.ts';
import { useAppStore } from '../store/useAppStore.ts';

const MODES: { id: AgentMode; label: string; desc: string }[] = [
  { id: 'analysis_only', label: 'Analysis Only', desc: 'Inspect indicators and explain market context. Order creation disabled.' },
  { id: 'confirm_before_execution', label: 'Confirm Paper', desc: 'Propose simulated orders for explicit human review before execution.' },
  { id: 'paper_autonomy', label: 'Paper Autonomy', desc: 'Execute simulated orders automatically within strict risk limits.' },
];

export const AgentStudio: React.FC = () => {
  const {
    selectedSymbol,
    selectedTimeframe,
    settings,
    marketDataset,
    indicators,
    portfolio,
    agentRuns,
    activeRunId,
    agentLoading,
    agentError,
    setActiveRunId,
    sendAgentPrompt,
    approveOrderProposal,
    rejectOrderProposal,
    updateSettingsPatch,
  } = useAppStore();

  const [prompt, setPrompt] = useState('');
  const [modeBusy, setModeBusy] = useState(false);

  const activeRun = agentRuns.find((r) => r.id === activeRunId) ?? agentRuns[0] ?? null;
  const activeMode: AgentMode = settings?.agentMode ?? 'confirm_before_execution';
  const isPaused = Boolean(settings?.agentPaused);

  const handleModeChange = async (mode: AgentMode) => {
    setModeBusy(true);
    try {
      await updateSettingsPatch({ agentMode: mode });
    } finally {
      setModeBusy(false);
    }
  };

  const handleTogglePause = async () => {
    setModeBusy(true);
    try {
      await updateSettingsPatch({ agentPaused: !isPaused });
    } finally {
      setModeBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = prompt.trim();
    if (!text || agentLoading) return;
    setPrompt('');
    await sendAgentPrompt(text, activeMode);
  };

  const quickPrompts = [
    `Analyze ${selectedSymbol} (${selectedTimeframe}) using market snapshot, RSI, EMA, MACD, Bollinger Bands, and trend context.`,
    `Inspect ${selectedSymbol} and my simulated portfolio, then propose a conservative paper order with stop-loss and take-profit if evidence aligns.`,
    `Explain the current RSI and MACD readings on ${selectedSymbol} and highlight any indicator conflicts.`,
    `Run a historical EMA crossover backtest on ${selectedSymbol} (${selectedTimeframe}) and summarize the risk-adjusted outcome.`,
  ];

  return (
    <div className="space-y-6">
      {/* Header & Mode Controls */}
      <section className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-lg font-semibold text-slate-100">AI Agent Studio</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Server-side Gemini function calling with deterministic indicator tools and independent risk enforcement · Simulated execution only
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center p-0.5 bg-[#0F1623] border border-slate-800 rounded-md">
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                disabled={modeBusy}
                onClick={() => handleModeChange(m.id)}
                title={m.desc}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  activeMode === m.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={modeBusy}
            onClick={handleTogglePause}
            className={`px-3 py-1.5 text-xs font-medium rounded-md border inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              isPaused
                ? 'bg-rose-950/50 border-rose-500/50 text-rose-200 hover:bg-rose-950/70'
                : 'bg-[#0F1623] border-slate-800 text-slate-200 hover:bg-[#162033]'
            }`}
          >
            {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            {isPaused ? 'Resume Agent' : 'Pause Agent'}
          </button>
        </div>
      </section>

      {settings && !settings.geminiConfigured && (
        <div className="rounded-md border border-amber-500/40 bg-amber-950/25 px-4 py-3 text-xs text-amber-200">
          Gemini API key is not configured on the server. Configure <span className="font-mono">GEMINI_API_KEY</span> in the environment Secrets panel to run live Gemini agent turns. Market data, deterministic indicators, paper trading, and backtesting remain fully functional.
        </div>
      )}

      {agentError && (
        <div className="rounded-md border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
          Agent error: {agentError}
        </div>
      )}

      {/* Main Split: Prompt + Structured Analysis (Left 7 cols) | Live Context + Timeline + History (Right 5 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 space-y-5">
          {/* Prompt Composer */}
          <form
            onSubmit={handleSubmit}
            className="rounded-md border border-slate-800/80 bg-[#0F1623] p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <span>
                Context: <strong className="font-mono text-slate-200">{selectedSymbol}</strong> ({selectedTimeframe}) ·{' '}
                {formatDataModeLabel(marketDataset?.dataMode ?? 'demo')} · Close{' '}
                <span className="font-mono tabular-nums text-slate-200">
                  {formatPrice(indicators?.latest.price, selectedSymbol)}
                </span>
              </span>
              <span className="font-mono text-slate-500">
                Cash {formatCurrency(portfolio?.cashBalance)}
              </span>
            </div>

            <textarea
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={`Ask Gemini to inspect ${selectedSymbol} indicators, evaluate conflicts, or propose a simulated paper trade...`}
              className="w-full rounded-md bg-[#090D16] border border-slate-800 px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 resize-y"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[11px] text-slate-500">
                Active policy: {formatModeLabel(activeMode)} {isPaused ? '· Paused' : ''}
              </span>
              <button
                type="submit"
                disabled={agentLoading || !prompt.trim()}
                className="px-4 py-2 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-500 text-white inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" />
                {agentLoading ? 'Running Gemini Tool Loop...' : 'Run Analysis'}
              </button>
            </div>

            <div className="pt-2 border-t border-slate-800/70 flex flex-wrap gap-2">
              {quickPrompts.map((qp, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setPrompt(qp)}
                  className="text-left text-[11px] px-2.5 py-1.5 rounded bg-[#141D2E] hover:bg-[#1B2740] border border-slate-800 text-slate-300 transition-colors cursor-pointer"
                >
                  {qp.length > 74 ? `${qp.slice(0, 74)}...` : qp}
                </button>
              ))}
            </div>
          </form>

          {/* Pending Human-in-the-Loop Order Approval */}
          {activeRun?.proposedOrder && (
            <OrderApprovalCard
              runId={activeRun.id}
              order={activeRun.proposedOrder}
              onApprove={approveOrderProposal}
              onReject={rejectOrderProposal}
            />
          )}

          {/* Structured Analysis Output */}
          <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">Structured Agent Output</h2>
                {activeRun && (
                  <div className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
                    {activeRun.symbol} · {activeRun.timeframe} · {formatTimestamp(activeRun.createdAt)}
                  </div>
                )}
              </div>
              {activeRun?.structuredResponse && (
                <div className="text-right text-xs font-mono tabular-nums">
                  <div className="uppercase font-semibold text-blue-400">
                    {activeRun.structuredResponse.market_state.replace(/_/g, ' ')}
                  </div>
                  <div className="text-slate-400">
                    Indicator Alignment: {activeRun.structuredResponse.confidence}/100
                  </div>
                </div>
              )}
            </div>

            {agentLoading ? (
              <div className="py-10 text-center space-y-2">
                <div className="text-sm font-medium text-slate-200">Gemini Agent Executing Tool Calls</div>
                <p className="text-xs text-slate-400">
                  Fetching market snapshot, calculating deterministic indicators, and validating structured JSON output...
                </p>
              </div>
            ) : activeRun?.structuredResponse ? (
              <div className="space-y-4 text-xs">
                <div>
                  <div className="text-slate-500 mb-1">User Prompt</div>
                  <div className="text-slate-200 bg-[#0B101C] border border-slate-800/80 rounded p-3">
                    {activeRun.userMessage}
                  </div>
                </div>

                <div>
                  <div className="text-slate-500 mb-1">Summary</div>
                  <p className="text-sm text-slate-100 leading-relaxed">
                    {activeRun.structuredResponse.summary}
                  </p>
                </div>

                {activeRun.structuredResponse.confidence_explanation && (
                  <div className="text-xs text-slate-400 bg-[#0B101C] border border-slate-800/70 rounded p-3">
                    <span className="text-slate-300 font-medium">Alignment Score Basis (Not Profit Probability): </span>
                    {activeRun.structuredResponse.confidence_explanation}
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <div className="font-medium text-emerald-400">Supporting Indicators</div>
                    {activeRun.structuredResponse.supporting_indicators.length > 0 ? (
                      <ul className="space-y-1 text-slate-300 list-disc pl-4">
                        {activeRun.structuredResponse.supporting_indicators.map((item, i) => (
                          <li key={i} className="leading-relaxed">{item}</li>
                        ))}
                      </ul>
                    ) : (
                      <div className="text-slate-500">None cited.</div>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="font-medium text-amber-400">Conflicting Indicators</div>
                    {activeRun.structuredResponse.conflicting_indicators.length > 0 ? (
                      <ul className="space-y-1 text-slate-300 list-disc pl-4">
                        {activeRun.structuredResponse.conflicting_indicators.map((item, i) => (
                          <li key={i} className="leading-relaxed">{item}</li>
                        ))}
                      </ul>
                    ) : (
                      <div className="text-slate-500">No material conflicts identified.</div>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-slate-800/70">
                  <div className="font-medium text-rose-400">Risks &amp; Data Limitations</div>
                  <ul className="space-y-1 text-slate-300 list-disc pl-4">
                    {activeRun.structuredResponse.risks.map((risk, i) => (
                      <li key={i} className="leading-relaxed">{risk}</li>
                    ))}
                  </ul>
                </div>

                <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
                  <span>
                    Suggested Action:{' '}
                    <strong className="text-slate-100 uppercase">
                      {activeRun.structuredResponse.suggested_action.replace(/_/g, ' ')}
                    </strong>
                  </span>
                  <span>
                    Tools: {activeRun.structuredResponse.tools_used.length > 0 ? activeRun.structuredResponse.tools_used.join(', ') : 'None'}
                  </span>
                </div>

                <div className="text-[11px] text-slate-500">
                  {activeRun.structuredResponse.disclaimer} · Data Mode: {formatDataModeLabel(activeRun.structuredResponse.data_mode)} · Data Timestamp:{' '}
                  {formatTimestamp(activeRun.structuredResponse.data_timestamp)}
                </div>
              </div>
            ) : activeRun?.errorMessage ? (
              <div className="py-4 text-xs text-rose-300">
                Run failed: {activeRun.errorMessage}
              </div>
            ) : (
              <div className="py-10 text-center text-xs text-slate-500">
                Submit a prompt above to start a server-side Gemini technical analysis session.
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Tool Activity Timeline & Run History */}
        <div className="xl:col-span-5 space-y-5">
          <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-100">Agent Tool-Call Timeline</h2>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {activeRun?.toolCalls.length ?? 0} tool(s)
              </span>
            </div>
            <AgentTimeline
              timeline={activeRun?.timeline ?? []}
              toolCalls={activeRun?.toolCalls ?? []}
            />
          </div>

          <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-100">Agent Execution History</h2>
            {agentRuns.length === 0 ? (
              <div className="py-4 text-xs text-slate-500">No historical agent runs yet.</div>
            ) : (
              <div className="divide-y divide-slate-800/70 max-h-80 overflow-y-auto">
                {agentRuns.map((run) => {
                  const selected = activeRun?.id === run.id;
                  return (
                    <button
                      key={run.id}
                      type="button"
                      onClick={() => setActiveRunId(run.id)}
                      className={`w-full text-left py-2.5 px-2 rounded transition-colors cursor-pointer ${
                        selected ? 'bg-[#162033]' : 'hover:bg-[#141D2E]/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono font-medium text-slate-100">
                          {run.symbol} ({run.timeframe})
                        </span>
                        <span
                          className={`font-mono text-[11px] uppercase ${
                            run.status === 'error'
                              ? 'text-rose-400'
                              : run.status === 'awaiting_approval'
                              ? 'text-amber-400'
                              : 'text-emerald-400'
                          }`}
                        >
                          {run.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <div className="text-xs text-slate-400 truncate mt-0.5">{run.userMessage}</div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
                        {run.toolCalls.length} tools · {formatTimestamp(run.createdAt)}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
