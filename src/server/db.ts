import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import type {
  AclLevel,
  AuditLogEntry,
  ChatSession,
  ConflictRecord,
  ConnectorId,
  ConnectorStatus,
  EchoRecord,
  GraphEntity,
  GraphRelation,
  MemoryUnit,
  MemoryUnitType,
  Project,
  Role,
  SourceDocument,
  User,
} from '../shared/types';
import { tokenize } from './cognee_client';
import { computeLocalEmbedding, EMBEDDING_DIMENSIONS, llmClient } from './llm_client';

/**
 * Parameterized SQL-level RBAC predicate enforced BEFORE rows are scored or sent to the LLM.
 * Parameters: $1 = user.role (TEXT), $2 = user.projectIds (TEXT[])
 */
export const SQL_ACL_PREDICATE =
  `($1 = 'admin' OR ($1 = ANY(acl_roles) AND (project_id = 'org-public' OR project_id = ANY($2::text[]))))`;

export interface DatabaseStatus {
  mode: 'postgres_pgvector' | 'in_memory_fallback';
  configured: boolean;
  connected: boolean;
  embeddingModel: string;
  embeddingDimensions: number;
  detail: string;
  counts: {
    documents: number;
    embeddedDocuments: number;
    memoryUnits: number;
    conflicts: number;
    echoes: number;
    chatSessions: number;
  };
}

export interface HydratedEngineState {
  projects: Project[];
  users: User[];
  documents: SourceDocument[];
  memoryUnits: MemoryUnit[];
  conflicts: ConflictRecord[];
  echoes: EchoRecord[];
  entities: GraphEntity[];
  relations: GraphRelation[];
  connectors: ConnectorStatus[];
  chatSessions: ChatSession[];
  auditLogs: AuditLogEntry[];
}

export interface SqlDocumentSearchHit {
  docId: string;
  docTitle: string;
  uri: string;
  projectId: string;
  datasetId: string;
  span: string;
  score: number;
  backend: 'postgres_hybrid';
}

function toVectorLiteral(vec: number[]): string {
  return `[${vec.map((n) => (Number.isFinite(n) ? Number(n).toFixed(6) : '0')).join(',')}]`;
}

function extractBestSpan(content: string, terms: string[]): string {
  const sentences = content
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .filter((s) => s.trim().length > 10);

  if (sentences.length === 0) return content.slice(0, 360);

  const lowerTerms = terms.map((t) => t.toLowerCase());
  const scored = sentences.map((s, idx) => {
    const lower = s.toLowerCase();
    let hits = 0;
    for (const qt of lowerTerms) {
      if (lower.includes(qt)) hits++;
    }
    return { s, idx, hits };
  });

  scored.sort((a, b) => b.hits - a.hits || a.idx - b.idx);
  const picked = scored
    .slice(0, 2)
    .sort((a, b) => a.idx - b.idx)
    .map((x) => x.s)
    .join(' ');
  return picked.trim().slice(0, 420);
}

/**
 * Optional PostgreSQL + pgvector persistence & hybrid SQL retriever.
 * Activates automatically when DATABASE_URL is configured and reachable;
 * cleanly stays in in-memory fallback mode otherwise.
 */
export class PostgresStore {
  private pool: Pool | null = null;
  private connected = false;
  private lastError: string | null = null;

  public isConfigured(): boolean {
    return Boolean((process.env.DATABASE_URL || '').trim());
  }

  public isConnected(): boolean {
    return this.connected && this.pool !== null;
  }

  private async runSchemaAndMigrations(pool: Pool): Promise<void> {
    const schemaPath = path.resolve(process.cwd(), 'db', 'schema.sql');
    if (fs.existsSync(schemaPath)) {
      const sql = fs.readFileSync(schemaPath, 'utf8');
      await pool.query(sql);
    }

    // Idempotent column & index migrations for pre-existing databases
    const migrations = [
      `ALTER TABLE source_documents ADD COLUMN IF NOT EXISTS embedding_model TEXT`,
      `CREATE INDEX IF NOT EXISTS idx_docs_fts ON source_documents USING GIN (to_tsvector('english', COALESCE(title, '') || ' ' || COALESCE(content, '')))`,
      `ALTER TABLE memory_units ADD COLUMN IF NOT EXISTS source_title TEXT`,
      `ALTER TABLE memory_units ADD COLUMN IF NOT EXISTS source_uri TEXT`,
      `ALTER TABLE memory_units ADD COLUMN IF NOT EXISTS extends_id TEXT`,
      `ALTER TABLE echoes ADD COLUMN IF NOT EXISTS matched_doc_title TEXT`,
      `ALTER TABLE echoes ADD COLUMN IF NOT EXISTS matched_doc_uri TEXT`,
      `ALTER TABLE echoes ADD COLUMN IF NOT EXISTS matched_period TEXT`,
      `ALTER TABLE echoes ADD COLUMN IF NOT EXISTS user_feedback JSONB NOT NULL DEFAULT '{}'::jsonb`,
      `ALTER TABLE projects ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `ALTER TABLE memory_units ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `ALTER TABLE conflicts ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `ALTER TABLE echoes ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `ALTER TABLE entities ADD COLUMN IF NOT EXISTS description TEXT`,
    ];

    for (const stmt of migrations) {
      await pool.query(stmt);
    }
  }

  /**
   * Connects to PostgreSQL when DATABASE_URL is present, runs schema migrations,
   * seeds empty databases, hydrates existing rows, and triggers automatic
   * re-embedding if the active embedding model changed.
   */
  public async init(seedState: HydratedEngineState): Promise<HydratedEngineState | null> {
    const databaseUrl = (process.env.DATABASE_URL || '').trim();
    if (!databaseUrl) {
      this.connected = false;
      this.lastError = null;
      return null;
    }

    const pool = new Pool({
      connectionString: databaseUrl,
      max: 10,
      connectionTimeoutMillis: Math.max(4000, Number(process.env.DB_CONNECT_TIMEOUT_MS || 15000)),
      idleTimeoutMillis: 30000,
    });

    try {
      await pool.query('SELECT 1');
      await this.runSchemaAndMigrations(pool);
      this.pool = pool;
      this.connected = true;
      this.lastError = null;

      const countRes = await pool.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM projects');
      const existingProjects = Number(countRes.rows[0]?.cnt || 0);

      if (existingProjects === 0) {
        await this.seedDatabase(seedState);
      }

      await this.reembedIfProviderUpgraded();
      return await this.hydrateAll();
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      console.warn(`[db] PostgreSQL unavailable (${this.lastError}); using in-memory fallback.`);
      this.connected = false;
      try {
        await pool.end();
      } catch {
        // Ignore pool close errors
      }
      this.pool = null;
      return null;
    }
  }

  private async seedDatabase(state: HydratedEngineState): Promise<void> {
    if (!this.pool) return;

    for (const p of state.projects) {
      await this.pool.query(
        `INSERT INTO projects (id, name, code, description, dataset_id, restricted_dataset_id, owner_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO NOTHING`,
        [p.id, p.name, p.code, p.description, p.datasetId, p.restrictedDatasetId, p.ownerId],
      );
    }

    for (const u of state.users) {
      await this.upsertUser(u);
    }

    for (const doc of state.documents) {
      await this.upsertDocument(doc);
    }

    // Insert units without superseded_by/extends_id first to satisfy self-FK ordering, then link
    for (const unit of state.memoryUnits) {
      await this.upsertMemoryUnit({ ...unit, supersededBy: null, extendsId: undefined });
    }
    for (const unit of state.memoryUnits) {
      if (unit.supersededBy || unit.extendsId) {
        await this.upsertMemoryUnit(unit);
      }
    }

    for (const conflict of state.conflicts) {
      await this.upsertConflict(conflict);
    }

    for (const echo of state.echoes) {
      await this.upsertEcho(echo);
    }

    for (const entity of state.entities) {
      await this.upsertEntity(entity);
    }

    for (const rel of state.relations) {
      await this.upsertRelation(rel);
    }

    for (const conn of state.connectors) {
      await this.upsertConnector(conn);
    }

    for (const log of state.auditLogs) {
      await this.insertAuditLog(log);
    }
  }

  public async reembedIfProviderUpgraded(): Promise<number> {
    if (!this.pool || !this.connected) return 0;
    const targetModel = llmClient.getActiveEmbeddingModel();

    const stale = await this.pool.query<{ id: string; title: string; content: string }>(
      `SELECT id, title, content
       FROM source_documents
       WHERE embedding IS NULL OR embedding_model IS NULL OR embedding_model <> $1`,
      [targetModel],
    );

    let updated = 0;
    for (const row of stale.rows) {
      try {
        const emb = await llmClient.embedText(`${row.title}\n\n${row.content}`);
        await this.pool.query(
          `UPDATE source_documents
           SET embedding = $1::vector, embedding_model = $2
           WHERE id = $3`,
          [toVectorLiteral(emb.vector), emb.model, row.id],
        );
        updated++;
      } catch (err) {
        console.warn(`[db] Re-embedding skipped for ${row.id}:`, String(err));
      }
    }
    return updated;
  }

  public async hydrateAll(): Promise<HydratedEngineState> {
    if (!this.pool) {
      throw new Error('PostgresStore pool not initialized.');
    }

    const [
      projRes,
      userRes,
      docRes,
      unitRes,
      confRes,
      echoRes,
      entRes,
      relRes,
      connRes,
      sessRes,
      auditRes,
    ] = await Promise.all([
      this.pool.query(`SELECT id, name, code, description, dataset_id, restricted_dataset_id, owner_id, created_at FROM projects ORDER BY id`),
      this.pool.query(`SELECT id, name, email, role, project_ids, cognee_user_id, cognee_principal_id, password_hash, encrypted_cognee_token, created_at FROM users ORDER BY id`),
      this.pool.query(`SELECT id, title, source, uri, version_hash, author, timestamp, content, project_id, dataset_id, acl_roles, acl_level, mime_type, redacted_pii_count, retrieval_count, ingested_at FROM source_documents ORDER BY ingested_at DESC`),
      this.pool.query(`SELECT id, type, topic, title, summary, rationale, alternatives, owner, due_date, source_doc_id, source_title, source_uri, source_span, confidence, valid_from, valid_to, superseded_by, extends_id, project_id, dataset_id, acl_roles, acl_level, created_at FROM memory_units ORDER BY valid_from DESC`),
      this.pool.query(`SELECT id, topic, summary, unit_a_id, unit_b_id, source_doc_a_id, source_doc_b_id, reason, evidence_a, evidence_b, project_id, acl_roles, acl_level, status, resolution_note, resolved_by, resolved_at, created_at FROM conflicts ORDER BY created_at DESC`),
      this.pool.query(`SELECT id, trigger_type, trigger_title, trigger_project_id, matched_unit_id, matched_doc_id, matched_doc_title, matched_doc_uri, matched_project_id, matched_period, relevance_score, why_this_matters, source_span, category, project_id, acl_roles, acl_level, thumbs_up, thumbs_down, user_feedback, created_at FROM echoes ORDER BY created_at DESC`),
      this.pool.query(`SELECT id, name, type, email, project_id, acl_roles, acl_level, source_doc_ids FROM entities ORDER BY id`),
      this.pool.query(`SELECT id, source_entity_id, target_entity_id, relation, project_id, acl_roles, acl_level, source_doc_id FROM relations ORDER BY id`),
      this.pool.query(`SELECT id, name, mode, description, last_sync_at, synced_count, skipped_unchanged_count FROM connectors ORDER BY id`),
      this.pool.query(`SELECT id, user_id, title, messages, created_at, updated_at FROM chat_sessions ORDER BY updated_at DESC`),
      this.pool.query(`SELECT id, user_id, user_email, user_role, action, query_or_target, returned_source_ids, denied_count, created_at FROM audit_logs ORDER BY created_at DESC LIMIT 500`),
    ]);

    const docLookup = new Map<string, { title: string; uri: string }>();
    const documents: SourceDocument[] = docRes.rows.map((r) => {
      docLookup.set(r.id, { title: r.title, uri: r.uri });
      return {
        id: r.id,
        title: r.title,
        source: r.source,
        uri: r.uri,
        versionHash: r.version_hash,
        author: r.author,
        timestamp: new Date(r.timestamp).toISOString(),
        content: r.content,
        projectId: r.project_id,
        datasetId: r.dataset_id,
        aclRoles: r.acl_roles as Role[],
        aclLevel: r.acl_level as AclLevel,
        mimeType: r.mime_type,
        redactedPiiCount: Number(r.redacted_pii_count || 0),
        retrievalCount: Number(r.retrieval_count || 0),
        ingestedAt: new Date(r.ingested_at).toISOString(),
      };
    });

    const memoryUnits: MemoryUnit[] = unitRes.rows.map((r) => {
      const docMeta = docLookup.get(r.source_doc_id);
      return {
        id: r.id,
        type: r.type as MemoryUnitType,
        topic: r.topic,
        title: r.title,
        summary: r.summary,
        rationale: r.rationale || undefined,
        alternatives: r.alternatives || undefined,
        owner: r.owner || undefined,
        dueDate: r.due_date ? new Date(r.due_date).toISOString().slice(0, 10) : undefined,
        sourceDocId: r.source_doc_id,
        sourceTitle: r.source_title || docMeta?.title || r.source_doc_id,
        sourceUri: r.source_uri || docMeta?.uri || '',
        sourceSpan: r.source_span,
        confidence: Number(r.confidence),
        validFrom: new Date(r.valid_from).toISOString(),
        validTo: r.valid_to ? new Date(r.valid_to).toISOString() : null,
        supersededBy: r.superseded_by || null,
        extendsId: r.extends_id || undefined,
        projectId: r.project_id,
        datasetId: r.dataset_id,
        aclRoles: r.acl_roles as Role[],
        aclLevel: r.acl_level as AclLevel,
        createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date(r.valid_from).toISOString(),
      };
    });

    return {
      projects: projRes.rows.map((r) => ({
        id: r.id,
        name: r.name,
        code: r.code,
        description: r.description,
        datasetId: r.dataset_id,
        restrictedDatasetId: r.restricted_dataset_id,
        ownerId: r.owner_id,
        createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
      })),
      users: userRes.rows.map((r) => ({
        id: r.id,
        name: r.name,
        email: r.email,
        role: r.role as Role,
        projectIds: r.project_ids || [],
        cogneeUserId: r.cognee_user_id,
        cogneePrincipalId: r.cognee_principal_id,
        passwordHash: r.password_hash,
        encryptedCogneeToken: r.encrypted_cognee_token,
        createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
      })),
      documents,
      memoryUnits,
      conflicts: confRes.rows.map((r) => ({
        id: r.id,
        topic: r.topic,
        summary: r.summary,
        unitAId: r.unit_a_id,
        unitBId: r.unit_b_id,
        sourceDocAId: r.source_doc_a_id,
        sourceDocBId: r.source_doc_b_id,
        reason: r.reason,
        evidenceA: r.evidence_a,
        evidenceB: r.evidence_b,
        projectId: r.project_id,
        aclRoles: r.acl_roles as Role[],
        aclLevel: r.acl_level as AclLevel,
        status: r.status,
        resolutionNote: r.resolution_note || undefined,
        resolvedBy: r.resolved_by || undefined,
        resolvedAt: r.resolved_at ? new Date(r.resolved_at).toISOString() : undefined,
        createdAt: new Date(r.created_at).toISOString(),
      })),
      echoes: echoRes.rows.map((r) => {
        const docMeta = docLookup.get(r.matched_doc_id);
        return {
          id: r.id,
          triggerType: r.trigger_type,
          triggerTitle: r.trigger_title,
          triggerProjectId: r.trigger_project_id,
          matchedUnitId: r.matched_unit_id,
          matchedDocId: r.matched_doc_id,
          matchedDocTitle: r.matched_doc_title || docMeta?.title || r.matched_doc_id,
          matchedDocUri: r.matched_doc_uri || docMeta?.uri || '',
          matchedProjectId: r.matched_project_id,
          matchedPeriod: r.matched_period || '',
          relevanceScore: Number(r.relevance_score),
          whyThisMatters: r.why_this_matters,
          sourceSpan: r.source_span,
          category: r.category,
          projectId: r.project_id,
          aclRoles: r.acl_roles as Role[],
          aclLevel: r.acl_level as AclLevel,
          thumbsUp: Number(r.thumbs_up || 0),
          thumbsDown: Number(r.thumbs_down || 0),
          userFeedback: (r.user_feedback || {}) as Record<string, 'up' | 'down'>,
          createdAt: new Date(r.created_at).toISOString(),
        };
      }),
      entities: entRes.rows.map((r) => ({
        id: r.id,
        name: r.name,
        type: r.type,
        email: r.email || undefined,
        projectId: r.project_id,
        aclRoles: r.acl_roles as Role[],
        aclLevel: r.acl_level as AclLevel,
        sourceDocIds: r.source_doc_ids || [],
        description: r.description || undefined,
      })),
      relations: relRes.rows.map((r) => ({
        id: r.id,
        sourceEntityId: r.source_entity_id,
        targetEntityId: r.target_entity_id,
        relation: r.relation,
        projectId: r.project_id,
        aclRoles: r.acl_roles as Role[],
        aclLevel: r.acl_level as AclLevel,
        sourceDocId: r.source_doc_id,
      })),
      connectors: connRes.rows.map((r) => ({
        id: r.id as ConnectorId,
        name: r.name,
        mode: r.mode,
        description: r.description,
        lastSyncAt: r.last_sync_at ? new Date(r.last_sync_at).toISOString() : null,
        syncedCount: Number(r.synced_count || 0),
        skippedUnchangedCount: Number(r.skipped_unchanged_count || 0),
        status: r.last_sync_at ? ('synced' as const) : ('idle' as const),
      })),
      chatSessions: sessRes.rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        title: r.title,
        messages: Array.isArray(r.messages) ? r.messages : [],
        createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date(r.updated_at).toISOString(),
        updatedAt: new Date(r.updated_at).toISOString(),
      })),
      auditLogs: auditRes.rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        userEmail: r.user_email,
        userRole: r.user_role as Role,
        action: r.action,
        queryOrTarget: r.query_or_target,
        returnedSourceIds: r.returned_source_ids || [],
        deniedCount: Number(r.denied_count || 0),
        timestamp: new Date(r.created_at).toISOString(),
      })),
    };
  }

  // --- Hybrid SQL + pgvector Document Search (strict SQL ACL pre-filter) ---

  public async searchDocumentsSql(params: {
    user: User;
    query: string;
    searchTerms: string[];
    topK?: number;
  }): Promise<{ hits: SqlDocumentSearchHit[]; deniedCount: number }> {
    if (!this.pool || !this.connected) {
      return { hits: [], deniedCount: 0 };
    }

    const topK = params.topK ?? 5;
    const queryEmb = await llmClient.embedText(params.query);
    const vecLiteral = toVectorLiteral(queryEmb.vector);
    const terms = Array.from(
      new Set([
        ...params.searchTerms.map((t) => t.toLowerCase()),
        ...tokenize(params.query),
      ]),
    ).slice(0, 12);

    const patterns = terms.map((t) => `%${t}%`);

    const [rowsRes, deniedRes] = await Promise.all([
      this.pool.query<{
        id: string;
        title: string;
        uri: string;
        project_id: string;
        dataset_id: string;
        content: string;
        vec_sim: number;
        fts_rank: number;
      }>(
        `SELECT
           id, title, uri, project_id, dataset_id, content,
           CASE
             WHEN embedding IS NOT NULL THEN GREATEST(0, 1 - (embedding <=> $3::vector))
             ELSE 0
           END AS vec_sim,
           ts_rank_cd(
             to_tsvector('english', COALESCE(title, '') || ' ' || COALESCE(content, '')),
             plainto_tsquery('english', $4)
           ) AS fts_rank
         FROM source_documents
         WHERE ${SQL_ACL_PREDICATE}
           AND (
             embedding IS NOT NULL
             OR to_tsvector('english', COALESCE(title, '') || ' ' || COALESCE(content, '')) @@ plainto_tsquery('english', $4)
             OR (array_length($5::text[], 1) > 0 AND (title ILIKE ANY($5::text[]) OR content ILIKE ANY($5::text[])))
           )
         ORDER BY (
           CASE WHEN embedding IS NOT NULL THEN GREATEST(0, 1 - (embedding <=> $3::vector)) ELSE 0 END * 0.55
           + LEAST(1.0, ts_rank_cd(to_tsvector('english', COALESCE(title, '') || ' ' || COALESCE(content, '')), plainto_tsquery('english', $4)) * 2.0) * 0.45
         ) DESC
         LIMIT 15`,
        [params.user.role, params.user.projectIds, vecLiteral, params.query, patterns],
      ),
      this.pool.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt
         FROM source_documents
         WHERE NOT (${SQL_ACL_PREDICATE})`,
        [params.user.role, params.user.projectIds],
      ),
    ]);

    const deniedCount = Number(deniedRes.rows[0]?.cnt || 0);
    const minDistinct = terms.length >= 3 ? 2 : 1;
    const minCoverage = terms.length >= 4 ? 0.25 : 0.2;

    const scored: SqlDocumentSearchHit[] = [];
    for (const row of rowsRes.rows) {
      const hay = `${row.title} ${row.content}`.toLowerCase();
      let matched = 0;
      for (const term of terms) {
        if (hay.includes(term) || (term.length >= 6 && hay.includes(term.slice(0, 6)))) {
          matched++;
        }
      }
      const coverage = terms.length > 0 ? matched / terms.length : 0;
      const vecScore = Math.max(0, Math.min(1, Number(row.vec_sim || 0)));
      const ftsScore = Math.max(0, Math.min(1, Number(row.fts_rank || 0) * 2));
      const combined = vecScore * 0.45 + ftsScore * 0.25 + coverage * 0.3;

      if (matched >= minDistinct && coverage >= minCoverage && combined >= 0.16) {
        scored.push({
          docId: row.id,
          docTitle: row.title,
          uri: row.uri,
          projectId: row.project_id,
          datasetId: row.dataset_id,
          span: extractBestSpan(row.content, terms),
          score: Math.min(0.99, combined),
          backend: 'postgres_hybrid',
        });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return { hits: scored.slice(0, topK), deniedCount };
  }

  /**
   * Searches memory_units with SQL ACL pre-filtering via ILIKE ANY(...) across
   * topic, title, and summary.
   */
  public async searchMemoryUnitsSql(params: {
    user: User;
    searchTerms: string[];
    limit?: number;
  }): Promise<MemoryUnit[]> {
    if (!this.pool || !this.connected || params.searchTerms.length === 0) {
      return [];
    }

    const patterns = params.searchTerms
      .map((t) => t.trim().toLowerCase())
      .filter((t) => t.length >= 2)
      .slice(0, 8)
      .map((t) => `%${t}%`);

    if (patterns.length === 0) return [];

    const limit = Math.min(20, Math.max(1, params.limit ?? 8));
    const res = await this.pool.query(
      `SELECT id, type, topic, title, summary, rationale, alternatives, owner, due_date,
              source_doc_id, source_title, source_uri, source_span, confidence,
              valid_from, valid_to, superseded_by, extends_id, project_id, dataset_id,
              acl_roles, acl_level, created_at
       FROM memory_units
       WHERE ${SQL_ACL_PREDICATE}
         AND (
           topic ILIKE ANY($3::text[])
           OR title ILIKE ANY($3::text[])
           OR summary ILIKE ANY($3::text[])
         )
       ORDER BY valid_to IS NULL DESC, valid_from DESC
       LIMIT $4`,
      [params.user.role, params.user.projectIds, patterns, limit],
    );

    return res.rows.map((r) => ({
      id: r.id,
      type: r.type as MemoryUnitType,
      topic: r.topic,
      title: r.title,
      summary: r.summary,
      rationale: r.rationale || undefined,
      alternatives: r.alternatives || undefined,
      owner: r.owner || undefined,
      dueDate: r.due_date ? new Date(r.due_date).toISOString().slice(0, 10) : undefined,
      sourceDocId: r.source_doc_id,
      sourceTitle: r.source_title || r.source_doc_id,
      sourceUri: r.source_uri || '',
      sourceSpan: r.source_span,
      confidence: Number(r.confidence),
      validFrom: new Date(r.valid_from).toISOString(),
      validTo: r.valid_to ? new Date(r.valid_to).toISOString() : null,
      supersededBy: r.superseded_by || null,
      extendsId: r.extends_id || undefined,
      projectId: r.project_id,
      datasetId: r.dataset_id,
      aclRoles: r.acl_roles as Role[],
      aclLevel: r.acl_level as AclLevel,
      createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date(r.valid_from).toISOString(),
    }));
  }

  // --- Write-Through Upsert Methods ---

  public async upsertProject(p: Project): Promise<void> {
    if (!this.pool || !this.connected) return;
    await this.pool.query(
      `INSERT INTO projects (id, name, code, description, dataset_id, restricted_dataset_id, owner_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         code = EXCLUDED.code,
         description = EXCLUDED.description`,
      [
        p.id,
        p.name,
        p.code,
        p.description,
        p.datasetId,
        p.restrictedDatasetId,
        p.ownerId,
        p.createdAt,
      ],
    );
  }

  public async deleteProject(projectId: string): Promise<void> {
    if (!this.pool || !this.connected) return;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `DELETE FROM relations
         WHERE project_id = $1
            OR source_doc_id IN (SELECT id FROM source_documents WHERE project_id = $1)
            OR source_entity_id IN (SELECT id FROM entities WHERE project_id = $1)
            OR target_entity_id IN (SELECT id FROM entities WHERE project_id = $1)`,
        [projectId],
      );
      await client.query(`DELETE FROM entities WHERE project_id = $1`, [projectId]);
      await client.query(
        `DELETE FROM echoes
         WHERE project_id = $1
            OR trigger_project_id = $1
            OR matched_project_id = $1
            OR matched_doc_id IN (SELECT id FROM source_documents WHERE project_id = $1)`,
        [projectId],
      );
      await client.query(
        `DELETE FROM conflicts
         WHERE project_id = $1
            OR source_doc_a_id IN (SELECT id FROM source_documents WHERE project_id = $1)
            OR source_doc_b_id IN (SELECT id FROM source_documents WHERE project_id = $1)`,
        [projectId],
      );
      await client.query(
        `UPDATE memory_units
         SET superseded_by = NULL, extends_id = NULL
         WHERE project_id = $1
            OR source_doc_id IN (SELECT id FROM source_documents WHERE project_id = $1)
            OR superseded_by IN (SELECT id FROM memory_units WHERE project_id = $1)
            OR extends_id IN (SELECT id FROM memory_units WHERE project_id = $1)`,
        [projectId],
      );
      await client.query(
        `DELETE FROM memory_units
         WHERE project_id = $1
            OR source_doc_id IN (SELECT id FROM source_documents WHERE project_id = $1)`,
        [projectId],
      );
      await client.query(`DELETE FROM source_documents WHERE project_id = $1`, [projectId]);
      await client.query(
        `UPDATE users
         SET project_ids = array_remove(project_ids, $1)
         WHERE $1 = ANY(project_ids)`,
        [projectId],
      );
      await client.query(`DELETE FROM projects WHERE id = $1`, [projectId]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  public async upsertUser(u: User): Promise<void> {
    if (!this.pool || !this.connected) return;
    await this.pool.query(
      `INSERT INTO users (id, name, email, role, project_ids, cognee_user_id, cognee_principal_id, password_hash, encrypted_cognee_token)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         role = EXCLUDED.role,
         project_ids = EXCLUDED.project_ids,
         encrypted_cognee_token = EXCLUDED.encrypted_cognee_token`,
      [
        u.id,
        u.name,
        u.email,
        u.role,
        u.projectIds,
        u.cogneeUserId,
        u.cogneePrincipalId,
        u.passwordHash,
        u.encryptedCogneeToken,
      ],
    );
  }

  public async upsertDocument(doc: SourceDocument): Promise<void> {
    if (!this.pool || !this.connected) return;
    const textForEmbed = `${doc.title}\n\n${doc.content}`;
    let emb: { vector: number[]; model: string };
    try {
      emb = await llmClient.embedText(textForEmbed);
    } catch (err) {
      console.warn(
        `[db] Live embedding skipped for ${doc.id}; falling back to local-hash-384:`,
        err instanceof Error ? err.message : String(err),
      );
      emb = { vector: computeLocalEmbedding(textForEmbed), model: 'local-hash-384' };
    }
    await this.pool.query(
      `INSERT INTO source_documents
         (id, title, source, uri, version_hash, author, timestamp, content, embedding, embedding_model,
          project_id, dataset_id, acl_roles, acl_level, mime_type, redacted_pii_count, retrieval_count, ingested_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::vector,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title,
         content = EXCLUDED.content,
         embedding = EXCLUDED.embedding,
         embedding_model = EXCLUDED.embedding_model,
         retrieval_count = EXCLUDED.retrieval_count`,
      [
        doc.id,
        doc.title,
        doc.source,
        doc.uri,
        doc.versionHash,
        doc.author,
        doc.timestamp,
        doc.content,
        toVectorLiteral(emb.vector),
        emb.model,
        doc.projectId,
        doc.datasetId,
        doc.aclRoles,
        doc.aclLevel,
        doc.mimeType,
        doc.redactedPiiCount,
        doc.retrievalCount,
        doc.ingestedAt,
      ],
    );
  }

  public async incrementDocumentRetrieval(docId: string): Promise<void> {
    if (!this.pool || !this.connected) return;
    await this.pool.query(
      `UPDATE source_documents SET retrieval_count = retrieval_count + 1 WHERE id = $1`,
      [docId],
    );
  }

  public async upsertMemoryUnit(u: MemoryUnit): Promise<void> {
    if (!this.pool || !this.connected) return;
    await this.pool.query(
      `INSERT INTO memory_units
         (id, type, topic, title, summary, rationale, alternatives, owner, due_date,
          source_doc_id, source_title, source_uri, source_span, confidence,
          valid_from, valid_to, superseded_by, extends_id, project_id, dataset_id, acl_roles, acl_level)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
       ON CONFLICT (id) DO UPDATE SET
         valid_to = EXCLUDED.valid_to,
         superseded_by = EXCLUDED.superseded_by,
         extends_id = EXCLUDED.extends_id,
         summary = EXCLUDED.summary`,
      [
        u.id,
        u.type,
        u.topic,
        u.title,
        u.summary,
        u.rationale ?? null,
        u.alternatives ?? null,
        u.owner ?? null,
        u.dueDate ?? null,
        u.sourceDocId,
        u.sourceTitle,
        u.sourceUri,
        u.sourceSpan,
        u.confidence,
        u.validFrom,
        u.validTo ?? null,
        u.supersededBy ?? null,
        u.extendsId ?? null,
        u.projectId,
        u.datasetId,
        u.aclRoles,
        u.aclLevel,
      ],
    );
  }

  public async upsertConflict(c: ConflictRecord): Promise<void> {
    if (!this.pool || !this.connected) return;
    await this.pool.query(
      `INSERT INTO conflicts
         (id, topic, summary, unit_a_id, unit_b_id, source_doc_a_id, source_doc_b_id,
          reason, evidence_a, evidence_b, project_id, acl_roles, acl_level,
          status, resolution_note, resolved_by, resolved_at, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status,
         resolution_note = EXCLUDED.resolution_note,
         resolved_by = EXCLUDED.resolved_by,
         resolved_at = EXCLUDED.resolved_at`,
      [
        c.id,
        c.topic,
        c.summary,
        c.unitAId,
        c.unitBId,
        c.sourceDocAId,
        c.sourceDocBId,
        c.reason,
        c.evidenceA,
        c.evidenceB,
        c.projectId,
        c.aclRoles,
        c.aclLevel,
        c.status,
        c.resolutionNote ?? null,
        c.resolvedBy ?? null,
        c.resolvedAt ?? null,
        c.createdAt,
      ],
    );
  }

  public async upsertEcho(e: EchoRecord): Promise<void> {
    if (!this.pool || !this.connected) return;
    await this.pool.query(
      `INSERT INTO echoes
         (id, trigger_type, trigger_title, trigger_project_id, matched_unit_id, matched_doc_id,
          matched_doc_title, matched_doc_uri, matched_project_id, matched_period, relevance_score,
          why_this_matters, source_span, category, project_id, acl_roles, acl_level,
          thumbs_up, thumbs_down, user_feedback, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::jsonb,$21)
       ON CONFLICT (id) DO UPDATE SET
         thumbs_up = EXCLUDED.thumbs_up,
         thumbs_down = EXCLUDED.thumbs_down,
         user_feedback = EXCLUDED.user_feedback`,
      [
        e.id,
        e.triggerType,
        e.triggerTitle,
        e.triggerProjectId,
        e.matchedUnitId,
        e.matchedDocId,
        e.matchedDocTitle,
        e.matchedDocUri,
        e.matchedProjectId,
        e.matchedPeriod,
        e.relevanceScore,
        e.whyThisMatters,
        e.sourceSpan,
        e.category,
        e.projectId,
        e.aclRoles,
        e.aclLevel,
        e.thumbsUp,
        e.thumbsDown,
        JSON.stringify(e.userFeedback || {}),
        e.createdAt,
      ],
    );
  }

  public async upsertEntity(e: GraphEntity): Promise<void> {
    if (!this.pool || !this.connected) return;
    await this.pool.query(
      `INSERT INTO entities (id, name, type, email, project_id, acl_roles, acl_level, source_doc_ids, description)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (id) DO UPDATE SET
         source_doc_ids = EXCLUDED.source_doc_ids,
         description = COALESCE(EXCLUDED.description, entities.description)`,
      [
        e.id,
        e.name,
        e.type,
        e.email ?? null,
        e.projectId,
        e.aclRoles,
        e.aclLevel,
        e.sourceDocIds,
        e.description ?? null,
      ],
    );
  }

  public async upsertRelation(r: GraphRelation): Promise<void> {
    if (!this.pool || !this.connected) return;
    await this.pool.query(
      `INSERT INTO relations (id, source_entity_id, target_entity_id, relation, project_id, acl_roles, acl_level, source_doc_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (id) DO NOTHING`,
      [r.id, r.sourceEntityId, r.targetEntityId, r.relation, r.projectId, r.aclRoles, r.aclLevel, r.sourceDocId],
    );
  }

  public async upsertConnector(c: ConnectorStatus): Promise<void> {
    if (!this.pool || !this.connected) return;
    await this.pool.query(
      `INSERT INTO connectors (id, name, mode, description, last_sync_at, synced_count, skipped_unchanged_count)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (id) DO UPDATE SET
         mode = EXCLUDED.mode,
         last_sync_at = EXCLUDED.last_sync_at,
         synced_count = EXCLUDED.synced_count,
         skipped_unchanged_count = EXCLUDED.skipped_unchanged_count`,
      [c.id, c.name, c.mode, c.description, c.lastSyncAt, c.syncedCount, c.skippedUnchangedCount],
    );
  }

  public async upsertChatSession(s: ChatSession): Promise<void> {
    if (!this.pool || !this.connected) return;
    await this.pool.query(
      `INSERT INTO chat_sessions (id, user_id, title, messages, updated_at)
       VALUES ($1,$2,$3,$4::jsonb,$5)
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title,
         messages = EXCLUDED.messages,
         updated_at = EXCLUDED.updated_at`,
      [s.id, s.userId, s.title, JSON.stringify(s.messages), s.updatedAt],
    );
  }

  public async deleteChatSession(sessionId: string, userId: string): Promise<void> {
    if (!this.pool || !this.connected) return;
    await this.pool.query(
      `DELETE FROM chat_sessions WHERE id = $1 AND user_id = $2`,
      [sessionId, userId],
    );
  }

  public async insertAuditLog(entry: AuditLogEntry): Promise<void> {
    if (!this.pool || !this.connected) return;
    await this.pool.query(
      `INSERT INTO audit_logs (id, user_id, user_email, user_role, action, query_or_target, returned_source_ids, denied_count, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (id) DO NOTHING`,
      [
        entry.id,
        entry.userId,
        entry.userEmail,
        entry.userRole,
        entry.action,
        entry.queryOrTarget,
        entry.returnedSourceIds,
        entry.deniedCount,
        entry.timestamp,
      ],
    );
  }

  public async getStatus(fallbackCounts: DatabaseStatus['counts']): Promise<DatabaseStatus> {
    const activeEmbedding = llmClient.getActiveEmbeddingModel();

    if (!this.pool || !this.connected) {
      const configured = this.isConfigured();
      return {
        mode: 'in_memory_fallback',
        configured,
        connected: false,
        embeddingModel: activeEmbedding,
        embeddingDimensions: EMBEDDING_DIMENSIONS,
        detail: configured
          ? `PostgreSQL unreachable (${this.lastError || 'connection failed'}); running in-memory fallback.`
          : 'DATABASE_URL unset; running seeded in-memory store with 384-dim embeddings.',
        counts: fallbackCounts,
      };
    }

    try {
      const [docs, embDocs, units, confs, echoes, sessions] = await Promise.all([
        this.pool.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM source_documents'),
        this.pool.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM source_documents WHERE embedding IS NOT NULL'),
        this.pool.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM memory_units'),
        this.pool.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM conflicts'),
        this.pool.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM echoes'),
        this.pool.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM chat_sessions'),
      ]);

      return {
        mode: 'postgres_pgvector',
        configured: true,
        connected: true,
        embeddingModel: activeEmbedding,
        embeddingDimensions: EMBEDDING_DIMENSIONS,
        detail: 'Connected to PostgreSQL + pgvector with SQL-level ACL pre-filtering and English FTS.',
        counts: {
          documents: Number(docs.rows[0]?.cnt || 0),
          embeddedDocuments: Number(embDocs.rows[0]?.cnt || 0),
          memoryUnits: Number(units.rows[0]?.cnt || 0),
          conflicts: Number(confs.rows[0]?.cnt || 0),
          echoes: Number(echoes.rows[0]?.cnt || 0),
          chatSessions: Number(sessions.rows[0]?.cnt || 0),
        },
      };
    } catch (err) {
      return {
        mode: 'in_memory_fallback',
        configured: true,
        connected: false,
        embeddingModel: activeEmbedding,
        embeddingDimensions: EMBEDDING_DIMENSIONS,
        detail: `Database status check degraded (${err instanceof Error ? err.message : String(err)}).`,
        counts: fallbackCounts,
      };
    }
  }
}

export const dbStore = new PostgresStore();
