import type {
  DecisionChangeType,
  DecisionComparisonItem,
  DecisionSnapshot,
} from './types';

export interface DiffSegment {
  kind: 'equal' | 'removed' | 'added';
  text: string;
}

export interface WordDiffResult {
  left: DiffSegment[];
  right: DiffSegment[];
  addedWords: number;
  removedWords: number;
  unchangedWords: number;
}

export interface DecisionFieldDelta {
  field: 'Owner' | 'Effective Date' | 'Status' | 'Alternatives' | 'Source';
  previousValue: string;
  newValue: string;
  changed: boolean;
}

const MAX_LCS_TOKENS = 220;

function tokenizeForDiff(text: string): string[] {
  const trimmed = (text || '').trim();
  if (!trimmed) return [];
  return trimmed.split(/\s+/);
}

function normalizeToken(token: string): string {
  return token.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '') || token.toLowerCase();
}

function pushSegment(list: DiffSegment[], kind: DiffSegment['kind'], token: string): void {
  const prev = list[list.length - 1];
  if (prev && prev.kind === kind) {
    prev.text = `${prev.text} ${token}`;
  } else {
    list.push({ kind, text: token });
  }
}

/**
 * Computes a deterministic side-by-side word-level diff (LCS-based) between a previous
 * decision string and a new decision string.
 */
export function computeWordDiff(previousText: string, newText: string): WordDiffResult {
  const prevTokens = tokenizeForDiff(previousText);
  const nextTokens = tokenizeForDiff(newText);

  if (prevTokens.length === 0 && nextTokens.length === 0) {
    return { left: [], right: [], addedWords: 0, removedWords: 0, unchangedWords: 0 };
  }
  if (prevTokens.length === 0) {
    return {
      left: [],
      right: [{ kind: 'added', text: nextTokens.join(' ') }],
      addedWords: nextTokens.length,
      removedWords: 0,
      unchangedWords: 0,
    };
  }
  if (nextTokens.length === 0) {
    return {
      left: [{ kind: 'removed', text: prevTokens.join(' ') }],
      right: [],
      addedWords: 0,
      removedWords: prevTokens.length,
      unchangedWords: 0,
    };
  }

  // Bound DP table size for safety on unusually long documents
  const a = prevTokens.slice(0, MAX_LCS_TOKENS);
  const b = nextTokens.slice(0, MAX_LCS_TOKENS);
  const aNorm = a.map(normalizeToken);
  const bNorm = b.map(normalizeToken);

  const m = a.length;
  const n = b.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (aNorm[i] === bNorm[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const left: DiffSegment[] = [];
  const right: DiffSegment[] = [];
  let addedWords = 0;
  let removedWords = 0;
  let unchangedWords = 0;

  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (aNorm[i] === bNorm[j]) {
      pushSegment(left, 'equal', a[i]);
      pushSegment(right, 'equal', b[j]);
      unchangedWords++;
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      pushSegment(left, 'removed', a[i]);
      removedWords++;
      i++;
    } else {
      pushSegment(right, 'added', b[j]);
      addedWords++;
      j++;
    }
  }

  while (i < m) {
    pushSegment(left, 'removed', a[i]);
    removedWords++;
    i++;
  }
  while (j < n) {
    pushSegment(right, 'added', b[j]);
    addedWords++;
    j++;
  }

  // Append any overflow beyond MAX_LCS_TOKENS cleanly
  if (prevTokens.length > MAX_LCS_TOKENS) {
    const tail = prevTokens.slice(MAX_LCS_TOKENS);
    pushSegment(left, 'removed', tail.join(' '));
    removedWords += tail.length;
  }
  if (nextTokens.length > MAX_LCS_TOKENS) {
    const tail = nextTokens.slice(MAX_LCS_TOKENS);
    pushSegment(right, 'added', tail.join(' '));
    addedWords += tail.length;
  }

  return { left, right, addedWords, removedWords, unchangedWords };
}

function formatIsoDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().slice(0, 10);
}

/**
 * Computes structured field-level differences between a previous and a new decision.
 */
export function computeDecisionFieldDiffs(
  previous: DecisionSnapshot | null,
  current: DecisionSnapshot,
): DecisionFieldDelta[] {
  const prevOwner = previous?.owner || 'None';
  const nextOwner = current.owner || 'Engineering Team';

  const prevDate = previous ? formatIsoDate(previous.date) : 'None';
  const nextDate = formatIsoDate(current.date);

  const prevStatus = previous ? previous.status : 'None';
  const nextStatus = current.status;

  const prevAlt =
    previous && previous.alternatives.length > 0 ? previous.alternatives.join('; ') : 'None listed';
  const nextAlt =
    current.alternatives.length > 0 ? current.alternatives.join('; ') : 'None listed';

  const prevSource = previous ? previous.sourceTitle : 'No prior source';
  const nextSource = current.sourceTitle;

  return [
    {
      field: 'Owner',
      previousValue: prevOwner,
      newValue: nextOwner,
      changed: previous !== null && prevOwner.toLowerCase() !== nextOwner.toLowerCase(),
    },
    {
      field: 'Effective Date',
      previousValue: prevDate,
      newValue: nextDate,
      changed: previous !== null && prevDate !== nextDate,
    },
    {
      field: 'Status',
      previousValue: prevStatus,
      newValue: nextStatus,
      changed: previous !== null && prevStatus !== nextStatus,
    },
    {
      field: 'Alternatives',
      previousValue: prevAlt,
      newValue: nextAlt,
      changed: previous !== null && prevAlt.toLowerCase() !== nextAlt.toLowerCase(),
    },
    {
      field: 'Source',
      previousValue: prevSource,
      newValue: nextSource,
      changed: previous !== null && prevSource !== nextSource,
    },
  ];
}

export function filterDecisionComparisons(
  comparisons: DecisionComparisonItem[],
  changeFilter: DecisionChangeType | 'all',
  searchQuery: string,
): DecisionComparisonItem[] {
  const q = searchQuery.trim().toLowerCase();
  return comparisons.filter((item) => {
    if (changeFilter !== 'all' && item.changeType !== changeFilter) {
      return false;
    }
    if (!q) return true;
    const haystack = [
      item.topic,
      item.reason,
      item.previousDecision?.title,
      item.previousDecision?.summary,
      item.previousDecision?.rationale,
      item.previousDecision?.owner,
      item.previousDecision?.sourceTitle,
      item.newDecision?.title,
      item.newDecision?.summary,
      item.newDecision?.rationale,
      item.newDecision?.owner,
      item.newDecision?.sourceTitle,
      item.resolutionNote,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}
