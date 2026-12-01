import React, { useState } from 'react';
import type { OrderSide, OrderType, RiskValidationResult } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import {
  formatCurrency,
  formatNumber,
  formatPct,
  formatPrice,
  formatSignedCurrency,
  formatTimestamp,
} from '../lib/format.ts';
import { useAppStore } from '../store/useAppStore.ts';

export const PaperTrading: React.FC = () => {
  const { selectedSymbol, indicators, portfolio, refreshPortfolio } = useAppStore();

  const [side, setSide] = useState<OrderSide>('buy');
  const [orderType, setOrderType] = useState<OrderType>('market');
  const [quantity, setQuantity] = useState<string>('10');
  const [limitPrice, setLimitPrice] = useState<string>('');
  const [stopLoss, setStopLoss] = useState<string>('');
  const [takeProfit, setTakeProfit] = useState<string>('');
  const [reason, setReason] = useState<string>('Manual simulated paper order');

  const [preview, setPreview] = useState<RiskValidationResult | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Inline limit order edit state
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [editQty, setEditQty] = useState<string>('');
  const [editLimit, setEditLimit] = useState<string>('');

  const [activeTab, setActiveTab] = useState<'orders' | 'ledger'>('orders');

  const refPrice = indicators?.latest.price ?? null;

  const buildPayload = () => ({
    symbol: selectedSymbol,
    side,
    orderType,
    quantity: Number(quantity),
    limitPrice: orderType === 'limit' && limitPrice ? Number(limitPrice) : null,
    stopLoss: stopLoss ? Number(stopLoss) : null,
    takeProfit: takeProfit ? Number(takeProfit) : null,
    reason: reason.trim() || 'Manual simulated paper order',
  });

  const handlePreviewRisk = async () => {
    setFeedback(null);
    try {
      const res = await api.previewPaperOrder(buildPayload());
      setPreview(res);
    } catch (err) {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Risk preview failed.' });
    }
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const payload = buildPayload();
      const res = await api.createPaperOrder({
        ...payload,
        idempotencyKey: `man_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      });
      setPreview(res.riskValidation);
      if (res.riskValidation.approved) {
        setFeedback({
          type: 'success',
          message: `Simulated order ${res.order.id} (${res.order.status.toUpperCase()}): ${res.order.side.toUpperCase()} ${res.order.quantity} ${res.order.symbol}${
            res.order.fillPrice ? ` @ $${res.order.fillPrice}` : ''
          }.`,
        });
      } else {
        setFeedback({
          type: 'error',
          message: `Order rejected by Risk Validation: ${res.riskValidation.rejectionReason}`,
        });
      }
      await refreshPortfolio();
    } catch (err) {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Failed to submit simulated order.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleClosePosition = async (positionId: string, symbol: string) => {
    setBusyId(positionId);
    setFeedback(null);
    try {
      const res = await api.closePaperPosition(positionId, `Closed simulated ${symbol} position from Paper Trading desk`);
      setFeedback({
        type: res.riskValidation.approved ? 'success' : 'error',
        message: res.riskValidation.approved
          ? `Closed simulated ${symbol} position @ $${res.order.fillPrice}.`
          : `Could not close position: ${res.riskValidation.rejectionReason}`,
      });
      await refreshPortfolio();
    } catch (err) {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Failed to close position.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    setBusyId(orderId);
    setFeedback(null);
    try {
      await api.cancelPaperOrder(orderId);
      setFeedback({ type: 'success', message: `Cancelled pending paper order ${orderId}.` });
      await refreshPortfolio();
    } catch (err) {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Failed to cancel order.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveModify = async (orderId: string) => {
    setBusyId(orderId);
    setFeedback(null);
    try {
      await api.modifyPaperOrder(orderId, {
        quantity: editQty ? Number(editQty) : undefined,
        limitPrice: editLimit ? Number(editLimit) : undefined,
      });
      setEditingOrderId(null);
      setFeedback({ type: 'success', message: `Modified pending paper order ${orderId}.` });
      await refreshPortfolio();
    } catch (err) {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Failed to modify order.' });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-lg font-semibold text-slate-100">Simulated Paper Trading Desk</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            100% educational paper execution · Identical risk controls apply to manual and Gemini orders · Fees {portfolio?.config.feeBps ?? 10} bps · Slippage {portfolio?.config.slippageBps ?? 5} bps
          </p>
        </div>
        <div className="text-xs font-mono tabular-nums text-amber-400">
          SIMULATED CAPITAL — NO REAL FUNDS
        </div>
      </div>

      {/* Account Metrics Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-4">
          <div className="text-xs text-slate-400">Total Simulated Equity</div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-slate-50">
            {formatCurrency(portfolio?.totalEquity)}
          </div>
        </div>
        <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-4">
          <div className="text-xs text-slate-400">Available Cash</div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-slate-50">
            {formatCurrency(portfolio?.cashBalance)}
          </div>
        </div>
        <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-4">
          <div className="text-xs text-slate-400">Unrealized P&amp;L</div>
          <div
            className={`mt-1.5 text-xl font-semibold font-mono tabular-nums ${
              (portfolio?.unrealizedPnl ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {formatSignedCurrency(portfolio?.unrealizedPnl)}
          </div>
        </div>
        <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-4">
          <div className="text-xs text-slate-400">Realized P&amp;L</div>
          <div
            className={`mt-1.5 text-xl font-semibold font-mono tabular-nums ${
              (portfolio?.realizedPnl ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {formatSignedCurrency(portfolio?.realizedPnl)}
          </div>
        </div>
        <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-4">
          <div className="text-xs text-slate-400">Cumulative Fees</div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-slate-300">
            {formatCurrency(portfolio?.totalFeesPaid)}
          </div>
        </div>
      </section>

      {feedback && (
        <div
          className={`rounded-md border px-4 py-3 text-xs ${
            feedback.type === 'success'
              ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-200'
              : 'border-rose-500/40 bg-rose-950/30 text-rose-200'
          }`}
        >
          {feedback.message}
        </div>
      )}

      {/* Order Ticket + Open Positions & Pending Orders */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Manual Paper Order Entry */}
        <form
          onSubmit={handleSubmitOrder}
          className="xl:col-span-4 rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-100">Paper Order Ticket — {selectedSymbol}</h2>
            <span className="text-xs font-mono tabular-nums text-slate-400">
              Ref {formatPrice(refPrice, selectedSymbol)}
            </span>
          </div>

          {/* Buy / Sell Segmented Toggle */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-md bg-[#090D16] border border-slate-800">
            <button
              type="button"
              onClick={() => setSide('buy')}
              className={`py-2 text-xs font-semibold rounded transition-colors cursor-pointer ${
                side === 'buy' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Simulated Buy
            </button>
            <button
              type="button"
              onClick={() => setSide('sell')}
              className={`py-2 text-xs font-semibold rounded transition-colors cursor-pointer ${
                side === 'sell' ? 'bg-rose-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Simulated Sell
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-slate-400">Order Type</span>
              <select
                value={orderType}
                onChange={(e) => setOrderType(e.target.value as OrderType)}
                className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value="market">Market</option>
                <option value="limit">Limit</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Quantity</span>
              <input
                type="number"
                step="any"
                min="0.0001"
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </label>

            {orderType === 'limit' && (
              <label className="space-y-1 col-span-2">
                <span className="text-slate-400">Limit Price (USD)</span>
                <input
                  type="number"
                  step="any"
                  min="0.0001"
                  required
                  value={limitPrice}
                  onChange={(e) => setLimitPrice(e.target.value)}
                  placeholder={refPrice ? String(refPrice) : 'Enter limit price'}
                  className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </label>
            )}

            <label className="space-y-1">
              <span className="text-slate-400">Stop-Loss (Optional)</span>
              <input
                type="number"
                step="any"
                value={stopLoss}
                onChange={(e) => setStopLoss(e.target.value)}
                placeholder="None"
                className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Take-Profit (Optional)</span>
              <input
                type="number"
                step="any"
                value={takeProfit}
                onChange={(e) => setTakeProfit(e.target.value)}
                placeholder="None"
                className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 font-mono tabular-nums text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </label>

            <label className="space-y-1 col-span-2">
              <span className="text-slate-400">Trade Note / Rationale</span>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full h-9 px-2.5 rounded bg-[#090D16] border border-slate-800 text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </label>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={handlePreviewRisk}
              className="flex-1 px-3 py-2 text-xs font-medium rounded-md border border-slate-700 bg-[#141D2E] hover:bg-[#1B2740] text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
            >
              Check Risk Rules
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 px-3 py-2 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {submitting ? 'Submitting...' : 'Submit Paper Order'}
            </button>
          </div>

          {preview && (
            <div className="pt-3 border-t border-slate-800/80 space-y-2 text-[11px]">
              <div className="flex items-center justify-between font-mono">
                <span className={preview.approved ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                  Risk Check: {preview.approved ? 'APPROVED' : 'REJECTED'}
                </span>
                <span className="text-slate-400">
                  Val {formatCurrency(preview.estimatedOrderValue)} · Fee {formatCurrency(preview.estimatedFee)}
                </span>
              </div>
              <div className="space-y-1">
                {preview.checks.map((c) => (
                  <div key={c.rule} className="flex items-start gap-2 text-slate-400">
                    <span className={`font-mono shrink-0 ${c.passed ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {c.passed ? 'PASS' : 'FAIL'}
                    </span>
                    <span>{c.message}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </form>

        {/* Right 8 Columns: Open Positions + Pending Orders */}
        <div className="xl:col-span-8 space-y-6">
          {/* Open Positions */}
          <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-100">
                Open Simulated Positions ({portfolio?.openPositionsCount ?? 0})
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-400">
                Risk Utilization: {formatNumber(portfolio?.riskUtilizationPct, 1)}%
              </span>
            </div>

            {portfolio && portfolio.positions.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="py-2 pr-3 font-medium">Symbol</th>
                      <th className="py-2 px-3 font-medium text-right">Qty</th>
                      <th className="py-2 px-3 font-medium text-right">Entry</th>
                      <th className="py-2 px-3 font-medium text-right">Mark</th>
                      <th className="py-2 px-3 font-medium text-right">SL / TP</th>
                      <th className="py-2 px-3 font-medium text-right">Unrealized P&amp;L</th>
                      <th className="py-2 pl-3 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                    {portfolio.positions.map((pos) => (
                      <tr key={pos.id} className="hover:bg-[#141D2E]/50">
                        <td className="py-2.5 pr-3 text-slate-100 font-semibold">{pos.symbol}</td>
                        <td className="py-2.5 px-3 text-right text-slate-200">{pos.quantity}</td>
                        <td className="py-2.5 px-3 text-right text-slate-300">{formatPrice(pos.avgEntryPrice, pos.symbol)}</td>
                        <td className="py-2.5 px-3 text-right text-slate-100">{formatPrice(pos.currentPrice, pos.symbol)}</td>
                        <td className="py-2.5 px-3 text-right text-slate-400">
                          {pos.stopLoss ? formatPrice(pos.stopLoss, pos.symbol) : '—'} /{' '}
                          {pos.takeProfit ? formatPrice(pos.takeProfit, pos.symbol) : '—'}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-medium ${
                            pos.unrealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {formatSignedCurrency(pos.unrealizedPnl)} ({formatPct(pos.unrealizedPnlPct)})
                        </td>
                        <td className="py-2.5 pl-3 text-right">
                          <button
                            type="button"
                            disabled={busyId === pos.id}
                            onClick={() => handleClosePosition(pos.id, pos.symbol)}
                            className="px-2.5 py-1 text-[11px] font-sans font-medium rounded border border-rose-500/40 bg-rose-950/30 hover:bg-rose-950/60 text-rose-200 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {busyId === pos.id ? 'Closing...' : 'Close'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="py-6 text-center text-xs text-slate-500">
                No open simulated positions.
              </div>
            )}
          </div>

          {/* Pending Orders */}
          <div className="rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-100">
              Pending &amp; Partially Filled Orders ({portfolio?.pendingOrdersCount ?? 0})
            </h2>

            {portfolio && portfolio.pendingOrders.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="py-2 pr-3 font-medium">Symbol</th>
                      <th className="py-2 px-3 font-medium">Side / Type</th>
                      <th className="py-2 px-3 font-medium text-right">Qty (Filled)</th>
                      <th className="py-2 px-3 font-medium text-right">Limit Price</th>
                      <th className="py-2 pl-3 font-medium text-right">Controls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                    {portfolio.pendingOrders.map((ord) => {
                      const isEditing = editingOrderId === ord.id;
                      return (
                        <tr key={ord.id}>
                          <td className="py-2.5 pr-3 text-slate-100 font-semibold">{ord.symbol}</td>
                          <td className="py-2.5 px-3 uppercase">
                            <span className={ord.side === 'buy' ? 'text-emerald-400' : 'text-rose-400'}>{ord.side}</span>{' '}
                            <span className="text-slate-400">{ord.orderType}</span>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {isEditing ? (
                              <input
                                type="number"
                                value={editQty}
                                onChange={(e) => setEditQty(e.target.value)}
                                className="w-20 px-1.5 py-0.5 rounded bg-[#090D16] border border-slate-700 text-right text-slate-100"
                              />
                            ) : (
                              <span>
                                {ord.quantity} ({ord.filledQuantity})
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {isEditing ? (
                              <input
                                type="number"
                                step="any"
                                value={editLimit}
                                onChange={(e) => setEditLimit(e.target.value)}
                                className="w-24 px-1.5 py-0.5 rounded bg-[#090D16] border border-slate-700 text-right text-slate-100"
                              />
                            ) : (
                              formatPrice(ord.limitPrice, ord.symbol)
                            )}
                          </td>
                          <td className="py-2.5 pl-3 text-right space-x-2 font-sans">
                            {isEditing ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleSaveModify(ord.id)}
                                  className="px-2 py-1 text-[11px] rounded bg-blue-600 text-white cursor-pointer"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingOrderId(null)}
                                  className="px-2 py-1 text-[11px] rounded border border-slate-700 text-slate-300 cursor-pointer"
                                >
                                  Dismiss
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingOrderId(ord.id);
                                    setEditQty(String(ord.quantity));
                                    setEditLimit(String(ord.limitPrice ?? ''));
                                  }}
                                  className="px-2 py-1 text-[11px] rounded border border-slate-700 bg-[#141D2E] text-slate-200 hover:bg-[#1B2740] cursor-pointer"
                                >
                                  Modify
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === ord.id}
                                  onClick={() => handleCancelOrder(ord.id)}
                                  className="px-2 py-1 text-[11px] rounded border border-rose-500/40 text-rose-300 hover:bg-rose-950/40 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="py-5 text-center text-xs text-slate-500">
                No pending limit orders. Place a Limit order away from current candle range to test order modification and cancellation.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Tabbed History: Orders & Immutable Trade Event Audit Ledger */}
      <section className="rounded-md border border-slate-800/80 bg-[#0F1623] p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
          <div className="flex items-center gap-1 p-0.5 bg-[#090D16] border border-slate-800 rounded-md">
            <button
              type="button"
              onClick={() => setActiveTab('orders')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                activeTab === 'orders' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Order History ({portfolio?.recentOrders.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('ledger')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                activeTab === 'ledger' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Immutable Event Ledger ({portfolio?.recentEvents.length ?? 0})
            </button>
          </div>
        </div>

        {activeTab === 'orders' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="py-2 pr-3 font-medium">Timestamp</th>
                  <th className="py-2 px-3 font-medium">Symbol</th>
                  <th className="py-2 px-3 font-medium">Side / Type</th>
                  <th className="py-2 px-3 font-medium text-right">Qty</th>
                  <th className="py-2 px-3 font-medium text-right">Fill Price</th>
                  <th className="py-2 px-3 font-medium text-right">Fee / Slippage</th>
                  <th className="py-2 px-3 font-medium">Source</th>
                  <th className="py-2 pl-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                {(portfolio?.recentOrders ?? []).map((ord) => (
                  <tr key={ord.id} className="hover:bg-[#141D2E]/40">
                    <td className="py-2.5 pr-3 text-slate-400 whitespace-nowrap">{formatTimestamp(ord.createdAt)}</td>
                    <td className="py-2.5 px-3 text-slate-100 font-semibold">{ord.symbol}</td>
                    <td className="py-2.5 px-3 uppercase">
                      <span className={ord.side === 'buy' ? 'text-emerald-400' : 'text-rose-400'}>{ord.side}</span>{' '}
                      <span className="text-slate-400">{ord.orderType}</span>
                    </td>
                    <td className="py-2.5 px-3 text-right text-slate-200">
                      {ord.filledQuantity}/{ord.quantity}
                    </td>
                    <td className="py-2.5 px-3 text-right text-slate-200">
                      {ord.fillPrice ? formatPrice(ord.fillPrice, ord.symbol) : ord.limitPrice ? formatPrice(ord.limitPrice, ord.symbol) : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right text-slate-400">
                      {formatCurrency(ord.fee)} / {formatCurrency(ord.slippage)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-400 font-sans">{ord.source.replace(/_/g, ' ')}</td>
                    <td className="py-2.5 pl-3">
                      <span
                        className={`uppercase font-medium ${
                          ord.status === 'filled'
                            ? 'text-emerald-400'
                            : ord.status === 'rejected'
                            ? 'text-rose-400'
                            : ord.status === 'cancelled'
                            ? 'text-slate-500'
                            : 'text-amber-400'
                        }`}
                      >
                        {ord.status.replace(/_/g, ' ')}
                      </span>
                      {ord.rejectionReason && (
                        <div className="text-[11px] font-sans text-rose-300/80 max-w-xs truncate" title={ord.rejectionReason}>
                          {ord.rejectionReason}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
                {(portfolio?.recentOrders.length ?? 0) === 0 && (
                  <tr>
                    <td colSpan={8} className="py-6 text-center font-sans text-slate-500">
                      No simulated paper orders recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="py-2 pr-3 font-medium">Timestamp</th>
                  <th className="py-2 px-3 font-medium">Event</th>
                  <th className="py-2 px-3 font-medium">Symbol</th>
                  <th className="py-2 px-3 font-medium text-right">Realized P&amp;L</th>
                  <th className="py-2 pl-3 font-medium">Audit Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {(portfolio?.recentEvents ?? []).map((evt) => (
                  <tr key={evt.id} className="hover:bg-[#141D2E]/40">
                    <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                      {formatTimestamp(evt.createdAt)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-200 whitespace-nowrap">{evt.eventType}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-300">{evt.symbol ?? '—'}</td>
                    <td
                      className={`py-2.5 px-3 font-mono tabular-nums text-right ${
                        evt.realizedPnl > 0 ? 'text-emerald-400' : evt.realizedPnl < 0 ? 'text-rose-400' : 'text-slate-500'
                      }`}
                    >
                      {evt.realizedPnl !== 0 ? formatSignedCurrency(evt.realizedPnl) : '—'}
                    </td>
                    <td className="py-2.5 pl-3 text-slate-300">{evt.details}</td>
                  </tr>
                ))}
                {(portfolio?.recentEvents.length ?? 0) === 0 && (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-500">
                      No trade ledger events recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
