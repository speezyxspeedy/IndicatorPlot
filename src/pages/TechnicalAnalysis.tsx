import React, { useState } from 'react';
import { CandlestickChart, type ChartOverlays } from '../components/CandlestickChart.tsx';
import {
  formatCompactVolume,
  formatNumber,
  formatPrice,
  formatTimestamp,
} from '../lib/format.ts';
import { useAppStore } from '../store/useAppStore.ts';

export const TechnicalAnalysis: React.FC = () => {
  const {
    selectedSymbol,
    selectedTimeframe,
    marketDataset,
    indicators,
    trendContext,
    settings,
    marketLoading,
    refreshMarketAndIndicators,
  } = useAppStore();

  const [overlays, setOverlays] = useState<ChartOverlays>({
    ema9: true,
    ema21: true,
    ema50: true,
    sma20: false,
    sma50: false,
    bollinger: true,
    vwap: true,
  });

  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  // Editable indicator parameters (recalculates directly via backend engine)
  const [rsiPeriod, setRsiPeriod] = useState<number>(settings?.indicatorConfig.rsiPeriod ?? 14);
  const [macdFast, setMacdFast] = useState<number>(settings?.indicatorConfig.macdFast ?? 12);
  const [macdSlow, setMacdSlow] = useState<number>(settings?.indicatorConfig.macdSlow ?? 26);
  const [macdSignal, setMacdSignal] = useState<number>(settings?.indicatorConfig.macdSignal ?? 9);
  const [bbPeriod, setBbPeriod] = useState<number>(settings?.indicatorConfig.bbPeriod ?? 20);
  const [bbStdDev, setBbStdDev] = useState<number>(settings?.indicatorConfig.bbStdDev ?? 2);
  const [atrPeriod, setAtrPeriod] = useState<number>(settings?.indicatorConfig.atrPeriod ?? 14);
  const [applying, setApplying] = useState(false);

  const candles = marketDataset?.candles ?? [];
  const activeIdx =
    selectedIndex !== null && selectedIndex >= 0 && selectedIndex < candles.length
      ? selectedIndex
      : candles.length - 1;
  const activeCandle = candles[activeIdx] ?? null;

  const toggleOverlay = (key: keyof ChartOverlays) => {
    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleApplyParams = async (e: React.FormEvent) => {
    e.preventDefault();
    setApplying(true);
    try {
      await refreshMarketAndIndicators({
        rsiPeriod,
        macdFast,
        macdSlow,
        macdSignal,
        bbPeriod,
        bbStdDev,
        atrPeriod,
      });
    } finally {
      setApplying(false);
    }
  };

  // Extract timestamp-aligned values at hovered/selected index
  const s = indicators?.series;
  const valAt = (arr?: { value: number | null }[]) =>
    arr && activeIdx >= 0 && activeIdx < arr.length ? arr[activeIdx].value : null;

  const macdAt = s?.macd[activeIdx] ?? null;
  const bbAt = s?.bollinger[activeIdx] ?? null;
  const adxAt = s?.adx[activeIdx] ?? null;
  const stochAt = s?.stochRsi[activeIdx] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-lg font-semibold text-slate-100">
            Technical Analysis — {selectedSymbol} ({selectedTimeframe})
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            All 13 indicators computed by the deterministic backend calculation engine · Hover chart to inspect historical candle values
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['ema9', 'EMA 9'],
              ['ema21', 'EMA 21'],
              ['ema50', 'EMA 50'],
              ['sma20', 'SMA 20'],
              ['sma50', 'SMA 50'],
              ['bollinger', 'Bollinger Bands'],
              ['vwap', 'VWAP'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => toggleOverlay(key)}
              className={`px-2.5 py-1.5 text-xs rounded border transition-colors cursor-pointer whitespace-nowrap ${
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

      {/* Selected Candle OHLCV Strip */}
      {activeCandle && (
        <div className="rounded-md border border-slate-800/80 bg-[#0F1623] px-4 py-3 flex flex-wrap items-center justify-between gap-4 text-xs font-mono tabular-nums">
          <div className="text-slate-400">
            Candle: <span className="text-slate-100">{formatTimestamp(activeCandle.timestamp)}</span>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <span>O <strong className="text-slate-100">{formatPrice(activeCandle.open, selectedSymbol)}</strong></span>
            <span>H <strong className="text-emerald-400">{formatPrice(activeCandle.high, selectedSymbol)}</strong></span>
            <span>L <strong className="text-rose-400">{formatPrice(activeCandle.low, selectedSymbol)}</strong></span>
            <span>C <strong className="text-slate-100">{formatPrice(activeCandle.close, selectedSymbol)}</strong></span>
            <span>Vol <strong className="text-slate-300">{formatCompactVolume(activeCandle.volume)}</strong></span>
          </div>
        </div>
      )}

      {/* Main Chart + Synchronized RSI & MACD Sub-panels */}
      <CandlestickChart
        candles={candles}
        indicators={indicators}
        overlays={overlays}
        height={440}
        showSubPanels
        loading={marketLoading}
        emptyMessage={marketDataset?.staleWarning ?? undefined}
        onSelectCandleIndex={setSelectedIndex}
      />

      {/* Indicator Matrix & Parameter Controls */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Full 13-Indicator Readout Table */}
        <div className="xl:col-span-8 rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-100">
              Deterministic Indicator Values at Selected Timestamp
            </h2>
            <span className="text-xs font-mono text-slate-400">
              Status: {indicators?.status ?? '—'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-2 text-xs">
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">SMA (20 / 50 / 200)</span>
              <span className="font-mono tabular-nums text-slate-100">
                {formatPrice(valAt(s?.sma['20']), selectedSymbol)} / {formatPrice(valAt(s?.sma['50']), selectedSymbol)} /{' '}
                {formatPrice(valAt(s?.sma['200']), selectedSymbol)}
              </span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">EMA (9 / 21 / 50 / 200)</span>
              <span className="font-mono tabular-nums text-slate-100">
                {formatPrice(valAt(s?.ema['9']), selectedSymbol)} / {formatPrice(valAt(s?.ema['21']), selectedSymbol)} /{' '}
                {formatPrice(valAt(s?.ema['50']), selectedSymbol)} / {formatPrice(valAt(s?.ema['200']), selectedSymbol)}
              </span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">MACD ({macdFast}, {macdSlow}, {macdSignal})</span>
              <span className="font-mono tabular-nums text-slate-100">
                {macdAt?.macd ?? '—'} / Sig {macdAt?.signal ?? '—'} / Hist {macdAt?.histogram ?? '—'}
              </span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">ADX (14) · +DI / -DI</span>
              <span className="font-mono tabular-nums text-slate-100">
                {adxAt?.adx ?? '—'} · +{adxAt?.plusDi ?? '—'} / -{adxAt?.minusDi ?? '—'}
              </span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">RSI ({rsiPeriod})</span>
              <span className="font-mono tabular-nums text-slate-100">{valAt(s?.rsi) ?? '—'}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">Stochastic RSI (%K / %D)</span>
              <span className="font-mono tabular-nums text-slate-100">
                {stochAt?.k ?? '—'} / {stochAt?.d ?? '—'}
              </span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">CCI (20)</span>
              <span className="font-mono tabular-nums text-slate-100">{valAt(s?.cci) ?? '—'}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">Bollinger ({bbPeriod}, {bbStdDev}σ)</span>
              <span className="font-mono tabular-nums text-slate-100">
                {formatPrice(bbAt?.upper, selectedSymbol)} / {formatPrice(bbAt?.middle, selectedSymbol)} /{' '}
                {formatPrice(bbAt?.lower, selectedSymbol)}
              </span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">ATR ({atrPeriod})</span>
              <span className="font-mono tabular-nums text-slate-100">{formatPrice(valAt(s?.atr), selectedSymbol)}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">Standard Deviation (20)</span>
              <span className="font-mono tabular-nums text-slate-100">{formatNumber(valAt(s?.stdDev), 4)}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">Session VWAP</span>
              <span className="font-mono tabular-nums text-slate-100">{formatPrice(valAt(s?.vwap), selectedSymbol)}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">On-Balance Volume (OBV)</span>
              <span className="font-mono tabular-nums text-slate-100">{formatCompactVolume(valAt(s?.obv))}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">Volume SMA (20)</span>
              <span className="font-mono tabular-nums text-slate-100">{formatCompactVolume(valAt(s?.volumeSma))}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">Bollinger Bandwidth</span>
              <span className="font-mono tabular-nums text-slate-100">
                {bbAt?.bandwidth !== null && bbAt?.bandwidth !== undefined ? `${bbAt.bandwidth.toFixed(2)}%` : '—'}
              </span>
            </div>
          </div>

          {trendContext && (
            <div className="pt-3 border-t border-slate-800/70 space-y-2 text-xs">
              <div className="font-medium text-slate-200">Deterministic Context Evidence</div>
              <ul className="list-disc pl-4 space-y-1 text-slate-400">
                {trendContext.supportingEvidence.map((ev, i) => (
                  <li key={i}>{ev}</li>
                ))}
              </ul>
              {trendContext.indicatorConflicts.length > 0 && (
                <div className="pt-2">
                  <div className="font-medium text-amber-400 mb-1">Observed Indicator Conflicts</div>
                  <ul className="list-disc pl-4 space-y-1 text-amber-200/80">
                    {trendContext.indicatorConflicts.map((c, i) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Indicator Configuration Panel */}
        <form
          onSubmit={handleApplyParams}
          className="xl:col-span-4 rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-4"
        >
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Indicator Configuration</h2>
            <p className="text-xs text-slate-400 mt-0.5">Recalculate series directly via backend engine</p>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-slate-400">RSI Period</span>
              <input
                type="number"
                min={2}
                max={100}
                value={rsiPeriod}
                onChange={(e) => setRsiPeriod(Number(e.target.value))}
                className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">ATR Period</span>
              <input
                type="number"
                min={2}
                max={100}
                value={atrPeriod}
                onChange={(e) => setAtrPeriod(Number(e.target.value))}
                className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">MACD Fast</span>
              <input
                type="number"
                min={2}
                max={100}
                value={macdFast}
                onChange={(e) => setMacdFast(Number(e.target.value))}
                className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">MACD Slow</span>
              <input
                type="number"
                min={3}
                max={200}
                value={macdSlow}
                onChange={(e) => setMacdSlow(Number(e.target.value))}
                className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">MACD Signal</span>
              <input
                type="number"
                min={2}
                max={100}
                value={macdSignal}
                onChange={(e) => setMacdSignal(Number(e.target.value))}
                className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">BB Period</span>
              <input
                type="number"
                min={2}
                max={200}
                value={bbPeriod}
                onChange={(e) => setBbPeriod(Number(e.target.value))}
                className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </label>
            <label className="space-y-1 col-span-2">
              <span className="text-slate-400">Bollinger StdDev Multiplier</span>
              <input
                type="number"
                step="0.1"
                min={0.5}
                max={5}
                value={bbStdDev}
                onChange={(e) => setBbStdDev(Number(e.target.value))}
                className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={applying}
            className="w-full px-4 py-2 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer disabled:opacity-50"
          >
            {applying ? 'Recalculating...' : 'Apply Parameters'}
          </button>

          {indicators && indicators.warnings.length > 0 && (
            <div className="pt-2 border-t border-slate-800/70 space-y-1 text-[11px] text-amber-300">
              {indicators.warnings.map((w, idx) => (
                <div key={idx}>{w}</div>
              ))}
            </div>
          )}
        </form>
      </div>
    </div>
  );
};
