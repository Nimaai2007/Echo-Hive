import crypto from 'node:crypto';
import type {
  AclLevel,
  AuditLogEntry,
  ChatMessage,
  ChatSession,
  ConflictRecord,
  ConnectorId,
  ConnectorRecord,
  ConnectorStatus,
  EchoRecord,
  GraphEntity,
  GraphRelation,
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
        userEmail: 'elena.manager@meridian-labs.io',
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
        userEmail: 'priya.viewer@meridian-labs.io',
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

  private upsertEntitiesForUnit(doc: SourceDocument, unit: MemoryUnit): void {
    const unitEntityId = `ent-${unit.id}`;
    const entityType: GraphEntity['type'] =
      unit.type === 'project_update' ? 'file' : unit.type;

    const newEnt: GraphEntity = {
      id: unitEntityId,
      name: unit.title.slice(0, 60),
      type: entityType,
      projectId: doc.projectId,
      aclRoles: [...doc.aclRoles],
      aclLevel: doc.aclLevel,
      sourceDocIds: [doc.id],
      description: unit.summary.slice(0, 180),
    };
    this.entities.push(newEnt);
    this.persistAsync(dbStore.upsertEntity(newEnt), 'entity');

    const projectEnt = this.entities.find(
      (e) => e.type === 'project' && e.projectId === doc.projectId,
    );
    if (projectEnt) {
      const strict = strictestAcl(projectEnt, doc);
      const newRel: GraphRelation = {
        id: `rel-${crypto.randomUUID().slice(0, 8)}`,
        sourceEntityId: projectEnt.id,
        targetEntityId: unitEntityId,
        relation: unit.type === 'decision' ? 'DECIDED' : unit.type === 'problem' ? 'REPORTED' : 'DOCUMENTED',
        projectId: doc.projectId,
        aclRoles: strict.aclRoles,
        aclLevel: strict.aclLevel,
        sourceDocId: doc.id,
      };
      this.relations.push(newRel);
      this.persistAsync(dbStore.upsertRelation(newRel), 'relation');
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

  public async answerChatQuery(params: {
    user: User;
    sessionId?: string;
    question: string;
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

    const recentQuestions = session.messages
      .filter((m) => m.role === 'user')
      .map((m) => m.content)
      .slice(-3);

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
}

export const engine = new EchoHiveEngine();
