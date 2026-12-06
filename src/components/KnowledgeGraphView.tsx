import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Crosshair,
  FileText,
  Focus,
  FolderKanban,
  GitCommitHorizontal,
  Maximize2,
  Minimize2,
  Move,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Tag,
  Users,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from 'lucide-react';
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
import { apiFetch, formatShortDate } from '../lib/api';
import { EASE, Flip, gsap, useGSAP } from '@/src/motion/gsap';
import { getReducedMotion } from '@/src/motion/motionOK';
import { useSlidingIndicator } from '@/src/motion/hooks/useSlidingIndicator';

const TYPE_WAVE_ORDER: KnowledgeGraphNodeType[] = [
  'project',
  'decision',
  'problem',
  'solution',
  'deadline',
  'person',
  'event',
  'meeting',
  'file',
  'concept',
];

interface KnowledgeGraphViewProps {
  user: PublicUser;
  projects: Project[];
}

const NODE_STYLES: Record<
  KnowledgeGraphNodeType,
  { fill: string; stroke: string; badgeBg: string; badgeText: string; label: string }
> = {
  project: {
    fill: '#0C3320',
    stroke: '#082416',
    badgeBg: '#EAF4EE',
    badgeText: '#0C3320',
    label: 'Project',
  },
  decision: {
    fill: '#0F766E',
    stroke: '#115E59',
    badgeBg: '#CCFBF1',
    badgeText: '#115E59',
    label: 'Decision',
  },
  problem: {
    fill: '#B91C1C',
    stroke: '#7F1D1D',
    badgeBg: '#FEE2E2',
    badgeText: '#991B1B',
    label: 'Problem',
  },
  solution: {
    fill: '#15803D',
    stroke: '#14532D',
    badgeBg: '#DCFCE7',
    badgeText: '#166534',
    label: 'Solution',
  },
  deadline: {
    fill: '#B45309',
    stroke: '#78350F',
    badgeBg: '#FEF3C7',
    badgeText: '#92400E',
    label: 'Deadline',
  },
  person: {
    fill: '#44403C',
    stroke: '#1C1917',
    badgeBg: '#E7E5E4',
    badgeText: '#292524',
    label: 'Person',
  },
  event: {
    fill: '#0D9488',
    stroke: '#115E59',
    badgeBg: '#CCFBF1',
    badgeText: '#115E59',
    label: 'Event',
  },
  meeting: {
    fill: '#0284C7',
    stroke: '#075985',
    badgeBg: '#E0F2FE',
    badgeText: '#075985',
    label: 'Meeting',
  },
  file: {
    fill: '#57534E',
    stroke: '#292524',
    badgeBg: '#F5F5F4',
    badgeText: '#44403C',
    label: 'Document',
  },
  concept: {
    fill: '#1E6B4B',
    stroke: '#0C3320',
    badgeBg: '#D1FAE5',
    badgeText: '#065F46',
    label: 'Concept',
  },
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

const ACL_BADGE_CLASS: Record<'public' | 'member' | 'restricted', string> = {
  public: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  member: 'bg-amber-50 text-amber-800 border-amber-200',
  restricted: 'bg-red-50 text-red-800 border-red-200',
};

function getNodeIcon(type: KnowledgeGraphNodeType): LucideIcon {
  switch (type) {
    case 'project':
      return FolderKanban;
    case 'decision':
      return GitCommitHorizontal;
    case 'problem':
      return AlertTriangle;
    case 'solution':
      return CheckCircle2;
    case 'deadline':
      return CalendarClock;
    case 'person':
      return Users;
    case 'file':
    case 'meeting':
    case 'event':
      return FileText;
    default:
      return Tag;
  }
}

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');
}

function wrapNodeLabel(label: string, maxChars = 20, maxLines = 2): string[] {
  const words = label.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return ['Untitled'];

  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else if (!current) {
      if (lines.length === maxLines - 1) {
        lines.push(`${word.slice(0, maxChars - 1)}…`);
        return lines;
      }
      lines.push(word.slice(0, maxChars));
      current = word.slice(maxChars);
    } else {
      lines.push(current);
      if (lines.length >= maxLines) {
        const last = lines[maxLines - 1];
        lines[maxLines - 1] =
          last.length >= maxChars ? `${last.slice(0, maxChars - 1)}…` : `${last}…`;
        return lines;
      }
      current = word;
    }
  }
  if (current) {
    if (lines.length >= maxLines) {
      const last = lines[maxLines - 1];
      lines[maxLines - 1] =
        last.length >= maxChars ? `${last.slice(0, maxChars - 1)}…` : `${last}…`;
    } else {
      lines.push(current.length > maxChars ? `${current.slice(0, maxChars - 1)}…` : current);
    }
  }
  return lines.slice(0, maxLines);
}

function formatEdgeLabel(raw: string): string {
  return raw.toLowerCase().replace(/_/g, ' ');
}

interface ComputedEdgeVisual {
  edge: KnowledgeGraphEdge;
  sx: number;
  sy: number;
  cx: number;
  cy: number;
  tx: number;
  ty: number;
  lx: number;
  ly: number;
  labelText: string;
  labelPillW: number;
}

export function KnowledgeGraphView({ user, projects }: KnowledgeGraphViewProps) {
  const [graph, setGraph] = useState<KnowledgeGraphResponse | null>(null);
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | KnowledgeGraphNodeType>('all');
  const [search, setSearch] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [legendHoverType, setLegendHoverType] = useState<KnowledgeGraphNodeType | null>(null);
  const [isolateNeighbors, setIsolateNeighbors] = useState(false);
  const [showAllEdgeLabels, setShowAllEdgeLabels] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [customPositions, setCustomPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [panDragOrigin, setPanDragOrigin] = useState<{
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
  } | null>(null);
  const [nodeDragState, setNodeDragState] = useState<{
    id: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const typeGroupRef = useRef<HTMLDivElement | null>(null);
  const asideRef = useRef<HTMLElement | null>(null);
  const kgIntroDoneRef = useRef(false);
  const prevCoordsRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const fullScreenFlipRef = useRef<Flip.FlipState | null>(null);

  useSlidingIndicator(typeGroupRef, typeFilter, { mode: 'horizontal', duration: 0.35 });

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSelectedEdgeId(null);

    const query = projectFilter !== 'all' ? `?projectId=${encodeURIComponent(projectFilter)}` : '';
    apiFetch<KnowledgeGraphResponse>(`/api/graph${query}`)
      .then((res) => {
        if (cancelled) return;
        setGraph(res);
        setSelectedNodeId((prev) => {
          if (prev && res.nodes.some((n) => n.id === prev)) return prev;
          const hub = res.nodes.find((n) => n.type === 'project');
          return hub?.id ?? res.nodes[0]?.id ?? null;
        });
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

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen]);

  const baseFiltered = useMemo(() => {
    if (!graph) return { nodes: [] as KnowledgeGraphNode[], edges: [] as KnowledgeGraphEdge[] };
    return filterKnowledgeGraph(graph.nodes, graph.edges, {
      projectId: projectFilter,
      nodeType: typeFilter,
      search,
    });
  }, [graph, projectFilter, typeFilter, search]);

  const typeCounts = useMemo(() => {
    const counts = new Map<KnowledgeGraphNodeType, number>();
    for (const node of graph?.nodes || []) {
      if (projectFilter !== 'all' && node.projectId !== projectFilter && node.projectId !== 'org-public') {
        continue;
      }
      counts.set(node.type, (counts.get(node.type) ?? 0) + 1);
    }
    return counts;
  }, [graph, projectFilter]);

  const filtered = useMemo(() => {
    if (!isolateNeighbors || !selectedNodeId || !baseFiltered.nodes.some((n) => n.id === selectedNodeId)) {
      return baseFiltered;
    }
    const nbSet = new Set<string>([selectedNodeId]);
    for (const e of baseFiltered.edges) {
      if (e.source === selectedNodeId) nbSet.add(e.target);
      if (e.target === selectedNodeId) nbSet.add(e.source);
    }
    return {
      nodes: baseFiltered.nodes.filter((n) => nbSet.has(n.id)),
      edges: baseFiltered.edges.filter((e) => nbSet.has(e.source) && nbSet.has(e.target)),
    };
  }, [baseFiltered, isolateNeighbors, selectedNodeId]);

  const canvasWidth = useMemo(
    () => Math.max(1220, 1120 + Math.max(0, filtered.nodes.length - 10) * 30),
    [filtered.nodes.length],
  );
  const canvasHeight = useMemo(
    () => Math.max(740, 660 + Math.max(0, filtered.nodes.length - 10) * 20),
    [filtered.nodes.length],
  );

  const layoutNodes = useMemo(
    () => computeKnowledgeGraphLayout(filtered.nodes, filtered.edges, canvasWidth, canvasHeight),
    [filtered.nodes, filtered.edges, canvasWidth, canvasHeight],
  );

  const positionedNodes = useMemo(
    () =>
      layoutNodes.map((n) => {
        const custom = customPositions[n.id];
        return custom ? { ...n, x: custom.x, y: custom.y } : n;
      }),
    [layoutNodes, customPositions],
  );

  const nodeById = useMemo(
    () => new Map<string, PositionedGraphNode>(positionedNodes.map((n) => [n.id, n])),
    [positionedNodes],
  );

  const focusNodeId = hoveredNodeId || selectedNodeId;
  const activeEdgeId = hoveredEdgeId || selectedEdgeId;

  const connectedNodeIds = useMemo(() => {
    if (hoveredEdgeId || selectedEdgeId) {
      const targetEdge = filtered.edges.find((e) => e.id === (hoveredEdgeId || selectedEdgeId));
      if (targetEdge) return new Set<string>([targetEdge.source, targetEdge.target]);
    }
    if (!focusNodeId) return new Set<string>();
    const set = new Set<string>([focusNodeId]);
    for (const edge of filtered.edges) {
      if (edge.source === focusNodeId) set.add(edge.target);
      if (edge.target === focusNodeId) set.add(edge.source);
    }
    return set;
  }, [focusNodeId, hoveredEdgeId, selectedEdgeId, filtered.edges]);

  const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) ?? null : null;
  const hoveredNode = hoveredNodeId ? nodeById.get(hoveredNodeId) ?? null : null;
  const activeEdge = activeEdgeId ? filtered.edges.find((e) => e.id === activeEdgeId) ?? null : null;
  const activeEdgeEndpoints = useMemo(() => {
    if (!activeEdge) return null;
    const src = nodeById.get(activeEdge.source);
    const tgt = nodeById.get(activeEdge.target);
    if (!src || !tgt) return null;
    const matchedDoc =
      src.sourceDocs?.find((d) => d.id === activeEdge.sourceDocId) ||
      tgt.sourceDocs?.find((d) => d.id === activeEdge.sourceDocId) ||
      null;
    return { edge: activeEdge, src, tgt, doc: matchedDoc };
  }, [activeEdge, nodeById]);

  const { outgoingConnections, incomingConnections } = useMemo(() => {
    if (!selectedNode) {
      return {
        outgoingConnections: [] as Array<{ edge: KnowledgeGraphEdge; other: PositionedGraphNode }>,
        incomingConnections: [] as Array<{ edge: KnowledgeGraphEdge; other: PositionedGraphNode }>,
      };
    }
    const outgoing: Array<{ edge: KnowledgeGraphEdge; other: PositionedGraphNode }> = [];
    const incoming: Array<{ edge: KnowledgeGraphEdge; other: PositionedGraphNode }> = [];
    for (const edge of filtered.edges) {
      if (edge.source === selectedNode.id) {
        const other = nodeById.get(edge.target);
        if (other) outgoing.push({ edge, other });
      } else if (edge.target === selectedNode.id) {
        const other = nodeById.get(edge.source);
        if (other) incoming.push({ edge, other });
      }
    }
    return { outgoingConnections: outgoing, incomingConnections: incoming };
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

  function getSvgViewScale(): number {
    const svg = svgRef.current;
    if (!svg) return 1;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return 1;
    return Math.min(rect.width / canvasWidth, rect.height / canvasHeight) || 1;
  }

  // Non-passive mouse-wheel / trackpad zoom right on the graph canvas
  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.09 : 0.91;
      setZoom((z) => Math.max(0.45, Math.min(2.4, Number((z * factor).toFixed(2)))));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [loading, positionedNodes.length]);

  function handleResetView() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }

  function handleFitView() {
    if (positionedNodes.length === 0) {
      handleResetView();
      return;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of positionedNodes) {
      minX = Math.min(minX, n.x - 85);
      maxX = Math.max(maxX, n.x + 85);
      minY = Math.min(minY, n.y - 36);
      maxY = Math.max(maxY, n.y + 68);
    }
    const boxW = Math.max(240, maxX - minX);
    const boxH = Math.max(180, maxY - minY);
    const nextZoom = Math.max(
      0.55,
      Math.min(1.65, Number((Math.min(canvasWidth / boxW, canvasHeight / boxH) * 0.9).toFixed(2))),
    );
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    setZoom(nextZoom);
    setPan({
      x: (canvasWidth / 2 - midX) * nextZoom,
      y: (canvasHeight / 2 - midY) * nextZoom,
    });
  }

  function handleFocusNode(nodeId: string) {
    const target = nodeById.get(nodeId);
    if (!target) return;
    setSelectedNodeId(nodeId);
    setSelectedEdgeId(null);
    const targetZoom = Math.max(zoom, 1.15);
    setZoom(targetZoom);
    setPan({
      x: (canvasWidth / 2 - target.x) * targetZoom,
      y: (canvasHeight / 2 - target.y) * targetZoom,
    });
  }

  function handleCanvasMouseDown(e: React.MouseEvent<SVGSVGElement>) {
    if ((e.target as Element).closest('[data-graph-node="true"]')) return;
    if ((e.target as Element).closest('[data-graph-edge="true"]')) return;
    setPanDragOrigin({
      startX: e.clientX,
      startY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
    });
  }

  function handleNodeMouseDown(e: React.MouseEvent<SVGGElement>, node: PositionedGraphNode) {
    e.stopPropagation();
    const svg = svgRef.current;
    if (svg) {
      gsap.killTweensOf(svg.querySelectorAll('.kg-node-inner'));
    }
    setNodeDragState({
      id: node.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: node.x,
      origY: node.y,
      moved: false,
    });
  }

  function handleMouseMove(e: React.MouseEvent<SVGSVGElement>) {
    const viewScale = getSvgViewScale();
    if (nodeDragState) {
      const dxScreen = e.clientX - nodeDragState.startClientX;
      const dyScreen = e.clientY - nodeDragState.startClientY;
      const movedEnough = nodeDragState.moved || Math.hypot(dxScreen, dyScreen) > 4;
      if (movedEnough) {
        const scale = viewScale * zoom || 1;
        const nextX = Math.max(70, Math.min(canvasWidth - 70, nodeDragState.origX + dxScreen / scale));
        const nextY = Math.max(46, Math.min(canvasHeight - 68, nodeDragState.origY + dyScreen / scale));
        setCustomPositions((prev) => ({
          ...prev,
          [nodeDragState.id]: { x: Math.round(nextX * 10) / 10, y: Math.round(nextY * 10) / 10 },
        }));
        if (!nodeDragState.moved) {
          setNodeDragState({ ...nodeDragState, moved: true });
        }
      }
      return;
    }

    if (panDragOrigin) {
      setPan({
        x: panDragOrigin.origPanX + (e.clientX - panDragOrigin.startX) / viewScale,
        y: panDragOrigin.origPanY + (e.clientY - panDragOrigin.startY) / viewScale,
      });
    }
  }

  function handleMouseUp(e: React.MouseEvent<SVGSVGElement>) {
    if (nodeDragState && !nodeDragState.moved) {
      setSelectedNodeId(nodeDragState.id);
      setSelectedEdgeId(null);
    } else if (
      panDragOrigin &&
      Math.hypot(e.clientX - panDragOrigin.startX, e.clientY - panDragOrigin.startY) <= 4
    ) {
      setSelectedEdgeId(null);
    }
    setNodeDragState(null);
    setPanDragOrigin(null);
  }

  // Compute curved edge geometry + collision-avoided label positions
  const edgeVisuals = useMemo<ComputedEdgeVisual[]>(() => {
    const pairCounts = new Map<string, number>();
    for (const edge of filtered.edges) {
      const key = [edge.source, edge.target].sort().join('::');
      pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
    }
    const pairSeen = new Map<string, number>();
    const placedLabels: Array<{ x: number; y: number; w: number }> = [];
    const results: ComputedEdgeVisual[] = [];

    filtered.edges.forEach((edge, edgeIdx) => {
      const src = nodeById.get(edge.source);
      const tgt = nodeById.get(edge.target);
      if (!src || !tgt) return;

      const pairKey = [edge.source, edge.target].sort().join('::');
      const totalInPair = pairCounts.get(pairKey) ?? 1;
      const seenIdx = pairSeen.get(pairKey) ?? 0;
      pairSeen.set(pairKey, seenIdx + 1);

      const dx = tgt.x - src.x;
      const dy = tgt.y - src.y;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      const ux = dx / len;
      const uy = dy / len;

      const srcR = src.type === 'project' ? 24 : 18;
      const tgtR = tgt.type === 'project' ? 25 : 19;
      const sx = src.x + ux * srcR;
      const sy = src.y + uy * srcR;
      const tx = tgt.x - ux * (tgtR + 4);
      const ty = tgt.y - uy * (tgtR + 4);

      const mx = (sx + tx) / 2;
      const my = (sy + ty) / 2;
      const curveOffset =
        totalInPair > 1
          ? (seenIdx - (totalInPair - 1) / 2) * 44
          : (edgeIdx % 2 === 0 ? 1 : -1) * 24;
      const cx = mx - uy * curveOffset;
      const cy = my + ux * curveOffset;

      const labelText = formatEdgeLabel(edge.label);
      const labelPillW = labelText.length * 5.6 + 14;

      const isEdgeVisibleLabel =
        showAllEdgeLabels ||
        edge.id === activeEdgeId ||
        Boolean(focusNodeId && (edge.source === focusNodeId || edge.target === focusNodeId));

      // Search curve points away from endpoint captions and other edge pills
      const tCandidates = [0.5, 0.4, 0.6, 0.34, 0.66, 0.46, 0.54, 0.72, 0.28];
      let bestX = (1 - 0.5) * (1 - 0.5) * sx + 2 * (1 - 0.5) * 0.5 * cx + 0.5 * 0.5 * tx;
      let bestY = (1 - 0.5) * (1 - 0.5) * sy + 2 * (1 - 0.5) * 0.5 * cy + 0.5 * 0.5 * ty;
      let bestScore = Infinity;

      for (const t of tCandidates) {
        const omt = 1 - t;
        const px = omt * omt * sx + 2 * omt * t * cx + t * t * tx;
        const py = omt * omt * sy + 2 * omt * t * cy + t * t * ty;

        let penalty = Math.abs(t - 0.5) * 20;
        for (const n of positionedNodes) {
          // Node circle + caption box sits slightly below center (y - 22 .. y + 60)
          const halfW = labelPillW / 2 + 66;
          const topY = n.y - 26;
          const botY = n.y + 64;
          if (px > n.x - halfW && px < n.x + halfW && py > topY && py < botY) {
            const centerDx = Math.abs(px - n.x) / halfW;
            const centerDy = Math.abs(py - (n.y + 18)) / 46;
            penalty += (2 - Math.min(1.9, centerDx + centerDy)) * 450;
          }
        }
        if (isEdgeVisibleLabel) {
          for (const prev of placedLabels) {
            const minX = (labelPillW + prev.w) / 2 + 8;
            const minY = 22;
            if (Math.abs(px - prev.x) < minX && Math.abs(py - prev.y) < minY) {
              penalty += 600;
            }
          }
        }
        if (penalty < bestScore) {
          bestScore = penalty;
          bestX = px;
          bestY = py;
        }
      }

      if (isEdgeVisibleLabel) {
        placedLabels.push({ x: bestX, y: bestY, w: labelPillW });
      }

      results.push({
        edge,
        sx,
        sy,
        cx,
        cy,
        tx,
        ty,
        lx: bestX,
        ly: bestY,
        labelText,
        labelPillW,
      });
    });

    return results;
  }, [filtered.edges, nodeById, positionedNodes, showAllEdgeLabels, activeEdgeId, focusNodeId]);

  const hasCustomPositions = Object.keys(customPositions).length > 0;

  // H1 & H2: Wave intro on first render + Manual FLIP on filter/isolate transitions
  useGSAP(
    () => {
      const svg = svgRef.current;
      if (loading || !svg || positionedNodes.length === 0) {
        if (loading) kgIntroDoneRef.current = false;
        return;
      }

      const nextCoords = new Map(positionedNodes.map((n) => [n.id, { x: n.x, y: n.y }]));

      if (getReducedMotion()) {
        kgIntroDoneRef.current = true;
        prevCoordsRef.current = nextCoords;
        return;
      }

      // Skip manual FLIP while actively dragging a node
      if (nodeDragState) {
        prevCoordsRef.current = nextCoords;
        return;
      }

      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        const nodeInners = Array.from(svg.querySelectorAll<SVGGElement>('.kg-node-inner'));
        const edgeInners = Array.from(svg.querySelectorAll<SVGGElement>('.kg-edge-inner'));

        if (!kgIntroDoneRef.current) {
          kgIntroDoneRef.current = true;
          prevCoordsRef.current = nextCoords;

          const byType = new Map<string, SVGGElement[]>();
          for (const el of nodeInners) {
            const t = el.dataset.nodeType || 'concept';
            const arr = byType.get(t) || [];
            arr.push(el);
            byType.set(t, arr);
          }

          let delayCursor = 0;
          TYPE_WAVE_ORDER.forEach((typeName) => {
            const wave = byType.get(typeName);
            if (!wave || wave.length === 0) return;
            gsap.from(wave, {
              scale: 0,
              duration: 0.36,
              stagger: 0.02,
              delay: delayCursor,
              ease: EASE.pop,
              clearProps: 'transform',
            });
            delayCursor += Math.min(0.14, wave.length * 0.02 + 0.03);
          });

          if (edgeInners.length > 150) {
            gsap.from(svg, { opacity: 0, duration: 0.4, ease: EASE.out, clearProps: 'opacity' });
          } else if (edgeInners.length > 0) {
            gsap.from(edgeInners, {
              opacity: 0,
              duration: 0.32,
              delay: 0.18,
              stagger: Math.min(0.025, 0.6 / Math.max(1, edgeInners.length)),
              ease: EASE.out,
              clearProps: 'opacity',
            });
          }
          return;
        }

        // H2: Manual FLIP when filters / isolate change node positions
        let anyMoved = false;
        for (const el of nodeInners) {
          const id = el.dataset.nodeId;
          if (!id) continue;
          const prev = prevCoordsRef.current.get(id);
          const cur = nextCoords.get(id);
          if (!cur) continue;
          if (!prev) {
            anyMoved = true;
            gsap.from(el, {
              scale: 0,
              opacity: 0,
              duration: 0.35,
              ease: EASE.pop,
              clearProps: 'transform,opacity',
            });
          } else {
            const dx = prev.x - cur.x;
            const dy = prev.y - cur.y;
            if (Math.hypot(dx, dy) > 0.5) {
              anyMoved = true;
              gsap.fromTo(
                el,
                { x: dx, y: dy },
                {
                  x: 0,
                  y: 0,
                  duration: 0.55,
                  ease: EASE.inOut,
                  clearProps: 'transform',
                },
              );
            }
          }
        }

        if (anyMoved && edgeInners.length > 0 && edgeInners.length <= 150) {
          gsap
            .timeline()
            .to(edgeInners, { opacity: 0, duration: 0.12, ease: 'none' })
            .to(edgeInners, { opacity: 1, duration: 0.3, ease: EASE.out, clearProps: 'opacity' });
        }

        prevCoordsRef.current = nextCoords;
      });

      return () => mm.revert();
    },
    { scope: svgRef, dependencies: [loading, positionedNodes] },
  );

  // H3: Side inspector slide-in & connection list stagger
  useGSAP(
    () => {
      if (!selectedNodeId || getReducedMotion()) return;
      const aside = asideRef.current;
      if (!aside) return;
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.from(aside, {
          x: 16,
          opacity: 0,
          duration: 0.32,
          ease: EASE.out,
          clearProps: 'opacity,transform',
        });
        const items = aside.querySelectorAll<HTMLElement>('[data-kg-conn]');
        if (items.length > 0) {
          gsap.from(items, {
            opacity: 0,
            x: 8,
            duration: 0.25,
            stagger: 0.03,
            delay: 0.06,
            ease: EASE.out,
            clearProps: 'opacity,transform',
          });
        }
      });
      return () => mm.revert();
    },
    { scope: asideRef, dependencies: [selectedNodeId] },
  );

  // H3: Fullscreen Flip transition
  useGSAP(
    () => {
      const state = fullScreenFlipRef.current;
      fullScreenFlipRef.current = null;
      if (!state || getReducedMotion()) return;
      Flip.from(state, { duration: 0.5, ease: 'power2.inOut', clearProps: 'all' });
    },
    { dependencies: [isFullscreen] },
  );

  function handleToggleFullscreen() {
    if (!getReducedMotion() && rootRef.current) {
      fullScreenFlipRef.current = Flip.getState(rootRef.current);
    }
    setIsFullscreen((v) => !v);
  }

  return (
    <div
      ref={rootRef}
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 bg-[#FCF5E7] p-4 sm:p-6 overflow-y-auto flex flex-col gap-4'
          : 'space-y-5'
      }
    >
      {/* Header */}
      <div data-anim className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#162019]">Knowledge Graph</h1>
          <p className="text-sm text-stone-600 mt-1">
            Drag nodes to organize clusters, click edges or nodes to trace links, double-click a node to isolate its neighborhood.
          </p>
        </div>
        {graph && (
          <div className="flex items-center gap-2 text-xs font-mono text-stone-500 tabular-nums whitespace-nowrap">
            <span>{graph.source === 'cognee_rest' ? 'Cognee REST' : 'Local ACL Graph'}</span>
            <span aria-hidden="true">·</span>
            <span>{filtered.nodes.length} nodes</span>
            <span aria-hidden="true">·</span>
            <span>{filtered.edges.length} links</span>
          </div>
        )}
      </div>

      {/* Controls Toolbar */}
      <div data-anim className="flex flex-wrap items-center justify-between gap-3">
        <div
          ref={typeGroupRef}
          role="group"
          aria-label="Filter graph entities by type"
          className="relative inline-flex flex-wrap items-center gap-1 p-1 bg-[#F5E7CE] border border-[#E5D3B3] rounded-lg"
        >
          <span
            data-nav-indicator
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 rounded-md bg-[#FFFDF8] shadow-xs z-0"
          />
          {TYPE_FILTERS.map((opt) => {
            const active = typeFilter === opt.id;
            const count = opt.id === 'all' ? baseFiltered.nodes.length : typeCounts.get(opt.id) ?? 0;
            return (
              <button
                key={opt.id}
                type="button"
                data-slide-active={active ? 'true' : undefined}
                onClick={() => setTypeFilter(opt.id)}
                className={`relative z-10 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                  active
                    ? 'text-[#09291B]'
                    : 'text-stone-600 hover:text-[#162019]'
                }`}
              >
                <span>{opt.label}</span>
                {opt.id !== 'all' && count > 0 && (
                  <span className="text-[10px] font-mono text-stone-400">{count}</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="graph-search-input" className="sr-only">
              Search graph nodes
            </label>
            <input
              id="graph-search-input"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search nodes..."
              className="pl-8 pr-3 py-1.5 text-xs border border-[#DCC6A1] rounded-lg bg-[#FCF5E7] text-[#162019] placeholder:text-stone-400 w-40 focus:outline-none focus:ring-2 focus:ring-[#0C3320]/20 focus:border-[#0C3320]"
            />
          </div>

          <label htmlFor="graph-project-filter" className="sr-only">
            Filter graph by project
          </label>
          <select
            id="graph-project-filter"
            value={projectFilter}
            onChange={(e) => {
              setProjectFilter(e.target.value);
              setCustomPositions({});
              setIsolateNeighbors(false);
            }}
            className="px-3 py-1.5 text-xs border border-[#DCC6A1] rounded-lg bg-[#FCF5E7] text-[#162019] focus:outline-none focus:ring-2 focus:ring-[#0C3320]/20 focus:border-[#0C3320]"
          >
            <option value="all">All Accessible Projects</option>
            {availableProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            aria-pressed={isolateNeighbors}
            disabled={!selectedNode}
            onClick={() => setIsolateNeighbors((v) => !v)}
            className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap inline-flex items-center gap-1.5 disabled:opacity-45 ${
              isolateNeighbors
                ? 'bg-[#0C3320] border-[#0C3320] text-[#FFFDF8]'
                : 'bg-[#FCF5E7] border-[#DCC6A1] text-stone-700 hover:bg-[#F5E7CE]'
            }`}
          >
            <Focus className="w-3.5 h-3.5" />
            <span>{isolateNeighbors ? 'Exit Focus' : 'Neighborhood'}</span>
          </button>

          <button
            type="button"
            aria-pressed={showAllEdgeLabels}
            onClick={() => setShowAllEdgeLabels((v) => !v)}
            className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
              showAllEdgeLabels
                ? 'bg-[#EAF4EE] border-[#9FC4AD] text-[#0C3320]'
                : 'bg-[#FCF5E7] border-[#DCC6A1] text-stone-700 hover:bg-[#F5E7CE]'
            }`}
          >
            {showAllEdgeLabels ? 'All Link Labels' : 'Focus Labels'}
          </button>

          {hasCustomPositions && (
            <button
              type="button"
              onClick={() => setCustomPositions({})}
              className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[#DCC6A1] bg-[#FFFDF8] text-[#0C3320] hover:bg-[#F5E7CE] transition-colors inline-flex items-center gap-1"
            >
              <Move className="w-3.5 h-3.5" />
              <span>Reset Nodes</span>
            </button>
          )}

          <div className="inline-flex items-center border border-[#DCC6A1] rounded-lg bg-[#FCF5E7] overflow-hidden">
            <button
              type="button"
              aria-label="Zoom out"
              onClick={() => setZoom((z) => Math.max(0.45, Number((z - 0.15).toFixed(2))))}
              className="p-1.5 text-[#0C3320] hover:bg-[#F5E7CE] transition-colors"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 text-[11px] font-mono tabular-nums text-[#162019] border-l border-[#DCC6A1]">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              aria-label="Zoom in"
              onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.15).toFixed(2))))}
              className="p-1.5 text-[#0C3320] hover:bg-[#F5E7CE] border-l border-[#DCC6A1] transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Fit graph to view"
              title="Fit graph to canvas"
              onClick={handleFitView}
              className="p-1.5 text-[#0C3320] hover:bg-[#F5E7CE] border-l border-[#DCC6A1] transition-colors"
            >
              <Crosshair className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Reset graph pan and zoom"
              title="Reset zoom and pan"
              onClick={handleResetView}
              className="p-1.5 text-[#0C3320] hover:bg-[#F5E7CE] border-l border-[#DCC6A1] transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Refresh graph"
              title="Reload graph"
              onClick={() => {
                setCustomPositions({});
                setReloadNonce((n) => n + 1);
              }}
              className="p-1.5 text-[#0C3320] hover:bg-[#F5E7CE] border-l border-[#DCC6A1] transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}
              title={isFullscreen ? 'Exit full screen (Esc)' : 'Expand to full screen'}
              onClick={handleToggleFullscreen}
              className="p-1.5 text-[#0C3320] hover:bg-[#F5E7CE] border-l border-[#DCC6A1] transition-colors"
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="bg-[#FEF2F2] border border-red-200 rounded-xl p-4 text-sm text-red-900">
          {error}
        </div>
      )}

      {/* Main Split: Interactive SVG Graph + Rich Entity Details Inspector */}
      <div
        className={`grid grid-cols-1 xl:grid-cols-[1fr_360px] gap-5 items-stretch ${
          isFullscreen ? 'flex-1 min-h-0' : ''
        }`}
      >
        <section
          aria-label="Knowledge graph canvas"
          data-testid="knowledge-graph-canvas"
          className={`bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl overflow-hidden flex flex-col ${
            isFullscreen ? 'min-h-[calc(100vh-190px)]' : 'min-h-[640px]'
          }`}
        >
          {loading ? (
            <div className="flex-1 flex items-center justify-center text-sm text-stone-500 bg-[#FCF5E7]">
              Loading knowledge graph...
            </div>
          ) : positionedNodes.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2 bg-[#FCF5E7]">
              <p className="font-display text-base font-semibold text-[#162019]">
                No graph nodes match your current filter
              </p>
              <p className="text-sm text-stone-600">
                Clear the search or entity filter to view all authorized knowledge graph entities.
              </p>
              <button
                type="button"
                onClick={() => {
                  setTypeFilter('all');
                  setProjectFilter('all');
                  setSearch('');
                  setIsolateNeighbors(false);
                }}
                className="mt-2 px-4 py-2 text-xs font-medium text-[#0C3320] bg-[#FFFDF8] border border-[#DCC6A1] hover:bg-[#F5E7CE] rounded-lg transition-colors"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <div ref={canvasWrapRef} className="relative flex-1 bg-[#FCF5E7] overflow-hidden">
              {/* Interactive Edge Relationship Banner */}
              {activeEdgeEndpoints && !hoveredNode && (
                <div className="absolute top-3 left-3 z-20 max-w-md rounded-xl border border-[#DCC6A1] bg-[#FFFDF8]/95 backdrop-blur-xs px-3.5 py-2.5 shadow-md text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-wide text-[#0C3320] bg-[#EAF4EE] px-2 py-0.5 rounded-full">
                      {formatEdgeLabel(activeEdgeEndpoints.edge.label)}
                    </span>
                    {selectedEdgeId && (
                      <button
                        type="button"
                        onClick={() => setSelectedEdgeId(null)}
                        aria-label="Clear selected link"
                        className="text-stone-400 hover:text-stone-700"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <p className="font-medium text-[#162019]">
                    {activeEdgeEndpoints.src.label}{' '}
                    <span className="text-stone-400 mx-1">→</span>{' '}
                    {activeEdgeEndpoints.tgt.label}
                  </p>
                  {activeEdgeEndpoints.doc && (
                    <p className="text-[11px] text-stone-500 truncate">
                      Source: {activeEdgeEndpoints.doc.title} ({activeEdgeEndpoints.doc.source})
                    </p>
                  )}
                </div>
              )}

              {/* Quick Hover Node Summary Banner */}
              {hoveredNode && (
                <div className="pointer-events-none absolute top-3 left-3 z-20 max-w-xs rounded-xl border border-[#DCC6A1] bg-[#FFFDF8]/95 backdrop-blur-xs px-3.5 py-2.5 shadow-md text-xs space-y-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="px-1.5 py-0.5 rounded-full text-[10px] font-medium"
                      style={{
                        backgroundColor: (NODE_STYLES[hoveredNode.type] || NODE_STYLES.concept).badgeBg,
                        color: (NODE_STYLES[hoveredNode.type] || NODE_STYLES.concept).badgeText,
                      }}
                    >
                      {(NODE_STYLES[hoveredNode.type] || NODE_STYLES.concept).label}
                    </span>
                    <span className="font-mono text-[10px] text-stone-500 truncate">
                      {projectNameById.get(hoveredNode.projectId) || hoveredNode.projectId}
                    </span>
                    <span className="ml-auto font-mono text-[10px] text-stone-500 tabular-nums">
                      {hoveredNode.degree} link{hoveredNode.degree === 1 ? '' : 's'}
                    </span>
                  </div>
                  <p className="font-semibold text-[#162019] leading-snug">{hoveredNode.label}</p>
                  {hoveredNode.description && (
                    <p className="text-[11px] text-stone-600 line-clamp-2 leading-relaxed">
                      {hoveredNode.description}
                    </p>
                  )}
                  <p className="text-[10px] text-stone-400 pt-0.5">
                    Drag to reposition · Double-click to isolate links
                  </p>
                </div>
              )}

              {isolateNeighbors && selectedNode && (
                <div className="absolute top-3 right-3 z-20 flex items-center gap-2 rounded-full border border-[#9FC4AD] bg-[#EAF4EE] px-3 py-1 text-[11px] font-medium text-[#0C3320] shadow-xs">
                  <span>Focused: {selectedNode.label}</span>
                  <button
                    type="button"
                    onClick={() => setIsolateNeighbors(false)}
                    className="hover:text-[#162019]"
                    aria-label="Show full graph"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}

              <svg
                ref={svgRef}
                viewBox={`0 0 ${canvasWidth} ${canvasHeight}`}
                className={`w-full select-none ${
                  isFullscreen ? 'h-[calc(100vh-250px)]' : 'h-[640px]'
                } ${nodeDragState?.moved || panDragOrigin ? 'cursor-grabbing' : 'cursor-grab'}`}
                onMouseDown={handleCanvasMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseUp}
              >
                <defs>
                  <pattern id="kg-dot-grid" width="26" height="26" patternUnits="userSpaceOnUse">
                    <circle cx="1.5" cy="1.5" r="1" fill="#DFCCA9" />
                  </pattern>
                  <marker
                    id="kg-arrow"
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#B59E76" />
                  </marker>
                  <marker
                    id="kg-arrow-out"
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#0C3320" />
                  </marker>
                  <marker
                    id="kg-arrow-in"
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#B45309" />
                  </marker>
                </defs>

                <rect width={canvasWidth} height={canvasHeight} fill="url(#kg-dot-grid)" />

                <g
                  transform={`translate(${pan.x + (canvasWidth * (1 - zoom)) / 2}, ${
                    pan.y + (canvasHeight * (1 - zoom)) / 2
                  }) scale(${zoom})`}
                >
                  {/* Layer 1: Clickable Curved Edge Strokes */}
                  <g>
                    {edgeVisuals.map(({ edge, sx, sy, cx, cy, tx, ty }) => {
                      const isDirectSelectedEdge = edge.id === activeEdgeId;
                      const isOutgoing = Boolean(focusNodeId && edge.source === focusNodeId);
                      const isIncoming = Boolean(focusNodeId && edge.target === focusNodeId);
                      const isActive = isDirectSelectedEdge || isOutgoing || isIncoming;

                      const strokeColor = isDirectSelectedEdge || isOutgoing
                        ? '#0C3320'
                        : isIncoming
                          ? '#B45309'
                          : '#C7B28B';
                      const markerId = isDirectSelectedEdge || isOutgoing
                        ? 'url(#kg-arrow-out)'
                        : isIncoming
                          ? 'url(#kg-arrow-in)'
                          : 'url(#kg-arrow)';

                      const opacity = activeEdgeId
                        ? isDirectSelectedEdge
                          ? 1
                          : 0.14
                        : isActive
                          ? 1
                          : hoveredNodeId || legendHoverType
                            ? 0.14
                            : selectedNodeId
                              ? 0.34
                              : 0.72;

                      return (
                        <g
                          key={edge.id}
                          data-graph-edge="true"
                          className="cursor-pointer"
                          style={{ opacity, transition: 'opacity 140ms ease' }}
                          onMouseEnter={() => setHoveredEdgeId(edge.id)}
                          onMouseLeave={() => setHoveredEdgeId((cur) => (cur === edge.id ? null : cur))}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedEdgeId((cur) => (cur === edge.id ? null : edge.id));
                          }}
                        >
                          <g className="kg-edge-inner">
                            <path
                              d={`M ${sx} ${sy} Q ${cx} ${cy} ${tx} ${ty}`}
                              fill="none"
                              stroke="transparent"
                              strokeWidth={14}
                            />
                            <path
                              d={`M ${sx} ${sy} Q ${cx} ${cy} ${tx} ${ty}`}
                              fill="none"
                              stroke={strokeColor}
                              strokeWidth={isDirectSelectedEdge ? 2.8 : isActive ? 2.2 : 1.4}
                              markerEnd={markerId}
                            />
                          </g>
                        </g>
                      );
                    })}
                  </g>

                  {/* Layer 2: Draggable & Interactive Nodes */}
                  <g>
                    {positionedNodes.map((node) => {
                      const style = NODE_STYLES[node.type] || NODE_STYLES.concept;
                      const Icon = getNodeIcon(node.type);
                      const isSelected = node.id === selectedNodeId;
                      const isHovered = node.id === hoveredNodeId;
                      const isLegendMatch = !legendHoverType || node.type === legendHoverType;
                      const isConnected =
                        (!focusNodeId && !activeEdgeId) || connectedNodeIds.has(node.id);
                      const radius = node.type === 'project' ? 23 : 17;
                      const labelLines = wrapNodeLabel(node.label, node.type === 'project' ? 22 : 20, 2);

                      const nodeOpacity = !isLegendMatch
                        ? 0.18
                        : isConnected
                          ? 1
                          : hoveredNodeId || activeEdgeId
                            ? 0.2
                            : 0.56;

                      return (
                        <g
                          key={node.id}
                          data-graph-node="true"
                          role="button"
                          tabIndex={0}
                          aria-label={`${node.label} (${style.label})`}
                          aria-pressed={isSelected}
                          transform={`translate(${node.x}, ${node.y})`}
                          onMouseDown={(e) => handleNodeMouseDown(e, node)}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setSelectedNodeId(node.id);
                            setIsolateNeighbors((prev) =>
                              selectedNodeId === node.id ? !prev : true,
                            );
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSelectedNodeId(node.id);
                            }
                          }}
                          onMouseEnter={() => setHoveredNodeId(node.id)}
                          onMouseLeave={() => setHoveredNodeId((cur) => (cur === node.id ? null : cur))}
                          className="cursor-grab active:cursor-grabbing focus:outline-none"
                          style={{ opacity: nodeOpacity, transition: 'opacity 140ms ease' }}
                        >
                          <g
                            className="kg-node-inner"
                            data-node-id={node.id}
                            data-node-type={node.type}
                            style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                          >
                            {(isSelected || isHovered) && (
                              <circle
                                r={radius + 6}
                                fill="none"
                                stroke={style.fill}
                                strokeWidth={isSelected ? 2.4 : 1.8}
                                strokeDasharray={isSelected ? '3 3' : undefined}
                                opacity={isSelected ? 0.85 : 0.45}
                              />
                            )}
                            <circle
                              r={radius}
                              fill={style.fill}
                              stroke={isSelected ? '#162019' : '#FFFDF8'}
                              strokeWidth={isSelected ? 2.5 : 2.25}
                            />

                            {node.type === 'person' ? (
                              <text
                                x={0}
                                y={0.5}
                                textAnchor="middle"
                                dominantBaseline="central"
                                fontSize="10.5"
                                fontWeight={700}
                                fontFamily="Bricolage Grotesque, DM Sans, sans-serif"
                                fill="#FFFDF8"
                                className="pointer-events-none"
                              >
                                {getInitials(node.label)}
                              </text>
                            ) : (
                              <Icon
                                x={node.type === 'project' ? -9 : -7.5}
                                y={node.type === 'project' ? -9 : -7.5}
                                width={node.type === 'project' ? 18 : 15}
                                height={node.type === 'project' ? 18 : 15}
                                color="#FFFDF8"
                              />
                            )}

                            {labelLines.map((line, idx) => (
                              <text
                                key={idx}
                                y={radius + 16 + idx * 13}
                                textAnchor="middle"
                                fontSize={node.type === 'project' ? '12' : '11'}
                                fontWeight={isSelected || isHovered || node.type === 'project' ? 600 : 500}
                                fill="#162019"
                                stroke="#FCF5E7"
                                strokeWidth="4.5"
                                paintOrder="stroke"
                                className="pointer-events-none"
                              >
                                {line}
                              </text>
                            ))}
                            <text
                              y={radius + 16 + labelLines.length * 13}
                              textAnchor="middle"
                              fontSize="9.5"
                              fontFamily="JetBrains Mono, ui-monospace, monospace"
                              fill="#57534E"
                              stroke="#FCF5E7"
                              strokeWidth="3.5"
                              paintOrder="stroke"
                              className="pointer-events-none"
                            >
                              {style.label}
                            </text>
                          </g>
                        </g>
                      );
                    })}
                  </g>

                  {/* Layer 3: Edge Label Pills on Top so Active Links Never Occlude Under Nodes */}
                  <g className="pointer-events-none">
                    {edgeVisuals.map(({ edge, lx, ly, labelText, labelPillW }) => {
                      const isDirectSelectedEdge = edge.id === activeEdgeId;
                      const isOutgoing = Boolean(focusNodeId && edge.source === focusNodeId);
                      const isIncoming = Boolean(focusNodeId && edge.target === focusNodeId);
                      const isActive = isDirectSelectedEdge || isOutgoing || isIncoming;

                      const showLabel =
                        isDirectSelectedEdge ||
                        isOutgoing ||
                        isIncoming ||
                        (showAllEdgeLabels && !hoveredNodeId && !activeEdgeId);
                      if (!showLabel) return null;

                      const strokeColor = isDirectSelectedEdge || isOutgoing
                        ? '#0C3320'
                        : isIncoming
                          ? '#B45309'
                          : '#C7B28B';

                      return (
                        <g
                          key={`lbl-${edge.id}`}
                          transform={`translate(${lx}, ${ly})`}
                          style={{ opacity: activeEdgeId && !isDirectSelectedEdge ? 0.2 : 1 }}
                        >
                          <rect
                            x={-labelPillW / 2}
                            y={-9}
                            width={labelPillW}
                            height={18}
                            rx={9}
                            fill="#FFFDF8"
                            fillOpacity={0.96}
                            stroke={strokeColor}
                            strokeWidth={isActive ? 1.2 : 0.85}
                          />
                          <text
                            x={0}
                            y={0.5}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fontSize="9.5"
                            fontWeight={isActive ? 600 : 500}
                            fontFamily="JetBrains Mono, ui-monospace, monospace"
                            fill={isDirectSelectedEdge || isOutgoing ? '#0C3320' : isIncoming ? '#92400E' : '#57534E'}
                          >
                            {labelText}
                          </text>
                        </g>
                      );
                    })}
                  </g>
                </g>
              </svg>
            </div>
          )}

          {/* Interactive Legend & Direction Guide Footer */}
          <div className="px-4 py-3 border-t border-[#EFE1C9] bg-[#FFFDF8] flex flex-wrap items-center justify-between gap-3 text-xs text-stone-600">
            <div className="flex flex-wrap items-center gap-2">
              {(['project', 'decision', 'problem', 'solution', 'deadline', 'person'] as KnowledgeGraphNodeType[]).map(
                (t) => {
                  const active = typeFilter === t;
                  return (
                    <button
                      key={t}
                      type="button"
                      onMouseEnter={() => setLegendHoverType(t)}
                      onMouseLeave={() => setLegendHoverType((cur) => (cur === t ? null : cur))}
                      onClick={() => setTypeFilter((cur) => (cur === t ? 'all' : t))}
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border transition-colors ${
                        active
                          ? 'border-[#0C3320] bg-[#EAF4EE] text-[#0C3320] font-medium'
                          : 'border-transparent hover:border-[#E5D3B3] hover:bg-[#FCF5E7]'
                      }`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full inline-block"
                        style={{ backgroundColor: NODE_STYLES[t].fill }}
                        aria-hidden="true"
                      />
                      <span>{NODE_STYLES[t].label}</span>
                    </button>
                  );
                },
              )}
              <span className="hidden md:inline text-stone-300" aria-hidden="true">|</span>
              <span className="hidden md:inline-flex items-center gap-1.5 text-[11px] text-stone-500">
                <span className="inline-block w-3 h-0.5 bg-[#0C3320]" aria-hidden="true" /> Outgoing
                <span className="inline-block w-3 h-0.5 bg-[#B45309] ml-1.5" aria-hidden="true" /> Incoming
              </span>
            </div>
            {graph && (
              <span className="whitespace-nowrap text-stone-500">
                {graph.source === 'cognee_rest'
                  ? 'Live Cognee REST graph'
                  : 'Local ACL graph (Cognee offline)'}
              </span>
            )}
          </div>
        </section>

        {/* Rich Entity Details Inspector Sidebar */}
        <aside
          ref={asideRef}
          aria-label="Selected entity details"
          className={`bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-5 flex flex-col gap-5 overflow-y-auto ${
            isFullscreen ? 'max-h-[calc(100vh-190px)]' : 'max-h-[700px]'
          }`}
        >
          {selectedNode ? (
            <>
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="px-2 py-0.5 rounded-full font-medium"
                      style={{
                        backgroundColor: (NODE_STYLES[selectedNode.type] || NODE_STYLES.concept).badgeBg,
                        color: (NODE_STYLES[selectedNode.type] || NODE_STYLES.concept).badgeText,
                      }}
                    >
                      {(NODE_STYLES[selectedNode.type] || NODE_STYLES.concept).label}
                    </span>
                    <span className="text-stone-500 font-medium">
                      {projectNameById.get(selectedNode.projectId) || selectedNode.projectId}
                    </span>
                  </div>

                  {selectedNode.aclLevel && (
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border capitalize font-mono text-[10px] ${
                        ACL_BADGE_CLASS[selectedNode.aclLevel]
                      }`}
                    >
                      <Shield className="w-2.5 h-2.5" />
                      {selectedNode.aclLevel}
                    </span>
                  )}
                </div>

                <h2 className="font-display text-base font-bold text-[#162019] leading-snug">
                  {selectedNode.label}
                </h2>

                {selectedNode.description && (
                  <p className="text-xs text-stone-700 leading-relaxed pt-0.5">
                    {selectedNode.description}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleFocusNode(selectedNode.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-lg border border-[#DCC6A1] bg-[#FCF5E7] text-[#0C3320] hover:bg-[#F5E7CE] transition-colors"
                  >
                    <Crosshair className="w-3 h-3" />
                    <span>Center Node</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsolateNeighbors((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-lg border transition-colors ${
                      isolateNeighbors
                        ? 'bg-[#0C3320] border-[#0C3320] text-[#FFFDF8]'
                        : 'border-[#DCC6A1] bg-[#FCF5E7] text-stone-700 hover:bg-[#F5E7CE]'
                    }`}
                  >
                    <Focus className="w-3 h-3" />
                    <span>{isolateNeighbors ? 'Show Full Graph' : 'Isolate Links'}</span>
                  </button>
                </div>
              </div>

              {/* Grouped Outgoing & Incoming Connections */}
              <div className="pt-4 border-t border-[#EFE1C9] space-y-3.5">
                <h3 className="text-xs font-semibold text-stone-700">
                  Connections ({outgoingConnections.length + incomingConnections.length})
                </h3>

                {outgoingConnections.length === 0 && incomingConnections.length === 0 ? (
                  <p className="text-xs text-stone-500">No visible relationships under current filters.</p>
                ) : (
                  <div className="space-y-3">
                    {outgoingConnections.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="flex items-center gap-1 text-[11px] font-medium text-[#0C3320]">
                          <ArrowRight className="w-3 h-3" />
                          <span>Outgoing ({outgoingConnections.length})</span>
                        </p>
                        <ul className="space-y-1.5">
                          {outgoingConnections.map(({ edge, other }) => {
                            const otherStyle = NODE_STYLES[other.type] || NODE_STYLES.concept;
                            return (
                              <li key={edge.id} data-kg-conn>
                                <button
                                  type="button"
                                  onClick={() => setSelectedNodeId(other.id)}
                                  className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-[#FCF5E7] transition-colors border border-[#EFE1C9] hover:border-[#DCC6A1]"
                                >
                                  <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-[#0C3320]">
                                    <span>→ {formatEdgeLabel(edge.label)}</span>
                                    <span className="text-stone-400">{otherStyle.label}</span>
                                  </div>
                                  <div className="flex items-center gap-1.5 mt-0.5">
                                    <span
                                      className="w-2 h-2 rounded-full shrink-0"
                                      style={{ backgroundColor: otherStyle.fill }}
                                      aria-hidden="true"
                                    />
                                    <span className="text-xs font-medium text-[#162019] truncate">
                                      {other.label}
                                    </span>
                                  </div>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}

                    {incomingConnections.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="flex items-center gap-1 text-[11px] font-medium text-amber-800">
                          <ArrowLeft className="w-3 h-3" />
                          <span>Incoming ({incomingConnections.length})</span>
                        </p>
                        <ul className="space-y-1.5">
                          {incomingConnections.map(({ edge, other }) => {
                            const otherStyle = NODE_STYLES[other.type] || NODE_STYLES.concept;
                            return (
                              <li key={edge.id} data-kg-conn>
                                <button
                                  type="button"
                                  onClick={() => setSelectedNodeId(other.id)}
                                  className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-[#FCF5E7] transition-colors border border-[#EFE1C9] hover:border-[#DCC6A1]"
                                >
                                  <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-amber-800">
                                    <span>← {formatEdgeLabel(edge.label)}</span>
                                    <span className="text-stone-400">{otherStyle.label}</span>
                                  </div>
                                  <div className="flex items-center gap-1.5 mt-0.5">
                                    <span
                                      className="w-2 h-2 rounded-full shrink-0"
                                      style={{ backgroundColor: otherStyle.fill }}
                                      aria-hidden="true"
                                    />
                                    <span className="text-xs font-medium text-[#162019] truncate">
                                      {other.label}
                                    </span>
                                  </div>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Linked Source Documents */}
              <div className="pt-4 border-t border-[#EFE1C9] space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-700">
                  <FileText className="w-3.5 h-3.5 text-[#0C3320]" />
                  <span>
                    Linked Sources ({selectedNode.sourceDocs?.length ?? selectedNode.sourceDocIds.length})
                  </span>
                </div>

                {selectedNode.sourceDocs && selectedNode.sourceDocs.length > 0 ? (
                  <ul className="space-y-1.5">
                    {selectedNode.sourceDocs.map((doc) => (
                      <li
                        key={doc.id}
                        data-kg-conn
                        className="rounded-lg bg-[#FCF5E7]/75 border border-[#EFE1C9] px-2.5 py-2 space-y-0.5"
                      >
                        <p className="text-xs font-medium text-[#162019] leading-snug">
                          {doc.title}
                        </p>
                        <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-stone-500">
                          <span>
                            {doc.source} · {formatShortDate(doc.timestamp)}
                          </span>
                          <span className="capitalize">{doc.aclLevel}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : selectedNode.sourceDocIds.length > 0 ? (
                  <p className="text-xs text-stone-500 font-mono">
                    {selectedNode.sourceDocIds.join(', ')}
                  </p>
                ) : (
                  <p className="text-xs text-stone-500">Hub node aggregating project records.</p>
                )}
              </div>
            </>
          ) : (
            <div className="space-y-2 text-xs text-stone-500">
              <h2 className="font-display text-sm font-semibold text-[#162019]">Entity Details</h2>
              <p>Select any node on the graph to inspect its description, links, and source documents.</p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
