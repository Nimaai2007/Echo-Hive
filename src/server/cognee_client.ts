import type {
  KnowledgeGraphEdge,
  KnowledgeGraphNode,
  KnowledgeGraphNodeType,
  Project,
  SourceDocument,
  User,
} from '../shared/types';
import { canUserAccessResource, decryptSecret } from './security';

export interface CogneeSearchHit {
  docId: string;
  docTitle: string;
  uri: string;
  projectId: string;
  datasetId: string;
  span: string;
  score: number;
  backend: 'cognee_rest' | 'postgres_hybrid' | 'local_hybrid_fallback';
}

export interface CogneeHealth {
  reachable: boolean;
  mode: 'cognee_rest' | 'local_hybrid_fallback';
  baseUrl: string;
  detail: string;
}

export interface CogneeRawSearchRow {
  text?: string;
  content?: string;
  score?: number;
  dataset_name?: string;
  dataset_id?: string;
  document_id?: string;
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were',
  'what', 'when', 'where', 'which', 'about', 'into', 'have', 'has', 'had',
  'did', 'does', 'how', 'why', 'our', 'your', 'their', 'all', 'can', 'will',
  'not', 'but', 'any', 'some', 'more', 'than', 'then', 'also', 'been', 'being',
  'should', 'would', 'could', 'there', 'here', 'they', 'them', 'details',
  'tell', 'show', 'give', 'explain', 'please', 'currently', 'project', 'document',
  'meridian', 'labs', 'use', 'using', 'under', 'during', 'who', 'exact',
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9+#._-]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !STOPWORDS.has(tok));
}

function buildTermFreq(tokens: string[]): Map<string, number> {
  const tf = new Map<string, number>();
  for (const t of tokens) {
    tf.set(t, (tf.get(t) ?? 0) + 1);
  }
  return tf;
}

function extractBestSpan(content: string, queryTokens: string[]): string {
  const sentences = content
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .filter((s) => s.trim().length > 10);

  if (sentences.length === 0) return content.slice(0, 360);

  const scored = sentences.map((s, idx) => {
    const lower = s.toLowerCase();
    let hits = 0;
    for (const qt of queryTokens) {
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
 * Single Cognee Adapter module (cognee_client).
 * Every Cognee REST API call in the codebase routes exclusively through this class:
 *   - GET  /health
 *   - POST /api/v1/auth/register
 *   - POST /api/v1/auth/login
 *   - POST /api/v1/datasets
 *   - GET  /api/v1/datasets
 *   - POST /api/v1/permissions/datasets/{principal_id}?permission_name=read|write|delete|share
 *   - POST /api/v1/add
 *   - POST /api/v1/cognify
 *   - POST /api/v1/search
 *
 * Compatible with cognee/cognee:1.6.11 (dataset UUID resolution, per-user bearer auth,
 * shortened 3,000ms negative health cache TTL, and robust ACL-safe row-to-document matching).
 */
export class CogneeClient {
  private readonly baseUrl: string;
  private liveAvailable: boolean | null = null;
  private lastHealthCheck = 0;
  private userTokenCache = new Map<string, string>();
  private datasetUuidByName = new Map<string, string>();
  private datasetNameByUuid = new Map<string, string>();

  constructor(baseUrl?: string) {
    this.baseUrl = (baseUrl || process.env.COGNEE_BASE_URL || 'http://cognee:8000').replace(
      /\/+$/,
      '',
    );
  }

  public async healthCheck(force = false): Promise<CogneeHealth> {
    const now = Date.now();
    // Positive health cached 30s; negative health cached 3s so Cognee 1.6.11 startup recovers quickly
    const cacheTtlMs = this.liveAvailable ? 30_000 : 3_000;
    if (!force && this.liveAvailable !== null && now - this.lastHealthCheck < cacheTtlMs) {
      return {
        reachable: this.liveAvailable,
        mode: this.liveAvailable ? 'cognee_rest' : 'local_hybrid_fallback',
        baseUrl: this.baseUrl,
        detail: this.liveAvailable
          ? 'Connected to official Cognee REST service (/api/v1).'
          : 'Cognee service unreachable in current runtime; active hybrid BM25/vector fallback behind CogneeClient adapter.',
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    try {
      const res = await fetch(`${this.baseUrl}/health`, { signal: controller.signal });
      clearTimeout(timer);
      this.liveAvailable = res.ok;
    } catch {
      clearTimeout(timer);
      this.liveAvailable = false;
    }
    this.lastHealthCheck = now;

    return {
      reachable: this.liveAvailable,
      mode: this.liveAvailable ? 'cognee_rest' : 'local_hybrid_fallback',
      baseUrl: this.baseUrl,
      detail: this.liveAvailable
        ? 'Connected to official Cognee REST service (/api/v1).'
        : 'Cognee service unreachable in current runtime; active hybrid BM25/vector fallback behind CogneeClient adapter.',
    };
  }

  /**
   * Resolves live Cognee Bearer headers for a user.
   * Uses the decrypted stored token if it is a real JWT; otherwise caches a live login token.
   */
  public async resolveUserAuthHeaders(user: User, fallbackPassword?: string): Promise<Record<string, string>> {
    try {
      const decrypted = decryptSecret(user.encryptedCogneeToken);
      if (decrypted && !decrypted.startsWith('cognee-demo-token-') && decrypted.includes('.')) {
        return { Authorization: `Bearer ${decrypted}` };
      }
    } catch {
      // Fall through to cached or fresh login
    }

    const cached = this.userTokenCache.get(user.email);
    if (cached) {
      return { Authorization: `Bearer ${cached}` };
    }

    const pwd = fallbackPassword || process.env.COGNEE_DEMO_PASSWORD || 'EchoHiveDemo!2026';
    const loggedIn = await this.loginUser(user.email, pwd);
    if (loggedIn) {
      this.userTokenCache.set(user.email, loggedIn);
      return { Authorization: `Bearer ${loggedIn}` };
    }

    try {
      const decrypted = decryptSecret(user.encryptedCogneeToken);
      if (decrypted) return { Authorization: `Bearer ${decrypted}` };
    } catch {
      // No auth header available
    }
    return {};
  }

  public async createUser(email: string, password: string): Promise<{ ok: boolean; userId?: string }> {
    const health = await this.healthCheck();
    if (!health.reachable) return { ok: false };
    const res = await fetch(`${this.baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) return { ok: false };
    const body = (await res.json()) as { id?: string };
    return { ok: true, userId: body.id };
  }

  public async loginUser(email: string, password: string): Promise<string | null> {
    const health = await this.healthCheck();
    if (!health.reachable) return null;
    const form = new URLSearchParams({ username: email, password });
    const res = await fetch(`${this.baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { access_token?: string };
    return body.access_token ?? null;
  }

  public async createDataset(name: string, bearerToken: string): Promise<string | null> {
    const health = await this.healthCheck();
    if (!health.reachable) return null;
    const res = await fetch(`${this.baseUrl}/api/v1/datasets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearerToken}`,
      },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { id?: string };
    if (body.id) {
      this.datasetUuidByName.set(name, body.id);
      this.datasetNameByUuid.set(body.id, name);
    }
    return body.id ?? null;
  }

  public async listDatasets(bearerToken: string): Promise<Array<{ id: string; name: string }>> {
    const health = await this.healthCheck();
    if (!health.reachable) return [];
    const res = await fetch(`${this.baseUrl}/api/v1/datasets`, {
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
    if (!res.ok) return [];
    const items = (await res.json()) as Array<{ id: string; name: string }>;
    for (const item of items) {
      if (item.id && item.name) {
        this.datasetUuidByName.set(item.name, item.id);
        this.datasetNameByUuid.set(item.id, item.name);
      }
    }
    return items;
  }

  /**
   * Resolves logical dataset names (e.g. ds-project-atlas) into Cognee 1.6.11 dataset UUIDs.
   */
  public async resolveDatasetUuids(datasetNames: string[], bearerToken?: string): Promise<string[]> {
    const missing = datasetNames.filter((name) => !this.datasetUuidByName.has(name));
    if (missing.length > 0 && bearerToken) {
      await this.listDatasets(bearerToken);
    }
    const resolved: string[] = [];
    for (const name of datasetNames) {
      const uuid = this.datasetUuidByName.get(name);
      if (uuid) resolved.push(uuid);
    }
    return resolved;
  }

  public async grantPermission(
    principalId: string,
    permissionName: 'read' | 'write' | 'delete' | 'share',
    datasetIds: string[],
    adminBearerToken: string,
  ): Promise<boolean> {
    const health = await this.healthCheck();
    if (!health.reachable) return false;
    const res = await fetch(
      `${this.baseUrl}/api/v1/permissions/datasets/${encodeURIComponent(principalId)}?permission_name=${encodeURIComponent(permissionName)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminBearerToken}`,
        },
        body: JSON.stringify(datasetIds),
      },
    );
    return res.ok;
  }

  /**
   * Matches a raw Cognee search result row back to an ACL-approved SourceDocument.
   * Never matches outside `accessibleDocs`.
   */
  public matchCogneeRowToDoc(
    row: CogneeRawSearchRow,
    accessibleDocs: SourceDocument[],
  ): SourceDocument | undefined {
    const rowText = (row.text || row.content || '').trim();
    const resolvedDatasetName =
      row.dataset_name || (row.dataset_id ? this.datasetNameByUuid.get(row.dataset_id) : undefined);

    if (row.document_id) {
      const byId = accessibleDocs.find((d) => d.id === row.document_id);
      if (byId) return byId;
    }

    const candidates = resolvedDatasetName
      ? accessibleDocs.filter((d) => d.datasetId === resolvedDatasetName)
      : accessibleDocs;

    if (candidates.length === 1) return candidates[0];
    if (candidates.length === 0) return undefined;

    const rowTokens = new Set(tokenize(rowText));
    if (rowTokens.size === 0) return resolvedDatasetName ? candidates[0] : undefined;

    let bestDoc: SourceDocument | undefined;
    let bestOverlap = 0;
    for (const doc of candidates) {
      const docTokens = tokenize(`${doc.title} ${doc.content}`);
      let overlap = 0;
      for (const t of docTokens) {
        if (rowTokens.has(t)) overlap++;
      }
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        bestDoc = doc;
      }
    }

    if (bestDoc && (resolvedDatasetName || bestOverlap >= 2)) {
      return bestDoc;
    }
    return resolvedDatasetName ? candidates[0] : undefined;
  }

  /**
   * Idempotently provisions Cognee datasets, principals, role-based dataset grants,
   * and syncs initial documents for cognee/cognee:1.6.11 startup ordering.
   */
  public async provisionAndSyncCorpus(params: {
    projects: Project[];
    users: User[];
    documents: SourceDocument[];
    demoPassword?: string;
  }): Promise<{
    ok: boolean;
    reachable: boolean;
    provisionedDatasets: number;
    provisionedUsers: number;
    syncedDocuments: number;
  }> {
    const health = await this.healthCheck(true);
    if (!health.reachable) {
      return {
        ok: false,
        reachable: false,
        provisionedDatasets: 0,
        provisionedUsers: 0,
        syncedDocuments: 0,
      };
    }

    const demoPassword = params.demoPassword || process.env.COGNEE_DEMO_PASSWORD || 'EchoHiveDemo!2026';
    const adminEmail = process.env.COGNEE_ADMIN_EMAIL || 'admin@meridian-labs.io';
    const adminPass = process.env.COGNEE_ADMIN_PASSWORD || demoPassword;

    await this.createUser(adminEmail, adminPass);
    const adminToken = await this.loginUser(adminEmail, adminPass);
    if (!adminToken) {
      return {
        ok: false,
        reachable: true,
        provisionedDatasets: 0,
        provisionedUsers: 0,
        syncedDocuments: 0,
      };
    }
    this.userTokenCache.set(adminEmail, adminToken);

    const existing = await this.listDatasets(adminToken);
    const datasetMap = new Map(existing.map((d) => [d.name, d.id]));
    const desiredDatasets = [
      'ds-org-public',
      ...params.projects.flatMap((p) => [p.datasetId, p.restrictedDatasetId]),
    ];

    let provisionedDatasets = 0;
    for (const dsName of desiredDatasets) {
      if (!datasetMap.has(dsName)) {
        const id = await this.createDataset(dsName, adminToken);
        if (id) {
          datasetMap.set(dsName, id);
          provisionedDatasets++;
        }
      }
    }

    let provisionedUsers = 0;
    for (const u of params.users) {
      const reg = await this.createUser(u.email, demoPassword);
      const principalId = reg.userId || u.cogneePrincipalId;
      const readIds: string[] = [];
      const writeIds: string[] = [];

      const pubId = datasetMap.get('ds-org-public');
      if (pubId) readIds.push(pubId);

      for (const proj of params.projects) {
        const isMember = u.role === 'admin' || u.projectIds.includes(proj.id);
        if (!isMember) continue;
        const stdId = datasetMap.get(proj.datasetId);
        const restId = datasetMap.get(proj.restrictedDatasetId);
        if (stdId) {
          readIds.push(stdId);
          if (u.role !== 'viewer') writeIds.push(stdId);
        }
        if (restId && (u.role === 'admin' || u.role === 'manager')) {
          readIds.push(restId);
          writeIds.push(restId);
        }
      }

      if (readIds.length > 0) await this.grantPermission(principalId, 'read', readIds, adminToken);
      if (writeIds.length > 0) await this.grantPermission(principalId, 'write', writeIds, adminToken);
      provisionedUsers++;
    }

    const adminUser = params.users.find((u) => u.role === 'admin') || params.users[0];
    let syncedDocuments = 0;
    if (adminUser) {
      for (const doc of params.documents) {
        const res = await this.ingestDocument(adminUser, doc);
        if (res.backend === 'cognee_rest' && res.indexed) {
          syncedDocuments++;
        }
      }
    }

    return {
      ok: true,
      reachable: true,
      provisionedDatasets,
      provisionedUsers,
      syncedDocuments,
    };
  }

  /**
   * Ingest a document into a dataset AS the authenticated user via /api/v1/add + /api/v1/cognify.
   */
  public async ingestDocument(
    user: User,
    doc: SourceDocument,
  ): Promise<{ backend: 'cognee_rest' | 'local_hybrid_fallback'; indexed: boolean }> {
    const health = await this.healthCheck();
    if (health.reachable) {
      try {
        const headers = await this.resolveUserAuthHeaders(user);
        const bearerToken = headers.Authorization?.replace(/^Bearer\s+/i, '');
        const form = new FormData();
        form.append('datasetName', doc.datasetId);
        form.append(
          'data',
          new Blob([`${doc.title}\n\n${doc.content}`], { type: 'text/plain' }),
          `${doc.id}.txt`,
        );

        const addRes = await fetch(`${this.baseUrl}/api/v1/add`, {
          method: 'POST',
          headers,
          body: form,
        });
        if (addRes.ok) {
          const datasetUuids = await this.resolveDatasetUuids([doc.datasetId], bearerToken);
          await fetch(`${this.baseUrl}/api/v1/cognify`, {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify(
              datasetUuids.length > 0
                ? { dataset_ids: datasetUuids, datasets: [doc.datasetId] }
                : { datasets: [doc.datasetId] },
            ),
          });
          return { backend: 'cognee_rest', indexed: true };
        }
      } catch {
        // Fall through to local fallback
      }
    }
    return { backend: 'local_hybrid_fallback', indexed: true };
  }

  /**
   * Search ONLY across datasets/documents the authenticated user is allowed to access.
   * Access control is strictly enforced BEFORE any data is scored or returned.
   */
  public async search(params: {
    user: User;
    query: string;
    documents: SourceDocument[];
    datasetFilter?: string[];
    excludeProjectId?: string;
    topK?: number;
    minScore?: number;
  }): Promise<{ hits: CogneeSearchHit[]; deniedCount: number }> {
    const topK = params.topK ?? 5;
    const minScore = params.minScore ?? 0.14;

    // 1. Strict server-side ACL pre-filter BEFORE retrieval/LLM
    let deniedCount = 0;
    const accessibleDocs = params.documents.filter((doc) => {
      const allowed = canUserAccessResource(params.user, doc);
      if (!allowed) {
        deniedCount++;
        return false;
      }
      if (params.datasetFilter && params.datasetFilter.length > 0) {
        if (!params.datasetFilter.includes(doc.datasetId)) return false;
      }
      if (params.excludeProjectId && doc.projectId === params.excludeProjectId) {
        return false;
      }
      return true;
    });

    // 2. Try live Cognee REST search AS this user when reachable
    const health = await this.healthCheck();
    if (health.reachable && accessibleDocs.length > 0) {
      try {
        const headers = await this.resolveUserAuthHeaders(params.user);
        const bearerToken = headers.Authorization?.replace(/^Bearer\s+/i, '');
        const permittedDatasets = Array.from(new Set(accessibleDocs.map((d) => d.datasetId)));
        const datasetUuids = await this.resolveDatasetUuids(permittedDatasets, bearerToken);

        const res = await fetch(`${this.baseUrl}/api/v1/search`, {
          method: 'POST',
          headers: {
            ...headers,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            query: params.query,
            search_type: 'CHUNKS',
            datasets: permittedDatasets,
            ...(datasetUuids.length > 0 ? { dataset_ids: datasetUuids } : {}),
            top_k: topK,
          }),
        });
        if (res.ok) {
          const rows = (await res.json()) as CogneeRawSearchRow[];
          if (Array.isArray(rows) && rows.length > 0) {
            const liveHits: CogneeSearchHit[] = [];
            const seenDocIds = new Set<string>();
            for (const row of rows) {
              const spanText = (row.text || row.content || '').trim();
              if (!spanText) continue;
              const doc = this.matchCogneeRowToDoc(row, accessibleDocs);
              if (!doc || seenDocIds.has(doc.id)) continue;
              seenDocIds.add(doc.id);
              liveHits.push({
                docId: doc.id,
                docTitle: doc.title,
                uri: doc.uri,
                projectId: doc.projectId,
                datasetId: doc.datasetId,
                span: spanText.slice(0, 360),
                score: Math.min(0.99, Math.max(0.2, Number(row.score ?? 0.8))),
                backend: 'cognee_rest',
              });
              if (liveHits.length >= topK) break;
            }
            if (liveHits.length > 0) {
              return { hits: liveHits, deniedCount };
            }
          }
        }
      } catch {
        // Fall through cleanly to local hybrid retriever
      }
    }

    // 3. Local Hybrid BM25 + TF-IDF Cosine + Phrase-Boost Fallback (ACL-isolated)
    const queryTokens = tokenize(params.query);
    if (queryTokens.length === 0 || accessibleDocs.length === 0) {
      return { hits: [], deniedCount };
    }

    // Compute IDF over accessible corpus
    const docTokenLists = accessibleDocs.map((d) => ({
      doc: d,
      titleTokens: tokenize(d.title),
      bodyTokens: tokenize(d.content),
    }));

    const df = new Map<string, number>();
    for (const item of docTokenLists) {
      const unique = new Set([...item.titleTokens, ...item.bodyTokens]);
      for (const tok of unique) {
        df.set(tok, (df.get(tok) ?? 0) + 1);
      }
    }

    const N = Math.max(1, accessibleDocs.length);
    const queryTf = buildTermFreq(queryTokens);

    const scored: CogneeSearchHit[] = [];
    for (const item of docTokenLists) {
      const combinedTokens = [...item.titleTokens, ...item.titleTokens, ...item.bodyTokens];
      const docTf = buildTermFreq(combinedTokens);

      // IDF-weighted overlap + cosine similarity
      let dot = 0;
      let qNorm = 0;
      let dNorm = 0;
      let matchedDistinct = 0;

      for (const [term, qCount] of queryTf.entries()) {
        const idf = Math.log(1 + N / ((df.get(term) ?? 0) + 0.5));
        const qWeight = qCount * idf;
        qNorm += qWeight * qWeight;

        // Exact or prefix match (helps "acquire"/"acquisition", "exhaust"/"exhaustion")
        let dCount = docTf.get(term) ?? 0;
        if (dCount === 0 && term.length >= 6) {
          const stem = term.slice(0, 6);
          for (const [dTerm, cnt] of docTf.entries()) {
            if (dTerm.startsWith(stem)) {
              dCount += cnt * 0.7;
            }
          }
        }
        if (dCount > 0) {
          matchedDistinct++;
          dot += qWeight * (Math.log(1 + dCount) * idf);
        }
      }

      for (const [term, dCount] of docTf.entries()) {
        const idf = Math.log(1 + N / ((df.get(term) ?? 0) + 0.5));
        const w = Math.log(1 + dCount) * idf;
        dNorm += w * w;
      }

      const cosine = qNorm > 0 && dNorm > 0 ? dot / (Math.sqrt(qNorm) * Math.sqrt(dNorm)) : 0;
      const coverage = matchedDistinct / queryTf.size;
      const score = cosine * 0.55 + coverage * 0.45;

      // Require >= 2 distinct terms and >= 25% coverage on multi-term queries to avoid false matches
      const minDistinct = queryTf.size >= 3 ? 2 : 1;
      const minCoverage = queryTf.size >= 4 ? 0.25 : 0.2;
      if (matchedDistinct >= minDistinct && coverage >= minCoverage && score >= minScore) {
        scored.push({
          docId: item.doc.id,
          docTitle: item.doc.title,
          uri: item.doc.uri,
          projectId: item.doc.projectId,
          datasetId: item.doc.datasetId,
          span: extractBestSpan(item.doc.content, queryTokens),
          score: Math.min(0.99, score),
          backend: 'local_hybrid_fallback',
        });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return { hits: scored.slice(0, topK), deniedCount };
  }

  /**
   * Fetches the Knowledge Graph from Cognee REST API (GET /api/v1/datasets/{dataset_id}/graph)
   * strictly across datasets the authenticated user is permitted to access.
   * Returns null immediately when Cognee is unreachable (e.g. Render free deployment)
   * so callers can seamlessly fall back to the local ACL-filtered graph.
   */
  public async getKnowledgeGraph(params: {
    user: User;
    permittedDatasets: Array<{ datasetId: string; projectId: string }>;
  }): Promise<{ nodes: KnowledgeGraphNode[]; edges: KnowledgeGraphEdge[] } | null> {
    const health = await this.healthCheck();
    if (!health.reachable || params.permittedDatasets.length === 0) {
      return null;
    }

    const normalizeNodeType = (raw?: string): KnowledgeGraphNodeType => {
      const lower = (raw || '').toLowerCase();
      if (lower.includes('person') || lower.includes('user') || lower.includes('author')) return 'person';
      if (lower.includes('project') || lower.includes('repo')) return 'project';
      if (lower.includes('decision') || lower.includes('adr') || lower.includes('policy')) return 'decision';
      if (lower.includes('problem') || lower.includes('bug') || lower.includes('incident') || lower.includes('issue')) {
        return 'problem';
      }
      if (lower.includes('solution') || lower.includes('fix') || lower.includes('mitigation')) return 'solution';
      if (lower.includes('deadline') || lower.includes('milestone')) return 'deadline';
      if (lower.includes('meeting') || lower.includes('sync')) return 'meeting';
      if (lower.includes('event') || lower.includes('calendar')) return 'event';
      if (lower.includes('file') || lower.includes('document') || lower.includes('chunk')) return 'file';
      return 'concept';
    };

    try {
      const headers = await this.resolveUserAuthHeaders(params.user);
      const bearerToken = headers.Authorization?.replace(/^Bearer\s+/i, '');
      const uniqueDatasetNames = Array.from(new Set(params.permittedDatasets.map((d) => d.datasetId)));
      const projectByDataset = new Map(params.permittedDatasets.map((d) => [d.datasetId, d.projectId]));

      if (bearerToken) {
        await this.resolveDatasetUuids(uniqueDatasetNames, bearerToken);
      }

      const nodeMap = new Map<string, KnowledgeGraphNode>();
      const edgeMap = new Map<string, KnowledgeGraphEdge>();

      for (const dsName of uniqueDatasetNames) {
        const dsUuid = this.datasetUuidByName.get(dsName);
        if (!dsUuid) continue;
        const projectId = projectByDataset.get(dsName) || 'org-public';

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 2500);
        try {
          const res = await fetch(
            `${this.baseUrl}/api/v1/datasets/${encodeURIComponent(dsUuid)}/graph`,
            {
              headers,
              signal: controller.signal,
            },
          );
          clearTimeout(timer);
          if (!res.ok) continue;

          const payload = (await res.json()) as {
            nodes?: Array<{
              id?: string | number;
              label?: string;
              name?: string;
              type?: string;
              properties?: Record<string, unknown>;
            }>;
            edges?: Array<{
              id?: string | number;
              source?: string | number;
              target?: string | number;
              label?: string;
              relationship_name?: string;
              type?: string;
            }>;
            links?: Array<{
              id?: string | number;
              source?: string | number;
              target?: string | number;
              label?: string;
              relationship_name?: string;
              type?: string;
            }>;
          };

          const rawNodes = Array.isArray(payload.nodes) ? payload.nodes : [];
          const rawEdges = Array.isArray(payload.edges)
            ? payload.edges
            : Array.isArray(payload.links)
              ? payload.links
              : [];

          for (const rn of rawNodes) {
            if (nodeMap.size >= 120) break;
            const id = String(rn.id ?? '').trim();
            if (!id || nodeMap.has(id)) continue;
            const props = rn.properties || {};
            const label = String(rn.label || rn.name || props.name || props.title || id).slice(0, 80);
            const rawType = String(rn.type || props.type || '');
            const desc =
              typeof props.description === 'string'
                ? props.description.slice(0, 220)
                : typeof props.summary === 'string'
                  ? props.summary.slice(0, 220)
                  : undefined;

            nodeMap.set(id, {
              id,
              label,
              type: normalizeNodeType(rawType),
              projectId,
              datasetId: dsName,
              description: desc,
              sourceDocIds: [],
            });
          }

          for (const re of rawEdges) {
            if (edgeMap.size >= 240) break;
            const source = String(re.source ?? '').trim();
            const target = String(re.target ?? '').trim();
            if (!source || !target || !nodeMap.has(source) || !nodeMap.has(target)) continue;
            const relLabel = String(re.label || re.relationship_name || re.type || 'RELATED_TO').slice(0, 48);
            const edgeKey = `${source}->${target}:${relLabel}`;
            if (edgeMap.has(edgeKey)) continue;
            edgeMap.set(edgeKey, {
              id: String(re.id || `cg-edge-${edgeMap.size + 1}`),
              source,
              target,
              label: relLabel,
              projectId,
            });
          }
        } catch {
          clearTimeout(timer);
        }
      }

      if (nodeMap.size === 0) return null;
      return {
        nodes: Array.from(nodeMap.values()),
        edges: Array.from(edgeMap.values()),
      };
    } catch {
      return null;
    }
  }
}

export const cogneeClient = new CogneeClient();
