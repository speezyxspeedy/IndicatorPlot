import React, { useState } from 'react';
import { Check, X } from 'lucide-react';
import type { ProposedOrder } from '../../shared/types.ts';
import { formatCurrency, formatPrice } from '../lib/format.ts';

interface OrderApprovalCardProps {
  runId: string;
  order: ProposedOrder;
  onApprove: (runId: string) => Promise<void>;
  onReject: (runId: string) => Promise<void>;
}

export const OrderApprovalCard: React.FC<OrderApprovalCardProps> = ({
  runId,
  order,
  onApprove,
  onReject,
}) => {
  const [submitting, setSubmitting] = useState<'approve' | 'reject' | null>(null);
  const rv = order.riskValidation;
  const isPending = order.status === 'pending_approval';

  const handleApprove = async () => {
    setSubmitting('approve');
    try {
      await onApprove(runId);
    } finally {
      setSubmitting(null);
    }
  };

  const handleReject = async () => {
    setSubmitting('reject');
    try {
      await onReject(runId);
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <div className="rounded-md border border-slate-700/80 bg-[#0F1623] p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
        <div>
          <h4 className="text-sm font-semibold text-slate-100">
            Simulated Paper Order Proposal — {order.symbol}
          </h4>
          <p className="text-xs text-slate-400 mt-0.5">
            Requires explicit user confirmation · Educational paper execution only
          </p>
        </div>
        <span
          className={`text-xs font-mono font-medium uppercase ${
            order.status === 'executed'
              ? 'text-emerald-400'
              : order.status === 'rejected'
              ? 'text-rose-400'
              : 'text-amber-400'
          }`}
        >
          {order.status.replace(/_/g, ' ')}
        </span>
      </div>

      {/* Order Parameters Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-4 text-xs">
        <div>
          <div className="text-slate-500">Side</div>
          <div className={`mt-1 font-mono font-semibold uppercase ${order.side === 'buy' ? 'text-emerald-400' : 'text-rose-400'}`}>
            {order.side}
          </div>
        </div>
        <div>
          <div className="text-slate-500">Order Type</div>
          <div className="mt-1 font-mono text-slate-100 uppercase">{order.order_type}</div>
        </div>
        <div>
          <div className="text-slate-500">Quantity</div>
          <div className="mt-1 font-mono tabular-nums text-slate-100">{order.quantity}</div>
        </div>
        <div>
          <div className="text-slate-500">Limit Price</div>
          <div className="mt-1 font-mono tabular-nums text-slate-100">
            {order.limit_price ? formatPrice(order.limit_price, order.symbol) : 'Market'}
          </div>
        </div>
        <div>
          <div className="text-slate-500">Stop-Loss</div>
          <div className="mt-1 font-mono tabular-nums text-slate-100">
            {order.stop_loss ? formatPrice(order.stop_loss, order.symbol) : 'None'}
          </div>
        </div>
        <div>
          <div className="text-slate-500">Take-Profit</div>
          <div className="mt-1 font-mono tabular-nums text-slate-100">
            {order.take_profit ? formatPrice(order.take_profit, order.symbol) : 'None'}
          </div>
        </div>
      </div>

      <div className="text-xs text-slate-300 bg-[#0B101C] border border-slate-800/80 rounded p-3">
        <span className="text-slate-500 block mb-1">Agent Rationale</span>
        {order.reason}
      </div>

      {/* Pre-Flight Independent Risk Validation */}
      {rv && (
        <div className="space-y-2 pt-2 border-t border-slate-800/70">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-slate-200">
              Independent Risk Validation:{' '}
              <span className={rv.approved ? 'text-emerald-400' : 'text-rose-400'}>
                {rv.approved ? 'PASSED' : 'BLOCKED'}
              </span>
            </span>
            <span className="font-mono tabular-nums text-slate-400">
              Est. Value {formatCurrency(rv.estimatedOrderValue)} · Fee {formatCurrency(rv.estimatedFee)} · Slippage{' '}
              {formatCurrency(rv.estimatedSlippage)}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 text-[11px]">
            {rv.checks.map((chk) => (
              <div
                key={chk.rule}
                className="flex items-start gap-2 py-1 px-2 rounded bg-[#0B101C] text-slate-300"
              >
                <span className={`font-mono font-semibold shrink-0 ${chk.passed ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {chk.passed ? 'PASS' : 'FAIL'}
                </span>
                <span className="leading-snug">{chk.message}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {isPending && (
        <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
          <button
            type="button"
            disabled={submitting !== null}
            onClick={handleReject}
            className="px-4 py-2 text-xs font-medium rounded-md border border-slate-700 bg-[#141D2E] hover:bg-[#1B2740] text-slate-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <X className="w-3.5 h-3.5" />
            {submitting === 'reject' ? 'Rejecting...' : 'Reject Proposal'}
          </button>
          <button
            type="button"
            disabled={submitting !== null}
            onClick={handleApprove}
            className="px-4 py-2 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-500 text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Check className="w-3.5 h-3.5" />
            {submitting === 'approve' ? 'Executing Simulated Order...' : 'Approve Paper Order'}
          </button>
        </div>
      )}
    </div>
  );
};
