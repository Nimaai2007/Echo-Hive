import type {
  AclLevel,
  MemoryUnit,
  Project,
  ProjectHistoryNode,
  SourceDocument,
} from './types';

export const ROOT_NODE_ID = 'root';

export interface BranchPalette {
  name: string;
  fill: string;
  border: string;
  accent: string;
  text: string;
  badgeBg: string;
  edge: string;
  glow: string;
}

export const ROOT_PALETTE: BranchPalette = {
  name: 'Amber Gold',
  fill: '#FEF3C7',
  border: '#D97706',
  accent: '#B45309',
  text: '#78350F',
  badgeBg: '#FDE68A',
  edge: '#D97706',
  glow: 'rgba(217, 155, 38, 0.30)',
};

export const BRANCH_PALETTES: BranchPalette[] = [
  {
    name: 'Teal',
    fill: '#ECFDF9',
    border: '#0D9488',
    accent: '#0F766E',
    text: '#134E4A',
    badgeBg: '#CCFBF1',
    edge: '#0D9488',
    glow: 'rgba(13, 148, 136, 0.28)',
  },
  {
    name: 'Blue',
    fill: '#EFF6FF',
    border: '#2563EB',
    accent: '#1D4ED8',
    text: '#1E3A8A',
    badgeBg: '#DBEAFE',
    edge: '#2563EB',
    glow: 'rgba(37, 99, 235, 0.28)',
  },
  {
    name: 'Amber',
    fill: '#FFFBEB',
    border: '#D97706',
    accent: '#B45309',
    text: '#78350F',
    badgeBg: '#FEF3C7',
    edge: '#D97706',
    glow: 'rgba(217, 119, 6, 0.28)',
  },
  {
    name: 'Emerald',
    fill: '#ECFDF5',
    border: '#059669',
    accent: '#047857',
    text: '#064E3B',
    badgeBg: '#D1FAE5',
    edge: '#059669',
    glow: 'rgba(5, 150, 105, 0.28)',
  },
  {
    name: 'Rose',
    fill: '#FFF1F2',
    border: '#E11D48',
    accent: '#BE123C',
    text: '#881337',
    badgeBg: '#FFE4E6',
    edge: '#E11D48',
    glow: 'rgba(225, 29, 72, 0.28)',
  },
  {
    name: 'Orange',
    fill: '#FFF7ED',
    border: '#EA580C',
    accent: '#C2410C',
    text: '#7C2D12',
    badgeBg: '#FFEDD5',
    edge: '#EA580C',
    glow: 'rgba(234, 88, 12, 0.28)',
  },
  {
    name: 'Violet',
    fill: '#F5F3FF',
    border: '#7C3AED',
    accent: '#6D28D9',
    text: '#4C1D95',
    badgeBg: '#EDE9FE',
    edge: '#7C3AED',
    glow: 'rgba(124, 58, 237, 0.28)',
  },
];

export interface FlowArcNode {
  id: string;
  isRoot: boolean;
  parentId: string | null;
  childrenIds: string[];
  lineagePathIds: string[];
  directChildrenCount: number;
  downstreamCount: number;
  branchIndex: number;
  palette: BranchPalette;
  title: string;
  dateSubtitle: string;
  timestamp: string;
  ts: number;
  x: number;
  y: number;
  width: number;
  height: number;
  rx: number;
  source: SourceDocument['source'] | 'project_root';
  sourceLabel: string;
  uri: string;
  author: string;
  owner: string;
  aclLevel: AclLevel;
  topic: string;
  decisionSummary: string;
  content: string;
  memoryUnits: MemoryUnit[];
  continuationReason?: string;
}

export interface FlowArcEdge {
  id: string;
  fromId: string;
  toId: string;
  color: string;
  daysDiff: number;
  dayDeltaLabel: string;
  reason?: string;
}

export interface DocumentGraphTree {
  nodes: FlowArcNode[];
  edges: FlowArcEdge[];
  width: number;
  height: number;
  branchCount: number;
}

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'before', 'after', 'between',
  'by', 'can', 'could', 'did', 'do', 'does', 'during', 'for', 'from', 'had', 'has',
  'have', 'if', 'in', 'into', 'is', 'it', 'its', 'may', 'might', 'must', 'no', 'not',
  'of', 'on', 'or', 'our', 'out', 'over', 'per', 'should', 'since', 'so', 'such',
  'than', 'that', 'the', 'their', 'them', 'then', 'there', 'these', 'this', 'those',
  'through', 'to', 'under', 'up', 'use', 'used', 'using', 'via', 'was', 'we', 'were',
  'what', 'when', 'where', 'which', 'while', 'who', 'will', 'with', 'without', 'all',
  'any', 'also', 'only', 'new', 'more', 'other', 'some', 'both', 'each', 'most',
  'across', 'following', 'including', 'instead', 'rather', 'starting', 'within',
]);

const GENERIC_PROJECT_TERMS = new Set([
  'project', 'atlas', 'beacon', 'chimera', 'echohive', 'echo', 'hive', 'doc', 'docs',
  'document', 'documents', 'meeting', 'meetings', 'sync', 'review', 'event',
  'thread', 'email', 'calendar', 'commit', 'issue', 'postmortem', 'adr',
  'decision', 'decisions', 'notes', 'guide', 'log', 'logs', 'file', 'files',
  'update', 'roadmap', 'draft', 'summary', 'report', 'engineering', 'team',
  'system', 'service', 'services', 'worker', 'workers', 'api', 'apis', 'endpoint',
  'endpoints', 'production', 'gateway', 'core', 'platform', 'rationale', 'owner',
  'effective', 'date', 'alternatives', 'considered', 'restricted', 'confidential',
  'board', 'management', 'target', 'status', 'healthy', 'info', 'warn',
]);

const ROOT_WIDTH = 216;
const ROOT_HEIGHT = 88;
const DOC_WIDTH = 228;
const DOC_HEIGHT = 86;
const TOP_PAD = 40;
const BOTTOM_PAD = 56;
const SIDE_PAD = 56;
const LANE_SPACING = 276;

function safeTimestamp(iso: string): number {
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? 0 : t;
}

export function formatShortGraphDate(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatSourceLabel(source: SourceDocument['source'] | 'project_root'): string {
  switch (source) {
    case 'github':
      return 'GitHub';
    case 'google_drive':
      return 'Google Drive';
    case 'onedrive':
      return 'OneDrive';
    case 'google_calendar':
      return 'Calendar';
    case 'email_mbox':
      return 'Email';
    case 'local_folder':
      return 'Local Folder';
    case 'manual_upload':
      return 'Upload';
    case 'paste_transcript':
      return 'Transcript';
    case 'audio_transcript':
      return 'Audio Transcript';
    case 'project_root':
      return 'Project Root';
    default:
      return source;
  }
}

export function cleanAuthorName(author: string): string {
  const cleaned = author.replace(/<[^>]+>/g, '').trim();
  return cleaned || author;
}

function extractIdentifiers(text: string): Set<string> {
  const ids = new Set<string>();
  const adrMatches = text.match(/\bADR-[A-Z0-9-]+\b/gi) || [];
  for (const m of adrMatches) ids.add(m.toLowerCase());

  const pmMatches = text.match(/\bPM-\d{4}-\d+\b/gi) || [];
  for (const m of pmMatches) ids.add(m.toLowerCase());

  const chmMatches = text.match(/\bCHM-[A-Z]+-\d+\b/gi) || [];
  for (const m of chmMatches) ids.add(m.toLowerCase());

  const issueRe = /(?:issue|pr|pull|ticket)\s*#?\s*(\d+)\b/gi;
  let match: RegExpExecArray | null;
  while ((match = issueRe.exec(text)) !== null) {
    ids.add(`ref:#${match[1]}`);
  }
  return ids;
}

function stripTitleBoilerplate(title: string): string {
  return title
    .replace(/^(?:CONFIDENTIAL|RESTRICTED|RE|FWD|FOLLOW-UP|UPDATE)\s*[:\-–—]\s*/gi, '')
    .replace(/^(?:ADR-[A-Z0-9-]+|Commit\s+[0-9a-f]{6,12}|Postmortem\s+[A-Z0-9-]+|GitHub\s+Issue\s+#\d+|Email\s+Thread|Calendar\s+(?:Export|Event)|Production\s+Gateway\s+Logs)\s*[:\-–—]\s*/gi, '')
    .replace(/\bProject\s+(?:Atlas|Beacon|Chimera)\b/gi, '')
    .replace(/\bv\d+(?:\.\d+)*\b/gi, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function extractDomainTokens(text: string): Set<string> {
  const tokens = new Set<string>();
  // Normalize comma-formatted numbers like 2,500 -> 2500
  const normalized = text.replace(/(\d),(\d{3})/g, '$1$2').toLowerCase();
  const raw = normalized.match(/[a-z0-9][a-z0-9_-]{1,}/g) || [];
  for (const tok of raw) {
    const parts = tok.includes('_') || tok.includes('-') ? [tok, ...tok.split(/[_-]+/)] : [tok];
    for (const part of parts) {
      if (part.length < 2) continue;
      if (/^\d{4}$/.test(part) && Number(part) >= 2020 && Number(part) <= 2035) continue;
      if (STOP_WORDS.has(part) || GENERIC_PROJECT_TERMS.has(part)) continue;
      tokens.add(part);
      // Split unit suffixes like 38ms -> 38, 300s -> 300
      const numMatch = part.match(/^(\d{2,})(?:ms|s|m|h)$/);
      if (numMatch) tokens.add(numMatch[1]);
    }
  }
  return tokens;
}

interface DocMetadataBundle {
  doc: SourceDocument;
  units: MemoryUnit[];
  topics: Set<string>;
  identifiers: Set<string>;
  strippedTitle: string;
  titleTokens: Set<string>;
  domainTokens: Set<string>;
}

interface ContinuationCheck {
  continues: boolean;
  strongLink: boolean;
  score: number;
  reason?: string;
}

function countIntersection(a: Set<string>, b: Set<string>): number {
  let count = 0;
  for (const item of a) {
    if (b.has(item)) count++;
  }
  return count;
}

function checkContinuation(
  candidateNew: DocMetadataBundle,
  ancestor: DocMetadataBundle,
  explicitDocPairs: Set<string>,
): ContinuationCheck {
  const newUnitIds = new Set(candidateNew.units.map((u) => u.id));
  const ancUnitIds = new Set(ancestor.units.map((u) => u.id));

  // 1. Explicit extends / supersedes memory links
  const hasExtendsLink = candidateNew.units.some(
    (u) => Boolean(u.extendsId && ancUnitIds.has(u.extendsId)),
  );
  const hasSupersedesLink = ancestor.units.some(
    (u) => Boolean(u.supersededBy && newUnitIds.has(u.supersededBy)),
  );
  if (hasExtendsLink || hasSupersedesLink) {
    return {
      continues: true,
      strongLink: true,
      score: 120,
      reason: hasSupersedesLink ? 'Supersedes prior decision' : 'Extends prior memory unit',
    };
  }

  // 2. Shared ACL-safe conflict pair link
  const pairKey = [candidateNew.doc.id, ancestor.doc.id].sort().join('::');
  if (explicitDocPairs.has(pairKey)) {
    return {
      continues: true,
      strongLink: true,
      score: 100,
      reason: 'Contradicts / updates prior specification',
    };
  }

  // 3. Shared ADR / Issue / PR / Postmortem ID
  const sharedIds = countIntersection(candidateNew.identifiers, ancestor.identifiers);
  if (sharedIds > 0) {
    return {
      continues: true,
      strongLink: true,
      score: 80 + sharedIds * 10,
      reason: 'Shared ADR / Issue reference',
    };
  }

  // 4. Shared MemoryUnit topic
  for (const t of candidateNew.topics) {
    if (ancestor.topics.has(t)) {
      return {
        continues: true,
        strongLink: true,
        score: 65,
        reason: `Shared topic (${t})`,
      };
    }
  }

  // 5. Follow-up title similarity
  const titleOverlap = countIntersection(candidateNew.titleTokens, ancestor.titleTokens);
  const titleContains =
    candidateNew.strippedTitle.length >= 10 &&
    ancestor.strippedTitle.length >= 10 &&
    (candidateNew.strippedTitle.includes(ancestor.strippedTitle) ||
      ancestor.strippedTitle.includes(candidateNew.strippedTitle));
  if (titleContains || titleOverlap >= 2) {
    return {
      continues: true,
      strongLink: false,
      score: 40 + titleOverlap * 8,
      reason: 'Follow-up title match',
    };
  }

  // 6. Domain keyword overlap
  const kwOverlap = countIntersection(candidateNew.domainTokens, ancestor.domainTokens);
  const unionSize =
    candidateNew.domainTokens.size + ancestor.domainTokens.size - kwOverlap;
  const jaccard = unionSize > 0 ? kwOverlap / unionSize : 0;

  if (kwOverlap >= 3 || (kwOverlap >= 2 && jaccard >= 0.08)) {
    return {
      continues: true,
      strongLink: false,
      score: kwOverlap * 10 + Math.round(jaccard * 30),
      reason: `Keyword overlap (${kwOverlap} shared terms)`,
    };
  }

  return { continues: false, strongLink: false, score: 0 };
}

function deriveDecisionSummary(doc: SourceDocument, units: MemoryUnit[]): string {
  if (units.length > 0) {
    if (units.length === 1) return units[0].summary;
    const primary = units.find((u) => u.type === 'decision' || u.type === 'solution') || units[0];
    return primary.summary;
  }
  const clean = doc.content.replace(/\s+/g, ' ').trim();
  if (clean.length <= 210) return clean;
  return `${clean.slice(0, 207).trimEnd()}…`;
}

export function buildProjectDocumentTree(params: {
  project: Project;
  documents: SourceDocument[];
  memoryUnits?: MemoryUnit[];
  historyNodes?: ProjectHistoryNode[];
}): DocumentGraphTree {
  const { project, documents, memoryUnits = [], historyNodes = [] } = params;

  const projectDocs = [...documents]
    .filter((d) => d.projectId === project.id)
    .sort((a, b) => {
      const dt = safeTimestamp(a.timestamp) - safeTimestamp(b.timestamp);
      if (dt !== 0) return dt;
      return safeTimestamp(a.ingestedAt) - safeTimestamp(b.ingestedAt);
    });

  const unitsByDocId = new Map<string, MemoryUnit[]>();
  for (const u of memoryUnits) {
    if (u.projectId !== project.id) continue;
    const arr = unitsByDocId.get(u.sourceDocId) || [];
    arr.push(u);
    unitsByDocId.set(u.sourceDocId, arr);
  }

  // Extract ACL-safe conflict document pairs from visible ProjectHistoryNodes
  const historyNodeById = new Map(historyNodes.map((n) => [n.id, n]));
  const explicitDocPairs = new Set<string>();
  for (const hn of historyNodes) {
    if (hn.kind === 'conflict' && !hn.locked && hn.sourceDocId && hn.conflictAnchorNodeId) {
      const anchor = historyNodeById.get(hn.conflictAnchorNodeId);
      if (anchor?.sourceDocId && anchor.sourceDocId !== hn.sourceDocId) {
        explicitDocPairs.add([hn.sourceDocId, anchor.sourceDocId].sort().join('::'));
      }
    }
  }

  const bundles = new Map<string, DocMetadataBundle>();
  for (const doc of projectDocs) {
    const units = unitsByDocId.get(doc.id) || [];
    const topics = new Set(units.map((u) => u.topic.trim().toLowerCase()).filter(Boolean));
    const fullText = `${doc.title}\n${doc.content}\n${units.map((u) => `${u.topic} ${u.summary}`).join(' ')}`;
    const strippedTitle = stripTitleBoilerplate(doc.title);
    bundles.set(doc.id, {
      doc,
      units,
      topics,
      identifiers: extractIdentifiers(fullText),
      strippedTitle,
      titleTokens: extractDomainTokens(strippedTitle),
      domainTokens: extractDomainTokens(fullText),
    });
  }

  const projectCreatedTs = safeTimestamp(project.createdAt);
  const rootNode: FlowArcNode = {
    id: ROOT_NODE_ID,
    isRoot: true,
    parentId: null,
    childrenIds: [],
    lineagePathIds: [ROOT_NODE_ID],
    directChildrenCount: 0,
    downstreamCount: 0,
    branchIndex: -1,
    palette: ROOT_PALETTE,
    title: project.name,
    dateSubtitle: 'INIT · ROOT',
    timestamp: project.createdAt,
    ts: projectCreatedTs,
    x: 0,
    y: TOP_PAD + ROOT_HEIGHT / 2,
    width: ROOT_WIDTH,
    height: ROOT_HEIGHT,
    rx: 44,
    source: 'project_root',
    sourceLabel: 'Project Root',
    uri: `project://${project.code.toLowerCase()}`,
    author: 'Echo Hive',
    owner: 'Echo Hive',
    aclLevel: 'public',
    topic: project.code,
    decisionSummary: project.description,
    content: project.description,
    memoryUnits: [],
  };

  const nodeMap = new Map<string, FlowArcNode>([[ROOT_NODE_ID, rootNode]]);
  const insertedDocNodes: FlowArcNode[] = [];
  let previousNode: FlowArcNode = rootNode;
  let nextBranchIndex = 0;

  // 1. Conditional Node Insertion with Recursive Backtracking
  for (const doc of projectDocs) {
    const docBundle = bundles.get(doc.id)!;

    const findMatchingAncestor = (
      candidate: FlowArcNode | null,
      strongOnly = false,
    ): { parent: FlowArcNode; check: ContinuationCheck } | null => {
      if (!candidate || candidate.id === ROOT_NODE_ID) return null;
      const candBundle = bundles.get(candidate.id);
      if (candBundle) {
        const check = checkContinuation(docBundle, candBundle, explicitDocPairs);
        if (check.continues && (!strongOnly || check.strongLink)) {
          return { parent: candidate, check };
        }
      }
      const parent = candidate.parentId ? nodeMap.get(candidate.parentId) ?? null : null;
      return findMatchingAncestor(parent, strongOnly);
    };

    // 1a. Prefer strong continuation links (extends/supersedes, conflict pair, ADR/issue ID, topic)
    // along the active ancestor chain before scanning prior interleaved branches.
    let match = findMatchingAncestor(previousNode, true);

    if (!match) {
      let bestCrossMatch: { parent: FlowArcNode; check: ContinuationCheck } | null = null;
      for (let i = insertedDocNodes.length - 1; i >= 0; i--) {
        const candidate = insertedDocNodes[i];
        const candBundle = bundles.get(candidate.id);
        if (!candBundle) continue;
        const check = checkContinuation(docBundle, candBundle, explicitDocPairs);
        if (check.continues && check.strongLink) {
          if (!bestCrossMatch || check.score > bestCrossMatch.check.score) {
            bestCrossMatch = { parent: candidate, check };
          }
        }
      }
      match = bestCrossMatch;
    }

    // 1b. If no strong link exists anywhere yet, backtrack along weak title/keyword matches.
    if (!match) {
      match = findMatchingAncestor(previousNode, false);
    }

    const parentNode = match ? match.parent : rootNode;
    const branchIndex =
      parentNode.id === ROOT_NODE_ID ? nextBranchIndex++ : parentNode.branchIndex;
    const palette = BRANCH_PALETTES[branchIndex % BRANCH_PALETTES.length];
    const units = docBundle.units;
    const primaryUnit = units.find((u) => u.type === 'decision' || u.type === 'solution') || units[0];
    const owner = primaryUnit?.owner || cleanAuthorName(doc.author);
    const topic = primaryUnit?.topic || formatSourceLabel(doc.source);

    const newNode: FlowArcNode = {
      id: doc.id,
      isRoot: false,
      parentId: parentNode.id,
      childrenIds: [],
      lineagePathIds: [...parentNode.lineagePathIds, doc.id],
      directChildrenCount: 0,
      downstreamCount: 0,
      branchIndex,
      palette,
      title: doc.title,
      dateSubtitle: formatShortGraphDate(doc.timestamp),
      timestamp: doc.timestamp,
      ts: safeTimestamp(doc.timestamp),
      x: 0,
      y: 0,
      width: DOC_WIDTH,
      height: DOC_HEIGHT,
      rx: 26,
      source: doc.source,
      sourceLabel: formatSourceLabel(doc.source),
      uri: doc.uri,
      author: cleanAuthorName(doc.author),
      owner,
      aclLevel: doc.aclLevel,
      topic,
      decisionSummary: deriveDecisionSummary(doc, units),
      content: doc.content,
      memoryUnits: units,
      continuationReason: match?.check.reason || 'New project branch',
    };

    parentNode.childrenIds.push(newNode.id);
    nodeMap.set(newNode.id, newNode);
    insertedDocNodes.push(newNode);
    previousNode = newNode;
  }

  // 2. Compute directChildrenCount & downstreamCount bottom-up
  const computeSubtreeCounts = (node: FlowArcNode): number => {
    node.directChildrenCount = node.childrenIds.length;
    let total = 0;
    for (const childId of node.childrenIds) {
      const child = nodeMap.get(childId);
      if (child) {
        total += 1 + computeSubtreeCounts(child);
      }
    }
    node.downstreamCount = total;
    return total;
  };
  computeSubtreeCounts(rootNode);

  // 3. Assign chronological Y positions (date-based downward layout)
  if (insertedDocNodes.length > 0) {
    const first = insertedDocNodes[0];
    const daysFromRoot =
      projectCreatedTs > 0 && first.ts > projectCreatedTs
        ? Math.max(0, Math.round((first.ts - projectCreatedTs) / 86_400_000))
        : 0;
    const firstGap = Math.max(
      126,
      118 + Math.min(180, Math.round(Math.sqrt(daysFromRoot) * 26)),
    );
    first.y = rootNode.y + firstGap;

    for (let i = 1; i < insertedDocNodes.length; i++) {
      const prev = insertedDocNodes[i - 1];
      const curr = insertedDocNodes[i];
      const daysDiff = Math.max(0, Math.round((curr.ts - prev.ts) / 86_400_000));
      const yGap = 118 + Math.min(180, Math.round(Math.sqrt(daysDiff) * 26));
      curr.y = prev.y + yGap;
    }
  }

  // 4. Assign non-overlapping X branch lanes (keeping parent-child flow downward)
  let nextCol = 0;
  const colByNodeId = new Map<string, number>();

  const assignColumns = (node: FlowArcNode, preferredCol: number) => {
    colByNodeId.set(node.id, preferredCol);
    if (node.childrenIds.length === 0) return;
    // First child continues down the same column; additional forked children claim columns to the right
    const [firstChildId, ...forkChildIds] = node.childrenIds;
    const firstChild = nodeMap.get(firstChildId);
    if (firstChild) {
      assignColumns(firstChild, preferredCol);
    }
    for (const forkId of forkChildIds) {
      const forkChild = nodeMap.get(forkId);
      if (forkChild) {
        const forkCol = ++nextCol;
        assignColumns(forkChild, forkCol);
      }
    }
  };

  if (rootNode.childrenIds.length > 0) {
    rootNode.childrenIds.forEach((branchRootId, idx) => {
      const branchRoot = nodeMap.get(branchRootId);
      if (!branchRoot) return;
      const startCol = idx === 0 ? 0 : ++nextCol;
      assignColumns(branchRoot, startCol);
    });
  }

  const totalCols = Math.max(1, nextCol + 1);
  const contentWidth = totalCols * LANE_SPACING;
  const width = Math.max(760, contentWidth + SIDE_PAD * 2);
  const xStartOffset = (width - contentWidth) / 2;

  for (const docNode of insertedDocNodes) {
    const col = colByNodeId.get(docNode.id) ?? 0;
    docNode.x = xStartOffset + col * LANE_SPACING + LANE_SPACING / 2;
  }

  if (insertedDocNodes.length > 0) {
    const minX = Math.min(...insertedDocNodes.map((n) => n.x));
    const maxX = Math.max(...insertedDocNodes.map((n) => n.x));
    rootNode.x = (minX + maxX) / 2;
  } else {
    rootNode.x = width / 2;
  }

  const maxY =
    insertedDocNodes.length > 0
      ? Math.max(...insertedDocNodes.map((n) => n.y + n.height / 2))
      : rootNode.y + rootNode.height / 2;
  const height = maxY + BOTTOM_PAD;

  // 5. Build parent -> child edges with day-delta labels & branch colors
  const edges: FlowArcEdge[] = [];
  for (const node of insertedDocNodes) {
    const parent = node.parentId ? nodeMap.get(node.parentId) : undefined;
    if (!parent) continue;
    const parentTs =
      parent.id === ROOT_NODE_ID
        ? projectCreatedTs > 0 && projectCreatedTs <= node.ts
          ? projectCreatedTs
          : node.ts
        : parent.ts;
    const daysDiff = Math.max(0, Math.round((node.ts - parentTs) / 86_400_000));
    edges.push({
      id: `edge-${parent.id}-${node.id}`,
      fromId: parent.id,
      toId: node.id,
      color: node.palette.edge,
      daysDiff,
      dayDeltaLabel: daysDiff === 0 ? 'Same day' : `+${daysDiff}d`,
      reason: node.continuationReason,
    });
  }

  return {
    nodes: [rootNode, ...insertedDocNodes],
    edges,
    width,
    height,
    branchCount: rootNode.childrenIds.length,
  };
}
