import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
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
import { EASE, gsap, useGSAP } from '@/src/motion/gsap';
import { getReducedMotion } from '@/src/motion/motionOK';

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
  const [resolveSuccess, setResolveSuccess] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);

  const drawerRef = useRef<HTMLElement>(null);
  const mergedChipRef = useRef<HTMLSpanElement>(null);
  const resolvedCheckRef = useRef<SVGSVGElement>(null);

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
    setResolveSuccess(false);
    if (activeConflictNode?.conflictBaseUnitId) {
      setWinningUnitId(activeConflictNode.conflictBaseUnitId);
    } else {
      setWinningUnitId('');
    }
  }, [node.id, activeConflictNode?.conflictId]);

  // G11: Drawer slide-in and section stagger
  useGSAP(
    () => {
      if (getReducedMotion()) return;
      const aside = drawerRef.current;
      if (!aside) return;
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.from(aside, {
          x: 24,
          opacity: 0,
          duration: 0.35,
          ease: EASE.out,
          clearProps: 'opacity,transform',
        });
        const sections = aside.querySelectorAll<HTMLElement>('[data-drawer-section]');
        if (sections.length > 0) {
          gsap.from(sections, {
            opacity: 0,
            y: 10,
            duration: 0.3,
            stagger: 0.05,
            delay: 0.08,
            ease: EASE.out,
            clearProps: 'opacity,transform',
          });
        }
      });
      return () => mm.revert();
    },
    { scope: drawerRef, dependencies: [node.id] },
  );

  // G11: DrawSVG checkmark + Merged chip pop when resolve succeeds
  useGSAP(
    () => {
      if (!resolveSuccess || getReducedMotion()) return;
      const checkSvg = resolvedCheckRef.current;
      if (checkSvg) {
        const paths = checkSvg.querySelectorAll('path, polyline');
        if (paths.length > 0) {
          gsap.from(paths, {
            drawSVG: '0%',
            duration: 0.35,
            ease: EASE.out,
            clearProps: 'strokeDasharray,strokeDashoffset',
          });
        }
      }
      if (mergedChipRef.current) {
        gsap.fromTo(
          mergedChipRef.current,
          { scale: 0.7, opacity: 0 },
          { scale: 1, opacity: 1, duration: 0.3, ease: EASE.pop, clearProps: 'opacity,transform' },
        );
      }
    },
    { dependencies: [resolveSuccess] },
  );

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
      setResolveSuccess(true);
      await onResolveConflict(
        activeConflictNode.conflictId,
        resolutionNote.trim(),
        winningUnitId || undefined,
      );
      setResolutionNote('');
    } catch (err) {
      setResolveSuccess(false);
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
      ref={drawerRef}
      aria-label="History node details"
      data-testid="history-node-drawer"
      className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl flex flex-col max-h-[calc(100vh-8rem)] sticky top-20 overflow-hidden"
    >
      {/* Drawer Header */}
      <div className="px-5 py-4 border-b border-[#E5D3B3] bg-[#FCF3E3]/60 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 text-[11px] font-mono text-stone-500">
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
          <h3 className="font-display text-base font-bold text-[#162019] mt-1 leading-snug">
            {node.title}
          </h3>
          {!node.locked && (
            <p className="text-xs text-stone-500 mt-1">
              Topic: <span className="font-medium text-stone-700">{node.topic}</span>
              {node.owner ? ` · Owner: ${node.owner}` : ''}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close node details drawer"
          className="p-1.5 text-stone-500 hover:text-[#162019] hover:bg-[#F5E7CE] rounded-lg transition-colors shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Drawer Body */}
      <div className="flex-1 overflow-y-auto divide-y divide-[#EFE1C9] text-xs">
        {/* Strictly Masked Locked Conflict Body */}
        {node.kind === 'locked_conflict' ? (
          <div className="p-5 space-y-3">
            <div className="flex items-start gap-2.5 text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3.5">
              <Lock className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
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
                <p className="text-stone-500 font-medium mb-1">Forked from accessible node</p>
                <button
                  type="button"
                  onClick={() => onSelectNode(anchorNode.id)}
                  className="text-[#0C3320] hover:underline font-medium text-left"
                >
                  {anchorNode.title}
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Summary, Rationale, Alternatives */}
            <div data-drawer-section className="p-5 space-y-3">
              <div>
                <h4 className="font-semibold text-[#162019] mb-1">
                  {node.kind === 'echo' ? 'Why This Matters' : 'Summary'}
                </h4>
                <p className="text-stone-700 leading-relaxed">
                  {node.kind === 'echo' ? node.echoWhyThisMatters : node.summary}
                </p>
              </div>

              {node.rationale && (
                <div>
                  <h4 className="font-semibold text-[#162019] mb-1">Rationale</h4>
                  <p className="text-stone-700 leading-relaxed">{node.rationale}</p>
                </div>
              )}

              {node.alternatives && node.alternatives.length > 0 && (
                <div>
                  <h4 className="font-semibold text-[#162019] mb-1">Alternatives Considered</h4>
                  <ul className="list-disc pl-4 space-y-0.5 text-stone-700">
                    {node.alternatives.map((alt, i) => (
                      <li key={i}>{alt}</li>
                    ))}
                  </ul>
                </div>
              )}

              {node.dueDate && (
                <p className="font-mono text-amber-800 tabular-nums">
                  Target Due Date: {node.dueDate}
                </p>
              )}
            </div>

            {/* Cited Source Span */}
            {node.sourceTitle && (
              <div data-drawer-section className="p-5 space-y-2">
                <div className="flex items-center gap-1.5 font-semibold text-[#162019]">
                  <FileText className="w-3.5 h-3.5 text-[#0C3320]" />
                  <span>Cited Source Span</span>
                </div>
                <p className="font-medium text-[#162019]">{node.sourceTitle}</p>
                {node.sourceUri && (
                  <p className="font-mono text-[11px] text-stone-500 break-all">{node.sourceUri}</p>
                )}
                {node.sourceSpan && (
                  <blockquote className="bg-[#FCF5E7] border border-[#E5D3B3] rounded-lg p-3 text-stone-700 leading-relaxed">
                    “{node.sourceSpan}”
                  </blockquote>
                )}
              </div>
            )}

            {/* Supersedes / Superseded-by & Branch Anchor Links */}
            {(supersededByNode || supersedesNode || anchorNode) && (
              <div data-drawer-section className="p-5 space-y-2.5">
                <h4 className="font-semibold text-[#162019]">History Lineage</h4>
                {supersedesNode && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-stone-500">Supersedes:</span>
                    <button
                      type="button"
                      onClick={() => onSelectNode(supersedesNode.id)}
                      className="inline-flex items-center gap-1 text-[#0C3320] hover:underline font-medium text-right"
                    >
                      <span className="truncate max-w-[210px]">{supersedesNode.title}</span>
                      <ArrowRight className="w-3 h-3 shrink-0" />
                    </button>
                  </div>
                )}
                {supersededByNode && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-stone-500">Superseded by:</span>
                    <button
                      type="button"
                      onClick={() => onSelectNode(supersededByNode.id)}
                      className="inline-flex items-center gap-1 text-[#0C3320] hover:underline font-medium text-right"
                    >
                      <span className="truncate max-w-[210px]">{supersededByNode.title}</span>
                      <ArrowRight className="w-3 h-3 shrink-0" />
                    </button>
                  </div>
                )}
                {anchorNode && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-stone-500">
                      {node.kind === 'echo' ? 'Triggered on:' : 'Forked from:'}
                    </span>
                    <button
                      type="button"
                      onClick={() => onSelectNode(anchorNode.id)}
                      className="inline-flex items-center gap-1 text-[#0C3320] hover:underline font-medium text-right"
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
                  <div className="flex items-center gap-1.5 font-semibold text-amber-900">
                    <Radar className="w-3.5 h-3.5 text-amber-700" />
                    <span>Historical Echo Origin</span>
                  </div>
                  {node.echoRelevanceScore !== undefined && (
                    <span className="font-mono text-[11px] text-stone-500 tabular-nums">
                      Match {(node.echoRelevanceScore * 100).toFixed(0)}%
                    </span>
                  )}
                </div>
                <p className="text-stone-700">
                  Origin: <span className="font-semibold text-[#162019]">{node.echoMatchedProjectName}</span> ·{' '}
                  <span className="font-mono">{node.echoMatchedPeriod}</span>
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={votingEchoId === node.echoId}
                    onClick={() => onEchoFeedback(node.echoId!, 'up')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      node.echoUserVote === 'up'
                        ? 'bg-[#EAF4EE] border-[#9FC4AD] text-[#0C3320]'
                        : 'bg-[#FCF5E7] border-[#E5D3B3] text-stone-700 hover:bg-[#F5E7CE]'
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
                        ? 'bg-red-50 border-red-300 text-red-900'
                        : 'bg-[#FCF5E7] border-[#E5D3B3] text-stone-700 hover:bg-[#F5E7CE]'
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
              <div data-drawer-section className="p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-semibold text-[#162019]">
                    {activeConflictNode.status === 'resolved_conflict' ? (
                      <CheckCircle2 className="w-4 h-4 text-[#15803D]" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-[#B91C1C]" />
                    )}
                    <span>
                      {activeConflictNode.status === 'resolved_conflict'
                        ? 'Resolved Conflict'
                        : 'Contradiction Details'}
                    </span>
                  </div>
                  <span
                    ref={mergedChipRef}
                    className={`font-mono text-[11px] font-semibold ${
                      activeConflictNode.status === 'resolved_conflict' || resolveSuccess
                        ? 'text-[#15803D]'
                        : 'text-[#B91C1C]'
                    }`}
                  >
                    {activeConflictNode.status === 'resolved_conflict' || resolveSuccess ? 'Merged' : 'Open'}
                  </span>
                </div>

                {activeConflictNode.conflictReason && (
                  <p className="text-stone-700 leading-relaxed">{activeConflictNode.conflictReason}</p>
                )}

                {activeConflictNode.conflictEvidenceA && activeConflictNode.conflictEvidenceB && (
                  <div className="space-y-2">
                    <div className="bg-[#FCF5E7] border border-[#E5D3B3] rounded-lg p-2.5">
                      <p className="font-mono text-[10px] text-stone-500 mb-0.5">Baseline Decision Evidence</p>
                      <p className="text-stone-700">“{activeConflictNode.conflictEvidenceA}”</p>
                    </div>
                    <div className="bg-red-50/70 border border-red-200 rounded-lg p-2.5">
                      <p className="font-mono text-[10px] text-[#B91C1C] mb-0.5">Competing Idea Evidence</p>
                      <p className="text-stone-700">“{activeConflictNode.conflictEvidenceB}”</p>
                    </div>
                  </div>
                )}

                {activeConflictNode.status === 'resolved_conflict' ? (
                  <div className="bg-[#EAF4EE] border border-[#BBD8C6] rounded-lg p-3 space-y-1 text-[#09291B]">
                    <p className="font-semibold">
                      Merged outcome · Resolved by {activeConflictNode.resolvedBy}
                    </p>
                    <p className="leading-relaxed">{activeConflictNode.resolutionNote}</p>
                    {activeConflictNode.resolvedAt && (
                      <p className="font-mono text-[11px] text-[#15803D] tabular-nums">
                        {formatDateTime(activeConflictNode.resolvedAt)}
                      </p>
                    )}
                  </div>
                ) : canResolve ? (
                  <form onSubmit={handleSubmitResolve} className="space-y-2.5 pt-1">
                    <div>
                      <label
                        htmlFor="drawer-winning-unit"
                        className="block text-[11px] font-medium text-stone-700 mb-1"
                      >
                        Chosen Outcome (supersedes the losing side)
                      </label>
                      <select
                        id="drawer-winning-unit"
                        value={winningUnitId}
                        onChange={(e) => setWinningUnitId(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs border border-[#DCC6A1] rounded-lg bg-[#FCF5E7] text-[#162019] focus:outline-none focus:ring-2 focus:ring-[#0C3320]/20 focus:border-[#0C3320]"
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
                        className="block text-[11px] font-medium text-stone-700 mb-1"
                      >
                        Resolution Rationale
                      </label>
                      <textarea
                        id="drawer-resolution-note"
                        rows={3}
                        value={resolutionNote}
                        onChange={(e) => setResolutionNote(e.target.value)}
                        placeholder="Explain the final ruling so future teams know why this branch merged..."
                        className="w-full px-2.5 py-2 text-xs border border-[#DCC6A1] bg-[#FCF5E7] text-[#162019] placeholder:text-stone-400 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0C3320]/20 focus:border-[#0C3320]"
                      />
                    </div>

                    {resolveError && (
                      <p role="alert" className="text-[#B91C1C] text-[11px]">
                        {resolveError}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={resolving}
                      className={`w-full py-2 px-3 text-xs font-medium text-[#FFF9EE] rounded-lg transition-colors whitespace-nowrap inline-flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                        resolveSuccess
                          ? 'bg-[#195336]'
                          : 'bg-[#0C3320] hover:bg-[#082416]'
                      }`}
                    >
                      {resolveSuccess ? (
                        <>
                          <Check ref={resolvedCheckRef} className="w-3.5 h-3.5" />
                          <span>Merged</span>
                        </>
                      ) : resolving ? (
                        'Merging Resolution...'
                      ) : (
                        'Resolve & Merge Conflict Branch'
                      )}
                    </button>
                  </form>
                ) : (
                  <p className="text-stone-500 italic">
                    Conflict resolution is restricted to Manager and Admin roles.
                  </p>
                )}
              </div>
            )}

            {/* Attached Echoes & Conflicts Cross-Links */}
            {(attachedEchoes.length > 0 || (node.kind !== 'memory' && attachedConflicts.length > 0)) && (
              <div className="p-5 space-y-2.5">
                <div className="flex items-center gap-1.5 font-semibold text-[#162019]">
                  <Link2 className="w-3.5 h-3.5 text-[#0F766E]" />
                  <span>Linked Branches</span>
                </div>
                {attachedEchoes.map((ec) => (
                  <button
                    key={ec.id}
                    type="button"
                    onClick={() => onSelectNode(ec.id)}
                    className="w-full text-left p-2.5 rounded-lg border border-[#E5D3B3] hover:bg-[#FCF5E7] transition-colors space-y-1"
                  >
                    <p className="font-mono text-[10px] text-amber-800 font-semibold">
                      Echo · {ec.echoMatchedProjectName} ({ec.echoMatchedPeriod})
                    </p>
                    <p className="font-medium text-[#162019]">{ec.title}</p>
                    <p className="text-stone-600 line-clamp-2">{ec.echoWhyThisMatters}</p>
                  </button>
                ))}
                {node.kind !== 'memory' &&
                  attachedConflicts.map((cf) => (
                    <button
                      key={cf.id}
                      type="button"
                      onClick={() => onSelectNode(cf.id)}
                      className="w-full text-left p-2.5 rounded-lg border border-[#E5D3B3] hover:bg-[#FCF5E7] transition-colors space-y-1"
                    >
                      <p
                        className={`font-mono text-[10px] font-semibold ${
                          cf.status === 'resolved_conflict' ? 'text-[#15803D]' : 'text-[#B91C1C]'
                        }`}
                      >
                        Linked Conflict · {cf.status === 'resolved_conflict' ? 'Resolved' : 'Open'}
                      </p>
                      <p className="font-medium text-[#162019]">{cf.title}</p>
                    </button>
                  ))}
              </div>
            )}

            {/* Related People / Files / Meetings (ACL-filtered internal relations) */}
            <div data-drawer-section className="p-5 space-y-2.5">
              <div className="flex items-center gap-1.5 font-semibold text-[#162019]">
                <Users className="w-3.5 h-3.5 text-[#0C3320]" />
                <span>Related People, Files & Meetings ({node.relatedEntities.length})</span>
              </div>
              {node.relatedEntities.length === 0 ? (
                <p className="text-stone-500">No linked entities in accessible sources.</p>
              ) : (
                <ul className="divide-y divide-[#EFE1C9]">
                  {node.relatedEntities.map((ent) => (
                    <li key={ent.id} className="py-2 first:pt-0 last:pb-0 flex items-baseline justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-[#162019] truncate">{ent.name}</p>
                        {ent.description && (
                          <p className="text-[11px] text-stone-500 truncate">{ent.description}</p>
                        )}
                      </div>
                      <span className="font-mono text-[10px] text-stone-500 capitalize shrink-0">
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
