import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  GitBranch,
  List,
  Lock,
  Radar,
  RotateCcw,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import type {
  MemoryUnitType,
  Project,
  ProjectHistoryResponse,
  PublicUser,
  SourceDocument,
} from '../shared/types';
import {
  DEFAULT_HISTORY_FILTERS,
  filterHistoryGraph,
  type HistoryFilterState,
} from '../shared/history_filters';
import { apiFetch, formatShortDate } from '../lib/api';
import { EASE, gsap, useGSAP } from '@/src/motion/gsap';
import { getReducedMotion, useMotionEnabled } from '@/src/motion/motionOK';
import { useBatchReveal } from '@/src/motion/hooks/useBatchReveal';
import { useSlidingIndicator } from '@/src/motion/hooks/useSlidingIndicator';
import { useStrike } from '@/src/motion/hooks/useStrike';
import ClickSpark from './reactbits/ClickSpark';
import ShinyText from './reactbits/ShinyText';
import { ProjectHistoryDrawer } from './ProjectHistoryDrawer';
import { ProjectHistoryGraph } from './ProjectHistoryGraph';
import { ProjectHistoryHeadCard } from './ProjectHistoryHeadCard';

function ListNodeTitle({ title, superseded }: { title: string; superseded: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  useStrike(ref, superseded, 0.2);
  return (
    <p className="font-medium truncate text-[#162019]">
      <span ref={ref} className={superseded ? 'text-stone-400' : 'text-[#162019]'}>
        {title}
      </span>
      {superseded && <span className="sr-only"> (superseded)</span>}
    </p>
  );
}

interface ProjectHistoryViewProps {
  user: PublicUser;
  projects: Project[];
}

export function ProjectHistoryView({ user, projects }: ProjectHistoryViewProps) {
  const [selectedProjectId, setSelectedProjectId] = useState<string>(projects[0]?.id || '');
  const [history, setHistory] = useState<ProjectHistoryResponse | null>(null);
  const [fallbackDocs, setFallbackDocs] = useState<SourceDocument[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<'graph' | 'list'>('graph');
  const [filters, setFilters] = useState<HistoryFilterState>(DEFAULT_HISTORY_FILTERS);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [requestedDocId, setRequestedDocId] = useState<string | null>(null);

  // Live Echo Probe ("Paste your current problem")
  const [problemText, setProblemText] = useState('');
  const [probing, setProbing] = useState(false);
  const [probeNotice, setProbeNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [votingEchoId, setVotingEchoId] = useState<string | null>(null);

  const motionEnabled = useMotionEnabled();
  const projectTabsRef = useRef<HTMLDivElement>(null);
  const viewSwitchRef = useRef<HTMLDivElement>(null);
  const historyStageRef = useRef<HTMLDivElement>(null);
  const probeRadarRef = useRef<SVGSVGElement>(null);
  const probeNoticeRef = useRef<HTMLDivElement>(null);
  const listTableRef = useRef<HTMLDivElement>(null);
  const radarTweenRef = useRef<gsap.core.Tween | null>(null);

  useSlidingIndicator(projectTabsRef, selectedProjectId, { mode: 'horizontal', duration: 0.35 });
  useSlidingIndicator(viewSwitchRef, viewMode, { mode: 'horizontal', duration: 0.35 });
  useBatchReveal(listTableRef, '[data-batch-row]', [
    viewMode,
    history?.project.id,
    filters.topic,
    filters.nodeType,
    filters.dateFrom,
    filters.dateTo,
    filters.conflictsOnly,
    filters.echoesOnly,
  ]);

  // Sync selected project when user switches role or projects finish loading
  useEffect(() => {
    if (projects.length === 0) {
      setSelectedProjectId('');
      setHistory(null);
      return;
    }
    if (!projects.some((p) => p.id === selectedProjectId)) {
      setSelectedProjectId(projects[0].id);
    }
  }, [projects, user.id]);

  async function loadHistory(projectId: string) {
    if (!projectId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<ProjectHistoryResponse>(`/api/projects/${projectId}/history`);
      setHistory(res);
      if (!res.documents) {
        apiFetch<{ documents: SourceDocument[] }>('/api/sources')
          .then((srcRes) => {
            setFallbackDocs(srcRes.documents.filter((d) => d.projectId === projectId));
          })
          .catch(() => setFallbackDocs([]));
      } else {
        setFallbackDocs([]);
      }
      setSelectedNodeId((prev) =>
        prev && res.nodes.some((n) => n.id === prev) ? prev : null,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load project history.');
      setHistory(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (selectedProjectId) {
      setFilters(DEFAULT_HISTORY_FILTERS);
      setProbeNotice(null);
      setRequestedDocId(null);
      loadHistory(selectedProjectId);
    }
  }, [selectedProjectId, user.id]);

  const filtered = useMemo(() => {
    if (!history) return { nodes: [], edges: [] };
    return filterHistoryGraph(history.nodes, history.edges, filters);
  }, [history, filters]);

  const selectedNode = useMemo(() => {
    if (!history || !selectedNodeId) return null;
    return history.nodes.find((n) => n.id === selectedNodeId) || null;
  }, [history, selectedNodeId]);

  const hasActiveFilters =
    filters.topic !== 'all' ||
    filters.nodeType !== 'all' ||
    filters.dateFrom !== '' ||
    filters.dateTo !== '' ||
    filters.conflictsOnly ||
    filters.echoesOnly;

  // G1: Animate HeadCard, Probe box, and Workspace stagger when project history lands
  useGSAP(
    () => {
      if (!history || getReducedMotion()) return;
      const stage = historyStageRef.current;
      if (!stage) return;
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        const blocks = stage.querySelectorAll<HTMLElement>('[data-project-stage]');
        if (blocks.length > 0) {
          gsap.fromTo(
            blocks,
            { opacity: 0, y: 12 },
            {
              opacity: 1,
              y: 0,
              duration: 0.45,
              stagger: 0.08,
              ease: EASE.out,
              clearProps: 'opacity,transform',
            },
          );
        }
      });
      return () => mm.revert();
    },
    { scope: historyStageRef, dependencies: [history?.project.id] },
  );

  // G3: Smooth Radar spin while probing; ease to nearest 360° on stop
  useEffect(() => {
    const radar = probeRadarRef.current;
    if (!radar) return;
    if (getReducedMotion()) {
      radarTweenRef.current?.kill();
      gsap.set(radar, { rotation: 0 });
      return;
    }

    if (probing) {
      radarTweenRef.current?.kill();
      radarTweenRef.current = gsap.to(radar, {
        rotation: '+=360',
        duration: 1.6,
        ease: 'none',
        repeat: -1,
      });
    } else if (radarTweenRef.current) {
      radarTweenRef.current.kill();
      radarTweenRef.current = null;
      const cur = Number(gsap.getProperty(radar, 'rotation')) || 0;
      const nextStop = Math.ceil(cur / 360) * 360;
      gsap.to(radar, {
        rotation: nextStop,
        duration: 0.4,
        ease: EASE.out,
        clearProps: 'transform',
      });
    }

    return () => {
      radarTweenRef.current?.kill();
      radarTweenRef.current = null;
    };
  }, [probing]);

  // G3: Slide down probe notice and flash amber border once on success
  useGSAP(
    () => {
      if (!probeNotice || getReducedMotion()) return;
      const el = probeNoticeRef.current;
      if (!el) return;
      gsap.from(el, {
        y: -8,
        opacity: 0,
        duration: 0.28,
        ease: EASE.out,
        clearProps: 'opacity,transform',
      });
      if (probeNotice.type === 'ok') {
        gsap.fromTo(
          el,
          { boxShadow: '0 0 0 0 rgba(196, 125, 65, 0)' },
          {
            boxShadow: '0 0 0 3px rgba(196, 125, 65, 0.3)',
            duration: 0.35,
            yoyo: true,
            repeat: 1,
            ease: EASE.out,
            clearProps: 'boxShadow',
          },
        );
      }
    },
    { dependencies: [probeNotice?.text, probeNotice?.type] },
  );

  async function handleProbeSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedProjectId) return;
    if (problemText.trim().length < 10) {
      setProbeNotice({
        type: 'err',
        text: 'Describe your current problem in at least 10 characters to probe organizational memory.',
      });
      return;
    }
    setProbing(true);
    setProbeNotice(null);
    try {
      const res = await apiFetch<{
        echoes: Array<{ id: string; matchedDocTitle: string; matchedProjectId: string }>;
        history: ProjectHistoryResponse;
      }>('/api/echoes/probe', {
        method: 'POST',
        body: JSON.stringify({
          problemText: problemText.trim(),
          projectId: selectedProjectId,
        }),
      });
      setHistory(res.history);
      if (res.echoes.length > 0) {
        const newEchoNodeId = `echo-${res.echoes[0].id}`;
        setSelectedNodeId(newEchoNodeId);
        setProbeNotice({
          type: 'ok',
          text: `Created ${res.echoes.length} live Echo branch${res.echoes.length === 1 ? '' : 'es'} referencing "${res.echoes[0].matchedDocTitle}".`,
        });
        setProblemText('');
      } else {
        setProbeNotice({
          type: 'ok',
          text: 'No high-confidence historical precedent matched in your accessible sources.',
        });
      }
    } catch (err) {
      setProbeNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Echo probe failed.',
      });
    } finally {
      setProbing(false);
    }
  }

  async function handleResolveConflict(
    conflictId: string,
    resolutionNote: string,
    winningUnitId?: string,
  ) {
    await apiFetch(`/api/conflicts/${conflictId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ resolutionNote, winningUnitId }),
    });
    if (selectedProjectId) {
      await loadHistory(selectedProjectId);
    }
  }

  async function handleEchoFeedback(echoId: string, vote: 'up' | 'down') {
    setVotingEchoId(echoId);
    try {
      await apiFetch(`/api/echoes/${echoId}/feedback`, {
        method: 'POST',
        body: JSON.stringify({ vote }),
      });
      if (selectedProjectId) {
        await loadHistory(selectedProjectId);
      }
    } catch {
      // Keep UI responsive
    } finally {
      setVotingEchoId(null);
    }
  }

  if (projects.length === 0) {
    return (
      <div className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-8 text-sm text-stone-600">
        No projects are assigned to your account. Contact an Admin to grant project access.
      </div>
    );
  }

  const graphDocuments = history?.documents ?? fallbackDocs;

  return (
    <div className="space-y-6">
      {/* Header + Accessible Project Tabs + Graph/List Switcher */}
      <div data-anim className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#162019]">Project History</h1>
          <p className="text-sm text-stone-600 mt-1">
            Chronological document lineage, recursive backtracking branches, and cited Head status filtered by your role.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 max-w-full">
          {/* Accessible Project Switcher Tabs */}
          <div
            ref={projectTabsRef}
            role="tablist"
            aria-label="Accessible projects"
            className="relative flex items-center gap-1 p-1 bg-[#F5E7CE] border border-[#E5D3B3] rounded-lg overflow-x-auto max-w-full"
          >
            <span
              data-nav-indicator
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-0 rounded-md bg-[#FFFDF8] shadow-xs z-0"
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
                  onClick={() => setSelectedProjectId(proj.id)}
                  className={`relative z-10 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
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

          {/* Document Graph / List View Switcher */}
          <div
            ref={viewSwitchRef}
            className="relative flex items-center gap-1 p-1 bg-[#F5E7CE] border border-[#E5D3B3] rounded-lg shrink-0"
          >
            <span
              data-nav-indicator
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-0 rounded-md bg-[#FFFDF8] shadow-xs z-0"
            />
            <button
              type="button"
              data-slide-active={viewMode === 'graph' ? 'true' : undefined}
              aria-pressed={viewMode === 'graph'}
              onClick={() => setViewMode('graph')}
              className={`relative z-10 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                viewMode === 'graph'
                  ? 'text-[#09291B]'
                  : 'text-stone-600 hover:text-[#162019]'
              }`}
            >
              <GitBranch className="w-3.5 h-3.5" />
              Document Graph
            </button>
            <button
              type="button"
              data-slide-active={viewMode === 'list' ? 'true' : undefined}
              aria-pressed={viewMode === 'list'}
              onClick={() => setViewMode('list')}
              className={`relative z-10 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                viewMode === 'list'
                  ? 'text-[#09291B]'
                  : 'text-stone-600 hover:text-[#162019]'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              List View
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="bg-[#FEF2F2] border border-red-200 text-red-900 rounded-xl px-4 py-3 text-sm">
          {error}
        </div>
      )}

      {loading && !history && (
        <div className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-8 text-sm text-stone-500">
          Loading project history...
        </div>
      )}

      {history && (
        <div ref={historyStageRef} className="space-y-6">
          {/* 1. Head Card (Status & Warnings) */}
          <div data-project-stage data-anim>
            <ProjectHistoryHeadCard
              head={history.head}
              onSelectUnitNode={(unitId) => {
                const target =
                  history.nodes.find((n) => n.id === unitId) ||
                  history.nodes.find((n) => n.conflictCompetingUnit?.id === unitId);
                if (viewMode === 'graph') {
                  const unitDocId =
                    target?.sourceDocId ||
                    history.memoryUnits?.find((u) => u.id === unitId)?.sourceDocId;
                  if (unitDocId) setRequestedDocId(unitDocId);
                } else if (target) {
                  setSelectedNodeId(target.id);
                }
              }}
            />
          </div>

          {/* 2. Live Echo Probe Box ("Paste your current problem") */}
          <section
            data-project-stage
            data-anim
            aria-labelledby="echo-probe-heading"
            className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Radar ref={probeRadarRef} className="w-4 h-4 text-amber-700 shrink-0" />
                <h2 id="echo-probe-heading" className="font-display text-sm font-semibold text-[#162019]">
                  Paste Your Current Problem — Live Echo Probe
                </h2>
              </div>
              <span className="text-xs text-stone-500">
                Checks accessible cross-project memory and attaches a live Echo branch to {history.project.name}
              </span>
            </div>

            <form onSubmit={handleProbeSubmit} className="flex flex-col sm:flex-row gap-3">
              <label htmlFor="echo-problem-input" className="sr-only">
                Paste your current problem
              </label>
              <input
                id="echo-problem-input"
                type="text"
                value={problemText}
                onChange={(e) => setProblemText(e.target.value)}
                placeholder="e.g., Webhook workers are hitting Redis ETIMEDOUT with maxConnections=10 under burst traffic..."
                className="flex-1 min-w-0 px-3.5 py-2 text-sm border border-[#DCC6A1] bg-[#FCF5E7] text-[#162019] placeholder:text-stone-400 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0C3320]/20 focus:border-[#0C3320]"
              />
              <ClickSpark
                sparkColor="#C47D41"
                disabled={!motionEnabled}
                className="inline-block !w-auto !h-auto shrink-0"
              >
                <button
                  type="submit"
                  disabled={probing}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-[#FFF9EE] bg-[#0C3320] hover:bg-[#082416] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {probing && motionEnabled ? (
                    <ShinyText
                      text="Probing Memory..."
                      color="#FFF9EE"
                      shineColor="#E5C185"
                      speed={2.2}
                    />
                  ) : probing ? (
                    'Probing Memory...'
                  ) : (
                    'Probe for Echoes'
                  )}
                </button>
              </ClickSpark>
            </form>

            {probeNotice && (
              <div
                ref={probeNoticeRef}
                role="status"
                className={`px-3.5 py-2 rounded-lg border text-xs ${
                  probeNotice.type === 'ok'
                    ? 'bg-amber-50 border-amber-200 text-amber-950'
                    : 'bg-[#FEF2F2] border-red-200 text-red-900'
                }`}
              >
                {probeNotice.text}
              </div>
            )}
          </section>

          {/* 3. Main Workspace: Full-Width FlowArcNesting Document Graph OR List View */}
          <div data-project-stage data-anim>
            {viewMode === 'graph' ? (
              <ProjectHistoryGraph
                project={history.project}
                documents={graphDocuments}
                memoryUnits={history.memoryUnits || []}
                historyNodes={history.nodes}
                requestedDocId={requestedDocId}
                onClearRequestedDoc={() => setRequestedDocId(null)}
              />
            ) : (
            <div className="space-y-4">
              {/* List View Filters */}
              <section
                aria-label="History list filters"
                className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-4 flex flex-wrap items-end gap-3"
              >
                <div>
                  <label htmlFor="history-topic-filter" className="block text-[11px] font-medium text-stone-600 mb-1">
                    Topic
                  </label>
                  <select
                    id="history-topic-filter"
                    value={filters.topic}
                    onChange={(e) => setFilters((f) => ({ ...f, topic: e.target.value }))}
                    className="px-2.5 py-1.5 text-xs border border-[#DCC6A1] rounded-lg bg-[#FCF5E7] text-[#162019] focus:outline-none focus:ring-2 focus:ring-[#0C3320]/20 focus:border-[#0C3320]"
                  >
                    <option value="all">All topics</option>
                    {history.topics.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="history-type-filter" className="block text-[11px] font-medium text-stone-600 mb-1">
                    Node Type
                  </label>
                  <select
                    id="history-type-filter"
                    value={filters.nodeType}
                    onChange={(e) =>
                      setFilters((f) => ({ ...f, nodeType: e.target.value as 'all' | MemoryUnitType }))
                    }
                    className="px-2.5 py-1.5 text-xs border border-[#DCC6A1] rounded-lg bg-[#FCF5E7] text-[#162019] focus:outline-none focus:ring-2 focus:ring-[#0C3320]/20 focus:border-[#0C3320]"
                  >
                    <option value="all">All types</option>
                    <option value="decision">Decision</option>
                    <option value="problem">Problem</option>
                    <option value="solution">Solution</option>
                    <option value="deadline">Deadline</option>
                    <option value="project_update">Update</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="history-date-from" className="block text-[11px] font-medium text-stone-600 mb-1">
                    From
                  </label>
                  <input
                    id="history-date-from"
                    type="date"
                    value={filters.dateFrom}
                    onChange={(e) => setFilters((f) => ({ ...f, dateFrom: e.target.value }))}
                    className="px-2.5 py-1.5 text-xs border border-[#DCC6A1] rounded-lg bg-[#FCF5E7] font-mono text-[#162019] focus:outline-none focus:ring-2 focus:ring-[#0C3320]/20 focus:border-[#0C3320]"
                  />
                </div>

                <div>
                  <label htmlFor="history-date-to" className="block text-[11px] font-medium text-stone-600 mb-1">
                    To
                  </label>
                  <input
                    id="history-date-to"
                    type="date"
                    value={filters.dateTo}
                    onChange={(e) => setFilters((f) => ({ ...f, dateTo: e.target.value }))}
                    className="px-2.5 py-1.5 text-xs border border-[#DCC6A1] rounded-lg bg-[#FCF5E7] font-mono text-[#162019] focus:outline-none focus:ring-2 focus:ring-[#0C3320]/20 focus:border-[#0C3320]"
                  />
                </div>

                <div className="flex items-center gap-1.5 pt-4 sm:pt-0">
                  <button
                    type="button"
                    aria-pressed={filters.conflictsOnly}
                    onClick={() =>
                      setFilters((f) => ({ ...f, conflictsOnly: !f.conflictsOnly }))
                    }
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      filters.conflictsOnly
                        ? 'bg-red-50 border-red-300 text-red-900'
                        : 'bg-[#FCF5E7] border-[#DCC6A1] text-stone-700 hover:bg-[#F5E7CE]'
                    }`}
                  >
                    Conflicts only
                  </button>
                  <button
                    type="button"
                    aria-pressed={filters.echoesOnly}
                    onClick={() =>
                      setFilters((f) => ({ ...f, echoesOnly: !f.echoesOnly }))
                    }
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      filters.echoesOnly
                        ? 'bg-amber-50 border-amber-300 text-amber-900'
                        : 'bg-[#FCF5E7] border-[#DCC6A1] text-stone-700 hover:bg-[#F5E7CE]'
                    }`}
                  >
                    Echoes only
                  </button>

                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={() => setFilters(DEFAULT_HISTORY_FILTERS)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-stone-600 hover:text-[#162019] whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset
                    </button>
                  )}
                </div>
              </section>

              <div className={`grid grid-cols-1 gap-6 items-start ${selectedNode ? 'xl:grid-cols-12' : ''}`}>
                <div ref={listTableRef} className={selectedNode ? 'xl:col-span-7 min-w-0' : 'min-w-0'}>
                  <div
                    data-testid="project-history-table"
                    className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl overflow-hidden"
                  >
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[#E5D3B3] bg-[#FCF3E3] text-stone-600">
                            <th className="py-2.5 px-4">Date</th>
                            <th className="py-2.5 px-4">Lane / Kind</th>
                            <th className="py-2.5 px-4">Node &amp; Topic</th>
                            <th className="py-2.5 px-4">Status</th>
                            <th className="py-2.5 px-4 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EFE1C9]">
                          {filtered.nodes.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="py-8 px-4 text-center text-stone-500">
                                No nodes match the current filters.
                              </td>
                            </tr>
                          ) : (
                            filtered.nodes.map((node) => {
                              const selected = node.id === selectedNodeId;
                              return (
                                <tr
                                  key={node.id}
                                  data-batch-row
                                  className={`transition-colors ${
                                    selected ? 'bg-[#EAF4EE]/70' : 'hover:bg-[#FCF5E7]/80'
                                  }`}
                                >
                                  <td className="py-3 px-4 font-mono tabular-nums text-stone-500 whitespace-nowrap">
                                    {formatShortDate(node.date)}
                                  </td>
                                  <td className="py-3 px-4 font-mono whitespace-nowrap">
                                    {node.kind === 'memory' && (
                                      <span className="capitalize text-[#0C3320]">
                                        {node.unitType?.replace('_', ' ') || 'decision'}
                                      </span>
                                    )}
                                    {node.kind === 'conflict' && (
                                      <span className={node.status === 'resolved_conflict' ? 'text-[#15803D]' : 'text-[#B91C1C]'}>
                                        Conflict branch
                                      </span>
                                    )}
                                    {node.kind === 'locked_conflict' && (
                                      <span className="inline-flex items-center gap-1 text-amber-800">
                                        <Lock className="w-3 h-3" /> Locked
                                      </span>
                                    )}
                                    {node.kind === 'echo' && (
                                      <span className="text-amber-800">Echo branch</span>
                                    )}
                                  </td>
                                  <td className="py-3 px-4 max-w-md">
                                    <ListNodeTitle
                                      title={node.title}
                                      superseded={node.status === 'superseded'}
                                    />
                                    <p className="text-[11px] text-stone-500 truncate">
                                      {node.locked ? 'Restricted source' : node.topic}
                                      {node.kind === 'echo' && node.echoMatchedProjectName
                                        ? ` · from ${node.echoMatchedProjectName}`
                                        : ''}
                                    </p>
                                  </td>
                                  <td className="py-3 px-4 whitespace-nowrap font-mono">
                                    {node.status === 'active' && <span className="text-[#15803D]">Active</span>}
                                    {node.status === 'superseded' && <span className="text-stone-400">Superseded</span>}
                                    {node.status === 'open_conflict' && <span className="text-[#B91C1C]">Open</span>}
                                    {node.status === 'resolved_conflict' && (
                                      <span className="text-[#15803D]">Merged</span>
                                    )}
                                    {node.status === 'locked_conflict' && (
                                      <span className="text-amber-800">Request access</span>
                                    )}
                                    {node.status === 'echo' && node.echoId && (
                                      <div className="inline-flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() => handleEchoFeedback(node.echoId!, 'up')}
                                          aria-label={`Thumbs up ${node.title}`}
                                          className="inline-flex items-center gap-0.5 text-stone-600 hover:text-[#15803D] tabular-nums"
                                        >
                                          <ThumbsUp className="w-3 h-3" /> {node.echoThumbsUp ?? 0}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleEchoFeedback(node.echoId!, 'down')}
                                          aria-label={`Thumbs down ${node.title}`}
                                          className="inline-flex items-center gap-0.5 text-stone-600 hover:text-[#B91C1C] tabular-nums"
                                        >
                                          <ThumbsDown className="w-3 h-3" /> {node.echoThumbsDown ?? 0}
                                        </button>
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-3 px-4 text-right whitespace-nowrap">
                                    <button
                                      type="button"
                                      onClick={() => setSelectedNodeId(node.id)}
                                      className="text-[#0C3320] hover:text-[#082416] font-medium hover:underline"
                                    >
                                      Inspect
                                    </button>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                {selectedNode && (
                  <div className="xl:col-span-5 min-w-0">
                    <ProjectHistoryDrawer
                      node={selectedNode}
                      allNodes={history.nodes}
                      canResolve={history.canResolve}
                      onClose={() => setSelectedNodeId(null)}
                      onSelectNode={setSelectedNodeId}
                      onResolveConflict={handleResolveConflict}
                      onEchoFeedback={handleEchoFeedback}
                      votingEchoId={votingEchoId}
                    />
                  </div>
                )}
              </div>
            </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
