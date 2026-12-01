import React, { useState } from 'react';
import {
  Activity,
  Bot,
  Briefcase,
  FlaskConical,
  LayoutDashboard,
  Menu,
  RefreshCw,
  Settings,
  X,
} from 'lucide-react';
import type { Timeframe } from '../../shared/types.ts';
import { formatDataModeLabel, formatModeLabel } from '../lib/format.ts';
import { useAppStore, type AppPage } from '../store/useAppStore.ts';

interface NavItem {
  id: AppPage;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'command-center', label: 'Command Center', icon: LayoutDashboard },
  { id: 'agent-studio', label: 'AI Agent Studio', icon: Bot },
  { id: 'technical-analysis', label: 'Technical Analysis', icon: Activity },
  { id: 'paper-trading', label: 'Paper Trading', icon: Briefcase },
  { id: 'strategy-lab', label: 'Strategy Lab', icon: FlaskConical },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const TIMEFRAMES: Timeframe[] = ['15m', '1h', '4h', '1d'];

interface LayoutProps {
  children: React.ReactNode;
}

export const Layout: React.FC<LayoutProps> = ({ children }) => {
  const {
    activePage,
    setPage,
    selectedSymbol,
    selectedTimeframe,
    symbols,
    settings,
    marketDataset,
    marketLoading,
    setInstrument,
    setTimeframe,
    refreshMarketAndIndicators,
    refreshPortfolio,
  } = useAppStore();

  const [mobileOpen, setMobileOpen] = useState(false);

  const currentNav = NAV_ITEMS.find((n) => n.id === activePage) ?? NAV_ITEMS[0];
  const dataMode = marketDataset?.dataMode ?? settings?.marketDataProvider ?? 'demo';

  const handleRefresh = async () => {
    await Promise.all([refreshMarketAndIndicators(), refreshPortfolio()]);
  };

  return (
    <div className="min-h-screen bg-[#090D16] text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 border-r border-slate-800/80 bg-[#0B101C]">
        <div className="h-14 px-5 flex items-center border-b border-slate-800/80">
          <button
            type="button"
            onClick={() => setPage('command-center')}
            className="text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            IndicatorPilot
          </button>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Primary Navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setPage(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#162033] text-slate-50'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-[#111929]'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-400' : 'text-slate-500'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="px-5 py-4 border-t border-slate-800/80 space-y-2 text-xs text-slate-400">
          <div className="font-medium text-amber-400">Educational Simulation Only</div>
          <p className="leading-relaxed text-slate-500">
            All orders, balances, and fills are simulated paper trades. No real brokerage connection or financial advice.
          </p>
          <div className="pt-2 border-t border-slate-800/60 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400">
            <span>{formatDataModeLabel(dataMode)}</span>
            <span>{settings?.geminiConfigured ? 'Gemini Ready' : 'Gemini Unset'}</span>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-[80vw] bg-[#0B101C] border-r border-slate-800 flex flex-col">
            <div className="h-14 px-5 flex items-center justify-between border-b border-slate-800">
              <span className="text-base font-semibold tracking-tight text-slate-100">IndicatorPilot</span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-100 cursor-pointer"
                aria-label="Close navigation"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activePage === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setPage(item.id);
                      setMobileOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#162033] text-slate-50'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-[#111929]'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-400' : 'text-slate-500'}`} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean Single-Row Top Bar */}
        <header className="h-14 px-4 lg:px-6 border-b border-slate-800/80 bg-[#0B101C] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-400 hover:text-slate-100 cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline whitespace-nowrap">IndicatorPilot</span>
              <span className="text-slate-700 hidden sm:inline" aria-hidden="true">/</span>
              <span className="font-medium text-slate-100 truncate">{currentNav.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {/* Instrument Picker */}
            <select
              aria-label="Select instrument"
              value={selectedSymbol}
              onChange={(e) => setInstrument(e.target.value)}
              className="h-9 px-3 text-xs font-mono bg-[#0F1623] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-blue-500 cursor-pointer"
            >
              {symbols.map((sym) => (
                <option key={`${sym.source}-${sym.symbol}`} value={sym.symbol}>
                  {sym.symbol} — {sym.category.toUpperCase()}
                </option>
              ))}
            </select>

            {/* Timeframe Segmented Control */}
            <div className="hidden md:flex items-center p-0.5 bg-[#0F1623] border border-slate-800 rounded-md">
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTimeframe(tf)}
                  className={`px-2.5 py-1 text-xs font-mono rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    selectedTimeframe === tf
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleRefresh}
              disabled={marketLoading}
              className="h-9 px-3 inline-flex items-center gap-2 text-xs font-medium bg-[#141D2E] hover:bg-[#1B2740] border border-slate-800 text-slate-200 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${marketLoading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </header>

        {/* Quiet Context Provenance Strip */}
        <div className="px-4 lg:px-6 py-2 border-b border-slate-800/60 bg-[#090D16] flex flex-wrap items-center justify-between gap-x-6 gap-y-1 text-xs text-slate-400">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono font-medium text-amber-400">{formatDataModeLabel(dataMode)}</span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span>Simulated Paper Trading Only</span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span>Agent Mode: <strong className="font-medium text-slate-200">{formatModeLabel(settings?.agentMode ?? 'confirm_before_execution')}</strong></span>
            {settings?.agentPaused && (
              <>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="text-rose-400 font-medium">Agent Paused</span>
              </>
            )}
          </div>
          <div className="font-mono tabular-nums text-slate-500">
            {marketDataset?.lastUpdated ? `Latest candle: ${marketDataset.lastUpdated.replace('T', ' ').slice(0, 19)} UTC` : 'No candles loaded'}
          </div>
        </div>

        {/* Main Viewport */}
        <main className="flex-1 p-4 lg:p-6 overflow-x-hidden">
          <div className="max-w-[1440px] mx-auto">{children}</div>
        </main>
      </div>
    </div>
  );
};
