import React, { useEffect, useMemo, useState } from 'react';
import { RefreshCw, RotateCcw, Search, ZoomIn, ZoomOut } from 'lucide-react';
import type {
  KnowledgeGraphEdge,
  KnowledgeGraphNode,
  KnowledgeGraphNodeType,
  KnowledgeGraphResponse,
  Project,
  PublicUser,
} from '../shared/types';
import {
  computeKnowledgeGraphLayout,
  filterKnowledgeGraph,
  type PositionedGraphNode,
} from '../shared/knowledge_graph';
import { apiFetch } from '../lib/api';

interface KnowledgeGraphViewProps {
  user: PublicUser;
  projects: Project[];
}

const CANVAS_WIDTH = 920;
const CANVAS_HEIGHT = 560;

const NODE_STYLES: Record<
  KnowledgeGraphNodeType,
  { fill: string; stroke: string; label: string }
> = {
  project: { fill: '#1D4ED8', stroke: '#1E3A8A', label: 'Project' },
  decision: { fill: '#0F766E', stroke: '#115E59', label: 'Decision' },
  problem: { fill: '#DC2626', stroke: '#991B1B', label: 'Problem' },
  solution: { fill: '#16A34A', stroke: '#166534', label: 'Solution' },
  deadline: { fill: '#D97706', stroke: '#92400E', label: 'Deadline' },
  person: { fill: '#475569', stroke: '#1E293B', label: 'Person' },
  event: { fill: '#0369A1', stroke: '#0C4A6E', label: 'Event' },
  meeting: { fill: '#0369A1', stroke: '#0C4A6E', label: 'Meeting' },
  file: { fill: '#64748B', stroke: '#334155', label: 'File' },
  concept: { fill: '#6366F1', stroke: '#3730A3', label: 'Concept' },
};

const TYPE_FILTERS: Array<{ id: 'all' | KnowledgeGraphNodeType; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'project', label: 'Projects' },
  { id: 'decision', label: 'Decisions' },
  { id: 'problem', label: 'Problems' },
  { id: 'solution', label: 'Solutions' },
  { id: 'person', label: 'People' },
  { id: 'deadline', label: 'Deadlines' },
];

function truncateLabel(text: string, max = 26): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

export function KnowledgeGraphView({ user, projects }: KnowledgeGraphViewProps) {
  const [graph, setGraph] = useState<KnowledgeGraphResponse | null>(null);
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | KnowledgeGraphNodeType>('all');
  const [search, setSearch] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragOrigin, setDragOrigin] = useState<{ x: number; y: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    const query = projectFilter !== 'all' ? `?projectId=${encodeURIComponent(projectFilter)}` : '';
    apiFetch<KnowledgeGraphResponse>(`/api/graph${query}`)
      .then((res) => {
        if (cancelled) return;
        setGraph(res);
        setSelectedNodeId((prev) =>
          prev && res.nodes.some((n) => n.id === prev) ? prev : res.nodes[0]?.id ?? null,
        );
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to load Knowledge Graph.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user.id, projectFilter, reloadNonce]);

  const filtered = useMemo(() => {
    if (!graph) return { nodes: [] as KnowledgeGraphNode[], edges: [] as KnowledgeGraphEdge[] };
    return filterKnowledgeGraph(graph.nodes, graph.edges, {
      projectId: projectFilter,
      nodeType: typeFilter,
      search,
    });
  }, [graph, projectFilter, typeFilter, search]);

  const positionedNodes = useMemo(
    () => computeKnowledgeGraphLayout(filtered.nodes, filtered.edges, CANVAS_WIDTH, CANVAS_HEIGHT),
    [filtered.nodes, filtered.edges],
  );

  const nodeById = useMemo(
    () => new Map<string, PositionedGraphNode>(positionedNodes.map((n) => [n.id, n])),
    [positionedNodes],
  );

  const focusNodeId = hoveredNodeId || selectedNodeId;
  const connectedNodeIds = useMemo(() => {
    if (!focusNodeId) return new Set<string>();
    const set = new Set<string>([focusNodeId]);
    for (const edge of filtered.edges) {
      if (edge.source === focusNodeId) set.add(edge.target);
      if (edge.target === focusNodeId) set.add(edge.source);
    }
    return set;
  }, [focusNodeId, filtered.edges]);

  const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) ?? null : null;
  const selectedConnections = useMemo(() => {
    if (!selectedNode) return [];
    return filtered.edges
      .filter((e) => e.source === selectedNode.id || e.target === selectedNode.id)
      .map((edge) => {
        const isOutgoing = edge.source === selectedNode.id;
        const otherId = isOutgoing ? edge.target : edge.source;
        const other = nodeById.get(otherId);
        return {
          edge,
          direction: isOutgoing ? ('out' as const) : ('in' as const),
          other,
        };
      })
      .filter((item) => Boolean(item.other));
  }, [selectedNode, filtered.edges, nodeById]);

  const projectNameById = useMemo(() => {
    const map = new Map<string, string>([['org-public', 'Org Public']]);
    for (const p of projects) map.set(p.id, p.name);
    for (const p of graph?.projects || []) map.set(p.id, p.name);
    return map;
  }, [projects, graph]);

  const availableProjects = graph?.projects.length
    ? graph.projects
    : projects.map((p) => ({ id: p.id, name: p.name }));

  function handleResetView() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }

  function handleMouseDown(e: React.MouseEvent<SVGSVGElement>) {
    if ((e.target as Element).closest('[data-graph-node="true"]')) return;
    setDragOrigin({ x: e.clientX - pan.x, y: e.clientY - pan.y });
  }

  function handleMouseMove(e: React.MouseEvent<SVGSVGElement>) {
    if (!dragOrigin) return;
    setPan({
      x: e.clientX - dragOrigin.x,
      y: e.clientY - dragOrigin.y,
    });
  }

  function handleMouseUp() {
    setDragOrigin(null);
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Knowledge Graph</h1>
          <p className="text-sm text-slate-600 mt-1">
            Interactive entity and decision relationship graph sourced from Cognee and filtered by your access scope.
          </p>
        </div>
        {graph && (
          <div className="flex items-center gap-2 text-xs font-mono text-slate-500 tabular-nums whitespace-nowrap">
            <span>{graph.source === 'cognee_rest' ? 'Cognee REST' : 'Local ACL Graph'}</span>
            <span aria-hidden="true">·</span>
            <span>{filtered.nodes.length} nodes</span>
            <span aria-hidden="true">·</span>
            <span>{filtered.edges.length} edges</span>
          </div>
        )}
      </div>

      {/* Controls Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Filter graph entities by type"
          className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg"
        >
          {TYPE_FILTERS.map((opt) => {
            const active = typeFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTypeFilter(opt.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="graph-search-input" className="sr-only">
              Search graph nodes
            </label>
            <input
              id="graph-search-input"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search nodes..."
              className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 w-44 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          <label htmlFor="graph-project-filter" className="sr-only">
            Filter graph by project
          </label>
          <select
            id="graph-project-filter"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          >
            <option value="all">All Accessible Projects</option>
            {availableProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <div className="inline-flex items-center border border-slate-200 rounded-lg bg-white overflow-hidden">
            <button
              type="button"
              aria-label="Zoom out"
              onClick={() => setZoom((z) => Math.max(0.65, Number((z - 0.15).toFixed(2))))}
              className="p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Zoom in"
              onClick={() => setZoom((z) => Math.min(1.8, Number((z + 0.15).toFixed(2))))}
              className="p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900 border-l border-slate-200 transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Reset graph pan and zoom"
              onClick={handleResetView}
              className="p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900 border-l border-slate-200 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Refresh graph from Cognee"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900 border-l border-slate-200 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="bg-white border border-red-200 rounded-xl p-4 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Main Split: Interactive SVG Graph + Node Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-5 items-stretch">
        <section
          aria-label="Knowledge graph canvas"
          data-testid="knowledge-graph-canvas"
          className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col min-h-[540px]"
        >
          {loading ? (
            <div className="flex-1 flex items-center justify-center text-sm text-slate-500">
              Loading knowledge graph...
            </div>
          ) : positionedNodes.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
              <p className="font-display text-base font-semibold text-slate-900">
                No graph nodes match your current filter
              </p>
              <p className="text-sm text-slate-500">
                Clear the search or entity filter to view all authorized knowledge graph entities.
              </p>
              <button
                type="button"
                onClick={() => {
                  setTypeFilter('all');
                  setProjectFilter('all');
                  setSearch('');
                }}
                className="mt-2 px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <div className="relative flex-1 bg-[#FCFDFE]">
              <svg
                viewBox={`0 0 ${CANVAS_WIDTH} ${CANVAS_HEIGHT}`}
                className={`w-full h-[540px] select-none ${dragOrigin ? 'cursor-grabbing' : 'cursor-grab'}`}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseUp}
              >
                <defs>
                  <pattern id="kg-dot-grid" width="24" height="24" patternUnits="userSpaceOnUse">
                    <circle cx="1.5" cy="1.5" r="1" fill="#E2E8F0" />
                  </pattern>
                  <marker
                    id="kg-arrow"
                    viewBox="0 0 10 10"
                    refX="22"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#94A3B8" />
                  </marker>
                  <marker
                    id="kg-arrow-active"
                    viewBox="0 0 10 10"
                    refX="22"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#1D4ED8" />
                  </marker>
                </defs>

                <rect width={CANVAS_WIDTH} height={CANVAS_HEIGHT} fill="url(#kg-dot-grid)" />

                <g
                  transform={`translate(${pan.x + (CANVAS_WIDTH * (1 - zoom)) / 2}, ${
                    pan.y + (CANVAS_HEIGHT * (1 - zoom)) / 2
                  }) scale(${zoom})`}
                >
                  {/* Directed Edges */}
                  {filtered.edges.map((edge) => {
                    const src = nodeById.get(edge.source);
                    const tgt = nodeById.get(edge.target);
                    if (!src || !tgt) return null;

                    const isHighlighted =
                      !focusNodeId || edge.source === focusNodeId || edge.target === focusNodeId;
                    const isActive =
                      Boolean(focusNodeId) &&
                      (edge.source === focusNodeId || edge.target === focusNodeId);

                    const mx = (src.x + tgt.x) / 2;
                    const my = (src.y + tgt.y) / 2;
                    const dx = tgt.x - src.x;
                    const dy = tgt.y - src.y;
                    const len = Math.sqrt(dx * dx + dy * dy) || 1;
                    // Gentle perpendicular curve offset
                    const cx = mx - (dy / len) * 18;
                    const cy = my + (dx / len) * 18;

                    return (
                      <g key={edge.id} style={{ opacity: isHighlighted ? 1 : hoveredNodeId ? 0.16 : 0.45 }}>
                        <path
                          d={`M ${src.x} ${src.y} Q ${cx} ${cy} ${tgt.x} ${tgt.y}`}
                          fill="none"
                          stroke={isActive ? '#1D4ED8' : '#CBD5E1'}
                          strokeWidth={isActive ? 2 : 1.35}
                          markerEnd={isActive ? 'url(#kg-arrow-active)' : 'url(#kg-arrow)'}
                        />
                        {(isActive || !focusNodeId) && (
                          <text
                            x={cx}
                            y={cy - 5}
                            textAnchor="middle"
                            fontSize="9.5"
                            fontWeight={isActive ? 600 : 500}
                            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                            fill={isActive ? '#1E3A8A' : '#64748B'}
                            stroke="#FCFDFE"
                            strokeWidth="3.5"
                            paintOrder="stroke"
                            className="pointer-events-none"
                          >
                            {edge.label.replace(/_/g, ' ')}
                          </text>
                        )}
                      </g>
                    );
                  })}

                  {/* Interactive Nodes */}
                  {positionedNodes.map((node) => {
                    const style = NODE_STYLES[node.type] || NODE_STYLES.concept;
                    const isSelected = node.id === selectedNodeId;
                    const isConnected = !focusNodeId || connectedNodeIds.has(node.id);
                    const radius = node.type === 'project' ? 17 : 13;

                    return (
                      <g
                        key={node.id}
                        data-graph-node="true"
                        role="button"
                        tabIndex={0}
                        aria-label={`${node.label} (${style.label})`}
                        aria-pressed={isSelected}
                        transform={`translate(${node.x}, ${node.y})`}
                        onClick={() => setSelectedNodeId(node.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedNodeId(node.id);
                          }
                        }}
                        onMouseEnter={() => setHoveredNodeId(node.id)}
                        onMouseLeave={() => setHoveredNodeId(null)}
                        className="cursor-pointer focus:outline-none"
                        style={{ opacity: isConnected ? 1 : hoveredNodeId ? 0.3 : 0.78 }}
                      >
                        {isSelected && (
                          <circle
                            r={radius + 6}
                            fill="none"
                            stroke="#1D4ED8"
                            strokeWidth="2"
                            strokeDasharray="3 3"
                          />
                        )}
                        <circle
                          r={radius}
                          fill={style.fill}
                          stroke={isSelected ? '#0F172A' : '#FFFFFF'}
                          strokeWidth={isSelected ? 2.5 : 2}
                        />
                        <text
                          y={radius + 16}
                          textAnchor="middle"
                          fontSize="11.5"
                          fontWeight={isSelected || node.type === 'project' ? 600 : 500}
                          fill="#0F172A"
                          stroke="#FCFDFE"
                          strokeWidth="3.5"
                          paintOrder="stroke"
                          className="pointer-events-none"
                        >
                          {truncateLabel(node.label, 24)}
                        </text>
                        <text
                          y={radius + 29}
                          textAnchor="middle"
                          fontSize="9.5"
                          fill="#64748B"
                          stroke="#FCFDFE"
                          strokeWidth="3"
                          paintOrder="stroke"
                          className="pointer-events-none"
                        >
                          {style.label}
                        </text>
                      </g>
                    );
                  })}
                </g>
              </svg>
            </div>
          )}

          {/* Quiet Legend & Source Footer */}
          <div className="px-4 py-3 border-t border-slate-100 bg-white flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
            <div className="flex flex-wrap items-center gap-4">
              {(['project', 'decision', 'problem', 'solution', 'deadline', 'person'] as KnowledgeGraphNodeType[]).map(
                (t) => (
                  <span key={t} className="inline-flex items-center gap-1.5">
                    <span
                      className="w-2.5 h-2.5 rounded-full inline-block"
                      style={{ backgroundColor: NODE_STYLES[t].fill }}
                      aria-hidden="true"
                    />
                    <span>{NODE_STYLES[t].label}</span>
                  </span>
                ),
              )}
            </div>
            {graph && (
              <span className="whitespace-nowrap">
                {graph.source === 'cognee_rest'
                  ? 'Live Cognee REST graph'
                  : 'Local ACL graph (Cognee offline)'}
              </span>
            )}
          </div>
        </section>

        {/* Node Inspector Sidebar */}
        <aside
          aria-label="Selected entity details"
          className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col gap-5"
        >
          {selectedNode ? (
            <>
              <div className="space-y-1.5">
                <p className="text-xs text-slate-500">
                  <span>{(NODE_STYLES[selectedNode.type] || NODE_STYLES.concept).label}</span>
                  <span aria-hidden="true"> · </span>
                  <span>{projectNameById.get(selectedNode.projectId) || selectedNode.projectId}</span>
                </p>
                <h2 className="font-display text-base font-semibold text-slate-900 leading-snug">
                  {selectedNode.label}
                </h2>
                {selectedNode.description && (
                  <p className="text-xs text-slate-600 leading-relaxed pt-1">
                    {selectedNode.description}
                  </p>
                )}
              </div>

              <div className="pt-4 border-t border-slate-100 space-y-2.5 flex-1">
                <h3 className="text-xs font-semibold text-slate-700">
                  Connections ({selectedConnections.length})
                </h3>
                {selectedConnections.length === 0 ? (
                  <p className="text-xs text-slate-500">No visible relationships under current filters.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {selectedConnections.map(({ edge, direction, other }) => (
                      <li key={edge.id}>
                        <button
                          type="button"
                          onClick={() => other && setSelectedNodeId(other.id)}
                          className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-50 transition-colors border border-slate-100"
                        >
                          <p className="font-mono text-[10px] text-slate-500">
                            {direction === 'out' ? '→ ' : '← '}
                            {edge.label.replace(/_/g, ' ')}
                          </p>
                          <p className="text-xs font-medium text-slate-900 truncate mt-0.5">
                            {other?.label}
                          </p>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {selectedNode.sourceDocIds.length > 0 && (
                <div className="pt-4 border-t border-slate-100 text-xs text-slate-500 font-mono tabular-nums">
                  Linked sources: {selectedNode.sourceDocIds.join(', ')}
                </div>
              )}
            </>
          ) : (
            <div className="space-y-2 text-xs text-slate-500">
              <h2 className="font-display text-sm font-semibold text-slate-900">Entity Details</h2>
              <p>Select any node on the graph to inspect its description and connected relationships.</p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
