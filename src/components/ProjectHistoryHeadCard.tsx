import React, { useState } from 'react';
import { ChevronDown, ChevronUp, GitCommitHorizontal } from 'lucide-react';
import type { ProjectHistoryHead } from '../shared/types';
import { formatShortDate } from '../lib/api';

interface ProjectHistoryHeadCardProps {
  head: ProjectHistoryHead;
  onSelectUnitNode?: (unitId: string) => void;
}

export function ProjectHistoryHeadCard({ head, onSelectUnitNode }: ProjectHistoryHeadCardProps) {
  const [showDetails, setShowDetails] = useState(true);

  return (
    <section
      aria-labelledby="head-card-title"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Top summary row */}
      <div className="p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono">
              <span className="font-semibold text-blue-700">HEAD</span>
              <span aria-hidden="true">·</span>
              <span>{head.projectCode}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{head.recentDecisions.length} decisions</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{head.warnings.length} active warnings</span>
            </div>
            <h2 id="head-card-title" className="font-display text-xl font-bold text-slate-900 mt-1">
              {head.projectName} — Current Status
            </h2>
            <p className="text-sm text-slate-700 mt-2 leading-relaxed max-w-4xl">
              {head.summary}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowDetails((v) => !v)}
            aria-expanded={showDetails}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {showDetails ? (
              <>
                Hide Status Details <ChevronUp className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                Show Status Details <ChevronDown className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>
      </div>

      {/* Compact factual columns: Commits & Recent Decisions */}
      {showDetails && (
        <div className="border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200 text-xs">
          {/* Recent Commits */}
          <div className="p-4 space-y-2">
            <div className="flex items-center gap-1.5 font-semibold text-slate-800">
              <GitCommitHorizontal className="w-3.5 h-3.5 text-slate-400" />
              <span>Recent Commits ({head.recentCommits.length})</span>
            </div>
            {head.recentCommits.length === 0 ? (
              <p className="text-slate-400">No commits indexed.</p>
            ) : (
              <ul className="space-y-2">
                {head.recentCommits.slice(0, 3).map((c) => (
                  <li key={c.docId} className="space-y-0.5">
                    <p className="text-slate-800 font-medium line-clamp-2">{c.message}</p>
                    <p className="text-slate-500 font-mono text-[11px] tabular-nums">
                      {c.hash} · {c.author} · {formatShortDate(c.timestamp)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Recent Decisions */}
          <div className="p-4 space-y-2">
            <div className="font-semibold text-slate-800">
              Recent Decisions ({head.recentDecisions.length})
            </div>
            {head.recentDecisions.length === 0 ? (
              <p className="text-slate-400">No decisions recorded.</p>
            ) : (
              <ul className="space-y-2">
                {head.recentDecisions.slice(0, 3).map((dec) => (
                  <li key={dec.id} className="space-y-0.5">
                    <button
                      type="button"
                      onClick={() => onSelectUnitNode?.(dec.id)}
                      className={`text-left hover:text-blue-700 font-medium line-clamp-2 ${
                        dec.validTo ? 'text-slate-400 line-through' : 'text-slate-800'
                      }`}
                    >
                      {dec.title}
                    </button>
                    <p className="text-slate-500 font-mono text-[11px] tabular-nums">
                      {dec.validTo ? 'Superseded' : 'Active'} · {formatShortDate(dec.validFrom)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
