import React, { useEffect, useState } from 'react';
import { RotateCcw, Save, Upload } from 'lucide-react';
import type { CsvImportResult, MarketDataMode, Timeframe } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatTimestamp } from '../lib/format.ts';
import { useAppStore } from '../store/useAppStore.ts';

const SAMPLE_CSV = `timestamp,open,high,low,close,volume
2026-10-01T00:00:00Z,100.00,102.40,99.10,101.80,145200
2026-10-01T01:00:00Z,101.80,103.50,101.10,102.95,168400
2026-10-01T02:00:00Z,102.95,104.20,102.30,103.85,182900
2026-10-01T03:00:00Z,103.85,104.60,101.90,102.40,159300
2026-10-01T04:00:00Z,102.40,103.10,100.80,101.25,141000
2026-10-01T05:00:00Z,101.25,103.90,101.00,103.60,210500
2026-10-01T06:00:00Z,103.60,105.40,103.20,104.90,234100
2026-10-01T07:00:00Z,104.90,106.10,104.10,105.80,198000`;

export const SettingsPage: React.FC = () => {
  const { settings, health, updateSettingsPatch, refreshSettings, refreshPortfolio, setInstrument } = useAppStore();

  const [provider, setProvider] = useState<MarketDataMode>(settings?.marketDataProvider ?? 'demo');
  const [demoSeed, setDemoSeed] = useState<number>(settings?.demoSeed ?? 20260401);
  const [feeBps, setFeeBps] = useState<number>(settings?.paperConfig.feeBps ?? 10);
  const [slippageBps, setSlippageBps] = useState<number>(settings?.paperConfig.slippageBps ?? 5);
  const [resetBalance, setResetBalance] = useState<number>(settings?.paperConfig.initialBalance ?? 100000);

  // Risk limits
  const [maxPosPct, setMaxPosPct] = useState<number>(settings?.riskLimits.maxPositionSizePct ?? 25);
  const [maxExpPct, setMaxExpPct] = useState<number>(settings?.riskLimits.maxInstrumentExposurePct ?? 35);
  const [maxOpenPos, setMaxOpenPos] = useState<number>(settings?.riskLimits.maxOpenPositions ?? 6);
  const [maxOrderVal, setMaxOrderVal] = useState<number>(settings?.riskLimits.maxOrderValue ?? 25000);
  const [maxDailyLoss, setMaxDailyLoss] = useState<number>(settings?.riskLimits.maxDailyLoss ?? 5000);
  const [maxQty, setMaxQty] = useState<number>(settings?.riskLimits.maxQuantity ?? 10000);
  const [cooldownSec, setCooldownSec] = useState<number>(settings?.riskLimits.cooldownSeconds ?? 5);

  // CSV Importer
  const [csvSymbol, setCsvSymbol] = useState<string>('CUSTOM-EQ');
  const [csvTimeframe, setCsvTimeframe] = useState<Timeframe>('1h');
  const [csvText, setCsvText] = useState<string>('');
  const [csvResult, setCsvResult] = useState<CsvImportResult | null>(null);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [csvImporting, setCsvImporting] = useState(false);

  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!settings) return;
    setProvider(settings.marketDataProvider);
    setDemoSeed(settings.demoSeed);
    setFeeBps(settings.paperConfig.feeBps);
    setSlippageBps(settings.paperConfig.slippageBps);
    setResetBalance(settings.paperConfig.initialBalance);
    setMaxPosPct(settings.riskLimits.maxPositionSizePct);
    setMaxExpPct(settings.riskLimits.maxInstrumentExposurePct);
    setMaxOpenPos(settings.riskLimits.maxOpenPositions);
    setMaxOrderVal(settings.riskLimits.maxOrderValue);
    setMaxDailyLoss(settings.riskLimits.maxDailyLoss);
    setMaxQty(settings.riskLimits.maxQuantity);
    setCooldownSec(settings.riskLimits.cooldownSeconds);
  }, [settings]);

  const handleSaveAll = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    try {
      await updateSettingsPatch({
        marketDataProvider: provider,
        demoSeed,
        paperConfig: { feeBps, slippageBps },
        riskLimits: {
          maxPositionSizePct: maxPosPct,
          maxInstrumentExposurePct: maxExpPct,
          maxOpenPositions: maxOpenPos,
          maxOrderValue: maxOrderVal,
          maxDailyLoss,
          maxQuantity: maxQty,
          cooldownSeconds: cooldownSec,
        },
      });
      setStatusMsg('Settings saved to SQLite database.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetPaper = async () => {
    setStatusMsg(null);
    await api.resetPaperAccount(resetBalance);
    await refreshPortfolio();
    setStatusMsg(`Simulated paper trading account reset to $${resetBalance.toLocaleString()}.`);
  };

  const handleCsvFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
      }
    };
    reader.readAsText(file);
  };

  const handleImportCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    setCsvImporting(true);
    setCsvError(null);
    setCsvResult(null);
    try {
      const res = await api.importCsv({
        symbol: csvSymbol,
        timeframe: csvTimeframe,
        csvText,
      });
      setCsvResult(res);
      await refreshSettings();
      await updateSettingsPatch({ marketDataProvider: 'csv' });
      await setInstrument(res.symbol, res.timeframe);
    } catch (err) {
      setCsvError(err instanceof Error ? err.message : 'CSV import failed.');
    } finally {
      setCsvImporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-slate-800/80">
        <h1 className="text-lg font-semibold text-slate-100">System Settings &amp; Risk Governance</h1>
        <p className="text-xs text-slate-400 mt-0.5">
          Configure market data providers, paper trading execution costs, and independent server-side risk limits
        </p>
      </div>

      {statusMsg && (
        <div className="rounded-md border border-blue-500/40 bg-blue-950/30 px-4 py-3 text-xs text-blue-200">
          {statusMsg}
        </div>
      )}

      {/* Read-Only Gemini & API Health Status */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-3 text-xs">
          <h2 className="text-sm font-semibold text-slate-100">Gemini API Configuration Status</h2>
          <div className="space-y-2">
            <div className="flex items-center justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">Server-Side API Key</span>
              <span className={`font-mono font-medium ${settings?.geminiConfigured ? 'text-emerald-400' : 'text-amber-400'}`}>
                {settings?.geminiConfigured ? 'Configured via Environment Secret' : 'Not Configured'}
              </span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">Active Gemini Model</span>
              <span className="font-mono text-slate-200">{settings?.geminiModel ?? 'gemini-4-hydrogen'}</span>
            </div>
            <div className="flex items-center justify-between py-1.5">
              <span className="text-slate-400">Execution Boundary</span>
              <span className="text-slate-200">Server-side only · Allowlisted 10 tools</span>
            </div>
          </div>
          <p className="text-[11px] text-slate-500 leading-relaxed">
            API credentials are read exclusively from server environment variables (<span className="font-mono">GEMINI_API_KEY</span>) and are never stored in browser code or database tables.
          </p>
        </div>

        <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-100">API Connection Health &amp; Docs</h2>
            <a
              href="/api/openapi.json"
              target="_blank"
              rel="noreferrer"
              className="text-blue-400 hover:text-blue-300 font-mono text-[11px]"
            >
              OpenAPI JSON
            </a>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">API Status</span>
              <span className="font-mono text-emerald-400 uppercase">{health?.status ?? 'Unknown'}</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">Database</span>
              <span className="font-mono text-slate-200">{health?.database ?? 'sqlite_connected'}</span>
            </div>
            <div className="flex items-center justify-between py-1.5">
              <span className="text-slate-400">Last Health Check</span>
              <span className="font-mono tabular-nums text-slate-300">{formatTimestamp(health?.timestamp)}</span>
            </div>
          </div>
        </div>
      </section>

      {/* Main Settings Form: Market Data Provider + Paper Trading + Risk Limits */}
      <form onSubmit={handleSaveAll} className="space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Market Data Provider & Paper Costs */}
          <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-4 text-xs">
            <h2 className="text-sm font-semibold text-slate-100">Market Data &amp; Simulation Execution</h2>

            <label className="block space-y-1">
              <span className="text-slate-400">Active Market Data Provider</span>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as MarketDataMode)}
                className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 text-slate-100"
              >
                <option value="demo">DemoMarketDataProvider (Deterministic Synthetic DEMO DATA)</option>
                <option value="csv">CSVMarketDataProvider (Imported Historical OHLCV)</option>
                <option value="external">ExternalMarketDataProviderAdapter (Requires External Credentials)</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-slate-400">Demo Deterministic Random Seed</span>
              <input
                type="number"
                value={demoSeed}
                onChange={(e) => setDemoSeed(Number(e.target.value))}
                className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
              />
            </label>

            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-800/70">
              <label className="space-y-1">
                <span className="text-slate-400">Simulated Fee (bps)</span>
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
                <span className="text-slate-400">Market Slippage (bps)</span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  value={slippageBps}
                  onChange={(e) => setSlippageBps(Number(e.target.value))}
                  className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                />
              </label>
            </div>

            <div className="pt-3 border-t border-slate-800/70 space-y-2">
              <div className="text-slate-400">Reset Simulated Paper Account</div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={1000}
                  value={resetBalance}
                  onChange={(e) => setResetBalance(Number(e.target.value))}
                  className="flex-1 h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                />
                <button
                  type="button"
                  onClick={handleResetPaper}
                  className="h-9 px-3 rounded-md border border-rose-500/40 bg-rose-950/30 hover:bg-rose-950/50 text-rose-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset Account
                </button>
              </div>
            </div>
          </div>

          {/* Risk Limits */}
          <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-4 text-xs">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Independent Risk Limits</h2>
              <p className="text-slate-400 mt-0.5">
                Enforced server-side before every manual and AI-generated simulated paper order. Gemini cannot override these limits.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-slate-400">Max Position Size (% Equity)</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={maxPosPct}
                  onChange={(e) => setMaxPosPct(Number(e.target.value))}
                  className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Max Instrument Exposure (%)</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={maxExpPct}
                  onChange={(e) => setMaxExpPct(Number(e.target.value))}
                  className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Max Open Positions</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={maxOpenPos}
                  onChange={(e) => setMaxOpenPos(Number(e.target.value))}
                  className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Max Order Value ($)</span>
                <input
                  type="number"
                  min={100}
                  value={maxOrderVal}
                  onChange={(e) => setMaxOrderVal(Number(e.target.value))}
                  className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Max Simulated Daily Loss ($)</span>
                <input
                  type="number"
                  min={50}
                  value={maxDailyLoss}
                  onChange={(e) => setMaxDailyLoss(Number(e.target.value))}
                  className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Max Allowed Quantity</span>
                <input
                  type="number"
                  min={1}
                  value={maxQty}
                  onChange={(e) => setMaxQty(Number(e.target.value))}
                  className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                />
              </label>
              <label className="space-y-1 col-span-2">
                <span className="text-slate-400">Order Cooldown (Seconds)</span>
                <input
                  type="number"
                  min={0}
                  max={3600}
                  value={cooldownSec}
                  onChange={(e) => setCooldownSec(Number(e.target.value))}
                  className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100"
                />
              </label>
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-500 text-white inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving Configuration...' : 'Save Settings'}
          </button>
        </div>
      </form>

      {/* CSV Historical OHLCV Importer */}
      <form
        onSubmit={handleImportCsv}
        className="rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-4 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">CSV Historical Market Data Importer</h2>
            <p className="text-slate-400 mt-0.5">
              Validates OHLC invariants, detects duplicate timestamps, sorts chronologically, and persists to SQLite
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCsvText(SAMPLE_CSV)}
            className="px-3 py-1.5 rounded border border-slate-700 bg-[#141D2E] hover:bg-[#1B2740] text-slate-200 cursor-pointer"
          >
            Load Sample CSV
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="space-y-1">
            <span className="text-slate-400">Symbol Name</span>
            <input
              type="text"
              required
              value={csvSymbol}
              onChange={(e) => setCsvSymbol(e.target.value.toUpperCase())}
              className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Timeframe</span>
            <select
              value={csvTimeframe}
              onChange={(e) => setCsvTimeframe(e.target.value as Timeframe)}
              className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono text-slate-100"
            >
              <option value="15m">15m</option>
              <option value="1h">1h</option>
              <option value="4h">4h</option>
              <option value="1d">1d</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Upload CSV File</span>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleCsvFileUpload}
              className="w-full h-9 px-2 py-1.5 rounded bg-[#090D16] border border-slate-800 text-slate-300 file:mr-2 file:px-2 file:py-0.5 file:rounded file:border-0 file:bg-slate-800 file:text-slate-200"
            />
          </label>
        </div>

        <textarea
          rows={5}
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
          placeholder="timestamp,open,high,low,close,volume&#10;2026-10-01T00:00:00Z,100.0,102.5,99.5,101.8,150000"
          className="w-full rounded bg-[#090D16] border border-slate-800 p-3 font-mono text-[11px] text-slate-200 focus:outline-none focus:border-blue-500"
        />

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={csvImporting || !csvText.trim()}
            className="px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-500 text-white font-medium inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" />
            {csvImporting ? 'Validating & Importing...' : 'Import & Switch to CSV Mode'}
          </button>
        </div>

        {csvError && (
          <div className="rounded border border-rose-500/40 bg-rose-950/30 p-3 text-rose-200">
            Import Error: {csvError}
          </div>
        )}

        {csvResult && (
          <div className="rounded border border-emerald-500/40 bg-emerald-950/25 p-3 space-y-2 text-emerald-200">
            <div className="font-medium">
              Imported {csvResult.importedCount} valid candle(s) for {csvResult.symbol} ({csvResult.timeframe}). Rejected:{' '}
              {csvResult.rejectedCount} · Duplicates: {csvResult.duplicateCount}.
            </div>
            {csvResult.errors.length > 0 && (
              <ul className="list-disc pl-4 text-[11px] text-amber-200 space-y-0.5">
                {csvResult.errors.slice(0, 8).map((e, i) => (
                  <li key={i}>
                    Row {e.row}: {e.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </form>
    </div>
  );
};
