import crypto from 'node:crypto';
import type {
  AclLevel,
  AuditLogEntry,
  ChatMessage,
  ChatMode,
  ChatSession,
  ConflictRecord,
  ConnectorId,
  ConnectorRecord,
  ConnectorStatus,
  EchoHighlightsResponse,
  EchoRecord,
  GraphEntity,
  GraphRelation,
  KnowledgeGraphEdge,
  KnowledgeGraphNode,
  KnowledgeGraphResponse,
  MaskedConflictView,
  MemoryUnit,
  Project,
  ProjectDecisionsResponse,
  ProjectHistoryResponse,
  PublicUser,
  Role,
  SourceDocument,
  User,
} from '../shared/types';
import { buildEchoHighlightCards } from '../shared/knowledge_graph';
import { cogneeClient, tokenize, type CogneeSearchHit } from './cognee_client';
import { fetchConnectorRecords } from './connectors';
import { dbStore, type DatabaseStatus } from './db';
import { buildProjectDecisions } from './decision_view';
import { buildProjectHistory } from './history_builder';
import { llmClient } from './llm_client';
import {
  createInitialConnectors,
  createSeedConflicts,
  createSeedDocuments,
  createSeedEchoes,
  createSeedEntities,
  createSeedMemoryUnits,
  createSeedRelations,
  createSeedUsers,
  SEED_PROJECTS,
} from './seed_data';
import {
  canUserAccessResource,
  canUserResolveConflicts,
  canUserWriteProject,
  getAllowedRolesForAclLevel,
  redactPii,
  scanForSecrets,
  sha256,
  strictestAcl,
} from './security';

export interface IngestResult {
  status: 'ingested' | 'skipped_unchanged' | 'blocked_secret';
  reason?: string;
  document?: SourceDocument;
  extractedUnits: MemoryUnit[];
  evolutionActions: Array<{ unitId: string; action: string; targetId: string | null; reason: string }>;
  createdConflicts: ConflictRecord[];
  createdEchoes: EchoRecord[];
}

const GENERAL_CONVERSATIONAL_PATTERNS = [
  /^(?:hi+|hello+|hey+|heya|yo|sup|howdy|greetings|good\s+(?:morning|afternoon|evening|night))(?:\s+(?:there|team|everyone|all|echo(?:\s+hive)?|bot|assistant))?(?:\s+how\s+(?:are\s+you|r\s+u|is\s+it\s+going|do\s+you\s+do))?$/,
  /^(?:how\s+are\s+you|how\s+r\s+u|how'?s\s+it\s+going|what'?s\s+up|whats\s+up|how\s+do\s+you\s+do)(?:\s+(?:today|echo(?:\s+hive)?))?$/,
  /^(?:thanks|thank\s+you|thx|ty|cheers|bye|goodbye|see\s+you|cya|ok|okay|cool|awesome|great|nice|got\s+it|sounds\s+good|noted|perfect)(?:\s+(?:echo(?:\s+hive)?|bot|assistant))?$/,
  /^(?:who\s+are\s+you|what\s+are\s+you|what\s+can\s+you\s+do|how\s+do\s+you\s+work|help(?:\s+me)?)$/,
];

const GENERAL_SCOPED_TOPIC_TERMS = new Set<string>([
  // Echo Hive & organizational memory concepts
  'echo', 'hive', 'memory', 'unit', 'units', 'decision', 'decisions', 'adr', 'adrs',
  'supersede', 'superseded', 'contradiction', 'conflict', 'conflicts', 'citation', 'citations',
  'acl', 'rbac', 'role', 'roles', 'permission', 'permissions', 'pii', 'redaction', 'secret',
  'audit', 'cognee', 'ontology', 'graph', 'entity', 'entities', 'relation', 'relations',
  'semantic', 'hybrid', 'search', 'retrieval', 'rag', 'bm25', 'tfidf', 'tf-idf', 'cosine',
  'embedding', 'embeddings', 'vector', 'vectors', 'pgvector', 'fts',
  // Auth, security & compliance
  'jwt', 'jwts', 'token', 'tokens', 'stateless', 'session', 'sessions', 'cookie', 'cookies',
  'httponly', 'samesite', 'refresh', 'passkey', 'passkeys', 'webauthn', 'fido2', 'oauth',
  'oauth2', 'xss', 'csrf', 'hmac', 'constant-time', 'encryption', 'aes', 'sha256', 'soc2',
  'penetration', 'security', 'authentication', 'authorization', 'auth', 'localstorage',
  // Databases, caching, queues & reliability
  'postgres', 'postgresql', 'sql', 'index', 'indexes', 'isolation', 'serializable', 'transaction',
  'transactions', 'migration', 'migrations', 'advisory', 'lock', 'locks', 'redis', 'cache',
  'caching', 'ttl', 'eviction', 'lru', 'connection', 'pool', 'pooling', 'semaphore',
  'backpressure', 'timeout', 'timeouts', 'etimedout', 'socket', 'sockets', 'queue', 'queues',
  'dead-letter', 'dlq', 'webhook', 'webhooks', 'relay', 'retry', 'retries', 'jitter',
  'backoff', 'idempotency', 'sqs', 'fifo', 'billing', 'quota', 'ledger', 'settlement',
  // APIs, architecture, performance & deployment
  'api', 'apis', 'rest', 'graphql', 'endpoint', 'endpoints', 'http', 'https', 'proxy',
  'latency', 'p99', 'throughput', 'rps', 'load', 'cutover', 'zero-downtime', 'deployment',
  'deploy', 'docker', 'container', 'containers', 'render', 'vercel', 'neon', 'typescript',
  'react', 'node', 'express', 'vite', 'microservice', 'microservices', 'architecture',
  'sla', 'slas', 'incident', 'incidents', 'sev-1', 'postmortem', 'postmortems', 'runbook',
  // GitHub, docs, meetings & team workflows
  'github', 'git', 'commit', 'commits', 'branch', 'branches', 'merge', 'pull', 'pr', 'prs',
  'issue', 'issues', 'repository', 'repo', 'repos', 'roadmap', 'milestone', 'milestones',
  'deadline', 'deadlines', 'freeze', 'readiness', 'meeting', 'meetings', 'standup', 'standups',
  'sync', 'syncs', 'transcript', 'transcripts', 'sprint', 'calendar', 'email', 'drive',
  'onedrive', 'folder', 'ingestion', 'ingest', 'stt', 'whisper', 'transcription', 'project', 'projects',
]);

const GENERAL_SCOPED_REFUSAL_MARKER = 'I can only answer greetings';

function isPureConversationalMessage(question: string): boolean {
  const stripped = question
    .trim()
    .toLowerCase()
    .replace(/[?!.,'":;()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return GENERAL_CONVERSATIONAL_PATTERNS.some((re) => re.test(stripped));
}

function isOffTopicEntertainmentOrTrivia(lower: string): boolean {
  return /\b(?:tell\s+me\s+a\s+joke|write\s+(?:a\s+)?(?:poem|story|song|lyrics|essay)|recipe\s+for|how\s+to\s+cook|capital\s+of|who\s+won|world\s+cup|weather\s+(?:in|on|today)|horoscope|movie\s+recommend|astrology)\b/i.test(
    lower,
  );
}

function isConceptualExplanationFraming(lower: string): boolean {
  return (
    /^(?:what\s+is|what\s+are|what\s+should|explain|define|how\s+does|how\s+do|how\s+should|how\s+to|compare|difference\s+between|tell\s+me\s+about|overview\s+of|why\s+do|why\s+use|when\s+to\s+use|when\s+should)\b/i.test(
      lower,
    ) || /\bvs\.?\b/i.test(lower)
  );
}

export class EchoHiveEngine {
  public projects: Project[] = [];
  public users: User[] = [];
  public documents: SourceDocument[] = [];
  public memoryUnits: MemoryUnit[] = [];
  public conflicts: ConflictRecord[] = [];
  public echoes: EchoRecord[] = [];
  public entities: GraphEntity[] = [];
  public relations: GraphRelation[] = [];
  public chatSessions: ChatSession[] = [];
  public auditLogs: AuditLogEntry[] = [];
  public connectors: ConnectorStatus[] = [];

  constructor() {
    this.resetToSeed();
  }

  public resetToSeed(): void {
    this.projects = structuredClone(SEED_PROJECTS);
    this.users = createSeedUsers();
    this.documents = createSeedDocuments();
    this.memoryUnits = createSeedMemoryUnits();
    this.conflicts = createSeedConflicts();
    this.echoes = createSeedEchoes();
    this.entities = createSeedEntities();
    this.relations = createSeedRelations();
    this.connectors = createInitialConnectors();
    this.chatSessions = [];
    this.auditLogs = [
      {
        id: 'aud-01',
        userId: 'user-manager',
        userEmail: 'elena.manager@echohive.io',
        userRole: 'manager',
        action: 'chat_query',
        queryOrTarget: 'Summarize Project Chimera M&A budget and SOC2 audit findings',
        returnedSourceIds: ['doc-sec-01', 'doc-sec-02'],
        deniedCount: 0,
        timestamp: '2026-12-03T14:22:00Z',
      },
      {
        id: 'aud-02',
        userId: 'user-viewer',
        userEmail: 'priya.viewer@echohive.io',
        userRole: 'viewer',
        action: 'chat_query',
        queryOrTarget: 'Why did Project Atlas reverse its JWT localStorage decision?',
        returnedSourceIds: ['doc-04', 'doc-03'],
        deniedCount: 8,
        timestamp: '2026-12-04T09:11:00Z',
      },
    ];
  }

  public async initPersistence(): Promise<void> {
    const hydrated = await dbStore.init({
      projects: this.projects,
      users: this.users,
      documents: this.documents,
      memoryUnits: this.memoryUnits,
      conflicts: this.conflicts,
      echoes: this.echoes,
      entities: this.entities,
      relations: this.relations,
      connectors: this.connectors,
      chatSessions: this.chatSessions,
      auditLogs: this.auditLogs,
    });
    if (hydrated) {
      this.projects = hydrated.projects;
      this.users = hydrated.users;
      this.documents = hydrated.documents;
      this.memoryUnits = hydrated.memoryUnits;
      this.conflicts = hydrated.conflicts;
      this.echoes = hydrated.echoes;
      this.entities = hydrated.entities;
      this.relations = hydrated.relations;
      this.connectors = hydrated.connectors;
      this.chatSessions = hydrated.chatSessions;
      this.auditLogs = hydrated.auditLogs;
    }
  }

  public async getDatabaseStatus(): Promise<DatabaseStatus> {
    return dbStore.getStatus({
      documents: this.documents.length,
      embeddedDocuments: this.documents.length,
      memoryUnits: this.memoryUnits.length,
      conflicts: this.conflicts.length,
      echoes: this.echoes.length,
      chatSessions: this.chatSessions.length,
    });
  }

  private persistAsync(op: Promise<unknown>, label: string): void {
    if (!dbStore.isConnected()) return;
    op.catch((err) => {
      console.warn(`[db] Write-through failed (${label}):`, err instanceof Error ? err.message : String(err));
    });
  }

  public toPublicUser(u: User): PublicUser {
    const { passwordHash: _pw, encryptedCogneeToken: _tok, ...pub } = u;
    return pub;
  }

  public getUserById(userId: string): User | undefined {
    return this.users.find((u) => u.id === userId);
  }

  public getUserByEmail(email: string): User | undefined {
    return this.users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
  }

  private recordAudit(entry: Omit<AuditLogEntry, 'id' | 'timestamp'>): void {
    const fullEntry: AuditLogEntry = {
      ...entry,
      id: `aud-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
    };
    this.auditLogs.unshift(fullEntry);
    if (this.auditLogs.length > 500) {
      this.auditLogs.length = 500;
    }
    this.persistAsync(dbStore.insertAuditLog(fullEntry), 'audit');
  }

  private resolveDatasetId(projectId: string, aclLevel: AclLevel): string {
    if (projectId === 'org-public') return 'ds-org-public';
    const proj = this.projects.find((p) => p.id === projectId);
    if (!proj) return `ds-${projectId}`;
    return aclLevel === 'restricted' ? proj.restrictedDatasetId : proj.datasetId;
  }

  // ============================================================================
  // A, B, C. INGESTION, EXTRACTION, MEMORY EVOLUTION & CONFLICT DETECTION
  // ============================================================================

  public async ingestRecord(user: User, record: ConnectorRecord): Promise<IngestResult> {
    if (!canUserWriteProject(user, record.project, record.aclLevel)) {
      throw new Error(
        `Access denied: role "${user.role}" cannot write "${record.aclLevel}" content into "${record.project}".`,
      );
    }

    // 1. Secret scanning guard
    const secretCheck = scanForSecrets(record.title || record.uri, record.content);
    if (!secretCheck.safe) {
      this.recordAudit({
        userId: user.id,
        userEmail: user.email,
        userRole: user.role,
        action: 'ingest',
        queryOrTarget: `BLOCKED SECRET: ${record.title}`,
        returnedSourceIds: [],
        deniedCount: 1,
      });
      return {
        status: 'blocked_secret',
        reason: secretCheck.reason,
        extractedUnits: [],
        evolutionActions: [],
        createdConflicts: [],
        createdEchoes: [],
      };
    }

    // 2. PII Redaction
    const { redactedText, redactionCount } = redactPii(record.content);
    const versionHash = sha256(redactedText);

    // 3. Change detection by hash/version (skip unchanged)
    const existingSameHash = this.documents.find(
      (d) => d.versionHash === versionHash && d.projectId === record.project,
    );
    if (existingSameHash) {
      return {
        status: 'skipped_unchanged',
        reason: `Document "${existingSameHash.title}" already indexed with identical content hash.`,
        document: existingSameHash,
        extractedUnits: [],
        evolutionActions: [],
        createdConflicts: [],
        createdEchoes: [],
      };
    }

    const aclRoles = record.acl.length > 0 ? record.acl : getAllowedRolesForAclLevel(record.aclLevel);
    const datasetId = this.resolveDatasetId(record.project, record.aclLevel);

    const newDoc: SourceDocument = {
      id: `doc-${crypto.randomUUID().slice(0, 8)}`,
      title: record.title.trim() || 'Untitled Document',
      source: record.source,
      uri: record.uri,
      versionHash,
      author: record.author || `${user.name} <${user.email}>`,
      timestamp: record.timestamp || new Date().toISOString(),
      content: redactedText,
      projectId: record.project,
      datasetId,
      aclRoles,
      aclLevel: record.aclLevel,
      mimeType: record.mimeType || 'text/plain',
      redactedPiiCount: redactionCount,
      retrievalCount: 0,
      ingestedAt: new Date().toISOString(),
    };

    this.documents.unshift(newDoc);
    this.persistAsync(dbStore.upsertDocument(newDoc), 'document');

    // Index in Cognee (or local fallback behind CogneeClient adapter)
    await cogneeClient.ingestDocument(user, newDoc);

    // 4. Typed memory unit extraction (LLM proposes JSON, validated code applies)
    const proposals = await llmClient.extractMemoryUnits(newDoc.title, newDoc.content, newDoc.author);
    const createdUnits: MemoryUnit[] = [];
    const evolutionActions: IngestResult['evolutionActions'] = [];
    const createdConflicts: ConflictRecord[] = [];
    const createdEchoes: EchoRecord[] = [];

    for (const prop of proposals) {
      // Find similar active units the user can see within the same project or topic
      const propTokens = new Set(tokenize(`${prop.topic} ${prop.title} ${prop.summary}`));
      const similarActive = this.memoryUnits
        .filter((u) => u.validTo === null && u.projectId === newDoc.projectId)
        .map((u) => {
          const uTokens = tokenize(`${u.topic} ${u.title} ${u.summary}`);
          const overlap = uTokens.filter((t) => propTokens.has(t)).length;
          const sameTopic = u.topic.toLowerCase() === prop.topic.toLowerCase();
          return { unit: u, score: overlap + (sameTopic ? 5 : 0) };
        })
        .filter((x) => x.score >= 3)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3)
        .map((x) => x.unit);

      const evolution = await llmClient.proposeEvolution(prop, similarActive);

      if (evolution.action === 'duplicate') {
        evolutionActions.push({
          unitId: evolution.oldId || '',
          action: 'duplicate',
          targetId: evolution.oldId,
          reason: evolution.reason,
        });
        continue;
      }

      const unit: MemoryUnit = {
        id: `mu-${crypto.randomUUID().slice(0, 8)}`,
        type: prop.type,
        topic: prop.topic,
        title: prop.title,
        summary: prop.summary,
        rationale: prop.rationale,
        alternatives: prop.alternatives,
        owner: prop.owner || user.name,
        dueDate: prop.dueDate,
        sourceDocId: newDoc.id,
        sourceTitle: newDoc.title,
        sourceUri: newDoc.uri,
        sourceSpan: prop.sourceSpan,
        confidence: prop.confidence,
        validFrom: newDoc.timestamp,
        validTo: null,
        supersededBy: null,
        extendsId: evolution.action === 'extends' ? evolution.oldId : null,
        projectId: newDoc.projectId,
        datasetId: newDoc.datasetId,
        aclRoles: [...newDoc.aclRoles],
        aclLevel: newDoc.aclLevel,
        createdAt: new Date().toISOString(),
      };

      // Validated application of evolution proposal (history is NEVER deleted)
      if (evolution.action === 'supersedes' && evolution.oldId) {
        const oldUnit = this.memoryUnits.find((u) => u.id === evolution.oldId);
        if (oldUnit && oldUnit.validTo === null) {
          oldUnit.validTo = unit.validFrom;
          oldUnit.supersededBy = unit.id;
          this.persistAsync(dbStore.upsertMemoryUnit(oldUnit), 'memory_unit_supersede');
        }
      } else if (evolution.action === 'contradicts' && evolution.oldId) {
        const oldUnit = this.memoryUnits.find((u) => u.id === evolution.oldId);
        if (oldUnit) {
          // Derived conflict inherits STRICTEST ACL of both sources
          const strict = strictestAcl(oldUnit, unit);
          const conflict: ConflictRecord = {
            id: `conf-${crypto.randomUUID().slice(0, 8)}`,
            topic: unit.topic,
            summary: `"${unit.title}" contradicts "${oldUnit.title}"`,
            unitAId: oldUnit.id,
            unitBId: unit.id,
            sourceDocAId: oldUnit.sourceDocId,
            sourceDocBId: unit.sourceDocId,
            reason: evolution.reason,
            evidenceA: oldUnit.sourceSpan,
            evidenceB: unit.sourceSpan,
            projectId: unit.projectId,
            aclRoles: strict.aclRoles,
            aclLevel: strict.aclLevel,
            status: 'open',
            createdAt: new Date().toISOString(),
          };
          this.conflicts.unshift(conflict);
          createdConflicts.push(conflict);
          this.persistAsync(dbStore.upsertConflict(conflict), 'conflict');
        }
      }

      this.memoryUnits.unshift(unit);
      this.persistAsync(dbStore.upsertMemoryUnit(unit), 'memory_unit');
      createdUnits.push(unit);
      evolutionActions.push({
        unitId: unit.id,
        action: evolution.action,
        targetId: evolution.oldId,
        reason: evolution.reason,
      });

      // Entity resolution into relations graph (ACL inherited from doc)
      this.upsertEntitiesForUnit(newDoc, unit);
    }

    // 5. Trigger Forgotten Knowledge Discovery (Echo) on newly ingested doc
    const echoes = await this.discoverEchoesForTrigger(user, {
      triggerType: record.source === 'google_calendar' ? 'calendar' : record.source === 'github' ? 'issue' : 'document',
      triggerTitle: newDoc.title,
      triggerText: newDoc.content,
      triggerProjectId: newDoc.projectId,
      triggerAcl: { aclRoles: newDoc.aclRoles, aclLevel: newDoc.aclLevel },
      excludeDocId: newDoc.id,
    });
    createdEchoes.push(...echoes);

    this.recordAudit({
      userId: user.id,
      userEmail: user.email,
      userRole: user.role,
      action: 'ingest',
      queryOrTarget: `${newDoc.title} (${newDoc.projectId}/${newDoc.aclLevel})`,
      returnedSourceIds: [newDoc.id],
      deniedCount: 0,
    });

    return {
      status: 'ingested',
      document: newDoc,
      extractedUnits: createdUnits,
      evolutionActions,
      createdConflicts,
      createdEchoes,
    };
  }

  private ensureProjectGraphEntity(doc: SourceDocument): GraphEntity {
    let projectEnt = this.entities.find(
      (e) => e.type === 'project' && e.projectId === doc.projectId,
    );
    if (!projectEnt) {
      const proj = this.projects.find((p) => p.id === doc.projectId);
      const isOrgPublic = doc.projectId === 'org-public';
      projectEnt = {
        id: isOrgPublic ? 'ent-proj-org-public' : `ent-proj-${doc.projectId}`,
        name: proj?.name || (isOrgPublic ? 'Org Public' : doc.projectId),
        type: 'project',
        projectId: doc.projectId,
        aclRoles: isOrgPublic
          ? ['admin', 'manager', 'member', 'viewer']
          : [...doc.aclRoles],
        aclLevel: isOrgPublic
          ? 'public'
          : doc.aclLevel === 'restricted' && doc.aclRoles.includes('manager')
            ? 'restricted'
            : doc.aclLevel,
        sourceDocIds: [doc.id],
        description: proj?.description || `Knowledge hub for ${proj?.name || doc.projectId}.`,
      };
      this.entities.push(projectEnt);
      this.persistAsync(dbStore.upsertEntity(projectEnt), 'entity_project_hub');
    } else if (!projectEnt.sourceDocIds.includes(doc.id)) {
      projectEnt.sourceDocIds.push(doc.id);
      this.persistAsync(dbStore.upsertEntity(projectEnt), 'entity_project_doc');
    }
    return projectEnt;
  }

  private addRelationIfMissing(params: {
    sourceEntityId: string;
    targetEntityId: string;
    relation: string;
    projectId: string;
    aclRoles: Role[];
    aclLevel: AclLevel;
    sourceDocId: string;
  }): void {
    if (params.sourceEntityId === params.targetEntityId) return;
    const exists = this.relations.some(
      (r) =>
        r.sourceEntityId === params.sourceEntityId &&
        r.targetEntityId === params.targetEntityId &&
        r.relation === params.relation,
    );
    if (exists) return;

    const newRel: GraphRelation = {
      id: `rel-${crypto.randomUUID().slice(0, 8)}`,
      ...params,
    };
    this.relations.push(newRel);
    this.persistAsync(dbStore.upsertRelation(newRel), 'relation');
  }

  private upsertEntitiesForUnit(doc: SourceDocument, unit: MemoryUnit): void {
    const unitEntityId = `ent-${unit.id}`;
    const entityType: GraphEntity['type'] =
      unit.type === 'project_update' ? 'file' : unit.type;

    const existingEnt = this.entities.find((e) => e.id === unitEntityId);
    if (!existingEnt) {
      const newEnt: GraphEntity = {
        id: unitEntityId,
        name: unit.title.slice(0, 90),
        type: entityType,
        projectId: doc.projectId,
        aclRoles: [...doc.aclRoles],
        aclLevel: doc.aclLevel,
        sourceDocIds: [doc.id],
        description: unit.summary.slice(0, 280),
      };
      this.entities.push(newEnt);
      this.persistAsync(dbStore.upsertEntity(newEnt), 'entity');
    }

    const projectEnt = this.ensureProjectGraphEntity(doc);
    const strictProj = strictestAcl(projectEnt, doc);
    const projRelation =
      unit.type === 'decision'
        ? 'DECIDED'
        : unit.type === 'problem'
          ? 'REPORTED'
          : unit.type === 'solution'
            ? 'SOLVED_IN'
            : unit.type === 'deadline'
              ? 'HAS_DEADLINE'
              : 'DOCUMENTED';

    this.addRelationIfMissing({
      sourceEntityId: projectEnt.id,
      targetEntityId: unitEntityId,
      relation: projRelation,
      projectId: doc.projectId,
      aclRoles: strictProj.aclRoles,
      aclLevel: strictProj.aclLevel,
      sourceDocId: doc.id,
    });

    // Link author / owner person entity if available
    const ownerName = (unit.owner || doc.author.replace(/<[^>]+>/g, '')).trim().toLowerCase();
    const personEnt = this.entities.find(
      (e) =>
        e.type === 'person' &&
        (e.name.toLowerCase() === ownerName ||
          (e.email && doc.author.toLowerCase().includes(e.email.toLowerCase()))),
    );
    if (personEnt) {
      if (!personEnt.sourceDocIds.includes(doc.id)) {
        personEnt.sourceDocIds.push(doc.id);
        this.persistAsync(dbStore.upsertEntity(personEnt), 'entity_person_doc');
      }
      this.addRelationIfMissing({
        sourceEntityId: personEnt.id,
        targetEntityId: unitEntityId,
        relation: unit.type === 'decision' ? 'AUTHORED' : 'OWNED',
        projectId: doc.projectId,
        aclRoles: [...doc.aclRoles],
        aclLevel: doc.aclLevel,
        sourceDocId: doc.id,
      });
    }

    // Link extends / supersedes relations
    if (unit.extendsId) {
      const targetId = `ent-${unit.extendsId}`;
      const targetUnit = this.memoryUnits.find((u) => u.id === unit.extendsId);
      if (targetUnit && this.entities.some((e) => e.id === targetId)) {
        const strictLink = strictestAcl(targetUnit, unit);
        this.addRelationIfMissing({
          sourceEntityId: unitEntityId,
          targetEntityId: targetId,
          relation: 'EXTENDS',
          projectId: doc.projectId,
          aclRoles: strictLink.aclRoles,
          aclLevel: strictLink.aclLevel,
          sourceDocId: doc.id,
        });
      }
    }

    for (const prevUnit of this.memoryUnits) {
      if (prevUnit.supersededBy === unit.id) {
        const prevEntId = `ent-${prevUnit.id}`;
        if (this.entities.some((e) => e.id === prevEntId)) {
          const strictLink = strictestAcl(prevUnit, unit);
          this.addRelationIfMissing({
            sourceEntityId: unitEntityId,
            targetEntityId: prevEntId,
            relation: 'SUPERSEDES',
            projectId: doc.projectId,
            aclRoles: strictLink.aclRoles,
            aclLevel: strictLink.aclLevel,
            sourceDocId: doc.id,
          });
        }
      }
    }

    // Link sibling units extracted from the same document
    const sameDocUnits = this.memoryUnits.filter(
      (u) => u.id !== unit.id && u.sourceDocId === doc.id,
    );
    for (const sibling of sameDocUnits.slice(0, 3)) {
      const sibEntId = `ent-${sibling.id}`;
      if (!this.entities.some((e) => e.id === sibEntId)) continue;
      const strictLink = strictestAcl(sibling, unit);
      if (sibling.type === 'problem' && unit.type === 'solution') {
        this.addRelationIfMissing({
          sourceEntityId: unitEntityId,
          targetEntityId: sibEntId,
          relation: 'RESOLVES',
          projectId: doc.projectId,
          aclRoles: strictLink.aclRoles,
          aclLevel: strictLink.aclLevel,
          sourceDocId: doc.id,
        });
      } else if (sibling.type === 'problem' && unit.type === 'decision') {
        this.addRelationIfMissing({
          sourceEntityId: unitEntityId,
          targetEntityId: sibEntId,
          relation: 'ADDRESSES',
          projectId: doc.projectId,
          aclRoles: strictLink.aclRoles,
          aclLevel: strictLink.aclLevel,
          sourceDocId: doc.id,
        });
      } else {
        this.addRelationIfMissing({
          sourceEntityId: sibEntId,
          targetEntityId: unitEntityId,
          relation: 'RELATED_TO',
          projectId: doc.projectId,
          aclRoles: strictLink.aclRoles,
          aclLevel: strictLink.aclLevel,
          sourceDocId: doc.id,
        });
      }
    }
  }

  // ============================================================================
  // D. RETRIEVAL & CITED CHAT (ACL enforced BEFORE LLM + Verification Pass)
  // ============================================================================

  /**
   * Builds strictly ACL-filtered structured memory notes (ACTIVE, SUPERSEDED, and OPEN CONFLICT)
   * to ground chat synthesis without leaking restricted decisions or conflicts.
   */
  public buildChatMemoryNotes(params: {
    user: User;
    searchTerms: string[];
    hitDocIds: Set<string>;
    sqlUnits?: MemoryUnit[];
  }): string[] {
    const terms = Array.from(
      new Set(params.searchTerms.map((t) => t.trim().toLowerCase()).filter((t) => t.length >= 2)),
    );

    const candidateUnits =
      params.sqlUnits && params.sqlUnits.length > 0
        ? params.sqlUnits.filter((u) => canUserAccessResource(params.user, u))
        : this.memoryUnits.filter((u) => {
            if (!canUserAccessResource(params.user, u)) return false;
            if (params.hitDocIds.has(u.sourceDocId)) return true;
            if (terms.length === 0) return false;
            const hay = `${u.topic} ${u.title} ${u.summary}`.toLowerCase();
            const matched = terms.filter((t) => hay.includes(t)).length;
            return matched >= (terms.length >= 3 ? 2 : 1);
          });

    const seenUnitIds = new Set<string>();
    const notes: string[] = [];

    for (const u of candidateUnits) {
      if (seenUnitIds.has(u.id)) continue;
      seenUnitIds.add(u.id);
      if (u.validTo === null) {
        notes.push(`ACTIVE (${u.type} · ${u.topic}): ${u.title} — ${u.summary}`);
      } else {
        notes.push(
          `SUPERSEDED (${u.type} · ${u.topic}${u.supersededBy ? `, replaced by ${u.supersededBy}` : ''}): ${u.title} — ${u.summary}`,
        );
      }
      if (notes.length >= 5) break;
    }

    // Include ONLY open conflicts where the user can access the conflict AND both source documents
    for (const conf of this.conflicts) {
      if (conf.status !== 'open') continue;
      const docA = this.documents.find((d) => d.id === conf.sourceDocAId);
      const docB = this.documents.find((d) => d.id === conf.sourceDocBId);
      const allowed =
        canUserAccessResource(params.user, conf) &&
        (!docA || canUserAccessResource(params.user, docA)) &&
        (!docB || canUserAccessResource(params.user, docB));
      if (!allowed) continue;

      const linkedByDoc =
        params.hitDocIds.has(conf.sourceDocAId) || params.hitDocIds.has(conf.sourceDocBId);
      const hay = `${conf.topic} ${conf.summary} ${conf.reason}`.toLowerCase();
      const matchedTerms = terms.filter((t) => hay.includes(t)).length;
      if (linkedByDoc || (terms.length > 0 && matchedTerms >= (terms.length >= 3 ? 2 : 1))) {
        notes.push(`OPEN CONFLICT (${conf.topic}): ${conf.summary} — ${conf.reason}`);
      }
      if (notes.length >= 8) break;
    }

    return notes;
  }

  /**
   * Checks whether a General LLM prompt falls within allowed scope:
   * greetings/assistant-help OR conceptual questions related to project/meeting/GitHub/database topics.
   * Uses only the caller's ACL-accessible projects/docs/units so restricted topics never leak.
   */
  public isGeneralPromptInScope(params: {
    user: User;
    question: string;
    priorGeneralTurns?: Array<{ role: 'user' | 'assistant'; content: string }>;
  }): boolean {
    const clean = params.question.trim();
    const lower = clean.toLowerCase();

    if (isOffTopicEntertainmentOrTrivia(lower)) {
      return false;
    }

    if (isPureConversationalMessage(clean)) {
      return true;
    }

    const allowedTerms = new Set<string>(GENERAL_SCOPED_TOPIC_TERMS);
    for (const proj of this.getAccessibleProjects(params.user)) {
      for (const tok of tokenize(`${proj.name} ${proj.code} ${proj.description}`)) {
        allowedTerms.add(tok);
      }
    }
    for (const doc of this.documents) {
      if (!canUserAccessResource(params.user, doc)) continue;
      for (const tok of tokenize(doc.title)) {
        allowedTerms.add(tok);
      }
    }
    for (const unit of this.memoryUnits) {
      if (!canUserAccessResource(params.user, unit)) continue;
      for (const tok of tokenize(`${unit.topic} ${unit.title}`)) {
        allowedTerms.add(tok);
      }
    }

    const rawTokens = lower
      .replace(/[^a-z0-9+#._-]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2);
    const queryTokens = Array.from(new Set([...rawTokens, ...tokenize(clean)]));

    for (const qt of queryTokens) {
      if (allowedTerms.has(qt)) return true;
      if (qt.length >= 5) {
        const stem = qt.slice(0, 5);
        for (const allowed of allowedTerms) {
          if (allowed.startsWith(stem)) return true;
        }
      }
    }

    const lastGeneralAssistant = (params.priorGeneralTurns || [])
      .slice()
      .reverse()
      .find((m) => m.role === 'assistant');

    if (
      lastGeneralAssistant &&
      !lastGeneralAssistant.content.includes(GENERAL_SCOPED_REFUSAL_MARKER)
    ) {
      const isShortFollowUp =
        clean.split(/\s+/).length <= 8 ||
        /\b(?:it|that|this|they|them|example|pros|cons|more|details|why|how)\b/i.test(lower);
      if (isShortFollowUp) {
        return true;
      }
    }

    return false;
  }

  /**
   * Routes incoming chat messages between the isolated General LLM path and the
   * frozen, ACL-enforced Org Memory retrieval pipeline.
   */
  public resolveChatRoute(params: {
    user: User;
    question: string;
    session?: ChatSession;
    requestedMode?: ChatMode;
  }): 'org_memory' | 'general_llm' {
    if (params.requestedMode === 'org_memory') return 'org_memory';
    if (params.requestedMode === 'general_llm') return 'general_llm';

    const clean = params.question.trim();
    const lower = clean.toLowerCase();

    // 1. Pure conversational greetings, gratitude, farewells, and assistant help
    if (isPureConversationalMessage(clean)) {
      return 'general_llm';
    }

    // 2. Strict organizational, project, artifact, and internal-fact markers -> Org Memory
    const projectTerms = new Set<string>(['echohive', 'nordicledger', 'atlas', 'beacon', 'chimera']);
    for (const proj of this.projects) {
      projectTerms.add(proj.id.toLowerCase());
      projectTerms.add(proj.code.toLowerCase());
      projectTerms.add(proj.name.toLowerCase());
      const strippedProj = proj.name.toLowerCase().replace(/^project\s+/, '').trim();
      if (strippedProj.length >= 3) projectTerms.add(strippedProj);
    }

    for (const term of projectTerms) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(lower)) {
        return 'org_memory';
      }
    }

    if (
      /\b(?:adr[-\s]?[a-z]*\d+[a-z0-9-]*|pm-\d{4}-\d+|chm-crit-\d+|pr\s*#\d+|issue\s*#\d+|commit\s+[0-9a-f]{6,}|doc-[a-z]*\d+[a-z0-9-]*|mu-\d+|conf-\d+|echo-\d+)\b/i.test(
        clean,
      )
    ) {
      return 'org_memory';
    }

    if (
      /\b(?:our|my team|our team|the company|this company|company'?s|our org|organization|internal|workplace|office|third-floor|second-floor|first-floor|espresso machine|warranty|serial number|discount code|airline flights|wifi password|salary|payroll|vacation policy|hr policy|reimbursement)\b/i.test(
        lower,
      ) ||
      /\b(?:did we|have we|had we|are we|were we|will we|should we|do we use|do we have|we decided|we agreed|we reversed|we chose|we migrated|we deployed|we fixed|we adopted)\b/i.test(
        lower,
      )
    ) {
      return 'org_memory';
    }

    if (
      /\b(?:penetration audit|acquisition|escrow|holdback|cutover|code freeze|load test|2500 rps|production logs|open conflict|policy conflict|readiness review|webhook relay|webhook worker|stalling|source document|who owns|owner of|memory unit|echoes|sev-1|uploaded|transcript)\b/i.test(
        lower,
      )
    ) {
      return 'org_memory';
    }

    // 3. Multi-turn continuity when continuing an Org Memory session
    const lastAssistant = params.session?.messages
      .slice()
      .reverse()
      .find((m) => m.role === 'assistant');

    if (lastAssistant && lastAssistant.chatModeUsed !== 'general_llm') {
      const looksLikeGeneralSwitch =
        (isConceptualExplanationFraming(lower) || isOffTopicEntertainmentOrTrivia(lower)) &&
        !/\b(?:it|that|this|they|them|those|their)\b/i.test(lower);

      const isFollowUp =
        /\b(?:it|its|that|this|they|them|those|their|what about|tell me more|elaborate|more details|which one|who|when|why)\b/i.test(
          lower,
        ) || clean.split(/\s+/).length <= 8;

      if (isFollowUp && !looksLikeGeneralSwitch) {
        return 'org_memory';
      }
    }

    // 4. User-uploaded accessible document title match (e.g. uploaded checklists/guides)
    const qTokens = new Set(tokenize(clean));
    if (qTokens.size > 0) {
      const accessibleDocs = this.documents.filter((d) => canUserAccessResource(params.user, d));
      const isUploadedSource = (src: SourceDocument['source']) =>
        src === 'manual_upload' ||
        src === 'paste_transcript' ||
        src === 'local_folder' ||
        src === 'audio_transcript';

      for (const doc of accessibleDocs) {
        if (!isUploadedSource(doc.source)) continue;
        const titleTokens = Array.from(new Set(tokenize(doc.title)));
        if (titleTokens.length === 0) continue;
        const overlap = titleTokens.filter((t) => qTokens.has(t)).length;
        if (overlap >= 2 || (titleTokens.length === 1 && overlap === 1)) {
          return 'org_memory';
        }
      }
    }

    // 5. Conceptual explanations about DB/tech topics route to scoped General LLM
    if (isConceptualExplanationFraming(lower)) {
      return 'general_llm';
    }

    // 6. Remaining non-conceptual org-artifact keywords & seeded document title matches -> Org Memory
    if (
      /\b(?:postmortem|decision|decided|revers(?:e|ed|al)|supersed(?:e|ed|es)|contradict|milestone|deadline|runbook|roadmap)\b/i.test(
        lower,
      )
    ) {
      return 'org_memory';
    }

    if (qTokens.size > 0) {
      const accessibleDocs = this.documents.filter((d) => canUserAccessResource(params.user, d));
      for (const doc of accessibleDocs) {
        const titleTokens = Array.from(new Set(tokenize(doc.title)));
        if (titleTokens.length === 0) continue;
        const overlap = titleTokens.filter((t) => qTokens.has(t)).length;
        if (overlap >= 2) {
          return 'org_memory';
        }
      }
    }

    return 'general_llm';
  }

  public async answerChatQuery(params: {
    user: User;
    sessionId?: string;
    question: string;
    mode?: ChatMode;
  }): Promise<{ session: ChatSession; assistantMessage: ChatMessage }> {
    const cleanQuestion = params.question.trim();
    if (!cleanQuestion) {
      throw new Error('Question cannot be empty.');
    }

    let session = params.sessionId
      ? this.chatSessions.find((s) => s.id === params.sessionId && s.userId === params.user.id)
      : undefined;

    if (!session) {
      session = {
        id: `sess-${crypto.randomUUID().slice(0, 8)}`,
        userId: params.user.id,
        title: cleanQuestion.slice(0, 60),
        messages: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      this.chatSessions.unshift(session);
    }

    const effectiveMode = this.resolveChatRoute({
      user: params.user,
      question: cleanQuestion,
      session,
      requestedMode: params.mode ?? 'auto',
    });

    if (effectiveMode === 'general_llm') {
      // Strictly isolated from DB documents/memoryUnits/conflicts; only pass prior general turns
      const priorGeneralTurns: Array<{ role: 'user' | 'assistant'; content: string }> = [];
      for (let i = 0; i < session.messages.length - 1; i++) {
        const cur = session.messages[i];
        const next = session.messages[i + 1];
        if (cur.role === 'user' && next.role === 'assistant' && next.chatModeUsed === 'general_llm') {
          priorGeneralTurns.push(
            { role: 'user', content: cur.content },
            { role: 'assistant', content: next.content },
          );
        }
      }

      const inScope = this.isGeneralPromptInScope({
        user: params.user,
        question: cleanQuestion,
        priorGeneralTurns,
      });

      const answerContent = inScope
        ? (
            await llmClient.answerGeneralMessage({
              message: cleanQuestion,
              recentMessages: priorGeneralTurns,
              userName: params.user.name,
            })
          ).answer
        : `${GENERAL_SCOPED_REFUSAL_MARKER}, Echo Hive guidance, and conceptual questions related to topics in your database (projects, engineering architecture, databases, caching, authentication, meetings, and GitHub workflows). Switch to **Org Memory** to search indexed records.`;

      const now = new Date().toISOString();
      const userMessage: ChatMessage = {
        id: `msg-${crypto.randomUUID().slice(0, 8)}`,
        role: 'user',
        content: cleanQuestion,
        citations: [],
        timestamp: now,
      };

      const assistantMessage: ChatMessage = {
        id: `msg-${crypto.randomUUID().slice(0, 8)}`,
        role: 'assistant',
        content: answerContent,
        citations: [],
        verificationStatus: 'general_llm',
        chatModeUsed: 'general_llm',
        timestamp: now,
      };

      session.messages.push(userMessage, assistantMessage);
      session.updatedAt = now;
      this.persistAsync(dbStore.upsertChatSession(session), 'chat_session');

      this.recordAudit({
        userId: params.user.id,
        userEmail: params.user.email,
        userRole: params.user.role,
        action: 'chat_query',
        queryOrTarget: `${inScope ? '[general_llm]' : '[general_llm:out_of_scope]'} ${cleanQuestion}`,
        returnedSourceIds: [],
        deniedCount: 0,
      });

      return { session, assistantMessage };
    }

    const recentOrgQuestions: string[] = [];
    for (let i = 0; i < session.messages.length - 1; i++) {
      const cur = session.messages[i];
      const next = session.messages[i + 1];
      if (cur.role === 'user' && next.role === 'assistant' && next.chatModeUsed !== 'general_llm') {
        recentOrgQuestions.push(cur.content);
      }
    }
    const recentQuestions = recentOrgQuestions.slice(-3);

    const permittedProjectNames = this.getAccessibleProjects(params.user).map((p) => p.name);
    const formulated = await llmClient.formulateDatabaseSearchQuery({
      question: cleanQuestion,
      recentUserQuestions: recentQuestions,
      permittedProjects: permittedProjectNames,
    });
    const rewrittenQuery = formulated.rewrittenQuery;
    const searchTerms = Array.from(
      new Set([...formulated.searchTerms, ...tokenize(rewrittenQuery)]),
    ).slice(0, 10);

    // 1. Hybrid retrieval: PostgreSQL (pgvector + FTS when connected) merged with Cognee/local fallback
    const [sqlResult, cogneeResult, sqlUnits] = await Promise.all([
      dbStore.isConnected()
        ? dbStore.searchDocumentsSql({
            user: params.user,
            query: rewrittenQuery,
            searchTerms,
            topK: 5,
          })
        : Promise.resolve({ hits: [], deniedCount: 0 }),
      cogneeClient.search({
        user: params.user,
        query: rewrittenQuery,
        documents: this.documents,
        topK: 5,
        minScore: 0.16,
      }),
      dbStore.isConnected()
        ? dbStore.searchMemoryUnitsSql({
            user: params.user,
            searchTerms,
            limit: 8,
          })
        : Promise.resolve([]),
    ]);

    const mergedByDoc = new Map<string, CogneeSearchHit>();
    for (const hit of [...sqlResult.hits, ...cogneeResult.hits]) {
      const existing = mergedByDoc.get(hit.docId);
      if (!existing || hit.score > existing.score) {
        mergedByDoc.set(hit.docId, hit);
      }
    }
    const hits = Array.from(mergedByDoc.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);
    const deniedCount = Math.max(sqlResult.deniedCount, cogneeResult.deniedCount);

    // 2. Graph expansion: pull linked accessible documents via ACL-filtered relations
    const hitDocIds = new Set(hits.map((h) => h.docId));
    const expandedEvidence = [...hits];

    if (hits.length > 0 && expandedEvidence.length < 4) {
      const accessibleEntities = this.entities.filter((e) => canUserAccessResource(params.user, e));
      const matchedEntityIds = new Set(
        accessibleEntities
          .filter((e) => e.sourceDocIds.some((id) => hitDocIds.has(id)))
          .map((e) => e.id),
      );
      const linkedDocIds = new Set<string>();
      for (const rel of this.relations) {
        if (!canUserAccessResource(params.user, rel)) continue;
        if (matchedEntityIds.has(rel.sourceEntityId) || matchedEntityIds.has(rel.targetEntityId)) {
          if (!hitDocIds.has(rel.sourceDocId)) linkedDocIds.add(rel.sourceDocId);
        }
      }
      for (const linkedId of linkedDocIds) {
        const doc = this.documents.find((d) => d.id === linkedId);
        if (doc && canUserAccessResource(params.user, doc)) {
          const qTokens = tokenize(rewrittenQuery);
          const overlap = tokenize(doc.content).filter((t) => qTokens.includes(t)).length;
          if (overlap >= 2) {
            hitDocIds.add(doc.id);
            expandedEvidence.push({
              docId: doc.id,
              docTitle: doc.title,
              uri: doc.uri,
              projectId: doc.projectId,
              datasetId: doc.datasetId,
              span: doc.content.slice(0, 320),
              score: Math.max(0.25, hits[0].score * 0.72),
              backend: hits[0].backend,
            });
          }
        }
      }
    }

    // Track retrieval counts internally (no analytics UI/endpoint exposed)
    for (const ev of expandedEvidence.slice(0, 4)) {
      const doc = this.documents.find((d) => d.id === ev.docId);
      if (doc) {
        doc.retrievalCount += 1;
        this.persistAsync(dbStore.incrementDocumentRetrieval(doc.id), 'doc_retrieval_count');
      }
    }

    // 3. Build ACL-filtered structured memory notes (ACTIVE / SUPERSEDED / OPEN CONFLICT)
    const memoryNotes = this.buildChatMemoryNotes({
      user: params.user,
      searchTerms,
      hitDocIds,
      sqlUnits,
    });

    // 4. Synthesize grounded answer + claim verification pass
    const synthesized = await llmClient.synthesizeCitedAnswer({
      question: rewrittenQuery,
      evidence: expandedEvidence,
      memoryNotes,
    });

    const now = new Date().toISOString();
    const userMessage: ChatMessage = {
      id: `msg-${crypto.randomUUID().slice(0, 8)}`,
      role: 'user',
      content: cleanQuestion,
      citations: [],
      timestamp: now,
    };

    const assistantMessage: ChatMessage = {
      id: `msg-${crypto.randomUUID().slice(0, 8)}`,
      role: 'assistant',
      content: synthesized.answer,
      rewrittenQuery: rewrittenQuery !== cleanQuestion ? rewrittenQuery : undefined,
      citations: synthesized.citations,
      verificationStatus: synthesized.verificationStatus,
      chatModeUsed: 'org_memory',
      timestamp: now,
    };

    session.messages.push(userMessage, assistantMessage);
    session.updatedAt = now;
    this.persistAsync(dbStore.upsertChatSession(session), 'chat_session');

    this.recordAudit({
      userId: params.user.id,
      userEmail: params.user.email,
      userRole: params.user.role,
      action: 'chat_query',
      queryOrTarget: cleanQuestion,
      returnedSourceIds: synthesized.citations.map((c) => c.docId),
      deniedCount,
    });

    return { session, assistantMessage };
  }

  // ============================================================================
  // E. FORGOTTEN KNOWLEDGE DISCOVERY (ECHO)
  // ============================================================================

  public async discoverEchoesForTrigger(
    user: User,
    params: {
      triggerType: EchoRecord['triggerType'];
      triggerTitle: string;
      triggerText: string;
      triggerProjectId: string;
      triggerAcl?: { aclRoles: Role[]; aclLevel: AclLevel };
      excludeDocId?: string;
    },
  ): Promise<EchoRecord[]> {
    const query = `${params.triggerTitle} ${params.triggerText}`.slice(0, 500);
    const { hits, deniedCount } = await cogneeClient.search({
      user,
      query,
      documents: this.documents.filter((d) => d.id !== params.excludeDocId),
      topK: 4,
      minScore: 0.2,
    });

    const created: EchoRecord[] = [];
    const maxCreated = 3;

    // Prioritize cross-project or solution/decision precedents over same-project noise
    const rankedHits = [...hits].sort((a, b) => {
      const aCross = a.projectId !== params.triggerProjectId ? 0.15 : 0;
      const bCross = b.projectId !== params.triggerProjectId ? 0.15 : 0;
      return b.score + bCross - (a.score + aCross);
    });

    for (const hit of rankedHits) {
      if (created.length >= maxCreated) break;
      const matchedDoc = this.documents.find((d) => d.id === hit.docId);
      if (!matchedDoc || !canUserAccessResource(user, matchedDoc)) continue;

      // Prefer cross-project or older solutions/decisions
      const matchedUnit =
        this.memoryUnits.find((u) => u.sourceDocId === matchedDoc.id && u.type === 'solution') ||
        this.memoryUnits.find((u) => u.sourceDocId === matchedDoc.id);

      const candidateSummary = matchedUnit ? matchedUnit.summary : hit.span;
      const candidateTitle = matchedUnit ? matchedUnit.title : matchedDoc.title;

      // Dedupe check
      const duplicate = this.echoes.find(
        (e) =>
          e.matchedDocId === matchedDoc.id &&
          e.triggerProjectId === params.triggerProjectId &&
          e.triggerTitle.toLowerCase() === params.triggerTitle.toLowerCase(),
      );
      if (duplicate) continue;

      const judgment = await llmClient.judgeEchoRelevance({
        triggerTitle: params.triggerTitle,
        triggerText: params.triggerText.slice(0, 500),
        candidateTitle,
        candidateSummary,
        candidateProject: matchedDoc.projectId,
        triggerProject: params.triggerProjectId,
      });

      const combinedScore = Number(((hit.score + judgment.relevanceScore) / 2).toFixed(2));
      if (!judgment.relevant || combinedScore < 0.5) continue;

      // Inherit STRICTEST ACL across the triggering context and the matched source document.
      // For problem_box probes, default trigger ACL to the triggering project's baseline access level
      // so a Beacon/Chimera probe never leaks to roles outside that project.
      const triggerDefaultAcl: { aclRoles: Role[]; aclLevel: AclLevel } =
        params.triggerAcl ||
        (params.triggerProjectId === 'project-atlas'
          ? { aclRoles: ['admin', 'manager', 'member', 'viewer'], aclLevel: 'public' }
          : { aclRoles: ['admin', 'manager', 'member'], aclLevel: 'member' });

      const strict = strictestAcl(triggerDefaultAcl, matchedDoc);

      const echo: EchoRecord = {
        id: `echo-${crypto.randomUUID().slice(0, 8)}`,
        triggerType: params.triggerType,
        triggerTitle: params.triggerTitle,
        triggerProjectId: params.triggerProjectId,
        matchedUnitId: matchedUnit?.id || matchedDoc.id,
        matchedDocId: matchedDoc.id,
        matchedDocTitle: matchedDoc.title,
        matchedDocUri: matchedDoc.uri,
        matchedProjectId: matchedDoc.projectId,
        matchedPeriod: matchedDoc.timestamp.slice(0, 10),
        relevanceScore: Math.min(0.99, Math.max(combinedScore, 0.72)),
        whyThisMatters: judgment.whyThisMatters,
        sourceSpan: matchedUnit?.sourceSpan || hit.span,
        category: judgment.category,
        aclRoles: strict.aclRoles,
        aclLevel: strict.aclLevel,
        projectId: params.triggerProjectId,
        thumbsUp: 0,
        thumbsDown: 0,
        userFeedback: {},
        createdAt: new Date().toISOString(),
      };

      this.echoes.unshift(echo);
      this.persistAsync(dbStore.upsertEcho(echo), 'echo');
      created.push(echo);
    }

    this.recordAudit({
      userId: user.id,
      userEmail: user.email,
      userRole: user.role,
      action: 'echo_analyze',
      queryOrTarget: params.triggerTitle,
      returnedSourceIds: created.map((e) => e.matchedDocId),
      deniedCount,
    });

    return created;
  }

  public getEchoesForUser(user: User): EchoRecord[] {
    // Echo NEVER shows a card whose source the user cannot open
    return this.echoes.filter((echo) => {
      if (!canUserAccessResource(user, echo)) return false;
      const doc = this.documents.find((d) => d.id === echo.matchedDocId);
      if (!doc || !canUserAccessResource(user, doc)) return false;
      return true;
    });
  }

  public submitEchoFeedback(user: User, echoId: string, vote: 'up' | 'down'): EchoRecord {
    const echo = this.echoes.find((e) => e.id === echoId);
    if (!echo || !canUserAccessResource(user, echo)) {
      throw new Error('Echo not found or access denied.');
    }
    const prev = echo.userFeedback[user.id];
    if (prev === vote) return echo;
    if (prev === 'up') echo.thumbsUp = Math.max(0, echo.thumbsUp - 1);
    if (prev === 'down') echo.thumbsDown = Math.max(0, echo.thumbsDown - 1);
    echo.userFeedback[user.id] = vote;
    if (vote === 'up') echo.thumbsUp += 1;
    else echo.thumbsDown += 1;
    this.persistAsync(dbStore.upsertEcho(echo), 'echo_feedback');
    return echo;
  }

  // ============================================================================
  // ACL-FILTERED READ VIEWS (Documents & Project History)
  // ============================================================================

  public getAccessibleProjects(user: User): Project[] {
    if (user.role === 'admin') return this.projects;
    return this.projects.filter((p) => user.projectIds.includes(p.id));
  }

  public getDocumentsForUser(user: User): SourceDocument[] {
    return this.documents.filter((d) => canUserAccessResource(user, d));
  }

  public getProjectHistoryForUser(user: User, projectId: string): ProjectHistoryResponse {
    const accessibleProjects = this.getAccessibleProjects(user);
    const project = accessibleProjects.find((p) => p.id === projectId);
    if (!project) {
      throw new Error('Access denied: you do not have permission to view this project history.');
    }
    return buildProjectHistory({
      user,
      project,
      allProjects: this.projects,
      documents: this.documents,
      memoryUnits: this.memoryUnits,
      conflicts: this.conflicts,
      echoes: this.echoes,
      entities: this.entities,
      relations: this.relations,
    });
  }

  public getProjectDecisionsForUser(user: User, projectId: string): ProjectDecisionsResponse {
    const accessibleProjects = this.getAccessibleProjects(user);
    const project = accessibleProjects.find((p) => p.id === projectId);
    if (!project) {
      throw new Error('Access denied: you do not have permission to view decisions for this project.');
    }
    return buildProjectDecisions({
      user,
      project,
      documents: this.documents,
      memoryUnits: this.memoryUnits,
      conflicts: this.conflicts,
    });
  }

  public getConflictsForUser(user: User): MaskedConflictView[] {
    return this.conflicts.map((conf) => {
      const docA = this.documents.find((d) => d.id === conf.sourceDocAId);
      const docB = this.documents.find((d) => d.id === conf.sourceDocBId);
      const canOpenAll =
        canUserAccessResource(user, conf) &&
        (!docA || canUserAccessResource(user, docA)) &&
        (!docB || canUserAccessResource(user, docB));

      if (!canOpenAll) {
        // Spec requirement: A conflict involving a restricted source shows ONLY
        // "a conflict exists, request access" — zero leakage of restricted topic/evidence/title!
        return {
          id: conf.id,
          masked: true,
          topic: 'Restricted Conflict',
          summary: 'A conflict exists involving a restricted source — request access from a Manager or Admin.',
          status: conf.status,
          projectId: 'restricted',
          createdAt: conf.createdAt,
        };
      }

      return {
        id: conf.id,
        masked: false,
        topic: conf.topic,
        summary: conf.summary,
        status: conf.status,
        projectId: conf.projectId,
        createdAt: conf.createdAt,
        reason: conf.reason,
        evidenceA: conf.evidenceA,
        evidenceB: conf.evidenceB,
        unitA: this.memoryUnits.find((u) => u.id === conf.unitAId),
        unitB: this.memoryUnits.find((u) => u.id === conf.unitBId),
        resolutionNote: conf.resolutionNote,
        resolvedBy: conf.resolvedBy,
        resolvedAt: conf.resolvedAt,
      };
    });
  }

  public resolveConflict(
    user: User,
    conflictId: string,
    resolutionNote: string,
    winningUnitId?: string,
  ): ConflictRecord {
    if (!canUserResolveConflicts(user)) {
      throw new Error('Only Admin and Manager roles can resolve conflicts.');
    }
    const conf = this.conflicts.find((c) => c.id === conflictId);
    if (!conf || !canUserAccessResource(user, conf)) {
      throw new Error('Conflict not found or access denied.');
    }
    const note = resolutionNote.trim();
    if (note.length < 5) {
      throw new Error('Resolution note must be at least 5 characters.');
    }
    conf.status = 'resolved';
    conf.resolutionNote = note;
    conf.resolvedBy = user.name;
    conf.resolvedAt = new Date().toISOString();

    // If a winning unit is selected, supersede the losing unit without deleting history
    if (winningUnitId && (winningUnitId === conf.unitAId || winningUnitId === conf.unitBId)) {
      const losingId = winningUnitId === conf.unitAId ? conf.unitBId : conf.unitAId;
      const losingUnit = this.memoryUnits.find((u) => u.id === losingId);
      if (losingUnit && losingUnit.validTo === null) {
        losingUnit.validTo = conf.resolvedAt;
        losingUnit.supersededBy = winningUnitId;
        this.persistAsync(dbStore.upsertMemoryUnit(losingUnit), 'conflict_supersede');
      }
    }
    this.persistAsync(dbStore.upsertConflict(conf), 'conflict_resolve');

    this.recordAudit({
      userId: user.id,
      userEmail: user.email,
      userRole: user.role,
      action: 'conflict_resolve',
      queryOrTarget: `${conf.id}: ${conf.topic}`,
      returnedSourceIds: [conf.sourceDocAId, conf.sourceDocBId],
      deniedCount: 0,
    });

    return conf;
  }

  public getEchoHighlightsForUser(user: User, projectId?: string): EchoHighlightsResponse {
    const accessibleProjects = this.getAccessibleProjects(user);
    if (projectId && projectId !== 'all' && !accessibleProjects.some((p) => p.id === projectId)) {
      throw new Error('Access denied: you do not have permission to view Echo highlights for this project.');
    }

    const accessibleDocs = new Set(this.getDocumentsForUser(user).map((d) => d.id));
    const echoes = this.getEchoesForUser(user);
    const accessibleUnits = this.memoryUnits.filter(
      (u) => canUserAccessResource(user, u) && accessibleDocs.has(u.sourceDocId),
    );

    const allHighlights = buildEchoHighlightCards({
      echoes,
      accessibleUnits,
      projects: accessibleProjects,
      currentUserId: user.id,
    });

    const filtered =
      projectId && projectId !== 'all'
        ? allHighlights.filter((h) => h.projectId === projectId)
        : allHighlights;

    return {
      highlights: filtered,
      projects: accessibleProjects.map((p) => ({ id: p.id, name: p.name })),
    };
  }

  public async getKnowledgeGraphForUser(
    user: User,
    projectId?: string,
  ): Promise<KnowledgeGraphResponse> {
    const accessibleProjects = this.getAccessibleProjects(user);
    if (projectId && projectId !== 'all' && !accessibleProjects.some((p) => p.id === projectId)) {
      throw new Error('Access denied: you do not have permission to view this project graph.');
    }

    const accessibleDocs = this.getDocumentsForUser(user).filter(
      (d) => !projectId || projectId === 'all' || d.projectId === projectId || d.projectId === 'org-public',
    );
    const permittedDatasets = Array.from(
      new Map(
        accessibleDocs.map((d) => [d.datasetId, { datasetId: d.datasetId, projectId: d.projectId }]),
      ).values(),
    );

    const health = await cogneeClient.healthCheck();
    const liveGraph = await cogneeClient.getKnowledgeGraph({
      user,
      permittedDatasets,
    });

    if (liveGraph && liveGraph.nodes.length > 0) {
      return {
        source: 'cognee_rest',
        cogneeReachable: true,
        cogneeBaseUrl: health.baseUrl,
        detail: 'Loaded live knowledge graph from Cognee REST API (/api/v1/datasets/{id}/graph).',
        nodes: liveGraph.nodes,
        edges: liveGraph.edges,
        projects: accessibleProjects.map((p) => ({ id: p.id, name: p.name })),
      };
    }

    // Seamless ACL-filtered local graph fallback (works on Render Free where Cognee is disabled)
    const internal = this.getInternalGraphForUser(user);
    const allAccessibleDocs = this.getDocumentsForUser(user);
    const accessibleDocMap = new Map(allAccessibleDocs.map((d) => [d.id, d]));

    let entities = internal.entities.map((e) => ({ ...e, sourceDocIds: [...e.sourceDocIds] }));
    let relations = internal.relations.map((r) => ({ ...r }));

    if (projectId && projectId !== 'all') {
      const projectEntityIds = new Set(
        entities.filter((e) => e.projectId === projectId).map((e) => e.id),
      );
      relations = relations.filter(
        (r) =>
          r.projectId === projectId ||
          projectEntityIds.has(r.sourceEntityId) ||
          projectEntityIds.has(r.targetEntityId),
      );
      const referencedIds = new Set<string>(projectEntityIds);
      for (const r of relations) {
        referencedIds.add(r.sourceEntityId);
        referencedIds.add(r.targetEntityId);
      }
      entities = entities.filter((e) => referencedIds.has(e.id));
    }

    // Dynamic ACL-safe link & description enrichment so ingested or hydrated entities never appear orphaned
    const entityById = new Map(entities.map((e) => [e.id, e]));
    const projectHubByProjId = new Map<string, GraphEntity>();
    for (const e of entities) {
      if (e.type === 'project') {
        projectHubByProjId.set(e.projectId, e);
      }
    }

    // Ensure every project referenced by visible non-person entities has a visible project hub
    const visibleProjectIds = new Set(
      entities.filter((e) => e.type !== 'person').map((e) => e.projectId),
    );
    for (const pid of visibleProjectIds) {
      if (projectHubByProjId.has(pid)) continue;
      if (pid === 'org-public') {
        const orgHub: GraphEntity = {
          id: 'ent-proj-org-public',
          name: 'Org Public',
          type: 'project',
          projectId: 'org-public',
          aclRoles: ['admin', 'manager', 'member', 'viewer'],
          aclLevel: 'public',
          sourceDocIds: [],
          description: 'Organization-wide engineering policies and shared handbooks.',
        };
        entities.push(orgHub);
        entityById.set(orgHub.id, orgHub);
        projectHubByProjId.set('org-public', orgHub);
      } else {
        const proj = accessibleProjects.find((p) => p.id === pid);
        if (proj) {
          const hub: GraphEntity = {
            id: `ent-proj-${proj.id}`,
            name: proj.name,
            type: 'project',
            projectId: proj.id,
            aclRoles: ['admin', 'manager', 'member', 'viewer'],
            aclLevel: 'public',
            sourceDocIds: [],
            description: proj.description,
          };
          entities.push(hub);
          entityById.set(hub.id, hub);
          projectHubByProjId.set(proj.id, hub);
        }
      }
    }

    const existingEdgeKeys = new Set<string>(
      relations.map((r) => `${r.sourceEntityId}->${r.targetEntityId}`),
    );
    const appendDynamicEdge = (
      sourceId: string,
      targetId: string,
      label: string,
      projId: string,
      docId: string,
    ) => {
      if (sourceId === targetId) return;
      if (!entityById.has(sourceId) || !entityById.has(targetId)) return;
      if (existingEdgeKeys.has(`${sourceId}->${targetId}`) || existingEdgeKeys.has(`${targetId}->${sourceId}`)) {
        return;
      }
      existingEdgeKeys.add(`${sourceId}->${targetId}`);
      relations.push({
        id: `rel-dyn-${relations.length + 1}`,
        sourceEntityId: sourceId,
        targetEntityId: targetId,
        relation: label,
        projectId: projId,
        aclRoles: [...user.role === 'admin' ? ['admin'] : [user.role]] as Role[],
        aclLevel: 'public',
        sourceDocId: docId,
      });
    };

    // Link each visible project hub to its owner person entity when visible
    for (const [pid, hub] of projectHubByProjId.entries()) {
      const proj = accessibleProjects.find((p) => p.id === pid);
      const ownerUser = proj ? this.users.find((u) => u.id === proj.ownerId) : undefined;
      if (!ownerUser || !proj) continue;
      const ownerEnt = entities.find(
        (p) =>
          p.type === 'person' &&
          (p.name.toLowerCase() === ownerUser.name.toLowerCase() ||
            (p.email && p.email.toLowerCase() === ownerUser.email.toLowerCase())),
      );
      if (ownerEnt) {
        appendDynamicEdge(ownerEnt.id, hub.id, 'MANAGES', proj.id, hub.sourceDocIds[0] || '');
      }
    }

    const accessibleUnits = this.memoryUnits.filter(
      (u) => canUserAccessResource(user, u) && accessibleDocMap.has(u.sourceDocId),
    );
    const unitById = new Map(accessibleUnits.map((u) => [u.id, u]));

    // 1. Link unit entities to their project hub, author/owner, extends/supersedes, and same-doc peers
    const entitiesByDocId = new Map<string, GraphEntity[]>();
    for (const ent of entities) {
      for (const docId of ent.sourceDocIds) {
        const list = entitiesByDocId.get(docId) || [];
        list.push(ent);
        entitiesByDocId.set(docId, list);
      }
    }

    for (const ent of entities) {
      if (ent.type === 'project') continue;
      const unitId = ent.id.startsWith('ent-') ? ent.id.slice(4) : '';
      const unit = unitId ? unitById.get(unitId) : undefined;
      const primaryDoc = ent.sourceDocIds.map((id) => accessibleDocMap.get(id)).find(Boolean);

      if (unit && !ent.description) {
        ent.description = unit.summary;
      } else if (!ent.description && primaryDoc) {
        ent.description = primaryDoc.content.slice(0, 220);
      }

      const hub = projectHubByProjId.get(ent.projectId);
      if (hub && ent.type !== 'person') {
        const relLabel =
          ent.type === 'decision'
            ? 'DECIDED'
            : ent.type === 'problem'
              ? 'REPORTED'
              : ent.type === 'solution'
                ? 'SOLVED_IN'
                : ent.type === 'deadline'
                  ? 'HAS_DEADLINE'
                  : 'DOCUMENTED';
        appendDynamicEdge(hub.id, ent.id, relLabel, ent.projectId, primaryDoc?.id || '');
      }

      if (unit && primaryDoc) {
        const ownerLower = (unit.owner || primaryDoc.author.replace(/<[^>]+>/g, '')).trim().toLowerCase();
        const person = entities.find(
          (p) =>
            p.type === 'person' &&
            (p.name.toLowerCase() === ownerLower ||
              (p.email &&
                (ownerLower.includes(p.email.toLowerCase()) ||
                  primaryDoc.author.toLowerCase().includes(p.email.toLowerCase())))),
        );
        if (person) {
          appendDynamicEdge(
            person.id,
            ent.id,
            unit.type === 'decision' ? 'AUTHORED' : 'OWNED',
            ent.projectId,
            primaryDoc.id,
          );
        }

        if (unit.extendsId && entityById.has(`ent-${unit.extendsId}`)) {
          appendDynamicEdge(ent.id, `ent-${unit.extendsId}`, 'EXTENDS', ent.projectId, primaryDoc.id);
        }
        if (unit.supersededBy && entityById.has(`ent-${unit.supersededBy}`)) {
          appendDynamicEdge(`ent-${unit.supersededBy}`, ent.id, 'SUPERSEDES', ent.projectId, primaryDoc.id);
        }
      }
    }

    // 2. Connect entities sharing an accessible document (e.g. Problem -> Solution / Decision -> Deadline)
    for (const [docId, docEnts] of entitiesByDocId.entries()) {
      const nonProject = docEnts.filter((e) => e.type !== 'project' && e.type !== 'person');
      for (let i = 0; i < nonProject.length - 1; i++) {
        const a = nonProject[i];
        const b = nonProject[i + 1];
        if (a.type === 'problem' && b.type === 'solution') {
          appendDynamicEdge(b.id, a.id, 'RESOLVES', a.projectId, docId);
        } else if (a.type === 'problem' && b.type === 'decision') {
          appendDynamicEdge(b.id, a.id, 'ADDRESSES', a.projectId, docId);
        } else {
          appendDynamicEdge(a.id, b.id, 'SAME_SOURCE', a.projectId, docId);
        }
      }
    }

    // 3. Connect ACL-safe open/resolved conflicts between visible unit entities
    for (const conf of this.conflicts) {
      if (
        canUserAccessResource(user, conf) &&
        accessibleDocMap.has(conf.sourceDocAId) &&
        accessibleDocMap.has(conf.sourceDocBId)
      ) {
        const entA = `ent-${conf.unitAId}`;
        const entB = `ent-${conf.unitBId}`;
        if (entityById.has(entA) && entityById.has(entB)) {
          appendDynamicEdge(entB, entA, 'CONTRADICTS', conf.projectId, conf.sourceDocBId);
        }
      }
    }

    // 4. Final orphan check: link any remaining disconnected entity to its project hub or doc peer
    const connectedIds = new Set<string>();
    for (const r of relations) {
      connectedIds.add(r.sourceEntityId);
      connectedIds.add(r.targetEntityId);
    }
    for (const ent of entities) {
      if (connectedIds.has(ent.id)) continue;
      if (ent.type === 'person') {
        const firstDoc = ent.sourceDocIds.map((id) => accessibleDocMap.get(id)).find(Boolean);
        const targetHub = firstDoc ? projectHubByProjId.get(firstDoc.projectId) : undefined;
        if (targetHub && firstDoc) {
          appendDynamicEdge(ent.id, targetHub.id, 'CONTRIBUTES_TO', firstDoc.projectId, firstDoc.id);
        }
      } else if (ent.type !== 'project') {
        const hub = projectHubByProjId.get(ent.projectId);
        if (hub) {
          appendDynamicEdge(hub.id, ent.id, 'CONTAINS', ent.projectId, ent.sourceDocIds[0] || '');
        }
      }
    }

    const nodes: KnowledgeGraphNode[] = entities.map((e) => {
      const sourceDocs = e.sourceDocIds
        .map((id) => accessibleDocMap.get(id))
        .filter((d): d is SourceDocument => Boolean(d))
        .map((d) => ({
          id: d.id,
          title: d.title,
          source: d.source,
          timestamp: d.timestamp,
          aclLevel: d.aclLevel,
        }));

      return {
        id: e.id,
        label: e.name,
        type: e.type,
        projectId: e.projectId,
        description: e.description,
        sourceDocIds: e.sourceDocIds,
        sourceDocs: sourceDocs.length > 0 ? sourceDocs : undefined,
        aclLevel: e.aclLevel,
      };
    });

    const edges: KnowledgeGraphEdge[] = relations.map((r) => ({
      id: r.id,
      source: r.sourceEntityId,
      target: r.targetEntityId,
      label: r.relation,
      projectId: r.projectId,
      sourceDocId: r.sourceDocId,
    }));

    return {
      source: 'local_graph_fallback',
      cogneeReachable: health.reachable,
      cogneeBaseUrl: health.baseUrl,
      detail: health.reachable
        ? 'Cognee returned an empty graph; showing ACL-filtered organizational memory graph.'
        : 'Cognee service offline in current runtime; showing ACL-filtered organizational memory graph.',
      nodes,
      edges,
      projects: accessibleProjects.map((p) => ({ id: p.id, name: p.name })),
    };
  }

  // Internal ACL-filtered entity/relation helper retained for retrieval & node drawer inspection
  public getInternalGraphForUser(user: User): { entities: GraphEntity[]; relations: GraphRelation[] } {
    const accessibleDocIds = new Set(this.getDocumentsForUser(user).map((d) => d.id));
    const entities = this.entities
      .filter((e) => canUserAccessResource(user, e))
      .map((e) => ({
        ...e,
        sourceDocIds: e.sourceDocIds.filter((id) => accessibleDocIds.has(id)),
      }));
    const entityIds = new Set(entities.map((e) => e.id));
    const relations = this.relations.filter(
      (r) =>
        canUserAccessResource(user, r) &&
        entityIds.has(r.sourceEntityId) &&
        entityIds.has(r.targetEntityId) &&
        accessibleDocIds.has(r.sourceDocId),
    );
    return { entities, relations };
  }

  public async syncConnector(user: User, connectorId: ConnectorId): Promise<{
    connector: ConnectorStatus;
    ingested: number;
    skipped: number;
  }> {
    if (user.role === 'viewer') {
      throw new Error('Viewer role cannot trigger connector sync.');
    }
    const conn = this.connectors.find((c) => c.id === connectorId);
    if (!conn) throw new Error(`Unknown connector: ${connectorId}`);

    conn.status = 'syncing';
    try {
      const { mode, records } = await fetchConnectorRecords(connectorId);
      conn.mode = mode;
      let ingested = 0;
      let skipped = 0;
      for (const rec of records) {
        if (!canUserWriteProject(user, rec.project, rec.aclLevel)) {
          skipped++;
          continue;
        }
        const res = await this.ingestRecord(user, rec);
        if (res.status === 'ingested') ingested++;
        else skipped++;
      }
      conn.lastSyncAt = new Date().toISOString();
      conn.syncedCount += ingested;
      conn.skippedUnchangedCount += skipped;
      conn.status = 'synced';
      conn.lastError = undefined;
      this.persistAsync(dbStore.upsertConnector(conn), 'connector_sync');

      this.recordAudit({
        userId: user.id,
        userEmail: user.email,
        userRole: user.role,
        action: 'connector_sync',
        queryOrTarget: `${connectorId} (${mode}): +${ingested}, skipped ${skipped}`,
        returnedSourceIds: [],
        deniedCount: 0,
      });

      return { connector: conn, ingested, skipped };
    } catch (err) {
      conn.status = 'error';
      conn.lastError = err instanceof Error ? err.message : String(err);
      throw err;
    }
  }

  public createProject(
    user: User,
    input: { name: string; code?: string; description?: string },
  ): Project {
    if (user.role === 'viewer') {
      throw new Error('Access denied: Viewer role cannot add projects.');
    }

    const trimmedName = (input.name || '').trim();
    if (trimmedName.length < 2 || trimmedName.length > 80) {
      throw new Error('Project name must be between 2 and 80 characters.');
    }

    const baseSlug = trimmedName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'workspace';

    const prefixed = baseSlug.startsWith('project-') ? baseSlug : `project-${baseSlug}`;
    let id = prefixed;
    let suffix = 2;
    while (id === 'org-public' || this.projects.some((p) => p.id === id)) {
      id = `${prefixed}-${suffix++}`;
    }

    const rawCode = (input.code || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    const derivedCode =
      rawCode.slice(0, 8) ||
      trimmedName
        .replace(/^project\s+/i, '')
        .split(/\s+/)
        .map((w) => w[0] || '')
        .join('')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 4) ||
      'PRJ';

    const project: Project = {
      id,
      name: trimmedName,
      code: derivedCode,
      description:
        (input.description || '').trim() ||
        `Workspace knowledge corpus and decision lineage for ${trimmedName}.`,
      datasetId: `ds-${id}`,
      restrictedDatasetId: `ds-${id}-restricted`,
      ownerId: user.id,
      createdAt: new Date().toISOString(),
    };

    this.projects.push(project);
    if (!user.projectIds.includes(project.id)) {
      user.projectIds.push(project.id);
      this.persistAsync(dbStore.upsertUser(user), 'project_creator_grant');
    }
    this.persistAsync(dbStore.upsertProject(project), 'project_create');

    const projEntity: GraphEntity = {
      id: `ent-proj-${project.id}`,
      name: project.name,
      type: 'project',
      projectId: project.id,
      aclRoles: ['admin', 'manager', 'member', 'viewer'],
      aclLevel: 'public',
      sourceDocIds: [],
      description: project.description,
    };
    this.entities.push(projEntity);
    this.persistAsync(dbStore.upsertEntity(projEntity), 'entity_project_create');

    this.recordAudit({
      userId: user.id,
      userEmail: user.email,
      userRole: user.role,
      action: 'admin_update',
      queryOrTarget: `Created project "${project.name}" (${project.code})`,
      returnedSourceIds: [],
      deniedCount: 0,
    });

    return project;
  }

  public removeProject(
    user: User,
    projectId: string,
  ): { removedProject: Project; removedDocumentCount: number } {
    if (user.role === 'viewer') {
      throw new Error('Access denied: Viewer role cannot remove projects.');
    }

    const idx = this.projects.findIndex((p) => p.id === projectId);
    if (idx === -1) {
      throw new Error('Project not found.');
    }

    const target = this.projects[idx];
    if (user.role === 'member' && target.ownerId !== user.id) {
      throw new Error('Access denied: Members can only remove projects they created.');
    }

    this.projects.splice(idx, 1);

    const removedDocIds = new Set(
      this.documents.filter((d) => d.projectId === projectId).map((d) => d.id),
    );
    const removedUnitIds = new Set(
      this.memoryUnits
        .filter((u) => u.projectId === projectId || removedDocIds.has(u.sourceDocId))
        .map((u) => u.id),
    );
    const removedEntityIds = new Set(
      this.entities.filter((e) => e.projectId === projectId).map((e) => e.id),
    );

    this.documents = this.documents.filter((d) => !removedDocIds.has(d.id));
    this.memoryUnits = this.memoryUnits
      .filter((u) => !removedUnitIds.has(u.id))
      .map((u) => ({
        ...u,
        supersededBy: u.supersededBy && removedUnitIds.has(u.supersededBy) ? null : u.supersededBy,
        extendsId: u.extendsId && removedUnitIds.has(u.extendsId) ? null : u.extendsId,
      }));
    this.conflicts = this.conflicts.filter(
      (c) =>
        c.projectId !== projectId &&
        !removedDocIds.has(c.sourceDocAId) &&
        !removedDocIds.has(c.sourceDocBId) &&
        !removedUnitIds.has(c.unitAId) &&
        !removedUnitIds.has(c.unitBId),
    );
    this.echoes = this.echoes.filter(
      (e) =>
        e.projectId !== projectId &&
        e.triggerProjectId !== projectId &&
        e.matchedProjectId !== projectId &&
        !removedDocIds.has(e.matchedDocId),
    );
    this.entities = this.entities
      .filter((e) => !removedEntityIds.has(e.id))
      .map((e) => ({
        ...e,
        sourceDocIds: e.sourceDocIds.filter((id) => !removedDocIds.has(id)),
      }));
    this.relations = this.relations.filter(
      (r) =>
        r.projectId !== projectId &&
        !removedDocIds.has(r.sourceDocId) &&
        !removedEntityIds.has(r.sourceEntityId) &&
        !removedEntityIds.has(r.targetEntityId),
    );

    for (const u of this.users) {
      u.projectIds = u.projectIds.filter((id) => id !== projectId);
    }

    this.persistAsync(dbStore.deleteProject(projectId), 'project_delete');
    this.recordAudit({
      userId: user.id,
      userEmail: user.email,
      userRole: user.role,
      action: 'admin_update',
      queryOrTarget: `Removed project "${target.name}" (${target.code})`,
      returnedSourceIds: [],
      deniedCount: 0,
    });

    return {
      removedProject: target,
      removedDocumentCount: removedDocIds.size,
    };
  }

  public updateUserAccess(
    adminUser: User,
    targetUserId: string,
    updates: { role?: Role; projectIds?: string[] },
  ): PublicUser {
    if (adminUser.role !== 'admin') {
      throw new Error('Only Admin users can modify roles and project memberships.');
    }
    const target = this.users.find((u) => u.id === targetUserId);
    if (!target) throw new Error('Target user not found.');
    if (updates.role) target.role = updates.role;
    if (updates.projectIds) {
      const validIds = new Set(this.projects.map((p) => p.id));
      target.projectIds = updates.projectIds.filter((id) => validIds.has(id));
    }
    this.persistAsync(dbStore.upsertUser(target), 'admin_user_update');
    this.recordAudit({
      userId: adminUser.id,
      userEmail: adminUser.email,
      userRole: adminUser.role,
      action: 'admin_update',
      queryOrTarget: `Updated ${target.email}: role=${target.role}, projects=[${target.projectIds.join(',')}]`,
      returnedSourceIds: [],
      deniedCount: 0,
    });
    return this.toPublicUser(target);
  }

  /**
   * Delete a chat session owned by the authenticated user and persist the deletion.
   */
  public deleteChatSession(
    user: User,
    sessionId: string,
  ): { removedSessionId: string; remainingCount: number } {
    const cleanId = sessionId.trim();
    if (!cleanId) {
      throw new Error('Chat session ID is required.');
    }
    const index = this.chatSessions.findIndex((s) => s.id === cleanId);
    if (index === -1) {
      throw new Error('Chat session not found.');
    }
    const session = this.chatSessions[index];
    if (session.userId !== user.id) {
      throw new Error('Access denied: cannot delete another user chat session.');
    }
    this.chatSessions.splice(index, 1);
    this.persistAsync(dbStore.deleteChatSession(cleanId, user.id), 'chat_session_delete');
    const remainingCount = this.chatSessions.filter((s) => s.userId === user.id).length;
    return { removedSessionId: cleanId, remainingCount };
  }
}

export const engine = new EchoHiveEngine();
