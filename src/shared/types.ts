export type Role = 'admin' | 'manager' | 'member' | 'viewer';

export type AclLevel = 'public' | 'member' | 'restricted';

export type MemoryUnitType =
  | 'decision'
  | 'problem'
  | 'solution'
  | 'deadline'
  | 'event'
  | 'project_update';

export type EvolutionAction = 'new' | 'duplicate' | 'extends' | 'supersedes' | 'contradicts';

export type ConnectorId =
  | 'github'
  | 'local_folder'
  | 'google_drive'
  | 'onedrive'
  | 'google_calendar'
  | 'email_mbox';

export interface Project {
  id: string;
  name: string;
  code: string;
  description: string;
  datasetId: string;
  restrictedDatasetId: string;
  ownerId: string;
  createdAt: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  projectIds: string[];
  cogneeUserId: string;
  cogneePrincipalId: string;
  passwordHash: string;
  encryptedCogneeToken: string;
  createdAt: string;
}

export type PublicUser = Omit<User, 'passwordHash' | 'encryptedCogneeToken'>;

export interface SttStatus {
  configured: boolean;
  provider: string;
  model: string;
  baseUrl: string;
  maxBytes: number;
  supportedExtensions: string[];
}

export interface ConnectorRecord {
  source: ConnectorId | 'manual_upload' | 'paste_transcript' | 'audio_transcript';
  uri: string;
  versionHash: string;
  author: string;
  timestamp: string;
  content: string;
  acl: Role[];
  aclLevel: AclLevel;
  project: string;
  title: string;
  mimeType: string;
}

export interface SourceDocument {
  id: string;
  title: string;
  source: ConnectorId | 'manual_upload' | 'paste_transcript' | 'audio_transcript';
  uri: string;
  versionHash: string;
  author: string;
  timestamp: string;
  content: string;
  projectId: string;
  datasetId: string;
  aclRoles: Role[];
  aclLevel: AclLevel;
  mimeType: string;
  redactedPiiCount: number;
  retrievalCount: number;
  ingestedAt: string;
}

export interface MemoryUnit {
  id: string;
  type: MemoryUnitType;
  topic: string;
  title: string;
  summary: string;
  rationale?: string;
  alternatives?: string[];
  owner?: string;
  dueDate?: string;
  sourceDocId: string;
  sourceTitle: string;
  sourceUri: string;
  sourceSpan: string;
  confidence: number;
  validFrom: string;
  validTo: string | null;
  supersededBy: string | null;
  extendsId?: string | null;
  projectId: string;
  datasetId: string;
  aclRoles: Role[];
  aclLevel: AclLevel;
  createdAt: string;
}

export interface ConflictRecord {
  id: string;
  topic: string;
  summary: string;
  unitAId: string;
  unitBId: string;
  sourceDocAId: string;
  sourceDocBId: string;
  reason: string;
  evidenceA: string;
  evidenceB: string;
  projectId: string;
  aclRoles: Role[];
  aclLevel: AclLevel;
  status: 'open' | 'resolved';
  resolutionNote?: string;
  resolvedBy?: string;
  resolvedAt?: string;
  createdAt: string;
}

export interface MaskedConflictView {
  id: string;
  masked: boolean;
  topic: string;
  summary: string;
  status: 'open' | 'resolved';
  projectId: string;
  createdAt: string;
  reason?: string;
  evidenceA?: string;
  evidenceB?: string;
  unitA?: MemoryUnit;
  unitB?: MemoryUnit;
  resolutionNote?: string;
  resolvedBy?: string;
  resolvedAt?: string;
}

export interface EchoRecord {
  id: string;
  triggerType: 'commit' | 'issue' | 'document' | 'problem_box' | 'calendar';
  triggerTitle: string;
  triggerProjectId: string;
  matchedUnitId: string;
  matchedDocId: string;
  matchedDocTitle: string;
  matchedDocUri: string;
  matchedProjectId: string;
  matchedPeriod: string;
  relevanceScore: number;
  whyThisMatters: string;
  sourceSpan: string;
  category: 'recurring_bug' | 'redebated_decision' | 'historical_precedent';
  aclRoles: Role[];
  aclLevel: AclLevel;
  projectId: string;
  thumbsUp: number;
  thumbsDown: number;
  userFeedback: Record<string, 'up' | 'down'>;
  createdAt: string;
}

export interface GraphEntity {
  id: string;
  name: string;
  type:
    | 'person'
    | 'project'
    | 'decision'
    | 'problem'
    | 'solution'
    | 'deadline'
    | 'event'
    | 'meeting'
    | 'file';
  email?: string;
  projectId: string;
  aclRoles: Role[];
  aclLevel: AclLevel;
  sourceDocIds: string[];
  description?: string;
}

export interface GraphRelation {
  id: string;
  sourceEntityId: string;
  targetEntityId: string;
  relation: string;
  projectId: string;
  aclRoles: Role[];
  aclLevel: AclLevel;
  sourceDocId: string;
}

export interface Citation {
  docId: string;
  docTitle: string;
  uri: string;
  projectId: string;
  span: string;
  score: number;
  verified: boolean;
}

export type ChatMode = 'auto' | 'org_memory' | 'general_llm';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  rewrittenQuery?: string;
  citations: Citation[];
  verificationStatus?: 'verified' | 'not_enough_evidence' | 'partial' | 'general_llm';
  chatModeUsed?: 'org_memory' | 'general_llm';
  timestamp: string;
}

export interface ChatSession {
  id: string;
  userId: string;
  title: string;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  userId: string;
  userEmail: string;
  userRole: Role;
  action: 'chat_query' | 'echo_analyze' | 'ingest' | 'conflict_resolve' | 'admin_update' | 'connector_sync';
  queryOrTarget: string;
  returnedSourceIds: string[];
  deniedCount: number;
  timestamp: string;
}

export interface ConnectorStatus {
  id: ConnectorId;
  name: string;
  description: string;
  mode: 'live' | 'fixture';
  lastSyncAt: string | null;
  syncedCount: number;
  skippedUnchangedCount: number;
  status: 'idle' | 'syncing' | 'synced' | 'error';
  lastError?: string;
}

export interface ProjectHistoryHead {
  projectId: string;
  projectName: string;
  projectCode: string;
  projectDescription: string;
  summary: string;
  citations: Citation[];
  recentCommits: Array<{ hash: string; author: string; message: string; timestamp: string; docId: string }>;
  openIssues: Array<{ id: string; title: string; severity: string; owner: string; docId: string }>;
  deadlines: MemoryUnit[];
  recentDecisions: MemoryUnit[];
  warnings: Array<{
    id: string;
    type: 'deadline_risk' | 'conflicting_decision' | 'recurring_issue';
    severity: 'high' | 'medium';
    title: string;
    detail: string;
    sourceDocId?: string;
  }>;
}

export interface ProjectHistoryRelatedEntity {
  id: string;
  name: string;
  type: GraphEntity['type'];
  relation: string;
  description?: string;
}

export type HistoryNodeKind = 'memory' | 'conflict' | 'locked_conflict' | 'echo';

export interface ProjectHistoryNode {
  id: string;
  kind: HistoryNodeKind;
  lane: 0 | 1 | 2; // 0 = Main Trunk, 1 = Conflict Branch, 2 = Echo Branch
  date: string;
  topic: string;
  title: string;
  summary: string;
  owner?: string;
  // Memory unit details
  unitType?: MemoryUnitType;
  status: 'active' | 'superseded' | 'open_conflict' | 'resolved_conflict' | 'locked_conflict' | 'echo';
  rationale?: string;
  alternatives?: string[];
  dueDate?: string;
  sourceDocId?: string;
  sourceTitle?: string;
  sourceUri?: string;
  sourceSpan?: string;
  supersededById?: string | null;
  supersedesId?: string | null;
  extendsId?: string | null;
  // Conflict branch details
  conflictId?: string;
  locked?: boolean;
  conflictAnchorNodeId?: string;
  conflictCompetingUnit?: {
    id: string;
    title: string;
    summary: string;
    owner?: string;
    sourceTitle: string;
    sourceUri: string;
    sourceSpan: string;
    date: string;
  };
  conflictBaseUnitId?: string;
  conflictCompetingUnitId?: string;
  conflictReason?: string;
  conflictEvidenceA?: string;
  conflictEvidenceB?: string;
  resolutionNote?: string;
  resolvedBy?: string;
  resolvedAt?: string;
  // Echo branch details
  echoId?: string;
  echoAnchorNodeId?: string;
  echoCategory?: EchoRecord['category'];
  echoTriggerType?: EchoRecord['triggerType'];
  echoWhyThisMatters?: string;
  echoMatchedProjectId?: string;
  echoMatchedProjectName?: string;
  echoMatchedPeriod?: string;
  echoMatchedDocId?: string;
  echoMatchedDocTitle?: string;
  echoMatchedDocUri?: string;
  echoRelevanceScore?: number;
  echoThumbsUp?: number;
  echoThumbsDown?: number;
  echoUserVote?: 'up' | 'down' | null;
  // Drawer enrichment (strictly ACL-filtered)
  relatedEntities: ProjectHistoryRelatedEntity[];
  attachedConflictIds: string[];
  attachedEchoIds: string[];
}

export interface ProjectHistoryEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  type:
    | 'trunk'
    | 'supersedes'
    | 'conflict_fork'
    | 'conflict_merge'
    | 'echo_branch'
    | 'topic_link';
  label?: string;
  status?: 'open' | 'resolved' | 'locked' | 'dashed';
}

export interface ProjectHistoryResponse {
  project: Project;
  canResolve: boolean;
  topics: string[];
  nodes: ProjectHistoryNode[];
  edges: ProjectHistoryEdge[];
  head: ProjectHistoryHead;
  documents?: SourceDocument[];
  memoryUnits?: MemoryUnit[];
  conflicts?: MaskedConflictView[];
}

export type DecisionChangeType = 'superseded' | 'conflicting' | 'extended' | 'new';

export interface DecisionSnapshot {
  id: string;
  topic: string;
  title: string;
  summary: string;
  rationale?: string;
  alternatives: string[];
  owner: string;
  date: string;
  dueDate?: string;
  status: 'active' | 'superseded' | 'conflicting';
  sourceDocId: string;
  sourceTitle: string;
  sourceUri: string;
  sourceSpan: string;
  aclLevel: AclLevel;
  supersededById?: string | null;
  extendsId?: string | null;
}

export interface DecisionComparisonItem {
  id: string;
  changeType: DecisionChangeType;
  topic: string;
  reason: string;
  date: string;
  previousDecision: DecisionSnapshot | null;
  newDecision: DecisionSnapshot | null;
  conflictId?: string;
  conflictStatus?: 'open' | 'resolved';
  resolutionNote?: string;
  resolvedBy?: string;
  resolvedAt?: string;
  locked?: boolean;
}

export interface ProjectDecisionsResponse {
  project: Project;
  decisions: DecisionSnapshot[];
  comparisons: DecisionComparisonItem[];
  counts: {
    totalDecisions: number;
    superseded: number;
    conflicting: number;
    extended: number;
    newlyAdded: number;
  };
}

export type KnowledgeGraphNodeType =
  | 'person'
  | 'project'
  | 'decision'
  | 'problem'
  | 'solution'
  | 'deadline'
  | 'event'
  | 'meeting'
  | 'file'
  | 'concept';

export interface KnowledgeGraphNode {
  id: string;
  label: string;
  type: KnowledgeGraphNodeType;
  projectId: string;
  datasetId?: string;
  description?: string;
  sourceDocIds: string[];
  sourceDocs?: Array<{
    id: string;
    title: string;
    source: SourceDocument['source'];
    timestamp: string;
    aclLevel: AclLevel;
  }>;
  aclLevel?: AclLevel;
}

export interface KnowledgeGraphEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  projectId: string;
  sourceDocId?: string;
}

export interface KnowledgeGraphResponse {
  source: 'cognee_rest' | 'local_graph_fallback';
  cogneeReachable: boolean;
  cogneeBaseUrl: string;
  detail: string;
  nodes: KnowledgeGraphNode[];
  edges: KnowledgeGraphEdge[];
  projects: Array<{ id: string; name: string }>;
}

export interface EchoHighlightCard {
  id: string;
  kind: 'echo' | 'superseded_decision';
  echoId?: string;
  category: 'redebated_decision' | 'superseded_decision' | 'recurring_bug' | 'historical_precedent';
  title: string;
  triggerTitle?: string;
  summary: string;
  sourceTitle: string;
  sourceSpan: string;
  projectId: string;
  projectName: string;
  periodLabel: string;
  supersededByTitle?: string;
  owner?: string;
  thumbsUp?: number;
  thumbsDown?: number;
  userVote?: 'up' | 'down' | null;
}

export interface EchoHighlightsResponse {
  highlights: EchoHighlightCard[];
  projects: Array<{ id: string; name: string }>;
}



