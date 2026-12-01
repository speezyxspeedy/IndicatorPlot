import React, { useEffect, useRef } from 'react';
import {
  AreaSeries,
  ColorType,
  createChart,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { EquityPoint } from '../../shared/types.ts';

interface EquityChartProps {
  equityCurve: EquityPoint[];
}

export const EquityChart: React.FC<EquityChartProps> = ({ equityCurve }) => {
  const eqRef = useRef<HTMLDivElement | null>(null);
  const ddRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!eqRef.current || !ddRef.current || equityCurve.length === 0) return;

    const baseOpts = {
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
      rightPriceScale: { borderColor: 'rgba(148, 163, 184, 0.14)' },
      timeScale: { borderColor: 'rgba(148, 163, 184, 0.14)', timeVisible: true },
    };

    const eqChart = createChart(eqRef.current, {
      ...baseOpts,
      width: eqRef.current.clientWidth,
      height: 240,
    });

    const eqSeries = eqChart.addSeries(AreaSeries, {
      lineColor: '#3B82F6',
      topColor: 'rgba(59, 130, 246, 0.28)',
      bottomColor: 'rgba(59, 130, 246, 0.02)',
      lineWidth: 2,
    });

    eqSeries.setData(
      equityCurve.map((pt) => ({
        time: pt.time as UTCTimestamp,
        value: pt.equity,
      }))
    );
    eqChart.timeScale().fitContent();

    const ddChart = createChart(ddRef.current, {
      ...baseOpts,
      width: ddRef.current.clientWidth,
      height: 140,
    });

    const ddSeries = ddChart.addSeries(AreaSeries, {
      lineColor: '#F43F5E',
      topColor: 'rgba(244, 63, 94, 0.05)',
      bottomColor: 'rgba(244, 63, 94, 0.28)',
      lineWidth: 2,
    });

    ddSeries.setData(
      equityCurve.map((pt) => ({
        time: pt.time as UTCTimestamp,
        value: -Math.abs(pt.drawdownPct),
      }))
    );
    ddChart.timeScale().fitContent();

    const ro = new ResizeObserver(() => {
      if (eqRef.current) eqChart.applyOptions({ width: eqRef.current.clientWidth });
      if (ddRef.current) ddChart.applyOptions({ width: ddRef.current.clientWidth });
    });
    ro.observe(eqRef.current);

    return () => {
      ro.disconnect();
      eqChart.remove();
      ddChart.remove();
    };
  }, [equityCurve]);

  if (equityCurve.length === 0) {
    return (
      <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-8 text-center text-sm text-slate-400">
        Run a historical backtest to visualize the deterministic equity curve and drawdown profile.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="rounded-md border border-slate-800/80 bg-[#0F1623] overflow-hidden">
        <div className="px-4 py-2 border-b border-slate-800/70 flex items-center justify-between text-xs">
          <span className="font-medium text-slate-200">Simulated Equity Curve (USD)</span>
          <span className="font-mono tabular-nums text-slate-400">{equityCurve.length} historical bars</span>
        </div>
        <div ref={eqRef} className="w-full" />
      </div>

      <div className="rounded-md border border-slate-800/80 bg-[#0F1623] overflow-hidden">
        <div className="px-4 py-2 border-b border-slate-800/70 flex items-center justify-between text-xs">
          <span className="font-medium text-slate-200">Drawdown (%)</span>
          <span className="font-mono tabular-nums text-slate-400">Peak-to-trough underwater curve</span>
        </div>
        <div ref={ddRef} className="w-full" />
      </div>
    </div>
  );
};
