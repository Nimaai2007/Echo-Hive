import React, { useEffect, useMemo, useState } from 'react';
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
} from '../shared/types';
import {
  DEFAULT_HISTORY_FILTERS,
  filterHistoryGraph,
  type HistoryFilterState,
} from '../shared/history_filters';
import { apiFetch, formatShortDate } from '../lib/api';
import { ProjectHistoryDrawer } from './ProjectHistoryDrawer';
import { ProjectHistoryGraph } from './ProjectHistoryGraph';
import { ProjectHistoryHeadCard } from './ProjectHistoryHeadCard';

interface ProjectHistoryViewProps {
  user: PublicUser;
  projects: Project[];
}

export function ProjectHistoryView({ user, projects }: ProjectHistoryViewProps) {
  const [selectedProjectId, setSelectedProjectId] = useState<string>(projects[0]?.id || '');
  const [history, setHistory] = useState<ProjectHistoryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<'graph' | 'list'>('graph');
  const [filters, setFilters] = useState<HistoryFilterState>(DEFAULT_HISTORY_FILTERS);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  // Live Echo Probe ("Paste your current problem")
  const [problemText, setProblemText] = useState('');
  const [probing, setProbing] = useState(false);
  const [probeNotice, setProbeNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [votingEchoId, setVotingEchoId] = useState<string | null>(null);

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
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-600">
        No projects are assigned to your account. Contact an Admin to grant project access.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header + Project Switcher */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Project History</h1>
          <p className="text-sm text-slate-600 mt-1">
            Git-style decision lineage, conflict branches, historical Echoes, and cited Head status filtered by your role.
          </p>
        </div>

        {/* Accessible Project Switcher */}
        <div
          role="tablist"
          aria-label="Accessible projects"
          className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full"
        >
          {projects.map((proj) => {
            const active = proj.id === selectedProjectId;
            return (
              <button
                key={proj.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedProjectId(proj.id)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {proj.name}
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div role="alert" className="bg-red-50 border border-red-200 text-red-800 rounded-xl px-4 py-3 text-sm">
          {error}
        </div>
      )}

      {loading && !history && (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">
          Loading project history...
        </div>
      )}

      {history && (
        <>
          {/* 1. Head Card (Status & Warnings) */}
          <ProjectHistoryHeadCard
            head={history.head}
            onSelectUnitNode={(unitId) => {
              const target =
                history.nodes.find((n) => n.id === unitId) ||
                history.nodes.find((n) => n.conflictCompetingUnit?.id === unitId);
              if (target) setSelectedNodeId(target.id);
            }}
          />

          {/* 2. Live Echo Probe Box ("Paste your current problem") */}
          <section
            aria-labelledby="echo-probe-heading"
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Radar className="w-4 h-4 text-violet-700 shrink-0" />
                <h2 id="echo-probe-heading" className="font-display text-sm font-semibold text-slate-900">
                  Paste Your Current Problem — Live Echo Probe
                </h2>
              </div>
              <span className="text-xs text-slate-500">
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
                className="flex-1 min-w-0 px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="submit"
                disabled={probing}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {probing ? 'Probing Memory...' : 'Probe for Echoes'}
              </button>
            </form>

            {probeNotice && (
              <div
                role="status"
                className={`px-3.5 py-2 rounded-lg border text-xs ${
                  probeNotice.type === 'ok'
                    ? 'bg-violet-50 border-violet-200 text-violet-900'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                {probeNotice.text}
              </div>
            )}
          </section>

          {/* 3. Filter & View Controls Bar */}
          <section
            aria-label="History filters and view mode"
            className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-end justify-between gap-3"
          >
            <div className="flex flex-wrap items-end gap-3">
              {/* Topic filter */}
              <div>
                <label htmlFor="history-topic-filter" className="block text-[11px] font-medium text-slate-500 mb-1">
                  Topic
                </label>
                <select
                  id="history-topic-filter"
                  value={filters.topic}
                  onChange={(e) => setFilters((f) => ({ ...f, topic: e.target.value }))}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
                >
                  <option value="all">All topics</option>
                  {history.topics.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              {/* Node type filter */}
              <div>
                <label htmlFor="history-type-filter" className="block text-[11px] font-medium text-slate-500 mb-1">
                  Node Type
                </label>
                <select
                  id="history-type-filter"
                  value={filters.nodeType}
                  onChange={(e) =>
                    setFilters((f) => ({ ...f, nodeType: e.target.value as 'all' | MemoryUnitType }))
                  }
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
                >
                  <option value="all">All types</option>
                  <option value="decision">Decision</option>
                  <option value="problem">Problem</option>
                  <option value="solution">Solution</option>
                  <option value="deadline">Deadline</option>
                  <option value="project_update">Update</option>
                </select>
              </div>

              {/* Date range */}
              <div>
                <label htmlFor="history-date-from" className="block text-[11px] font-medium text-slate-500 mb-1">
                  From
                </label>
                <input
                  id="history-date-from"
                  type="date"
                  value={filters.dateFrom}
                  onChange={(e) => setFilters((f) => ({ ...f, dateFrom: e.target.value }))}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-mono text-slate-800"
                />
              </div>

              <div>
                <label htmlFor="history-date-to" className="block text-[11px] font-medium text-slate-500 mb-1">
                  To
                </label>
                <input
                  id="history-date-to"
                  type="date"
                  value={filters.dateTo}
                  onChange={(e) => setFilters((f) => ({ ...f, dateTo: e.target.value }))}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-mono text-slate-800"
                />
              </div>

              {/* Conflicts-only & Echoes-only interactive toggles */}
              <div className="flex items-center gap-1.5 pt-4 sm:pt-0">
                <button
                  type="button"
                  aria-pressed={filters.conflictsOnly}
                  onClick={() =>
                    setFilters((f) => ({ ...f, conflictsOnly: !f.conflictsOnly }))
                  }
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                    filters.conflictsOnly
                      ? 'bg-red-50 border-red-300 text-red-800'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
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
                      ? 'bg-violet-50 border-violet-300 text-violet-800'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Echoes only
                </button>

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={() => setFilters(DEFAULT_HISTORY_FILTERS)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset
                  </button>
                )}
              </div>
            </div>

            {/* Git Graph / List View segmented control */}
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
              <button
                type="button"
                aria-pressed={viewMode === 'graph'}
                onClick={() => setViewMode('graph')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  viewMode === 'graph'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <GitBranch className="w-3.5 h-3.5" />
                Git Graph
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'list'}
                onClick={() => setViewMode('list')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  viewMode === 'list'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                List View
              </button>
            </div>
          </section>

          {/* 4. Main Workspace: Git-Graph or List Table + Optional Node Drawer */}
          <div className={`grid grid-cols-1 gap-6 items-start ${selectedNode ? 'xl:grid-cols-12' : ''}`}>
            <div className={selectedNode ? 'xl:col-span-7 min-w-0' : 'min-w-0'}>
              {viewMode === 'graph' ? (
                <ProjectHistoryGraph
                  nodes={filtered.nodes}
                  edges={filtered.edges}
                  selectedNodeId={selectedNodeId}
                  onSelectNode={setSelectedNodeId}
                  onEchoFeedback={handleEchoFeedback}
                  votingEchoId={votingEchoId}
                />
              ) : (
                <div
                  data-testid="project-history-table"
                  className="bg-white border border-slate-200 rounded-xl overflow-hidden"
                >
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                          <th className="py-2.5 px-4">Date</th>
                          <th className="py-2.5 px-4">Lane / Kind</th>
                          <th className="py-2.5 px-4">Node & Topic</th>
                          <th className="py-2.5 px-4">Status</th>
                          <th className="py-2.5 px-4 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filtered.nodes.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-8 px-4 text-center text-slate-500">
                              No nodes match the current filters.
                            </td>
                          </tr>
                        ) : (
                          filtered.nodes.map((node) => {
                            const selected = node.id === selectedNodeId;
                            return (
                              <tr
                                key={node.id}
                                className={`transition-colors ${
                                  selected ? 'bg-blue-50/70' : 'hover:bg-slate-50/80'
                                }`}
                              >
                                <td className="py-3 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                                  {formatShortDate(node.date)}
                                </td>
                                <td className="py-3 px-4 font-mono whitespace-nowrap">
                                  {node.kind === 'memory' && (
                                    <span className="capitalize text-blue-700">
                                      {node.unitType?.replace('_', ' ') || 'decision'}
                                    </span>
                                  )}
                                  {node.kind === 'conflict' && (
                                    <span className={node.status === 'resolved_conflict' ? 'text-emerald-700' : 'text-red-700'}>
                                      Conflict branch
                                    </span>
                                  )}
                                  {node.kind === 'locked_conflict' && (
                                    <span className="inline-flex items-center gap-1 text-amber-700">
                                      <Lock className="w-3 h-3" /> Locked
                                    </span>
                                  )}
                                  {node.kind === 'echo' && (
                                    <span className="text-violet-700">Echo branch</span>
                                  )}
                                </td>
                                <td className="py-3 px-4 max-w-md">
                                  <p
                                    className={`font-medium truncate ${
                                      node.status === 'superseded'
                                        ? 'text-slate-400 line-through'
                                        : 'text-slate-900'
                                    }`}
                                  >
                                    {node.title}
                                  </p>
                                  <p className="text-[11px] text-slate-500 truncate">
                                    {node.locked ? 'Restricted source' : node.topic}
                                    {node.kind === 'echo' && node.echoMatchedProjectName
                                      ? ` · from ${node.echoMatchedProjectName}`
                                      : ''}
                                  </p>
                                </td>
                                <td className="py-3 px-4 whitespace-nowrap font-mono">
                                  {node.status === 'active' && <span className="text-emerald-700">Active</span>}
                                  {node.status === 'superseded' && <span className="text-slate-400">Superseded</span>}
                                  {node.status === 'open_conflict' && <span className="text-red-700">Open</span>}
                                  {node.status === 'resolved_conflict' && (
                                    <span className="text-emerald-700">Merged</span>
                                  )}
                                  {node.status === 'locked_conflict' && (
                                    <span className="text-amber-700">Request access</span>
                                  )}
                                  {node.status === 'echo' && node.echoId && (
                                    <div className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => handleEchoFeedback(node.echoId!, 'up')}
                                        aria-label={`Thumbs up ${node.title}`}
                                        className="inline-flex items-center gap-0.5 text-slate-600 hover:text-emerald-700 tabular-nums"
                                      >
                                        <ThumbsUp className="w-3 h-3" /> {node.echoThumbsUp ?? 0}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleEchoFeedback(node.echoId!, 'down')}
                                        aria-label={`Thumbs down ${node.title}`}
                                        className="inline-flex items-center gap-0.5 text-slate-600 hover:text-red-700 tabular-nums"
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
                                    className="text-blue-700 hover:text-blue-900 font-medium hover:underline"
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
              )}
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
        </>
      )}
    </div>
  );
}
