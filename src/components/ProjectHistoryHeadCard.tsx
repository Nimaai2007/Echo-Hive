import React, { useState } from 'react';
import { AlertTriangle, Calendar, ChevronDown, ChevronUp, FileText, GitCommitHorizontal } from 'lucide-react';
import type { ProjectHistoryHead } from '../shared/types';
import { formatShortDate } from '../lib/api';

interface ProjectHistoryHeadCardProps {
  head: ProjectHistoryHead;
  onSelectUnitNode?: (unitId: string) => void;
}

const WARNING_LABELS: Record<ProjectHistoryHead['warnings'][number]['type'], string> = {
  deadline_risk: 'Deadline Risk',
  conflicting_decision: 'Conflicting Decision',
  recurring_issue: 'Recurring Issue',
};

export function ProjectHistoryHeadCard({ head, onSelectUnitNode }: ProjectHistoryHeadCardProps) {
  const [showDetails, setShowDetails] = useState(true);
  const [expandedCitationId, setExpandedCitationId] = useState<string | null>(null);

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

        {/* Citations strip */}
        {head.citations.length > 0 && (
          <div className="pt-3 border-t border-slate-100 space-y-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
              <span className="text-slate-500 font-medium">Cited sources:</span>
              {head.citations.map((cit, idx) => {
                const isOpen = expandedCitationId === cit.docId;
                return (
                  <button
                    key={cit.docId}
                    type="button"
                    onClick={() => setExpandedCitationId(isOpen ? null : cit.docId)}
                    className="inline-flex items-center gap-1 text-blue-700 hover:text-blue-900 hover:underline font-medium text-left"
                  >
                    <FileText className="w-3 h-3 shrink-0" />
                    <span className="font-mono">[{idx + 1}]</span>
                    <span className="truncate max-w-xs">{cit.docTitle}</span>
                  </button>
                );
              })}
            </div>
            {expandedCitationId && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 text-xs text-slate-700">
                {(() => {
                  const cit = head.citations.find((c) => c.docId === expandedCitationId);
                  if (!cit) return null;
                  return (
                    <div className="space-y-1">
                      <p className="font-semibold text-slate-900">{cit.docTitle}</p>
                      <p className="font-mono text-[11px] text-slate-500">{cit.uri}</p>
                      <p className="text-slate-700 leading-relaxed">“{cit.span}”</p>
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Warnings strip */}
      {head.warnings.length > 0 && (
        <div className="border-t border-slate-200 bg-slate-50/60 px-6 py-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 mb-2.5">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span>Warnings ({head.warnings.length})</span>
          </div>
          <div className="divide-y divide-slate-200/80">
            {head.warnings.map((w) => (
              <div key={w.id} className="py-2 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <span
                    className={`font-semibold mr-2 ${
                      w.severity === 'high' ? 'text-red-700' : 'text-amber-700'
                    }`}
                  >
                    {w.severity === 'high' ? 'High' : 'Medium'} · {WARNING_LABELS[w.type]}
                  </span>
                  <span className="font-medium text-slate-900">{w.title}</span>
                  <p className="text-slate-600 mt-0.5 leading-relaxed">{w.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Compact factual columns: Commits, Issues, Deadlines, Recent Decisions */}
      {showDetails && (
        <div className="border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-slate-200 text-xs">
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

          {/* Open Issues */}
          <div className="p-4 space-y-2">
            <div className="font-semibold text-slate-800">
              Open Issues ({head.openIssues.length})
            </div>
            {head.openIssues.length === 0 ? (
              <p className="text-slate-400">No open issues recorded.</p>
            ) : (
              <ul className="space-y-2">
                {head.openIssues.slice(0, 3).map((iss) => (
                  <li key={iss.docId} className="space-y-0.5">
                    <p className="text-slate-800 font-medium line-clamp-2">{iss.title}</p>
                    <p className="text-slate-500 font-mono text-[11px]">
                      <span className={iss.severity === 'High' ? 'text-red-700 font-semibold' : 'text-amber-700'}>
                        {iss.severity}
                      </span>{' '}
                      · {iss.id} · {iss.owner}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Deadlines */}
          <div className="p-4 space-y-2">
            <div className="flex items-center gap-1.5 font-semibold text-slate-800">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <span>Deadlines ({head.deadlines.length})</span>
            </div>
            {head.deadlines.length === 0 ? (
              <p className="text-slate-400">No upcoming deadlines.</p>
            ) : (
              <ul className="space-y-2">
                {head.deadlines.slice(0, 3).map((dl) => (
                  <li key={dl.id} className="space-y-0.5">
                    <button
                      type="button"
                      onClick={() => onSelectUnitNode?.(dl.id)}
                      className="text-left text-slate-800 hover:text-blue-700 font-medium line-clamp-2"
                    >
                      {dl.title}
                    </button>
                    <p className="text-amber-700 font-mono text-[11px] tabular-nums">
                      Due {dl.dueDate || formatShortDate(dl.validFrom)} · {dl.owner || 'Unassigned'}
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
