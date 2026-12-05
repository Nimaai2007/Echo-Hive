import type { MemoryUnitType, ProjectHistoryEdge, ProjectHistoryNode } from './types';

export interface HistoryFilterState {
  topic: string; // 'all' or exact topic string
  nodeType: 'all' | MemoryUnitType;
  dateFrom: string; // YYYY-MM-DD or ''
  dateTo: string; // YYYY-MM-DD or ''
  conflictsOnly: boolean;
  echoesOnly: boolean;
}

export const DEFAULT_HISTORY_FILTERS: HistoryFilterState = {
  topic: 'all',
  nodeType: 'all',
  dateFrom: '',
  dateTo: '',
  conflictsOnly: false,
  echoesOnly: false,
};

export function filterHistoryGraph(
  nodes: ProjectHistoryNode[],
  edges: ProjectHistoryEdge[],
  filters: HistoryFilterState,
): { nodes: ProjectHistoryNode[]; edges: ProjectHistoryEdge[] } {
  const fromTs = filters.dateFrom ? new Date(`${filters.dateFrom}T00:00:00Z`).getTime() : null;
  const toTs = filters.dateTo ? new Date(`${filters.dateTo}T23:59:59Z`).getTime() : null;

  const filteredNodes = nodes.filter((node) => {
    if (filters.conflictsOnly && filters.echoesOnly) {
      if (node.kind !== 'conflict' && node.kind !== 'locked_conflict' && node.kind !== 'echo') {
        return false;
      }
    } else if (filters.conflictsOnly) {
      if (node.kind !== 'conflict' && node.kind !== 'locked_conflict') return false;
    } else if (filters.echoesOnly) {
      if (node.kind !== 'echo') return false;
    }

    if (filters.topic !== 'all') {
      if (node.locked) return false;
      if (node.topic.toLowerCase() !== filters.topic.toLowerCase()) return false;
    }

    if (filters.nodeType !== 'all') {
      if (node.kind === 'memory' && node.unitType !== filters.nodeType) return false;
      if (node.kind === 'conflict' && node.unitType !== filters.nodeType) return false;
      if (node.kind === 'echo' || node.kind === 'locked_conflict') return false;
    }

    if (fromTs !== null || toTs !== null) {
      const nodeTs = new Date(node.date).getTime();
      if (!Number.isNaN(nodeTs)) {
        if (fromTs !== null && nodeTs < fromTs) return false;
        if (toTs !== null && nodeTs > toTs) return false;
      }
    }

    return true;
  });

  const visibleIds = new Set(filteredNodes.map((n) => n.id));
  const filteredEdges = edges.filter(
    (e) => visibleIds.has(e.fromNodeId) && visibleIds.has(e.toNodeId),
  );

  return { nodes: filteredNodes, edges: filteredEdges };
}
