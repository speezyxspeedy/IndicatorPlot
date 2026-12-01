import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { AgentTimelineEvent, ToolCallRecord } from '../../shared/types.ts';
import { formatShortTime } from '../lib/format.ts';

interface AgentTimelineProps {
  timeline: AgentTimelineEvent[];
  toolCalls: ToolCallRecord[];
  compact?: boolean;
}

export const AgentTimeline: React.FC<AgentTimelineProps> = ({
  timeline,
  toolCalls,
  compact = false,
}) => {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const toggle = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  if (timeline.length === 0) {
    return (
      <div className="py-6 text-center text-xs text-slate-500">
        No agent execution events recorded yet. Ask Gemini to analyze the selected instrument to observe live tool calls.
      </div>
    );
  }

  const statusTextClass = (status: AgentTimelineEvent['status']) => {
    switch (status) {
      case 'success':
        return 'text-emerald-400';
      case 'warning':
        return 'text-amber-400';
      case 'error':
        return 'text-rose-400';
      default:
        return 'text-blue-400';
    }
  };

  return (
    <div className="space-y-4">
      <div className="divide-y divide-slate-800/70">
        {timeline.map((evt) => {
          const hasDetails = evt.details !== undefined && evt.details !== null && !compact;
          const isOpen = Boolean(expandedIds[evt.id]);

          return (
            <div key={evt.id} className="py-2.5 first:pt-0 last:pb-0">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0 pt-0.5">
                    {formatShortTime(evt.timestamp)}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs text-slate-200 leading-relaxed">{evt.label}</div>
                    <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] text-slate-500">
                      <span className={`font-medium uppercase ${statusTextClass(evt.status)}`}>{evt.status}</span>
                      {evt.toolName && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-slate-400">{evt.toolName}</span>
                        </>
                      )}
                      {evt.durationMs !== undefined && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{evt.durationMs}ms</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {hasDetails && (
                  <button
                    type="button"
                    onClick={() => toggle(evt.id)}
                    className="p-1 text-slate-400 hover:text-slate-100 cursor-pointer shrink-0"
                    aria-label={isOpen ? 'Collapse details' : 'Expand details'}
                  >
                    {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>

              {hasDetails && isOpen && (
                <pre className="mt-2 ml-16 p-3 rounded bg-[#090D16] border border-slate-800/80 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-60">
                  {JSON.stringify(evt.details, null, 2)}
                </pre>
              )}
            </div>
          );
        })}
      </div>

      {!compact && toolCalls.length > 0 && (
        <div className="pt-4 border-t border-slate-800/80">
          <div className="text-xs font-medium text-slate-300 mb-2">
            Verified Backend Tool Calls ({toolCalls.length})
          </div>
          <div className="divide-y divide-slate-800/70 border border-slate-800/80 rounded-md bg-[#0B101C]">
            {toolCalls.map((tc) => {
              const open = Boolean(expandedIds[tc.id]);
              return (
                <div key={tc.id} className="p-3">
                  <button
                    type="button"
                    onClick={() => toggle(tc.id)}
                    className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {open ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      <span className="font-mono text-xs text-slate-100 truncate">{tc.toolName}</span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums shrink-0">
                      <span
                        className={
                          tc.status === 'success'
                            ? 'text-emerald-400'
                            : tc.status === 'blocked'
                            ? 'text-amber-400'
                            : 'text-rose-400'
                        }
                      >
                        {tc.status.toUpperCase()}
                      </span>
                      <span className="text-slate-600">·</span>
                      <span className="text-slate-400">{tc.durationMs}ms</span>
                    </div>
                  </button>

                  {open && (
                    <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <div className="text-[11px] text-slate-400 mb-1">Arguments</div>
                        <pre className="p-2.5 rounded bg-[#090D16] border border-slate-800/80 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-56">
                          {JSON.stringify(tc.args, null, 2)}
                        </pre>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-400 mb-1">Execution Result</div>
                        <pre className="p-2.5 rounded bg-[#090D16] border border-slate-800/80 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-56">
                          {JSON.stringify(tc.result, null, 2)}
                        </pre>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
