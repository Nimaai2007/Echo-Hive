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

const TRAILING_CONNECTORS = new Set([
  'a',
  'an',
  'and',
  'as',
  'at',
  'by',
  'for',
  'from',
  'in',
  'into',
  'of',
  'on',
  'or',
  'over',
  'the',
  'to',
  'under',
  'versus',
  'via',
  'vs',
  'with',
]);

/**
 * Produces a concise 2-3 word label to display in light grey next to each
 * circle node in the centered Project History git-graph SVG.
 */
export function formatShortNodeLabel(title: string, locked?: boolean): string {
  if (locked) return 'Locked conflict';

  const cleaned = title
    .replace(/^(decision|conflict|echo|problem|solution|deadline|update)\s*[:\-–—]\s*/i, '')
    .trim();

  const words = cleaned
    .split(/\s+/)
    .map((w) => w.replace(/^["'([{]+|[.,:;!?)"'\]}]+$/g, ''))
    .filter((w) => w.length > 0 && !/^[-–—|/]+$/.test(w));

  if (words.length === 0) return 'Decision';

  let picked = words.slice(0, 3);

  // Avoid ending a 3-word snippet on a dangling preposition/article (e.g. "Use PostgreSQL for")
  if (picked.length === 3 && TRAILING_CONNECTORS.has(picked[2].toLowerCase())) {
    picked = picked.slice(0, 2);
  }

  // If 3 words are overly wide, trim to 2 words for clean SVG alignment
  if (picked.length === 3 && picked.join(' ').length > 26) {
    picked = picked.slice(0, 2);
  }

  // Avoid ending a 2-word snippet on a dangling connector if we have a single strong word
  if (picked.length === 2 && TRAILING_CONNECTORS.has(picked[1].toLowerCase()) && words.length >= 3) {
    picked = [picked[0], words[2]];
  }

  const label = picked.join(' ');
  return label.length > 26 ? `${label.slice(0, 25)}…` : label;
}

