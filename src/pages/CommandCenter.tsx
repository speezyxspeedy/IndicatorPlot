import React, { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { CandlestickChart, type ChartOverlays } from '../components/CandlestickChart.tsx';
import { AgentTimeline } from '../components/AgentTimeline.tsx';
import {
  formatCompactVolume,
  formatCurrency,
  formatDataModeLabel,
  formatNumber,
  formatPct,
  formatPrice,
  formatSignedCurrency,
  formatTimestamp,
} from '../lib/format.ts';
import { useAppStore } from '../store/useAppStore.ts';

export const CommandCenter: React.FC = () => {
  const {
    selectedSymbol,
    selectedTimeframe,
    marketDataset,
    indicators,
    trendContext,
    portfolio,
    agentRuns,
    settings,
    marketLoading,
    marketError,
    setPage,
  } = useAppStore();

  const [overlays, setOverlays] = useState<ChartOverlays>({
    ema9: true,
    ema21: true,
    ema50: false,
    sma20: false,
    sma50: false,
    bollinger: true,
    vwap: false,
  });

  const candles = marketDataset?.candles ?? [];
  const latestCandle = candles[candles.length - 1] ?? null;
  const prevCandle = candles.length >= 2 ? candles[candles.length - 2] : null;
  const barChangePct =
    latestCandle && prevCandle && prevCandle.close > 0
      ? ((latestCandle.close - prevCandle.close) / prevCandle.close) * 100
      : null;

  const latestRun = agentRuns[0] ?? null;
  const recentTimeline = agentRuns.slice(0, 3).flatMap((r) => r.timeline).slice(0, 8);

  const toggleOverlay = (key: keyof ChartOverlays) => {
    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="space-y-6">
      {marketError && (
        <div className="rounded-md border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
          Market data error: {marketError}
        </div>
      )}

      {/* Top Overview KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{selectedSymbol} · {selectedTimeframe}</span>
            <span className="font-mono text-amber-400">{formatDataModeLabel(marketDataset?.dataMode ?? 'demo')}</span>
          </div>
          <div className="mt-2 flex items-baseline gap-2.5">
            <span className="text-2xl font-semibold font-mono tabular-nums text-slate-50">
              {formatPrice(latestCandle?.close, selectedSymbol)}
            </span>
            {barChangePct !== null && (
              <span
                className={`text-xs font-mono tabular-nums font-medium ${
                  barChangePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatPct(barChangePct)}
              </span>
            )}
          </div>
          <div className="mt-1.5 text-[11px] font-mono tabular-nums text-slate-500">
            Vol {formatCompactVolume(latestCandle?.volume)} · {marketDataset?.candleCount ?? 0} candles
          </div>
        </div>

        <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Simulated Equity</span>
            <span className="text-slate-500">Paper Account</span>
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-50">
            {formatCurrency(portfolio?.totalEquity)}
          </div>
          <div className="mt-1.5 text-[11px] font-mono tabular-nums text-slate-400">
            Cash {formatCurrency(portfolio?.cashBalance)} · Exposure {formatNumber(portfolio?.riskUtilizationPct, 1)}%
          </div>
        </div>

        <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Simulated P&amp;L</span>
            <span className="text-slate-500">{portfolio?.openPositionsCount ?? 0} Open</span>
          </div>
          <div
            className={`mt-2 text-2xl font-semibold font-mono tabular-nums ${
              (portfolio?.realizedPnl ?? 0) + (portfolio?.unrealizedPnl ?? 0) >= 0
                ? 'text-emerald-400'
                : 'text-rose-400'
            }`}
          >
            {formatSignedCurrency((portfolio?.realizedPnl ?? 0) + (portfolio?.unrealizedPnl ?? 0))}
          </div>
          <div className="mt-1.5 text-[11px] font-mono tabular-nums text-slate-400">
            Unrealized {formatSignedCurrency(portfolio?.unrealizedPnl)} · Realized {formatSignedCurrency(portfolio?.realizedPnl)}
          </div>
        </div>

        <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Deterministic Regime</span>
            <span className="font-mono text-slate-500">RSI {indicators?.latest.rsi ?? '—'}</span>
          </div>
          <div className="mt-2 text-xl font-semibold capitalize text-slate-100">
            {trendContext ? trendContext.trend.replace(/_/g, ' ') : 'Loading...'}
          </div>
          <div className="mt-1.5 text-[11px] text-slate-400 capitalize">
            Momentum: {trendContext?.momentum.replace(/_/g, ' ') ?? '—'} · Vol: {trendContext?.volatility ?? '—'}
          </div>
        </div>
      </section>

      {/* Primary Workspace Split: Chart (Left) + AI Summary & Data Status (Right) */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-base font-semibold text-slate-100">
                {selectedSymbol} Market Chart ({selectedTimeframe})
              </h1>
              <p className="text-xs text-slate-400 mt-0.5">
                {marketDataset?.provider ?? 'Market Data Engine'} · Timestamp {formatTimestamp(marketDataset?.lastUpdated)}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['ema9', 'EMA 9'],
                  ['ema21', 'EMA 21'],
                  ['ema50', 'EMA 50'],
                  ['sma20', 'SMA 20'],
                  ['bollinger', 'Bollinger'],
                  ['vwap', 'VWAP'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => toggleOverlay(key)}
                  className={`px-2.5 py-1 text-xs rounded border transition-colors cursor-pointer whitespace-nowrap ${
                    overlays[key]
                      ? 'bg-[#162033] border-blue-500/60 text-blue-300'
                      : 'bg-[#0F1623] border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <CandlestickChart
            candles={candles}
            indicators={indicators}
            overlays={overlays}
            height={390}
            loading={marketLoading}
            emptyMessage={marketDataset?.staleWarning ?? undefined}
          />

          {/* Compact Deterministic Indicator Strip */}
          <div className="rounded-md border border-slate-800/80 bg-[#0F1623] px-4 py-3 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-4 text-xs">
            <div>
              <div className="text-slate-500">EMA 9 / 21</div>
              <div className="mt-0.5 font-mono tabular-nums text-slate-200">
                {formatPrice(indicators?.latest.ema['9'], selectedSymbol)} / {formatPrice(indicators?.latest.ema['21'], selectedSymbol)}
              </div>
            </div>
            <div>
              <div className="text-slate-500">RSI (14)</div>
              <div className="mt-0.5 font-mono tabular-nums text-slate-200">{indicators?.latest.rsi ?? '—'}</div>
            </div>
            <div>
              <div className="text-slate-500">MACD Hist</div>
              <div
                className={`mt-0.5 font-mono tabular-nums ${
                  (indicators?.latest.macd.histogram ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {indicators?.latest.macd.histogram ?? '—'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">ADX (14)</div>
              <div className="mt-0.5 font-mono tabular-nums text-slate-200">{indicators?.latest.adx.adx ?? '—'}</div>
            </div>
            <div>
              <div className="text-slate-500">ATR (14)</div>
              <div className="mt-0.5 font-mono tabular-nums text-slate-200">
                {formatPrice(indicators?.latest.atr, selectedSymbol)}
              </div>
            </div>
            <div>
              <div className="text-slate-500">VWAP</div>
              <div className="mt-0.5 font-mono tabular-nums text-slate-200">
                {formatPrice(indicators?.latest.vwap, selectedSymbol)}
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: AI Analysis Summary + Data Provenance */}
        <div className="xl:col-span-4 space-y-4">
          <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-100">Latest Gemini AI Analysis</h2>
              <button
                type="button"
                onClick={() => setPage('agent-studio')}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300 cursor-pointer whitespace-nowrap"
              >
                Open Studio
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {latestRun?.structuredResponse ? (
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between text-slate-400">
                  <span className="font-mono text-slate-200">
                    {latestRun.symbol} ({latestRun.timeframe})
                  </span>
                  <span className="font-mono uppercase text-blue-400">
                    {latestRun.structuredResponse.market_state} · {latestRun.structuredResponse.confidence}% alignment
                  </span>
                </div>
                <p className="text-slate-300 leading-relaxed">{latestRun.structuredResponse.summary}</p>
                <div className="pt-2 border-t border-slate-800/70 flex items-center justify-between text-slate-400">
                  <span>
                    Action:{' '}
                    <strong className="font-mono uppercase text-slate-200">
                      {latestRun.structuredResponse.suggested_action.replace(/_/g, ' ')}
                    </strong>
                  </span>
                  <span>{latestRun.toolCalls.length} tool call(s)</span>
                </div>
                <div className="text-[11px] text-slate-500">{latestRun.structuredResponse.disclaimer}</div>
              </div>
            ) : (
              <div className="space-y-3 text-xs text-slate-400">
                <p className="leading-relaxed">
                  No Gemini agent analysis has been executed yet. Launch AI Agent Studio to let Gemini inspect live indicator outputs, evaluate risk limits, and propose simulated paper orders.
                </p>
                <button
                  type="button"
                  onClick={() => setPage('agent-studio')}
                  className="w-full px-4 py-2 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
                >
                  Analyze {selectedSymbol} in AI Agent Studio
                </button>
              </div>
            )}
          </div>

          <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-100">Data Source Status</h2>
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Active Provider</span>
                <span className="font-mono text-slate-200">{formatDataModeLabel(marketDataset?.dataMode ?? 'demo')}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Freshness</span>
                <span className="font-mono text-amber-400">{marketDataset?.freshness ?? '—'}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Gemini Model</span>
                <span className="font-mono text-slate-200">
                  {settings?.geminiConfigured ? settings.geminiModel : 'Not Configured'}
                </span>
              </div>
              {marketDataset?.staleWarning && (
                <p className="pt-2 border-t border-slate-800/70 text-[11px] text-slate-400 leading-relaxed">
                  {marketDataset.staleWarning}
                </p>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Bottom Split: Active Paper Positions + Recent Agent Activity */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-7 rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-100">Active Simulated Positions</h2>
            <button
              type="button"
              onClick={() => setPage('paper-trading')}
              className="text-xs text-blue-400 hover:text-blue-300 cursor-pointer whitespace-nowrap"
            >
              Manage Portfolio
            </button>
          </div>

          {portfolio && portfolio.positions.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Symbol</th>
                    <th className="py-2 px-3 font-medium text-right">Qty</th>
                    <th className="py-2 px-3 font-medium text-right">Avg Entry</th>
                    <th className="py-2 px-3 font-medium text-right">Mark</th>
                    <th className="py-2 pl-3 font-medium text-right">Unrealized P&amp;L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                  {portfolio.positions.map((pos) => (
                    <tr key={pos.id} className="hover:bg-[#141D2E]/50">
                      <td className="py-2.5 pr-3 text-slate-100 font-semibold">{pos.symbol}</td>
                      <td className="py-2.5 px-3 text-right text-slate-200">{pos.quantity}</td>
                      <td className="py-2.5 px-3 text-right text-slate-300">{formatPrice(pos.avgEntryPrice, pos.symbol)}</td>
                      <td className="py-2.5 px-3 text-right text-slate-200">{formatPrice(pos.currentPrice, pos.symbol)}</td>
                      <td
                        className={`py-2.5 pl-3 text-right font-medium ${
                          pos.unrealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {formatSignedCurrency(pos.unrealizedPnl)} ({formatPct(pos.unrealizedPnlPct)})
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="py-6 text-center text-xs text-slate-500">
              No active simulated paper positions. Submit a manual order in Paper Trading or ask Gemini to propose one in AI Agent Studio.
            </div>
          )}
        </div>

        <div className="xl:col-span-5 rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-100">Recent Agent Activity</h2>
            <span className="text-xs font-mono tabular-nums text-slate-500">{agentRuns.length} run(s)</span>
          </div>
          <AgentTimeline timeline={recentTimeline} toolCalls={[]} compact />
        </div>
      </section>
    </div>
  );
};
