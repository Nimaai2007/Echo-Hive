import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileText,
  Link2,
  Lock,
  Radar,
  ThumbsDown,
  ThumbsUp,
  Users,
  X,
} from 'lucide-react';
import type { ProjectHistoryNode } from '../shared/types';
import { formatDateTime, formatShortDate } from '../lib/api';

interface ProjectHistoryDrawerProps {
  node: ProjectHistoryNode;
  allNodes: ProjectHistoryNode[];
  canResolve: boolean;
  onClose: () => void;
  onSelectNode: (nodeId: string) => void;
  onResolveConflict: (
    conflictId: string,
    resolutionNote: string,
    winningUnitId?: string,
  ) => Promise<void>;
  onEchoFeedback: (echoId: string, vote: 'up' | 'down') => void;
  votingEchoId: string | null;
}

export function ProjectHistoryDrawer({
  node,
  allNodes,
  canResolve,
  onClose,
  onSelectNode,
  onResolveConflict,
  onEchoFeedback,
  votingEchoId,
}: ProjectHistoryDrawerProps) {
  const [resolutionNote, setResolutionNote] = useState('');
  const [winningUnitId, setWinningUnitId] = useState<string>('');
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);

  const nodeById = new Map(allNodes.map((n) => [n.id, n]));

  // Attached conflict/echo objects
  const attachedConflicts = node.attachedConflictIds
    .map((id) => nodeById.get(id))
    .filter((n): n is ProjectHistoryNode => Boolean(n));
  const attachedEchoes = node.attachedEchoIds
    .map((id) => nodeById.get(id))
    .filter((n): n is ProjectHistoryNode => Boolean(n));

  // Primary resolvable conflict (either this node itself if conflict, or first open attached conflict)
  const activeConflictNode =
    node.kind === 'conflict' && !node.locked
      ? node
      : attachedConflicts.find((c) => c.kind === 'conflict' && !c.locked && c.status === 'open_conflict') ||
        attachedConflicts.find((c) => c.kind === 'conflict' && !c.locked);

  useEffect(() => {
    setResolutionNote('');
    setResolveError(null);
    if (activeConflictNode?.conflictBaseUnitId) {
      setWinningUnitId(activeConflictNode.conflictBaseUnitId);
    } else {
      setWinningUnitId('');
    }
  }, [node.id, activeConflictNode?.conflictId]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  async function handleSubmitResolve(e: React.FormEvent) {
    e.preventDefault();
    if (!activeConflictNode?.conflictId) return;
    if (resolutionNote.trim().length < 5) {
      setResolveError('Please enter a resolution outcome of at least 5 characters.');
      return;
    }
    setResolving(true);
    setResolveError(null);
    try {
      await onResolveConflict(
        activeConflictNode.conflictId,
        resolutionNote.trim(),
        winningUnitId || undefined,
      );
      setResolutionNote('');
    } catch (err) {
      setResolveError(err instanceof Error ? err.message : 'Failed to resolve conflict.');
    } finally {
      setResolving(false);
    }
  }

  const supersededByNode = node.supersededById ? nodeById.get(node.supersededById) : undefined;
  const supersedesNode = node.supersedesId ? nodeById.get(node.supersedesId) : undefined;
  const anchorNode =
    (node.conflictAnchorNodeId && nodeById.get(node.conflictAnchorNodeId)) ||
    (node.echoAnchorNodeId && nodeById.get(node.echoAnchorNodeId)) ||
    undefined;

  return (
    <aside
      aria-label="History node details"
      data-testid="history-node-drawer"
      className="bg-white border border-slate-200 rounded-xl flex flex-col max-h-[calc(100vh-8rem)] sticky top-20 overflow-hidden"
    >
      {/* Drawer Header */}
      <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 text-[11px] font-mono text-slate-500">
            <span className="tabular-nums">{formatShortDate(node.date)}</span>
            <span aria-hidden="true">·</span>
            <span className="capitalize">
              {node.kind === 'locked_conflict'
                ? 'Locked Conflict'
                : node.kind === 'conflict'
                  ? node.status === 'resolved_conflict'
                    ? 'Resolved Conflict'
                    : 'Open Conflict'
                  : node.kind === 'echo'
                    ? 'Echo Branch'
                    : `${node.unitType?.replace('_', ' ') || 'decision'} (${node.status})`}
            </span>
          </div>
          <h3 className="font-display text-base font-bold text-slate-900 mt-1 leading-snug">
            {node.title}
          </h3>
          {!node.locked && (
            <p className="text-xs text-slate-500 mt-1">
              Topic: <span className="font-medium text-slate-700">{node.topic}</span>
              {node.owner ? ` · Owner: ${node.owner}` : ''}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close node details drawer"
          className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Drawer Body */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 text-xs">
        {/* Strictly Masked Locked Conflict Body */}
        {node.kind === 'locked_conflict' ? (
          <div className="p-5 space-y-3">
            <div className="flex items-start gap-2.5 text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3.5">
              <Lock className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">A conflict exists, request access</p>
                <p className="text-amber-900/90 leading-relaxed">
                  This conflict involves a restricted source document outside your current role permissions.
                  Title, topic, rationale, and source spans are hidden until a Manager or Admin grants access.
                </p>
              </div>
            </div>
            {anchorNode && (
              <div className="pt-2">
                <p className="text-slate-500 font-medium mb-1">Forked from accessible node</p>
                <button
                  type="button"
                  onClick={() => onSelectNode(anchorNode.id)}
                  className="text-blue-700 hover:underline font-medium text-left"
                >
                  {anchorNode.title}
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Summary, Rationale, Alternatives */}
            <div className="p-5 space-y-3">
              <div>
                <h4 className="font-semibold text-slate-800 mb-1">
                  {node.kind === 'echo' ? 'Why This Matters' : 'Summary'}
                </h4>
                <p className="text-slate-700 leading-relaxed">
                  {node.kind === 'echo' ? node.echoWhyThisMatters : node.summary}
                </p>
              </div>

              {node.rationale && (
                <div>
                  <h4 className="font-semibold text-slate-800 mb-1">Rationale</h4>
                  <p className="text-slate-700 leading-relaxed">{node.rationale}</p>
                </div>
              )}

              {node.alternatives && node.alternatives.length > 0 && (
                <div>
                  <h4 className="font-semibold text-slate-800 mb-1">Alternatives Considered</h4>
                  <ul className="list-disc pl-4 space-y-0.5 text-slate-700">
                    {node.alternatives.map((alt, i) => (
                      <li key={i}>{alt}</li>
                    ))}
                  </ul>
                </div>
              )}

              {node.dueDate && (
                <p className="font-mono text-amber-700 tabular-nums">
                  Target Due Date: {node.dueDate}
                </p>
              )}
            </div>

            {/* Cited Source Span */}
            {node.sourceTitle && (
              <div className="p-5 space-y-2">
                <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                  <FileText className="w-3.5 h-3.5 text-slate-400" />
                  <span>Cited Source Span</span>
                </div>
                <p className="font-medium text-slate-900">{node.sourceTitle}</p>
                {node.sourceUri && (
                  <p className="font-mono text-[11px] text-slate-500 break-all">{node.sourceUri}</p>
                )}
                {node.sourceSpan && (
                  <blockquote className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-slate-700 leading-relaxed">
                    “{node.sourceSpan}”
                  </blockquote>
                )}
              </div>
            )}

            {/* Supersedes / Superseded-by & Branch Anchor Links */}
            {(supersededByNode || supersedesNode || anchorNode) && (
              <div className="p-5 space-y-2.5">
                <h4 className="font-semibold text-slate-800">History Lineage</h4>
                {supersedesNode && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Supersedes:</span>
                    <button
                      type="button"
                      onClick={() => onSelectNode(supersedesNode.id)}
                      className="inline-flex items-center gap-1 text-blue-700 hover:underline font-medium text-right"
                    >
                      <span className="truncate max-w-[210px]">{supersedesNode.title}</span>
                      <ArrowRight className="w-3 h-3 shrink-0" />
                    </button>
                  </div>
                )}
                {supersededByNode && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Superseded by:</span>
                    <button
                      type="button"
                      onClick={() => onSelectNode(supersededByNode.id)}
                      className="inline-flex items-center gap-1 text-blue-700 hover:underline font-medium text-right"
                    >
                      <span className="truncate max-w-[210px]">{supersededByNode.title}</span>
                      <ArrowRight className="w-3 h-3 shrink-0" />
                    </button>
                  </div>
                )}
                {anchorNode && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">
                      {node.kind === 'echo' ? 'Triggered on:' : 'Forked from:'}
                    </span>
                    <button
                      type="button"
                      onClick={() => onSelectNode(anchorNode.id)}
                      className="inline-flex items-center gap-1 text-blue-700 hover:underline font-medium text-right"
                    >
                      <span className="truncate max-w-[210px]">{anchorNode.title}</span>
                      <ArrowRight className="w-3 h-3 shrink-0" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Echo Details & Feedback when viewing an Echo Node */}
            {node.kind === 'echo' && node.echoId && (
              <div className="p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 font-semibold text-violet-800">
                    <Radar className="w-3.5 h-3.5" />
                    <span>Historical Echo Origin</span>
                  </div>
                  {node.echoRelevanceScore !== undefined && (
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                      Match {(node.echoRelevanceScore * 100).toFixed(0)}%
                    </span>
                  )}
                </div>
                <p className="text-slate-700">
                  Origin: <span className="font-semibold text-slate-900">{node.echoMatchedProjectName}</span> ·{' '}
                  <span className="font-mono">{node.echoMatchedPeriod}</span>
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={votingEchoId === node.echoId}
                    onClick={() => onEchoFeedback(node.echoId!, 'up')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      node.echoUserVote === 'up'
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <ThumbsUp className="w-3.5 h-3.5" />
                    Helpful ({node.echoThumbsUp ?? 0})
                  </button>
                  <button
                    type="button"
                    disabled={votingEchoId === node.echoId}
                    onClick={() => onEchoFeedback(node.echoId!, 'down')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      node.echoUserVote === 'down'
                        ? 'bg-red-50 border-red-300 text-red-800'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <ThumbsDown className="w-3.5 h-3.5" />
                    Not relevant ({node.echoThumbsDown ?? 0})
                  </button>
                </div>
              </div>
            )}

            {/* Conflict Details & Inline Resolution Form */}
            {activeConflictNode && (
              <div className="p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                    {activeConflictNode.status === 'resolved_conflict' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-red-600" />
                    )}
                    <span>
                      {activeConflictNode.status === 'resolved_conflict'
                        ? 'Resolved Conflict'
                        : 'Contradiction Details'}
                    </span>
                  </div>
                  <span
                    className={`font-mono text-[11px] font-semibold ${
                      activeConflictNode.status === 'resolved_conflict' ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {activeConflictNode.status === 'resolved_conflict' ? 'Merged' : 'Open'}
                  </span>
                </div>

                {activeConflictNode.conflictReason && (
                  <p className="text-slate-700 leading-relaxed">{activeConflictNode.conflictReason}</p>
                )}

                {activeConflictNode.conflictEvidenceA && activeConflictNode.conflictEvidenceB && (
                  <div className="space-y-2">
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                      <p className="font-mono text-[10px] text-slate-500 mb-0.5">Baseline Decision Evidence</p>
                      <p className="text-slate-700">“{activeConflictNode.conflictEvidenceA}”</p>
                    </div>
                    <div className="bg-red-50/50 border border-red-200 rounded-lg p-2.5">
                      <p className="font-mono text-[10px] text-red-700 mb-0.5">Competing Idea Evidence</p>
                      <p className="text-slate-700">“{activeConflictNode.conflictEvidenceB}”</p>
                    </div>
                  </div>
                )}

                {activeConflictNode.status === 'resolved_conflict' ? (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 space-y-1 text-emerald-950">
                    <p className="font-semibold">
                      Merged outcome · Resolved by {activeConflictNode.resolvedBy}
                    </p>
                    <p className="leading-relaxed">{activeConflictNode.resolutionNote}</p>
                    {activeConflictNode.resolvedAt && (
                      <p className="font-mono text-[11px] text-emerald-700 tabular-nums">
                        {formatDateTime(activeConflictNode.resolvedAt)}
                      </p>
                    )}
                  </div>
                ) : canResolve ? (
                  <form onSubmit={handleSubmitResolve} className="space-y-2.5 pt-1">
                    <div>
                      <label
                        htmlFor="drawer-winning-unit"
                        className="block text-[11px] font-medium text-slate-700 mb-1"
                      >
                        Chosen Outcome (supersedes the losing side)
                      </label>
                      <select
                        id="drawer-winning-unit"
                        value={winningUnitId}
                        onChange={(e) => setWinningUnitId(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        {activeConflictNode.conflictBaseUnitId && (
                          <option value={activeConflictNode.conflictBaseUnitId}>
                            Keep baseline decision ({anchorNode?.title || 'Original policy'})
                          </option>
                        )}
                        {activeConflictNode.conflictCompetingUnitId && (
                          <option value={activeConflictNode.conflictCompetingUnitId}>
                            Adopt competing idea ({activeConflictNode.conflictCompetingUnit?.title || 'New directive'})
                          </option>
                        )}
                        <option value="">Record compromise note without superseding</option>
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="drawer-resolution-note"
                        className="block text-[11px] font-medium text-slate-700 mb-1"
                      >
                        Resolution Rationale
                      </label>
                      <textarea
                        id="drawer-resolution-note"
                        rows={3}
                        value={resolutionNote}
                        onChange={(e) => setResolutionNote(e.target.value)}
                        placeholder="Explain the final ruling so future teams know why this branch merged..."
                        className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>

                    {resolveError && (
                      <p role="alert" className="text-red-700 text-[11px]">
                        {resolveError}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={resolving}
                      className="w-full py-2 px-3 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                    >
                      {resolving ? 'Merging Resolution...' : 'Resolve & Merge Conflict Branch'}
                    </button>
                  </form>
                ) : (
                  <p className="text-slate-500 italic">
                    Conflict resolution is restricted to Manager and Admin roles.
                  </p>
                )}
              </div>
            )}

            {/* Attached Echoes & Conflicts Cross-Links */}
            {(attachedEchoes.length > 0 || (node.kind !== 'memory' && attachedConflicts.length > 0)) && (
              <div className="p-5 space-y-2.5">
                <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                  <Link2 className="w-3.5 h-3.5 text-slate-400" />
                  <span>Linked Branches</span>
                </div>
                {attachedEchoes.map((ec) => (
                  <button
                    key={ec.id}
                    type="button"
                    onClick={() => onSelectNode(ec.id)}
                    className="w-full text-left p-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 transition-colors space-y-1"
                  >
                    <p className="font-mono text-[10px] text-violet-700 font-semibold">
                      Echo · {ec.echoMatchedProjectName} ({ec.echoMatchedPeriod})
                    </p>
                    <p className="font-medium text-slate-900">{ec.title}</p>
                    <p className="text-slate-600 line-clamp-2">{ec.echoWhyThisMatters}</p>
                  </button>
                ))}
                {node.kind !== 'memory' &&
                  attachedConflicts.map((cf) => (
                    <button
                      key={cf.id}
                      type="button"
                      onClick={() => onSelectNode(cf.id)}
                      className="w-full text-left p-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 transition-colors space-y-1"
                    >
                      <p
                        className={`font-mono text-[10px] font-semibold ${
                          cf.status === 'resolved_conflict' ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        Linked Conflict · {cf.status === 'resolved_conflict' ? 'Resolved' : 'Open'}
                      </p>
                      <p className="font-medium text-slate-900">{cf.title}</p>
                    </button>
                  ))}
              </div>
            )}

            {/* Related People / Files / Meetings (ACL-filtered internal relations) */}
            <div className="p-5 space-y-2.5">
              <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                <Users className="w-3.5 h-3.5 text-slate-400" />
                <span>Related People, Files & Meetings ({node.relatedEntities.length})</span>
              </div>
              {node.relatedEntities.length === 0 ? (
                <p className="text-slate-400">No linked entities in accessible sources.</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {node.relatedEntities.map((ent) => (
                    <li key={ent.id} className="py-2 first:pt-0 last:pb-0 flex items-baseline justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900 truncate">{ent.name}</p>
                        {ent.description && (
                          <p className="text-[11px] text-slate-500 truncate">{ent.description}</p>
                        )}
                      </div>
                      <span className="font-mono text-[10px] text-slate-500 capitalize shrink-0">
                        {ent.type} · {ent.relation.toLowerCase().replace(/_/g, ' ')}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
