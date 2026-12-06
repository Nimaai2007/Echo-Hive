import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  GitCompareArrows,
  Lock,
  Search,
} from 'lucide-react';
import type {
  DecisionChangeType,
  DecisionComparisonItem,
  DecisionSnapshot,
  Project,
  ProjectDecisionsResponse,
  PublicUser,
} from '../shared/types';
import {
  computeDecisionFieldDiffs,
  computeWordDiff,
  filterDecisionComparisons,
  type DiffSegment,
} from '../shared/decision_diff';
import { apiFetch, formatShortDate as formatDate } from '../lib/api';
import { EASE, ScrollTrigger, gsap, useGSAP } from '@/src/motion/gsap';
import { getReducedMotion } from '@/src/motion/motionOK';
import { useBatchReveal } from '@/src/motion/hooks/useBatchReveal';
import { useSlidingIndicator } from '@/src/motion/hooks/useSlidingIndicator';
import { useStrike } from '@/src/motion/hooks/useStrike';

function SupersededMetaValue({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useStrike(ref, true, 0.25);
  return (
    <span className="text-red-800">
      <span ref={ref}>{text}</span>
      <span className="sr-only"> (superseded)</span>
    </span>
  );
}

interface DecisionsViewProps {
  user: PublicUser;
  projects: Project[];
}

type DecisionsViewMode = 'feed' | 'compare';

function renderHighlightedSegments(segments: DiffSegment[], side: 'left' | 'right') {
  return segments.map((seg, idx) => {
    const prefix = idx > 0 ? ' ' : '';
    if (seg.kind === 'removed' && side === 'left') {
      return (
        <React.Fragment key={idx}>
          {prefix}
          <del
            data-diff="del"
            className="text-red-900 px-1 py-0.5 rounded-sm no-underline bg-no-repeat bg-left"
            style={{
              backgroundImage:
                'linear-gradient(rgba(254, 226, 226, 0.92), rgba(254, 226, 226, 0.92)), linear-gradient(currentColor, currentColor)',
              backgroundPosition: '0 0, 0 56%',
              backgroundSize: '100% 100%, 100% 1.5px',
            }}
          >
            {seg.text}
          </del>
        </React.Fragment>
      );
    }
    if (seg.kind === 'added' && side === 'right') {
      return (
        <React.Fragment key={idx}>
          {prefix}
          <ins
            data-diff="add"
            className="text-emerald-900 px-1 py-0.5 rounded-sm no-underline font-medium bg-no-repeat bg-left"
            style={{
              backgroundImage:
                'linear-gradient(rgba(209, 250, 229, 0.92), rgba(209, 250, 229, 0.92))',
              backgroundSize: '100% 100%',
            }}
          >
            {seg.text}
          </ins>
        </React.Fragment>
      );
    }
    return (
      <React.Fragment key={idx}>
        {prefix}
        <span>{seg.text}</span>
      </React.Fragment>
    );
  });
}

function getChangeMeta(changeType: DecisionChangeType, conflictStatus?: 'open' | 'resolved') {
  switch (changeType) {
    case 'superseded':
      return {
        label: 'Superseded',
        textClass: 'text-amber-900',
        headerBg: 'bg-amber-50/80',
      };
    case 'conflicting':
      return conflictStatus === 'resolved'
        ? {
            label: 'Resolved Conflict',
            textClass: 'text-emerald-900',
            headerBg: 'bg-emerald-50/70',
          }
        : {
            label: 'Open Conflict',
            textClass: 'text-red-900',
            headerBg: 'bg-red-50/80',
          };
    case 'extended':
      return {
        label: 'Extended',
        textClass: 'text-teal-900',
        headerBg: 'bg-[#EAF4EE]/80',
      };
    case 'new':
      return {
        label: 'New Decision',
        textClass: 'text-emerald-900',
        headerBg: 'bg-emerald-50/70',
      };
  }
}

interface SideBySideDiffCardProps {
  title: string;
  changeType: DecisionChangeType;
  reason: string;
  previousDecision: DecisionSnapshot | null;
  newDecision: DecisionSnapshot;
  conflictStatus?: 'open' | 'resolved';
  resolutionNote?: string;
  resolvedBy?: string;
  resolvedAt?: string;
  onCompareCustom?: (leftId: string, rightId: string) => void;
  batchRow?: boolean;
  diffTriggerKey?: string;
}

function SideBySideDiffCard({
  title,
  changeType,
  reason,
  previousDecision,
  newDecision,
  conflictStatus,
  resolutionNote,
  resolvedBy,
  resolvedAt,
  onCompareCustom,
  batchRow = true,
  diffTriggerKey = '',
}: SideBySideDiffCardProps) {
  const cardRef = useRef<HTMLElement>(null);
  const meta = getChangeMeta(changeType, conflictStatus);
  const summaryDiff = useMemo(
    () => computeWordDiff(previousDecision?.summary || '', newDecision.summary),
    [previousDecision?.summary, newDecision.summary],
  );
  const hasRationale = Boolean(previousDecision?.rationale || newDecision.rationale);
  const rationaleDiff = useMemo(
    () => computeWordDiff(previousDecision?.rationale || '', newDecision.rationale || ''),
    [previousDecision?.rationale, newDecision.rationale],
  );
  const fieldDeltas = useMemo(
    () => computeDecisionFieldDiffs(previousDecision, newDecision),
    [previousDecision, newDecision],
  );
  const changedFields = fieldDeltas.filter((f) => f.changed);

  // E4: Sweep diff segment highlights & strike-throughs when card reveals or compared pair changes
  useGSAP(
    () => {
      if (getReducedMotion() || !cardRef.current) return;
      const card = cardRef.current;
      const adds = Array.from(card.querySelectorAll<HTMLElement>('[data-diff="add"]'));
      const dels = Array.from(card.querySelectorAll<HTMLElement>('[data-diff="del"]'));
      const total = adds.length + dels.length;
      if (total === 0 && !diffTriggerKey) return;

      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        if (diffTriggerKey) {
          gsap.from(card, {
            y: 12,
            opacity: 0,
            duration: 0.4,
            ease: EASE.out,
            clearProps: 'opacity,transform',
          });
        }

        const sweep = () => {
          const allSegs = Array.from(card.querySelectorAll<HTMLElement>('[data-diff]'));
          const capAmount = Math.min(0.8, allSegs.length * 0.03);
          allSegs.forEach((seg, idx) => {
            const delay = allSegs.length > 1 ? (idx / (allSegs.length - 1)) * capAmount : 0;
            if (seg.dataset.diff === 'add') {
              gsap.fromTo(
                seg,
                { backgroundSize: '0% 100%' },
                { backgroundSize: '100% 100%', duration: 0.35, delay, ease: EASE.out },
              );
            } else {
              gsap.fromTo(
                seg,
                { backgroundSize: '0% 100%, 0% 1.5px' },
                { backgroundSize: '100% 100%, 100% 1.5px', duration: 0.4, delay, ease: EASE.out },
              );
            }
          });
        };

        if (diffTriggerKey) {
          sweep();
        } else {
          adds.forEach((el) => gsap.set(el, { backgroundSize: '0% 100%' }));
          dels.forEach((el) => gsap.set(el, { backgroundSize: '0% 100%, 0% 1.5px' }));
          const st = ScrollTrigger.create({
            trigger: card,
            start: 'top 88%',
            once: true,
            onEnter: sweep,
          });
          return () => st.kill();
        }
      });
      return () => mm.revert();
    },
    { scope: cardRef, dependencies: [previousDecision?.id, newDecision.id, diffTriggerKey] },
  );

  return (
    <article
      ref={cardRef}
      data-batch-row={batchRow ? 'true' : undefined}
      className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl overflow-hidden"
    >
      {/* Header strip */}
      <div className={`px-5 py-3.5 border-b border-[#E5D3B3] flex flex-wrap items-center justify-between gap-3 ${meta.headerBg}`}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className={`font-semibold ${meta.textClass}`}>{meta.label}</span>
            <span aria-hidden="true" className="text-stone-400">·</span>
            <span className="font-medium text-[#162019]">{title}</span>
            <span aria-hidden="true" className="text-stone-400">·</span>
            <span className="font-mono tabular-nums text-stone-600">
              {previousDecision ? `${formatDate(previousDecision.date)} → ${formatDate(newDecision.date)}` : formatDate(newDecision.date)}
            </span>
          </div>
          <p className="text-xs text-stone-600 mt-1">{reason}</p>
        </div>

        <div className="flex items-center gap-4 text-xs font-mono tabular-nums shrink-0">
          {previousDecision && (
            <div className="flex items-center gap-2">
              <span className="text-red-800">-{summaryDiff.removedWords} removed</span>
              <span aria-hidden="true" className="text-stone-300">/</span>
              <span className="text-emerald-800">+{summaryDiff.addedWords} added</span>
            </div>
          )}
          {onCompareCustom && previousDecision && (
            <button
              type="button"
              onClick={() => onCompareCustom(previousDecision.id, newDecision.id)}
              className="font-sans text-xs font-medium text-[#0C3320] hover:text-[#14472E] underline underline-offset-2 whitespace-nowrap"
            >
              Inspect in Custom Compare
            </button>
          )}
        </div>
      </div>

      {/* Side-by-Side Comparison Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[#E5D3B3]">
        {/* Left Pane: Previous Decision */}
        <div className="p-5 space-y-3 bg-[#FCF5E7]/65">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-stone-700">
              Previous Decision {previousDecision ? '(Removed / Replaced)' : ''}
            </span>
            {previousDecision && (
              <span className="font-mono text-stone-500 tabular-nums capitalize">
                {previousDecision.status} · {formatDate(previousDecision.date)}
              </span>
            )}
          </div>

          {previousDecision ? (
            <>
              <div>
                <h3 className="font-display text-sm font-semibold text-[#162019]">
                  {previousDecision.title}
                </h3>
                <p className="text-xs text-stone-500 mt-0.5">
                  Owner: {previousDecision.owner} · Source: {previousDecision.sourceTitle}
                </p>
              </div>

              <div className="space-y-1">
                <p className="text-xs font-medium text-stone-500">Decision Summary</p>
                <p className="text-sm leading-relaxed text-stone-700">
                  {renderHighlightedSegments(summaryDiff.left, 'left')}
                </p>
              </div>

              {hasRationale && (
                <div className="space-y-1 pt-2 border-t border-[#EFE1C9]">
                  <p className="text-xs font-medium text-stone-500">Rationale</p>
                  <p className="text-xs leading-relaxed text-stone-600">
                    {previousDecision.rationale
                      ? renderHighlightedSegments(rationaleDiff.left, 'left')
                      : 'No rationale recorded in prior decision.'}
                  </p>
                </div>
              )}

              {previousDecision.alternatives.length > 0 && (
                <div className="pt-2 border-t border-[#EFE1C9] text-xs text-stone-600">
                  <span className="font-medium text-stone-500">Alternatives considered: </span>
                  {previousDecision.alternatives.join(' · ')}
                </div>
              )}

              <p className="text-[11px] font-mono text-stone-400 truncate pt-1">
                {previousDecision.sourceUri}
              </p>
            </>
          ) : (
            <div className="py-8 text-xs text-stone-500 leading-relaxed">
              No previous decision recorded on <span className="font-medium text-stone-700">{title}</span>. This entry establishes the initial baseline decision for this topic.
            </div>
          )}
        </div>

        {/* Right Pane: Newly Added / Updated Decision */}
        <div className="p-5 space-y-3 bg-[#FFFDF8]">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#162019]">
              {previousDecision ? 'New / Updated Decision (Added)' : 'Newly Added Decision'}
            </span>
            <span className="font-mono text-stone-500 tabular-nums capitalize">
              {newDecision.status} · {formatDate(newDecision.date)}
            </span>
          </div>

          <div>
            <h3 className="font-display text-sm font-semibold text-[#162019]">
              {newDecision.title}
            </h3>
            <p className="text-xs text-stone-500 mt-0.5">
              Owner: {newDecision.owner} · Source: {newDecision.sourceTitle}
            </p>
          </div>

          <div className="space-y-1">
            <p className="text-xs font-medium text-stone-500">Decision Summary</p>
            <p className="text-sm leading-relaxed text-[#162019]">
              {previousDecision
                ? renderHighlightedSegments(summaryDiff.right, 'right')
                : newDecision.summary}
            </p>
          </div>

          {hasRationale && (
            <div className="space-y-1 pt-2 border-t border-[#EFE1C9]">
              <p className="text-xs font-medium text-stone-500">Rationale</p>
              <p className="text-xs leading-relaxed text-stone-700">
                {newDecision.rationale
                  ? previousDecision
                    ? renderHighlightedSegments(rationaleDiff.right, 'right')
                    : newDecision.rationale
                  : 'No rationale recorded in new decision.'}
              </p>
            </div>
          )}

          {newDecision.alternatives.length > 0 && (
            <div className="pt-2 border-t border-[#EFE1C9] text-xs text-stone-700">
              <span className="font-medium text-stone-500">Alternatives considered: </span>
              {newDecision.alternatives.join(' · ')}
            </div>
          )}

          <p className="text-[11px] font-mono text-stone-400 truncate pt-1">
            {newDecision.sourceUri}
          </p>
        </div>
      </div>

      {/* Field-level metadata delta footer */}
      {(changedFields.length > 0 || resolutionNote) && (
        <div className="px-5 py-3 border-t border-[#E5D3B3] bg-[#FCF3E3]/70 space-y-2 text-xs">
          {changedFields.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-stone-600">
              <span className="font-semibold text-stone-700">Changed metadata:</span>
              {changedFields.map((delta) => (
                <span key={delta.field} className="inline-flex items-center gap-1.5">
                  <span className="text-stone-500">{delta.field}:</span>
                  <SupersededMetaValue text={delta.previousValue} />
                  <span aria-hidden="true" className="text-stone-400">→</span>
                  <span className="text-emerald-900 font-medium">{delta.newValue}</span>
                </span>
              ))}
            </div>
          )}

          {resolutionNote && (
            <div className="text-emerald-900">
              <span className="font-semibold">Resolution</span>
              {resolvedBy ? ` by ${resolvedBy}` : ''}
              {resolvedAt ? ` (${formatDate(resolvedAt)})` : ''}: {resolutionNote}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

export function DecisionsView({ user, projects }: DecisionsViewProps) {
  const [selectedProjectId, setSelectedProjectId] = useState<string>(projects[0]?.id || '');
  const [data, setData] = useState<ProjectDecisionsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<DecisionsViewMode>('feed');
  const [changeFilter, setChangeFilter] = useState<DecisionChangeType | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Custom Compare state
  const [leftId, setLeftId] = useState<string>('');
  const [rightId, setRightId] = useState<string>('');

  const modeTabsRef = useRef<HTMLDivElement>(null);
  const projectTabsRef = useRef<HTMLDivElement>(null);
  const filterPillsRef = useRef<HTMLDivElement>(null);
  const feedListRef = useRef<HTMLDivElement>(null);

  useSlidingIndicator(modeTabsRef, viewMode, { mode: 'horizontal', duration: 0.3 });
  useSlidingIndicator(projectTabsRef, selectedProjectId, { mode: 'underline', duration: 0.35 });
  useSlidingIndicator(filterPillsRef, changeFilter, { mode: 'horizontal', duration: 0.3 });

  useBatchReveal(feedListRef, '[data-batch-row]', [
    selectedProjectId,
    viewMode,
    changeFilter,
    searchQuery,
    data?.comparisons.length,
  ]);

  // Ensure selectedProjectId stays valid when user switches roles
  useEffect(() => {
    if (projects.length === 0) {
      setSelectedProjectId('');
      setData(null);
      return;
    }
    if (!projects.some((p) => p.id === selectedProjectId)) {
      setSelectedProjectId(projects[0].id);
    }
  }, [projects, selectedProjectId]);

  useEffect(() => {
    if (!selectedProjectId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    apiFetch<ProjectDecisionsResponse>(`/api/projects/${selectedProjectId}/decisions`)
      .then((res) => {
        if (cancelled) return;
        setData(res);
        // Pre-populate Custom Compare with the most recent evolved pair (or oldest vs newest)
        const paired = res.comparisons.find(
          (c) => !c.locked && c.previousDecision && c.newDecision,
        );
        if (paired && paired.previousDecision && paired.newDecision) {
          setLeftId(paired.previousDecision.id);
          setRightId(paired.newDecision.id);
        } else if (res.decisions.length >= 2) {
          setLeftId(res.decisions[0].id);
          setRightId(res.decisions[res.decisions.length - 1].id);
        } else if (res.decisions.length === 1) {
          setLeftId(res.decisions[0].id);
          setRightId(res.decisions[0].id);
        } else {
          setLeftId('');
          setRightId('');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to load project decisions.');
        setData(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedProjectId, user.id]);

  const filteredComparisons = useMemo(() => {
    if (!data) return [];
    return filterDecisionComparisons(data.comparisons, changeFilter, searchQuery);
  }, [data, changeFilter, searchQuery]);

  const leftDecision = useMemo(
    () => data?.decisions.find((d) => d.id === leftId) || null,
    [data, leftId],
  );
  const rightDecision = useMemo(
    () => data?.decisions.find((d) => d.id === rightId) || null,
    [data, rightId],
  );

  function handleOpenCustomCompare(prevId: string, nextId: string) {
    setLeftId(prevId);
    setRightId(nextId);
    setViewMode('compare');
  }

  function handleSwapCompare() {
    setLeftId(rightId);
    setRightId(leftId);
  }

  if (projects.length === 0) {
    return (
      <div className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-8 text-sm text-stone-600">
        You do not have access to any projects yet. Ask an Admin to assign project membership.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div data-anim className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#162019]">Decisions</h1>
          <p className="text-sm text-stone-600 mt-1">
            Compare previous decisions against newly added, extended, or conflicting decisions with highlighted text and metadata changes.
          </p>
        </div>

        {/* Mode Switcher: Evolution Feed vs Custom Compare */}
        <div
          ref={modeTabsRef}
          role="tablist"
          aria-label="Decision comparison mode"
          className="relative inline-flex items-center gap-1 p-1 bg-[#F5E7CE] border border-[#E5D3B3] rounded-lg shrink-0"
        >
          <span
            data-nav-indicator
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 rounded-md bg-[#FFFDF8] shadow-xs z-0"
          />
          <button
            type="button"
            role="tab"
            data-slide-active={viewMode === 'feed' ? 'true' : undefined}
            aria-selected={viewMode === 'feed'}
            onClick={() => setViewMode('feed')}
            className={`relative z-10 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              viewMode === 'feed'
                ? 'text-[#09291B]'
                : 'text-stone-600 hover:text-[#162019]'
            }`}
          >
            Evolution Feed
          </button>
          <button
            type="button"
            role="tab"
            data-slide-active={viewMode === 'compare' ? 'true' : undefined}
            aria-selected={viewMode === 'compare'}
            onClick={() => setViewMode('compare')}
            className={`relative z-10 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              viewMode === 'compare'
                ? 'text-[#09291B]'
                : 'text-stone-600 hover:text-[#162019]'
            }`}
          >
            Custom Compare
          </button>
        </div>
      </div>

      {/* Separate Tabs per Accessible Project */}
      <div
        ref={projectTabsRef}
        data-anim
        role="tablist"
        aria-label="Accessible project tabs"
        className="relative border-b border-[#DCC6A1] flex items-center gap-6 overflow-x-auto"
      >
        <span
          data-nav-indicator
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-0 h-0.5 bg-[#0C3320] rounded-full"
        />
        {projects.map((proj) => {
          const active = proj.id === selectedProjectId;
          return (
            <button
              key={proj.id}
              type="button"
              role="tab"
              data-slide-active={active ? 'true' : undefined}
              aria-selected={active}
              onClick={() => {
                setSelectedProjectId(proj.id);
                setChangeFilter('all');
                setSearchQuery('');
              }}
              className={`pb-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'text-[#09291B]'
                  : 'text-stone-600 hover:text-[#162019]'
              }`}
            >
              {proj.name}
            </button>
          );
        })}
      </div>

      {error && (
        <div role="alert" className="px-4 py-3 rounded-lg border bg-red-50 border-red-200 text-sm text-red-900">
          {error}
        </div>
      )}

      {loading && !data && (
        <div className="bg-[#FFFDF8] border border-[#E5D3B3] rounded-xl p-6 text-sm text-stone-500">
          Loading decision comparisons...
        </div>
      )}

      {data && (
        <>
          {/* Compact Summary Metric Strip */}
          <div
            data-anim
            className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl px-5 py-4 grid grid-cols-2 sm:grid-cols-5 gap-4 divide-y sm:divide-y-0 sm:divide-x divide-[#EFE1C9]"
          >
            <div className="pt-1 sm:pt-0">
              <p className="text-xs text-stone-500">Total Decisions</p>
              <p className="font-mono text-xl font-semibold text-[#162019] tabular-nums mt-0.5">
                {data.counts.totalDecisions}
              </p>
            </div>
            <div className="pt-2 sm:pt-0 sm:pl-4">
              <p className="text-xs text-stone-500">Superseded</p>
              <p className="font-mono text-xl font-semibold text-amber-800 tabular-nums mt-0.5">
                {data.counts.superseded}
              </p>
            </div>
            <div className="pt-2 sm:pt-0 sm:pl-4">
              <p className="text-xs text-stone-500">Conflicts</p>
              <p className="font-mono text-xl font-semibold text-red-800 tabular-nums mt-0.5">
                {data.counts.conflicting}
              </p>
            </div>
            <div className="pt-2 sm:pt-0 sm:pl-4">
              <p className="text-xs text-stone-500">Extended</p>
              <p className="font-mono text-xl font-semibold text-teal-800 tabular-nums mt-0.5">
                {data.counts.extended}
              </p>
            </div>
            <div className="pt-2 sm:pt-0 sm:pl-4">
              <p className="text-xs text-stone-500">Newly Added</p>
              <p className="font-mono text-xl font-semibold text-emerald-800 tabular-nums mt-0.5">
                {data.counts.newlyAdded}
              </p>
            </div>
          </div>

          {viewMode === 'feed' ? (
            <div className="space-y-4">
              {/* Filter Bar + Search */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div
                  ref={filterPillsRef}
                  className="relative inline-flex flex-wrap items-center gap-1 p-1 bg-[#F5E7CE] border border-[#E5D3B3] rounded-lg"
                >
                  <span
                    data-nav-indicator
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 left-0 rounded-md bg-[#FFFDF8] shadow-xs z-0"
                  />
                  {(
                    [
                      { id: 'all', label: `All (${data.comparisons.length})` },
                      { id: 'superseded', label: `Superseded (${data.counts.superseded})` },
                      { id: 'conflicting', label: `Conflicting (${data.counts.conflicting})` },
                      { id: 'extended', label: `Extended (${data.counts.extended})` },
                      { id: 'new', label: `New (${data.counts.newlyAdded})` },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      data-slide-active={changeFilter === opt.id ? 'true' : undefined}
                      onClick={() => setChangeFilter(opt.id)}
                      className={`relative z-10 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                        changeFilter === opt.id
                          ? 'text-[#09291B]'
                          : 'text-stone-600 hover:text-[#162019]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-72">
                  <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    aria-label="Search decisions"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter by topic, decision, owner..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#FFFDF8] border border-[#DCC6A1] rounded-lg text-[#162019] placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-[#0C3320]"
                  />
                </div>
              </div>

              {/* Side-by-Side Comparison Cards */}
              {filteredComparisons.length === 0 ? (
                <div className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-8 text-center space-y-3">
                  <p className="text-sm font-medium text-[#162019]">
                    No decision comparisons match the current filter.
                  </p>
                  <p className="text-xs text-stone-500">
                    Ingest a project folder with updated architecture decisions or clear active filters to view all decisions in {data.project.name}.
                  </p>
                  {(changeFilter !== 'all' || searchQuery.trim()) && (
                    <button
                      type="button"
                      onClick={() => {
                        setChangeFilter('all');
                        setSearchQuery('');
                      }}
                      className="px-3 py-1.5 text-xs font-medium text-[#0C3320] bg-[#FCF5E7] border border-[#DCC6A1] hover:bg-[#F5E7CE] rounded-lg transition-colors"
                    >
                      Reset filters
                    </button>
                  )}
                </div>
              ) : (
                <div ref={feedListRef} className="space-y-5">
                  {filteredComparisons.map((item: DecisionComparisonItem) => {
                    if (item.locked || !item.newDecision) {
                      return (
                        <article
                          key={item.id}
                          data-batch-row
                          className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-5 flex items-start gap-3"
                        >
                          <Lock className="w-4 h-4 text-stone-500 mt-0.5 shrink-0" />
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-semibold text-[#162019]">Restricted Conflict</span>
                              <span aria-hidden="true" className="text-stone-400">·</span>
                              <span className="font-mono text-stone-500 tabular-nums">
                                {formatDate(item.date)}
                              </span>
                            </div>
                            <p className="text-sm text-stone-700">{item.reason}</p>
                          </div>
                        </article>
                      );
                    }

                    return (
                      <SideBySideDiffCard
                        key={item.id}
                        title={item.topic}
                        changeType={item.changeType}
                        reason={item.reason}
                        previousDecision={item.previousDecision}
                        newDecision={item.newDecision}
                        conflictStatus={item.conflictStatus}
                        resolutionNote={item.resolutionNote}
                        resolvedBy={item.resolvedBy}
                        resolvedAt={item.resolvedAt}
                        onCompareCustom={handleOpenCustomCompare}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* Custom Two-Decision Manual Comparator */
            <section className="space-y-5" aria-label="Custom decision comparison">
              <div className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <GitCompareArrows className="w-4 h-4 text-[#0C3320]" />
                  <h2 className="font-display text-base font-semibold text-[#162019]">
                    Compare Any Two Decisions in {data.project.name}
                  </h2>
                </div>

                {data.decisions.length < 2 ? (
                  <p className="text-xs text-stone-500">
                    At least two accessible decisions in {data.project.name} are required for custom comparison. Ingest additional decision documents from the Sources &amp; Upload page to compare them here.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-11 gap-3 items-end">
                    <div className="lg:col-span-5">
                      <label htmlFor="compare-left-select" className="block text-xs font-medium text-stone-700 mb-1">
                        Decision A (Previous / Baseline)
                      </label>
                      <select
                        id="compare-left-select"
                        value={leftId}
                        onChange={(e) => setLeftId(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-[#FCF5E7] border border-[#DCC6A1] rounded-lg text-[#162019]"
                      >
                        {data.decisions.map((d) => (
                          <option key={d.id} value={d.id}>
                            [{formatDate(d.date)}] {d.title} ({d.status})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="lg:col-span-1 flex justify-center">
                      <button
                        type="button"
                        onClick={handleSwapCompare}
                        aria-label="Swap compared decisions"
                        className="inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium text-[#0C3320] bg-[#FCF5E7] border border-[#DCC6A1] hover:bg-[#F5E7CE] rounded-lg transition-colors whitespace-nowrap w-full lg:w-auto"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                        <span className="lg:hidden">Swap</span>
                      </button>
                    </div>

                    <div className="lg:col-span-5">
                      <label htmlFor="compare-right-select" className="block text-xs font-medium text-stone-700 mb-1">
                        Decision B (New / Target)
                      </label>
                      <select
                        id="compare-right-select"
                        value={rightId}
                        onChange={(e) => setRightId(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-[#FCF5E7] border border-[#DCC6A1] rounded-lg text-[#162019]"
                      >
                        {data.decisions.map((d) => (
                          <option key={d.id} value={d.id}>
                            [{formatDate(d.date)}] {d.title} ({d.status})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              {leftDecision && rightDecision && leftDecision.id === rightDecision.id && data.decisions.length >= 2 && (
                <div className="px-4 py-3 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-900">
                  Select two different decisions above to inspect text and metadata differences between them.
                </div>
              )}

              {leftDecision && rightDecision && leftDecision.id !== rightDecision.id && (
                <SideBySideDiffCard
                  batchRow={false}
                  diffTriggerKey={`${leftDecision.id}::${rightDecision.id}`}
                  title={
                    leftDecision.topic === rightDecision.topic
                      ? leftDecision.topic
                      : `${leftDecision.topic} vs. ${rightDecision.topic}`
                  }
                  changeType={
                    leftDecision.supersededById === rightDecision.id
                      ? 'superseded'
                      : rightDecision.extendsId === leftDecision.id
                        ? 'extended'
                        : leftDecision.status === 'conflicting' && rightDecision.status === 'conflicting'
                          ? 'conflicting'
                          : 'extended'
                  }
                  reason={`Side-by-side comparison between "${leftDecision.title}" and "${rightDecision.title}".`}
                  previousDecision={leftDecision}
                  newDecision={rightDecision}
                />
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
