import React, { useState } from 'react';
import { Download, Play } from 'lucide-react';
import type { StrategyType } from '../../shared/types.ts';
import { EquityChart } from '../components/EquityChart.tsx';
import {
  formatCurrency,
  formatNumber,
  formatPct,
  formatPrice,
  formatSignedCurrency,
  formatTimestamp,
} from '../lib/format.ts';
import { useAppStore } from '../store/useAppStore.ts';

export const StrategyLab: React.FC = () => {
  const {
    selectedSymbol,
    selectedTimeframe,
    settings,
    backtestRuns,
    activeBacktest,
    backtestLoading,
    backtestError,
    executeBacktest,
    loadBacktestById,
  } = useAppStore();

  const [strategyType, setStrategyType] = useState<StrategyType>('ema_crossover');
  const [initialBalance, setInitialBalance] = useState<number>(100000);
  const [positionSizePct, setPositionSizePct] = useState<number>(50);
  const [fastPeriod, setFastPeriod] = useState<number>(9);
  const [slowPeriod, setSlowPeriod] = useState<number>(21);
  const [rsiPeriod, setRsiPeriod] = useState<number>(14);
  const [rsiOversold, setRsiOversold] = useState<number>(32);
  const [rsiOverbought, setRsiOverbought] = useState<number>(68);
  const [bbPeriod, setBbPeriod] = useState<number>(20);
  const [bbStdDev, setBbStdDev] = useState<number>(2);
  const [stopLossPct, setStopLossPct] = useState<number>(3);
  const [takeProfitPct, setTakeProfitPct] = useState<number>(6);
  const [feeBps, setFeeBps] = useState<number>(settings?.paperConfig.feeBps ?? 10);
  const [slippageBps, setSlippageBps] = useState<number>(settings?.paperConfig.slippageBps ?? 5);
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeBacktest({
      symbol: selectedSymbol,
      timeframe: selectedTimeframe,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      initialBalance,
      strategy: {
        type: strategyType,
        fastPeriod,
        slowPeriod,
        rsiPeriod,
        rsiOversold,
        rsiOverbought,
        bbPeriod,
        bbStdDev,
        positionSizePct,
        stopLossPct: stopLossPct > 0 ? stopLossPct : undefined,
        takeProfitPct: takeProfitPct > 0 ? takeProfitPct : undefined,
        feeBps,
        slippageBps,
      },
    });
  };

  const handleExportCsv = () => {
    if (!activeBacktest) return;
    const header = 'id,entry_timestamp,exit_timestamp,entry_price,exit_price,quantity,gross_pnl,fees,net_pnl,return_pct,duration_bars,entry_reason,exit_reason';
    const rows = activeBacktest.trades.map((t) =>
      [
        t.id,
        t.entryTimestamp,
        t.exitTimestamp,
        t.entryPrice,
        t.exitPrice,
        t.quantity,
        t.grossPnl,
        t.fees,
        t.netPnl,
        t.returnPct,
        t.durationBars,
        `"${t.entryReason.replace(/"/g, '""')}"`,
        `"${t.exitReason.replace(/"/g, '""')}"`,
      ].join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `indicatorpilot_backtest_${activeBacktest.symbol}_${activeBacktest.timeframe}_${activeBacktest.id}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const m = activeBacktest?.metrics ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-lg font-semibold text-slate-100">Strategy Lab — Deterministic Backtesting</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Zero look-ahead execution: signals evaluated at bar t close fill strictly on bar t+1 open with fees and slippage
          </p>
        </div>

        {activeBacktest && (
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3.5 py-2 text-xs font-medium rounded-md border border-slate-700 bg-[#141D2E] hover:bg-[#1B2740] text-slate-200 inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export Trades CSV
          </button>
        )}
      </div>

      {backtestError && (
        <div className="rounded-md border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
          Backtest error: {backtestError}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left 4 Columns: Backtest Configuration + Recent Runs */}
        <div className="xl:col-span-4 space-y-5">
          <form
            onSubmit={handleRun}
            className="rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-100">Backtest Configuration</h2>
              <span className="font-mono text-slate-400">
                {selectedSymbol} · {selectedTimeframe}
              </span>
            </div>

            <label className="block space-y-1">
              <span className="text-slate-400">Strategy Rule</span>
              <select
                value={strategyType}
                onChange={(e) => setStrategyType(e.target.value as StrategyType)}
                className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value="ema_crossover">EMA Crossover (Trend Following)</option>
                <option value="rsi_mean_reversion">RSI Mean Reversion</option>
                <option value="macd_crossover">MACD Histogram Zero-Cross</option>
                <option value="bollinger_breakout">Bollinger Band Breakout</option>
              </select>
            </label>

            {strategyType === 'ema_crossover' && (
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-slate-400">Fast EMA</span>
                  <input
                    type="number"
                    min={2}
                    max={100}
                    value={fastPeriod}
                    onChange={(e) => setFastPeriod(Number(e.target.value))}
                    className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">Slow EMA</span>
                  <input
                    type="number"
                    min={5}
                    max={300}
                    value={slowPeriod}
                    onChange={(e) => setSlowPeriod(Number(e.target.value))}
                    className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                  />
                </label>
              </div>
            )}

            {strategyType === 'rsi_mean_reversion' && (
              <div className="grid grid-cols-3 gap-2">
                <label className="space-y-1">
                  <span className="text-slate-400">RSI Period</span>
                  <input
                    type="number"
                    min={2}
                    max={100}
                    value={rsiPeriod}
                    onChange={(e) => setRsiPeriod(Number(e.target.value))}
                    className="w-full h-9 px-2 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">Oversold</span>
                  <input
                    type="number"
                    min={5}
                    max={50}
                    value={rsiOversold}
                    onChange={(e) => setRsiOversold(Number(e.target.value))}
                    className="w-full h-9 px-2 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">Overbought</span>
                  <input
                    type="number"
                    min={50}
                    max={95}
                    value={rsiOverbought}
                    onChange={(e) => setRsiOverbought(Number(e.target.value))}
                    className="w-full h-9 px-2 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                  />
                </label>
              </div>
            )}

            {strategyType === 'bollinger_breakout' && (
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-slate-400">BB Period</span>
                  <input
                    type="number"
                    min={5}
                    max={150}
                    value={bbPeriod}
                    onChange={(e) => setBbPeriod(Number(e.target.value))}
                    className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">StdDev Mult</span>
                  <input
                    type="number"
                    step="0.1"
                    min={0.5}
                    max={4}
                    value={bbStdDev}
                    onChange={(e) => setBbStdDev(Number(e.target.value))}
                    className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                  />
                </label>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-slate-400">Initial Balance ($)</span>
                <input
                  type="number"
                  min={1000}
                  value={initialBalance}
                  onChange={(e) => setInitialBalance(Number(e.target.value))}
                  className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Position Size (%)</span>
                <input
                  type="number"
                  min={5}
                  max={100}
                  value={positionSizePct}
                  onChange={(e) => setPositionSizePct(Number(e.target.value))}
                  className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Stop-Loss (%)</span>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  max={50}
                  value={stopLossPct}
                  onChange={(e) => setStopLossPct(Number(e.target.value))}
                  className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Take-Profit (%)</span>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  max={200}
                  value={takeProfitPct}
                  onChange={(e) => setTakeProfitPct(Number(e.target.value))}
                  className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Fee (bps)</span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  value={feeBps}
                  onChange={(e) => setFeeBps(Number(e.target.value))}
                  className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Slippage (bps)</span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  value={slippageBps}
                  onChange={(e) => setSlippageBps(Number(e.target.value))}
                  className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Start Date (Optional)</span>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full h-9 px-2 rounded bg-[#090D16] border border-slate-800 font-mono text-slate-200"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">End Date (Optional)</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full h-9 px-2 rounded bg-[#090D16] border border-slate-800 font-mono text-slate-200"
                />
              </label>
            </div>

            <button
              type="submit"
              disabled={backtestLoading}
              className="w-full px-4 py-2.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-500 text-white inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              {backtestLoading ? 'Running Historical Simulation...' : 'Run Backtest'}
            </button>
          </form>

          {/* Past Backtest Runs */}
          <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-100">Saved Backtest Runs</h2>
            {backtestRuns.length === 0 ? (
              <div className="text-xs text-slate-500 py-3">No saved backtest runs yet.</div>
            ) : (
              <div className="divide-y divide-slate-800/70 max-h-72 overflow-y-auto">
                {backtestRuns.map((run) => (
                  <button
                    key={run.id}
                    type="button"
                    onClick={() => loadBacktestById(run.id)}
                    className={`w-full text-left py-2.5 px-2 rounded transition-colors cursor-pointer text-xs ${
                      activeBacktest?.id === run.id ? 'bg-[#162033]' : 'hover:bg-[#141D2E]/50'
                    }`}
                  >
                    <div className="flex items-center justify-between font-mono tabular-nums">
                      <span className="text-slate-100 font-medium">
                        {run.symbol} ({run.timeframe})
                      </span>
                      <span className={run.netReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                        {formatPct(run.netReturnPct)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {run.strategyType.replace(/_/g, ' ')} · {run.totalTrades} trades · Win {run.winRatePct}%
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right 8 Columns: Metrics, Equity/Drawdown Charts, Detailed Trade Log */}
        <div className="xl:col-span-8 space-y-5">
          {m && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-3.5">
                <div className="text-slate-400">Net Return</div>
                <div
                  className={`mt-1 text-lg font-semibold font-mono tabular-nums ${
                    m.netReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {formatPct(m.netReturnPct)}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500">
                  Final {formatCurrency(m.finalEquity)}
                </div>
              </div>
              <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-3.5">
                <div className="text-slate-400">Max Drawdown</div>
                <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-rose-400">
                  -{formatNumber(m.maxDrawdownPct, 2)}%
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500">
                  Fees {formatCurrency(m.totalFees)}
                </div>
              </div>
              <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-3.5">
                <div className="text-slate-400">Win Rate / Profit Factor</div>
                <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-100">
                  {formatNumber(m.winRatePct, 1)}% · {formatNumber(m.profitFactor, 2)}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500">
                  {m.winningTrades}W / {m.losingTrades}L ({m.totalTrades} total)
                </div>
              </div>
              <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-3.5">
                <div className="text-slate-400">Avg Trade / Duration</div>
                <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-100">
                  {formatPct(m.avgReturnPct)}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500">
                  Avg {m.avgDurationBars} bars
                </div>
              </div>
            </div>
          )}

          <EquityChart equityCurve={activeBacktest?.equityCurve ?? []} />

          {activeBacktest && (
            <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-100">
                  Historical Trade Log ({activeBacktest.trades.length} Trades)
                </h2>
                <span className="text-[11px] font-mono text-slate-400">
                  Avg Win {formatSignedCurrency(activeBacktest.metrics.avgWinningTrade)} · Avg Loss{' '}
                  {formatSignedCurrency(activeBacktest.metrics.avgLosingTrade)}
                </span>
              </div>

              <p className="text-[11px] text-slate-400 bg-[#0B101C] border border-slate-800/70 rounded p-3">
                {activeBacktest.methodologyNote}
              </p>

              {activeBacktest.warnings.length > 0 && (
                <div className="space-y-1 text-[11px] text-amber-300">
                  {activeBacktest.warnings.map((w, i) => (
                    <div key={i}>Warning: {w}</div>
                  ))}
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="py-2 pr-3 font-medium">Entry Time</th>
                      <th className="py-2 px-3 font-medium">Exit Time</th>
                      <th className="py-2 px-3 font-medium text-right">Entry</th>
                      <th className="py-2 px-3 font-medium text-right">Exit</th>
                      <th className="py-2 px-3 font-medium text-right">Bars</th>
                      <th className="py-2 px-3 font-medium text-right">Net P&amp;L</th>
                      <th className="py-2 pl-3 font-medium">Exit Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                    {activeBacktest.trades.map((tr) => (
                      <tr key={tr.id} className="hover:bg-[#141D2E]/40">
                        <td className="py-2 pr-3 text-slate-400 whitespace-nowrap">{formatTimestamp(tr.entryTimestamp)}</td>
                        <td className="py-2 px-3 text-slate-400 whitespace-nowrap">{formatTimestamp(tr.exitTimestamp)}</td>
                        <td className="py-2 px-3 text-right text-slate-200">{formatPrice(tr.entryPrice, activeBacktest.symbol)}</td>
                        <td className="py-2 px-3 text-right text-slate-200">{formatPrice(tr.exitPrice, activeBacktest.symbol)}</td>
                        <td className="py-2 px-3 text-right text-slate-400">{tr.durationBars}</td>
                        <td
                          className={`py-2 px-3 text-right font-medium ${
                            tr.netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {formatSignedCurrency(tr.netPnl)} ({formatPct(tr.returnPct)})
                        </td>
                        <td className="py-2 pl-3 font-sans text-slate-300">{tr.exitReason}</td>
                      </tr>
                    ))}
                    {activeBacktest.trades.length === 0 && (
                      <tr>
                        <td colSpan={7} className="py-6 text-center font-sans text-slate-500">
                          No trades were triggered for these parameters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
