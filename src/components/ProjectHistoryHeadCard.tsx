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
      className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl overflow-hidden"
    >
      {/* Top summary row */}
      <div className="p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500 font-mono">
              <span className="font-semibold text-[#0C3320]">HEAD</span>
              <span aria-hidden="true">·</span>
              <span>{head.projectCode}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{head.recentDecisions.length} decisions</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{head.warnings.length} active warnings</span>
            </div>
            <h2 id="head-card-title" className="font-display text-xl font-bold text-[#162019] mt-1">
              {head.projectName} — Current Status
            </h2>
            <p className="text-sm text-stone-700 mt-2 leading-relaxed max-w-4xl">
              {head.summary}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowDetails((v) => !v)}
            aria-expanded={showDetails}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0C3320] bg-[#FCF5E7] border border-[#DCC6A1] hover:bg-[#F5E7CE] rounded-lg transition-colors whitespace-nowrap shrink-0"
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
        <div className="border-t border-[#E5D3B3] bg-[#FCF5E7]/45 grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[#E5D3B3] text-xs">
          {/* Recent Commits */}
          <div className="p-4 space-y-2">
            <div className="flex items-center gap-1.5 font-semibold text-[#162019]">
              <GitCommitHorizontal className="w-3.5 h-3.5 text-[#0C3320]" />
              <span>Recent Commits ({head.recentCommits.length})</span>
            </div>
            {head.recentCommits.length === 0 ? (
              <p className="text-stone-500">No commits indexed.</p>
            ) : (
              <ul className="space-y-2">
                {head.recentCommits.slice(0, 3).map((c) => (
                  <li key={c.docId} className="space-y-0.5">
                    <p className="text-[#162019] font-medium line-clamp-2">{c.message}</p>
                    <p className="text-stone-500 font-mono text-[11px] tabular-nums">
                      {c.hash} · {c.author} · {formatShortDate(c.timestamp)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Recent Decisions */}
          <div className="p-4 space-y-2">
            <div className="font-semibold text-[#162019]">
              Recent Decisions ({head.recentDecisions.length})
            </div>
            {head.recentDecisions.length === 0 ? (
              <p className="text-stone-500">No decisions recorded.</p>
            ) : (
              <ul className="space-y-2">
                {head.recentDecisions.slice(0, 3).map((dec) => (
                  <li key={dec.id} className="space-y-0.5">
                    <button
                      type="button"
                      onClick={() => onSelectUnitNode?.(dec.id)}
                      className={`text-left hover:text-[#0C3320] hover:underline font-medium line-clamp-2 ${
                        dec.validTo ? 'text-stone-400 line-through' : 'text-[#162019]'
                      }`}
                    >
                      {dec.title}
                    </button>
                    <p className="text-stone-500 font-mono text-[11px] tabular-nums">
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
