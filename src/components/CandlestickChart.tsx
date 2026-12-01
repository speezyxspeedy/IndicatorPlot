import React, { useEffect, useRef } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  createChart,
  type IChartApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { Candle, IndicatorCalculationResult } from '../../shared/types.ts';

export interface ChartOverlays {
  ema9: boolean;
  ema21: boolean;
  ema50: boolean;
  sma20: boolean;
  sma50: boolean;
  bollinger: boolean;
  vwap: boolean;
}

interface CandlestickChartProps {
  candles: Candle[];
  indicators: IndicatorCalculationResult | null;
  overlays: ChartOverlays;
  height?: number;
  showSubPanels?: boolean;
  loading?: boolean;
  emptyMessage?: string;
  onSelectCandleIndex?: (index: number | null) => void;
}

const CHART_BASE_OPTIONS = {
  layout: {
    background: { type: ColorType.Solid, color: '#0F1623' },
    textColor: '#94A3B8',
    fontFamily: '"JetBrains Mono", monospace',
    fontSize: 11,
  },
  grid: {
    vertLines: { color: 'rgba(148, 163, 184, 0.06)' },
    horzLines: { color: 'rgba(148, 163, 184, 0.06)' },
  },
  crosshair: {
    mode: CrosshairMode.Normal,
    vertLine: { color: 'rgba(148, 163, 184, 0.35)', width: 1 as const, style: 2 as const },
    horzLine: { color: 'rgba(148, 163, 184, 0.35)', width: 1 as const, style: 2 as const },
  },
  rightPriceScale: {
    borderColor: 'rgba(148, 163, 184, 0.14)',
  },
  timeScale: {
    borderColor: 'rgba(148, 163, 184, 0.14)',
    timeVisible: true,
    secondsVisible: false,
  },
};

export const CandlestickChart: React.FC<CandlestickChartProps> = ({
  candles,
  indicators,
  overlays,
  height = 380,
  showSubPanels = false,
  loading = false,
  emptyMessage = 'No historical OHLCV candles available for the selected symbol and data source.',
  onSelectCandleIndex,
}) => {
  const mainContainerRef = useRef<HTMLDivElement | null>(null);
  const rsiContainerRef = useRef<HTMLDivElement | null>(null);
  const macdContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!mainContainerRef.current || candles.length === 0) return;

    const mainEl = mainContainerRef.current;
    const mainChart = createChart(mainEl, {
      ...CHART_BASE_OPTIONS,
      width: mainEl.clientWidth,
      height,
    });

    const candleSeries = mainChart.addSeries(CandlestickSeries, {
      upColor: '#10B981',
      downColor: '#F43F5E',
      borderVisible: false,
      wickUpColor: '#10B981',
      wickDownColor: '#F43F5E',
    });

    candleSeries.setData(
      candles.map((c) => ({
        time: c.time as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    // Volume histogram at bottom 18% of main chart
    const volumeSeries = mainChart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
    });
    mainChart.priceScale('volume').applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });
    volumeSeries.setData(
      candles.map((c) => ({
        time: c.time as UTCTimestamp,
        value: c.volume,
        color: c.close >= c.open ? 'rgba(16, 185, 129, 0.25)' : 'rgba(244, 63, 94, 0.25)',
      }))
    );

    const addLineOverlay = (
      points: { time: number; value: number | null }[] | undefined,
      color: string,
      lineWidth: 1 | 2 = 1,
      lineStyle: 0 | 2 = 0
    ) => {
      if (!points) return;
      const valid = points
        .filter((p): p is { time: number; value: number } => p.value !== null)
        .map((p) => ({ time: p.time as UTCTimestamp, value: p.value }));
      if (valid.length === 0) return;
      const series = mainChart.addSeries(LineSeries, {
        color,
        lineWidth,
        lineStyle,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      series.setData(valid);
    };

    if (indicators) {
      if (overlays.ema9) addLineOverlay(indicators.series.ema['9'], '#38BDF8', 1);
      if (overlays.ema21) addLineOverlay(indicators.series.ema['21'], '#F59E0B', 1);
      if (overlays.ema50) addLineOverlay(indicators.series.ema['50'], '#A78BFA', 2);
      if (overlays.sma20) addLineOverlay(indicators.series.sma['20'], '#2DD4BF', 1, 2);
      if (overlays.sma50) addLineOverlay(indicators.series.sma['50'], '#FB923C', 1, 2);
      if (overlays.vwap) addLineOverlay(indicators.series.vwap, '#E2E8F0', 1, 2);
      if (overlays.bollinger) {
        addLineOverlay(
          indicators.series.bollinger.map((b) => ({ time: b.time, value: b.upper })),
          'rgba(96, 165, 250, 0.55)',
          1
        );
        addLineOverlay(
          indicators.series.bollinger.map((b) => ({ time: b.time, value: b.middle })),
          'rgba(96, 165, 250, 0.35)',
          1,
          2
        );
        addLineOverlay(
          indicators.series.bollinger.map((b) => ({ time: b.time, value: b.lower })),
          'rgba(96, 165, 250, 0.55)',
          1
        );
      }
    }

    const timeToIndex = new Map<number, number>();
    candles.forEach((c, idx) => timeToIndex.set(c.time, idx));

    mainChart.subscribeCrosshairMove((param) => {
      if (!onSelectCandleIndex) return;
      if (!param.time) {
        onSelectCandleIndex(null);
        return;
      }
      const idx = timeToIndex.get(Number(param.time));
      onSelectCandleIndex(idx !== undefined ? idx : null);
    });

    mainChart.timeScale().fitContent();

    const subCharts: IChartApi[] = [];

    if (showSubPanels && indicators && rsiContainerRef.current) {
      const rsiEl = rsiContainerRef.current;
      const rsiChart = createChart(rsiEl, {
        ...CHART_BASE_OPTIONS,
        width: rsiEl.clientWidth,
        height: 130,
      });

      const rsiLine = rsiChart.addSeries(LineSeries, {
        color: '#60A5FA',
        lineWidth: 2,
        priceLineVisible: false,
      });
      rsiLine.setData(
        indicators.series.rsi
          .filter((p): p is { timestamp: string; time: number; value: number } => p.value !== null)
          .map((p) => ({ time: p.time as UTCTimestamp, value: p.value }))
      );

      // Reference levels 70 & 30
      const ob = rsiChart.addSeries(LineSeries, {
        color: 'rgba(244, 63, 94, 0.45)',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      const os = rsiChart.addSeries(LineSeries, {
        color: 'rgba(16, 185, 129, 0.45)',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      if (candles.length >= 2) {
        ob.setData([
          { time: candles[0].time as UTCTimestamp, value: 70 },
          { time: candles[candles.length - 1].time as UTCTimestamp, value: 70 },
        ]);
        os.setData([
          { time: candles[0].time as UTCTimestamp, value: 30 },
          { time: candles[candles.length - 1].time as UTCTimestamp, value: 30 },
        ]);
      }

      rsiChart.timeScale().fitContent();
      subCharts.push(rsiChart);
    }

    if (showSubPanels && indicators && macdContainerRef.current) {
      const macdEl = macdContainerRef.current;
      const macdChart = createChart(macdEl, {
        ...CHART_BASE_OPTIONS,
        width: macdEl.clientWidth,
        height: 140,
      });

      const histSeries = macdChart.addSeries(HistogramSeries, {
        priceLineVisible: false,
        lastValueVisible: false,
      });
      histSeries.setData(
        indicators.series.macd
          .filter((m) => m.histogram !== null)
          .map((m) => ({
            time: m.time as UTCTimestamp,
            value: m.histogram!,
            color: m.histogram! >= 0 ? 'rgba(16, 185, 129, 0.55)' : 'rgba(244, 63, 94, 0.55)',
          }))
      );

      const macdLine = macdChart.addSeries(LineSeries, {
        color: '#38BDF8',
        lineWidth: 2,
        priceLineVisible: false,
      });
      macdLine.setData(
        indicators.series.macd
          .filter((m) => m.macd !== null)
          .map((m) => ({ time: m.time as UTCTimestamp, value: m.macd! }))
      );

      const sigLine = macdChart.addSeries(LineSeries, {
        color: '#F59E0B',
        lineWidth: 1,
        priceLineVisible: false,
      });
      sigLine.setData(
        indicators.series.macd
          .filter((m) => m.signal !== null)
          .map((m) => ({ time: m.time as UTCTimestamp, value: m.signal! }))
      );

      macdChart.timeScale().fitContent();
      subCharts.push(macdChart);
    }

    // Sync visible time range across main & sub charts
    mainChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!range) return;
      for (const sc of subCharts) {
        sc.timeScale().setVisibleLogicalRange(range);
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      if (mainContainerRef.current) {
        mainChart.applyOptions({ width: mainContainerRef.current.clientWidth });
      }
      if (rsiContainerRef.current && subCharts[0]) {
        subCharts[0].applyOptions({ width: rsiContainerRef.current.clientWidth });
      }
      if (macdContainerRef.current && subCharts[1]) {
        subCharts[1].applyOptions({ width: macdContainerRef.current.clientWidth });
      }
    });

    resizeObserver.observe(mainEl);

    return () => {
      resizeObserver.disconnect();
      mainChart.remove();
      for (const sc of subCharts) {
        sc.remove();
      }
    };
  }, [candles, indicators, overlays, height, showSubPanels, onSelectCandleIndex]);

  if (loading && candles.length === 0) {
    return (
      <div
        className="w-full rounded-md border border-slate-800/80 bg-[#0F1623] flex items-center justify-center text-sm text-slate-400"
        style={{ height }}
      >
        Loading validated OHLCV candles and deterministic indicators...
      </div>
    );
  }

  if (candles.length === 0) {
    return (
      <div
        className="w-full rounded-md border border-slate-800/80 bg-[#0F1623] flex flex-col items-center justify-center gap-2 p-6 text-center"
        style={{ height }}
      >
        <div className="text-sm font-medium text-slate-200">No Candle Data Available</div>
        <p className="text-xs text-slate-400 max-w-md">{emptyMessage}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="rounded-md border border-slate-800/80 bg-[#0F1623] overflow-hidden">
        <div ref={mainContainerRef} className="w-full" />
      </div>

      {showSubPanels && (
        <>
          <div className="rounded-md border border-slate-800/80 bg-[#0F1623] overflow-hidden">
            <div className="px-3 py-1.5 border-b border-slate-800/70 flex items-center justify-between text-xs text-slate-400">
              <span className="font-medium text-slate-300">RSI (14)</span>
              <span className="font-mono tabular-nums text-slate-400">
                Current: {indicators?.latest.rsi ?? '—'} · Bounds 30 / 70
              </span>
            </div>
            <div ref={rsiContainerRef} className="w-full" />
          </div>

          <div className="rounded-md border border-slate-800/80 bg-[#0F1623] overflow-hidden">
            <div className="px-3 py-1.5 border-b border-slate-800/70 flex items-center justify-between text-xs text-slate-400">
              <span className="font-medium text-slate-300">MACD (12, 26, 9)</span>
              <span className="font-mono tabular-nums text-slate-400">
                MACD: {indicators?.latest.macd.macd ?? '—'} · Signal: {indicators?.latest.macd.signal ?? '—'} · Hist:{' '}
                {indicators?.latest.macd.histogram ?? '—'}
              </span>
            </div>
            <div ref={macdContainerRef} className="w-full" />
          </div>
        </>
      )}
    </div>
  );
};
