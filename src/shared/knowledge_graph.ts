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
 * Deterministic hub-clustered force layout for SVG knowledge graph rendering.
 * Places project hubs in balanced anchor zones, clusters each entity around its
 * connected project/neighbors, and applies elliptical label-aware repulsion so
 * connected components stay cohesive without pinning nodes against borders.
 */
export function computeKnowledgeGraphLayout(
  nodes: KnowledgeGraphNode[],
  edges: KnowledgeGraphEdge[],
  width = 1200,
  height = 720,
): PositionedGraphNode[] {
  if (nodes.length === 0) return [];

  const degreeMap = new Map<string, number>();
  const adj = new Map<string, Set<string>>();
  for (const n of nodes) {
    degreeMap.set(n.id, 0);
    adj.set(n.id, new Set());
  }
  for (const e of edges) {
    if (!adj.has(e.source) || !adj.has(e.target)) continue;
    degreeMap.set(e.source, (degreeMap.get(e.source) ?? 0) + 1);
    degreeMap.set(e.target, (degreeMap.get(e.target) ?? 0) + 1);
    adj.get(e.source)!.add(e.target);
    adj.get(e.target)!.add(e.source);
  }

  const cx = width / 2;
  const cy = height / 2;

  const padX = Math.min(width * 0.24, Math.max(82, width * 0.095));
  const padTop = Math.min(height * 0.2, Math.max(48, height * 0.085));
  const padBottom = Math.min(height * 0.24, Math.max(70, height * 0.12));

  // Sort hubs by connectivity so the richest hub claims optimal canvas room
  const hubs = nodes
    .filter((n) => n.type === 'project')
    .sort((a, b) => (degreeMap.get(b.id) ?? 0) - (degreeMap.get(a.id) ?? 0));
  const hubPos = new Map<string, { x: number; y: number }>();

  if (hubs.length === 1) {
    hubPos.set(hubs[0].id, { x: cx, y: cy - height * 0.02 });
  } else if (hubs.length === 2) {
    hubPos.set(hubs[0].id, { x: cx - width * 0.27, y: cy });
    hubPos.set(hubs[1].id, { x: cx + width * 0.27, y: cy });
  } else if (hubs.length === 3) {
    // Primary hub on left-center (wide landscape wing), secondary hubs top-right & bottom-right
    hubPos.set(hubs[0].id, { x: width * 0.29, y: cy });
    hubPos.set(hubs[1].id, { x: width * 0.77, y: height * 0.26 });
    hubPos.set(hubs[2].id, { x: width * 0.77, y: height * 0.74 });
  } else if (hubs.length > 3) {
    const hubRx = width * 0.34;
    const hubRy = height * 0.31;
    hubs.forEach((hub, idx) => {
      const angle = -Math.PI + (idx / hubs.length) * Math.PI * 2;
      hubPos.set(hub.id, {
        x: cx + Math.cos(angle) * hubRx,
        y: cy + Math.sin(angle) * hubRy,
      });
    });
  }

  const hubByProjId = new Map<string, KnowledgeGraphNode>();
  for (const hub of hubs) {
    hubByProjId.set(hub.projectId, hub);
  }

  // Group non-hub nodes into single-hub wings, cross-hub bridges, and fallback nodes
  const singleHubChildren = new Map<string, KnowledgeGraphNode[]>();
  const bridgeNodes: KnowledgeGraphNode[] = [];
  const otherNodes: KnowledgeGraphNode[] = [];

  for (const node of nodes) {
    if (node.type === 'project') continue;
    const neighbors = adj.get(node.id) || new Set<string>();
    const linkedHubs = new Set<string>();
    for (const h of hubs) {
      if (neighbors.has(h.id)) {
        linkedHubs.add(h.id);
      } else {
        // Also count 2-hop connection via another entity when deciding bridge placement
        for (const nbId of neighbors) {
          if (adj.get(nbId)?.has(h.id)) {
            linkedHubs.add(h.id);
          }
        }
      }
    }

    if (linkedHubs.size > 1) {
      bridgeNodes.push(node);
    } else if (linkedHubs.size === 1) {
      const targetHubId = Array.from(linkedHubs)[0];
      const list = singleHubChildren.get(targetHubId) || [];
      list.push(node);
      singleHubChildren.set(targetHubId, list);
    } else {
      const projHub = hubByProjId.get(node.projectId);
      if (projHub) {
        const list = singleHubChildren.get(projHub.id) || [];
        list.push(node);
        singleHubChildren.set(projHub.id, list);
      } else {
        otherNodes.push(node);
      }
    }
  }

  const positioned: PositionedGraphNode[] = [];

  for (const hub of hubs) {
    const pos = hubPos.get(hub.id)!;
    positioned.push({
      ...hub,
      x: pos.x,
      y: pos.y,
      degree: degreeMap.get(hub.id) ?? 0,
    });

    const children = [...(singleHubChildren.get(hub.id) || [])].sort((a, b) =>
      a.type.localeCompare(b.type),
    );
    const orbitRx = Math.min(width * 0.3, Math.max(190, 175 + children.length * 14));
    const orbitRy = Math.min(height * 0.34, Math.max(155, 145 + children.length * 12));

    // Fan single-hub children on the outward side away from canvas center when multiple hubs exist
    const outwardAngle =
      hubs.length <= 1 ? -Math.PI / 2 : Math.atan2(pos.y - cy, pos.x - cx);
    const arcSpan =
      hubs.length <= 1
        ? Math.PI * 2
        : Math.min(Math.PI * 1.3, Math.max(Math.PI * 0.72, children.length * 0.44));

    children.forEach((child, idx) => {
      const angle =
        hubs.length <= 1
          ? outwardAngle + (idx / Math.max(1, children.length)) * Math.PI * 2
          : children.length === 1
            ? outwardAngle
            : outwardAngle - arcSpan / 2 + (idx / (children.length - 1)) * arcSpan;
      const rScale = child.type === 'person' ? 1.12 : 1;
      positioned.push({
        ...child,
        x: pos.x + Math.cos(angle) * orbitRx * rScale,
        y: pos.y + Math.sin(angle) * orbitRy * rScale,
        degree: degreeMap.get(child.id) ?? 0,
      });
    });
  }

  // Spread cross-project bridge nodes vertically down the central bridge corridor
  bridgeNodes.forEach((node, idx) => {
    const neighbors = adj.get(node.id) || new Set<string>();
    const linkedHubPositions = hubs
      .filter((h) => neighbors.has(h.id))
      .map((h) => hubPos.get(h.id)!);
    const centroidX =
      linkedHubPositions.length > 0
        ? linkedHubPositions.reduce((s, p) => s + p.x, 0) / linkedHubPositions.length
        : cx;
    const t = bridgeNodes.length === 1 ? 0.5 : idx / (bridgeNodes.length - 1);
    const spreadY = padTop + 36 + t * (height - padTop - padBottom - 72);
    const jitterX = (idx % 2 === 0 ? -1 : 1) * Math.min(64, width * 0.05);
    positioned.push({
      ...node,
      x: centroidX + jitterX,
      y: spreadY,
      degree: degreeMap.get(node.id) ?? 0,
    });
  });

  // Place remaining nodes (e.g. when Project nodes are filtered out)
  otherNodes.forEach((node, idx) => {
    const angle = -Math.PI / 2 + (idx / Math.max(1, otherNodes.length)) * Math.PI * 2;
    const rx = (width - padX * 2) * 0.4;
    const ry = (height - padTop - padBottom) * 0.4;
    positioned.push({
      ...node,
      x: cx + Math.cos(angle) * rx,
      y: cy + Math.sin(angle) * ry,
      degree: degreeMap.get(node.id) ?? 0,
    });
  });

  const nodeById = new Map(positioned.map((n) => [n.id, n]));

  // Adaptive label-box repulsion sized generously for wrapped 2-line captions + edge pills
  const usableW = Math.max(240, width - padX * 2);
  const usableH = Math.max(180, height - padTop - padBottom);
  const areaPerNode = (usableW * usableH) / Math.max(4, positioned.length);
  const rxMin = Math.min(255, Math.max(155, Math.sqrt(areaPerNode) * 0.94));
  const ryMin = Math.min(168, Math.max(110, rxMin * 0.68));
  const idealHubEdge = Math.min(275, Math.max(185, Math.min(usableW, usableH) * 0.42));
  const idealPeerEdge = idealHubEdge * 0.88;

  for (let iter = 0; iter < 125; iter++) {
    const fx = new Map<string, number>();
    const fy = new Map<string, number>();
    for (const n of positioned) {
      fx.set(n.id, 0);
      fy.set(n.id, 0);
    }

    // 1. Elliptical node + caption clearance
    for (let i = 0; i < positioned.length; i++) {
      for (let j = i + 1; j < positioned.length; j++) {
        const a = positioned[i];
        const b = positioned[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        if (Math.abs(dx) < 0.1 && Math.abs(dy) < 0.1) {
          dx = i % 2 === 0 ? 1 : -1;
          dy = j % 2 === 0 ? 1 : -1;
        }
        const nx = dx / rxMin;
        const ny = dy / ryMin;
        const ellipDist = Math.sqrt(nx * nx + ny * ny);
        if (ellipDist < 1) {
          const strength = (1 - ellipDist) * 18;
          const ux = nx / (ellipDist || 1);
          const uy = ny / (ellipDist || 1);
          fx.set(a.id, (fx.get(a.id) ?? 0) - ux * strength);
          fy.set(a.id, (fy.get(a.id) ?? 0) - uy * strength);
          fx.set(b.id, (fx.get(b.id) ?? 0) + ux * strength);
          fy.set(b.id, (fy.get(b.id) ?? 0) + uy * strength);
        }
      }
    }

    // 2. Push unrelated nodes away from edge mid-segments so links don't slice through labels
    for (const edge of edges) {
      const a = nodeById.get(edge.source);
      const b = nodeById.get(edge.target);
      if (!a || !b) continue;
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const abLenSq = abx * abx + aby * aby;
      if (abLenSq < 1) continue;

      for (const c of positioned) {
        if (c.id === a.id || c.id === b.id) continue;
        const t = Math.max(0.15, Math.min(0.85, ((c.x - a.x) * abx + (c.y - a.y) * aby) / abLenSq));
        const px = a.x + t * abx;
        const py = a.y + t * aby;
        const dx = c.x - px;
        const dy = c.y - py;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const clearance = 78;
        if (dist < clearance) {
          const push = ((clearance - dist) / clearance) * 9;
          fx.set(c.id, (fx.get(c.id) ?? 0) + (dx / dist) * push);
          fy.set(c.id, (fy.get(c.id) ?? 0) + (dy / dist) * push);
        }
      }
    }

    // 3. Balanced spring tension along edges
    for (const edge of edges) {
      const a = nodeById.get(edge.source);
      const b = nodeById.get(edge.target);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const isHubEdge = a.type === 'project' || b.type === 'project';
      const ideal = isHubEdge ? idealHubEdge : idealPeerEdge;
      const pull = ((dist - ideal) / dist) * 0.095;
      fx.set(a.id, (fx.get(a.id) ?? 0) + dx * pull);
      fy.set(a.id, (fy.get(a.id) ?? 0) + dy * pull);
      fx.set(b.id, (fx.get(b.id) ?? 0) - dx * pull);
      fy.set(b.id, (fy.get(b.id) ?? 0) - dy * pull);
    }

    // 4. Soft hub anchor + light canvas centering
    for (const n of positioned) {
      const hubAnchor = hubPos.get(n.id);
      if (hubAnchor) {
        fx.set(n.id, (fx.get(n.id) ?? 0) + (hubAnchor.x - n.x) * 0.045);
        fy.set(n.id, (fy.get(n.id) ?? 0) + (hubAnchor.y - n.y) * 0.045);
      } else {
        fx.set(n.id, (fx.get(n.id) ?? 0) + (cx - n.x) * 0.004);
        fy.set(n.id, (fy.get(n.id) ?? 0) + (cy - n.y) * 0.004);
      }
    }

    const damping = Math.max(0.3, 1 - iter / 150);
    for (const n of positioned) {
      const stepX = Math.max(-18, Math.min(18, (fx.get(n.id) ?? 0) * damping));
      const stepY = Math.max(-18, Math.min(18, (fy.get(n.id) ?? 0) * damping));
      n.x = Math.max(padX, Math.min(width - padX, n.x + stepX));
      n.y = Math.max(padTop, Math.min(height - padBottom, n.y + stepY));
    }
  }

  // Gently expand cramped graphs to breathe across available viewport without clipping borders
  if (positioned.length >= 3) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of positioned) {
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    }
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const targetMidX = (padX + (width - padX)) / 2;
    const targetMidY = (padTop + (height - padBottom)) / 2;
    const curMidX = (minX + maxX) / 2;
    const curMidY = (minY + maxY) / 2;
    const scaleX = Math.min(1.28, (usableW * 0.88) / spanX);
    const scaleY = Math.min(1.28, (usableH * 0.86) / spanY);

    if (scaleX > 1.03 || scaleY > 1.03) {
      const sx = Math.max(1, scaleX);
      const sy = Math.max(1, scaleY);
      for (const n of positioned) {
        n.x = Math.max(padX, Math.min(width - padX, targetMidX + (n.x - curMidX) * sx));
        n.y = Math.max(padTop, Math.min(height - padBottom, targetMidY + (n.y - curMidY) * sy));
      }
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
