import type {
  EchoHighlightCard,
  EchoRecord,
  KnowledgeGraphEdge,
  KnowledgeGraphNode,
  KnowledgeGraphNodeType,
  MemoryUnit,
  Project,
} from './types';

export interface PositionedGraphNode extends KnowledgeGraphNode {
  x: number;
  y: number;
  degree: number;
}

export interface GraphFilterOptions {
  projectId: string;
  nodeType: 'all' | KnowledgeGraphNodeType;
  search: string;
}

/**
 * Filters knowledge graph nodes and edges by project, entity type, and search query,
 * keeping only edges whose source and target both remain visible.
 */
export function filterKnowledgeGraph(
  nodes: KnowledgeGraphNode[],
  edges: KnowledgeGraphEdge[],
  filters: GraphFilterOptions,
): { nodes: KnowledgeGraphNode[]; edges: KnowledgeGraphEdge[] } {
  const q = filters.search.trim().toLowerCase();

  const filteredNodes = nodes.filter((node) => {
    if (filters.projectId !== 'all' && node.projectId !== filters.projectId && node.projectId !== 'org-public') {
      return false;
    }
    if (filters.nodeType !== 'all' && node.type !== filters.nodeType) {
      return false;
    }
    if (q) {
      const hay = `${node.label} ${node.type} ${node.description || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const visibleIds = new Set(filteredNodes.map((n) => n.id));
  const filteredEdges = edges.filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target));

  return { nodes: filteredNodes, edges: filteredEdges };
}

/**
 * Deterministic radial + force-settled layout for SVG knowledge graph rendering.
 * Places project hubs near the center, decisions/problems/solutions/deadlines on a middle ring,
 * and people/concepts on an outer ring, then relaxes positions to prevent overlaps.
 */
export function computeKnowledgeGraphLayout(
  nodes: KnowledgeGraphNode[],
  edges: KnowledgeGraphEdge[],
  width = 920,
  height = 560,
): PositionedGraphNode[] {
  if (nodes.length === 0) return [];

  const degreeMap = new Map<string, number>();
  for (const n of nodes) degreeMap.set(n.id, 0);
  for (const e of edges) {
    degreeMap.set(e.source, (degreeMap.get(e.source) ?? 0) + 1);
    degreeMap.set(e.target, (degreeMap.get(e.target) ?? 0) + 1);
  }

  const cx = width / 2;
  const cy = height / 2;

  const ringForType = (type: KnowledgeGraphNodeType): 0 | 1 | 2 => {
    if (type === 'project') return 0;
    if (type === 'person') return 2;
    return 1;
  };

  const groups: Record<0 | 1 | 2, KnowledgeGraphNode[]> = { 0: [], 1: [], 2: [] };
  for (const node of nodes) {
    groups[ringForType(node.type)].push(node);
  }

  const rxScale = Math.min(width * 0.44, 410);
  const ryScale = Math.min(height * 0.42, 235);

  const positioned: PositionedGraphNode[] = [];
  const placeRing = (ringNodes: KnowledgeGraphNode[], rFraction: number, angleOffset: number) => {
    const count = ringNodes.length;
    if (count === 0) return;
    if (count === 1 && rFraction < 0.35) {
      positioned.push({
        ...ringNodes[0],
        x: cx,
        y: cy,
        degree: degreeMap.get(ringNodes[0].id) ?? 0,
      });
      return;
    }
    ringNodes.forEach((node, idx) => {
      const angle = angleOffset + (idx / count) * Math.PI * 2;
      positioned.push({
        ...node,
        x: cx + Math.cos(angle) * rxScale * rFraction,
        y: cy + Math.sin(angle) * ryScale * rFraction,
        degree: degreeMap.get(node.id) ?? 0,
      });
    });
  };

  placeRing(groups[0], 0.42, -Math.PI / 2);
  placeRing(groups[1], 0.84, -Math.PI / 4);
  placeRing(groups[2], 1.0, Math.PI / 6);

  const nodeById = new Map(positioned.map((n) => [n.id, n]));
  const padX = 104;
  const padY = 64;

  // Deterministic force relaxation with label-box separation to prevent node/label overlap
  for (let iter = 0; iter < 60; iter++) {
    const fx = new Map<string, number>();
    const fy = new Map<string, number>();
    for (const n of positioned) {
      fx.set(n.id, 0);
      fy.set(n.id, 0);
    }

    // Repulsion + label bounding-box separation between all pairs
    for (let i = 0; i < positioned.length; i++) {
      for (let j = i + 1; j < positioned.length; j++) {
        const a = positioned[i];
        const b = positioned[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distSq = dx * dx + dy * dy + 0.01;
        const dist = Math.sqrt(distSq);
        const minDist = 170;
        if (dist < minDist) {
          const push = ((minDist - dist) / dist) * 0.48;
          fx.set(a.id, (fx.get(a.id) ?? 0) - dx * push);
          fy.set(a.id, (fy.get(a.id) ?? 0) - dy * push);
          fx.set(b.id, (fx.get(b.id) ?? 0) + dx * push);
          fy.set(b.id, (fy.get(b.id) ?? 0) + dy * push);
        }
        // Extra horizontal separation when two nodes share a similar vertical band (prevents label collision)
        if (Math.abs(dy) < 62 && Math.abs(dx) < 175) {
          const dirX = dx === 0 ? (i % 2 === 0 ? 1 : -1) : Math.sign(dx);
          const xPush = (175 - Math.abs(dx)) * 0.22;
          fx.set(a.id, (fx.get(a.id) ?? 0) - dirX * xPush);
          fx.set(b.id, (fx.get(b.id) ?? 0) + dirX * xPush);
        }
      }
    }

    // Mild spring attraction along edges
    for (const edge of edges) {
      const a = nodeById.get(edge.source);
      const b = nodeById.get(edge.target);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const ideal = 220;
      const pull = ((dist - ideal) / dist) * 0.035;
      fx.set(a.id, (fx.get(a.id) ?? 0) + dx * pull);
      fy.set(a.id, (fy.get(a.id) ?? 0) + dy * pull);
      fx.set(b.id, (fx.get(b.id) ?? 0) - dx * pull);
      fy.set(b.id, (fy.get(b.id) ?? 0) - dy * pull);
    }

    for (const n of positioned) {
      const nextX = n.x + Math.max(-22, Math.min(22, fx.get(n.id) ?? 0));
      const nextY = n.y + Math.max(-22, Math.min(22, fy.get(n.id) ?? 0));
      n.x = Math.max(padX, Math.min(width - padX, nextX));
      n.y = Math.max(padY, Math.min(height - padY, nextY));
    }
  }

  return positioned.map((n) => ({
    ...n,
    x: Math.round(n.x * 10) / 10,
    y: Math.round(n.y * 10) / 10,
  }));
}

/**
 * Combines ACL-filtered Echo discoveries and forgotten/superseded decisions into
 * simple scannable highlight cards for the Echo tab.
 */
export function buildEchoHighlightCards(params: {
  echoes: EchoRecord[];
  accessibleUnits: MemoryUnit[];
  projects: Project[];
  currentUserId: string;
}): EchoHighlightCard[] {
  const projectNameById = new Map(params.projects.map((p) => [p.id, p.name]));
  const unitById = new Map(params.accessibleUnits.map((u) => [u.id, u]));
  const cards: EchoHighlightCard[] = [];
  const referencedUnitIds = new Set<string>();

  for (const echo of params.echoes) {
    referencedUnitIds.add(echo.matchedUnitId);
    cards.push({
      id: echo.id,
      kind: 'echo',
      echoId: echo.id,
      category: echo.category,
      title: echo.matchedDocTitle,
      triggerTitle: echo.triggerTitle,
      summary: echo.whyThisMatters,
      sourceTitle: echo.matchedDocTitle,
      sourceSpan: echo.sourceSpan,
      projectId: echo.projectId,
      projectName: projectNameById.get(echo.projectId) || echo.projectId,
      periodLabel: echo.matchedPeriod || echo.createdAt.slice(0, 10),
      thumbsUp: echo.thumbsUp,
      thumbsDown: echo.thumbsDown,
      userVote: echo.userFeedback[params.currentUserId] ?? null,
    });
  }

  // Also highlight superseded/forgotten decisions not already covered by an Echo card
  const supersededDecisions = params.accessibleUnits
    .filter((u) => u.type === 'decision' && u.validTo !== null && !referencedUnitIds.has(u.id))
    .sort((a, b) => new Date(b.validFrom).getTime() - new Date(a.validFrom).getTime());

  for (const unit of supersededDecisions) {
    const replacement = unit.supersededBy ? unitById.get(unit.supersededBy) : undefined;
    cards.push({
      id: `forgotten-${unit.id}`,
      kind: 'superseded_decision',
      category: 'superseded_decision',
      title: unit.title,
      summary: unit.summary,
      sourceTitle: unit.sourceTitle,
      sourceSpan: unit.sourceSpan,
      projectId: unit.projectId,
      projectName: projectNameById.get(unit.projectId) || unit.projectId,
      periodLabel: `Valid ${unit.validFrom.slice(0, 10)} – ${unit.validTo?.slice(0, 10) || ''}`,
      supersededByTitle: replacement?.title,
      owner: unit.owner,
    });
  }

  return cards;
}
