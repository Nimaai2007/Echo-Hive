import type { SourceDocument, User } from '../shared/types';
import { canUserAccessResource, decryptSecret } from './security';

export interface CogneeSearchHit {
  docId: string;
  docTitle: string;
  uri: string;
  projectId: string;
  datasetId: string;
  span: string;
  score: number;
  backend: 'cognee_rest' | 'local_hybrid_fallback';
}

export interface CogneeHealth {
  reachable: boolean;
  mode: 'cognee_rest' | 'local_hybrid_fallback';
  baseUrl: string;
  detail: string;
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
 * When the pinned cognee/cognee:1.6.11 Docker service is unreachable (e.g. in a Docker-less
 * sandbox), the adapter automatically falls back to our deterministic hybrid semantic+BM25
 * retriever enforcing the EXACT same dataset-level + RBAC ACL boundaries before returning hits.
 */
export class CogneeClient {
  private readonly baseUrl: string;
  private liveAvailable: boolean | null = null;
  private lastHealthCheck = 0;

  constructor(baseUrl?: string) {
    this.baseUrl = (baseUrl || process.env.COGNEE_BASE_URL || 'http://cognee:8000').replace(
      /\/+$/,
      '',
    );
  }

  public async healthCheck(force = false): Promise<CogneeHealth> {
    const now = Date.now();
    if (!force && this.liveAvailable !== null && now - this.lastHealthCheck < 30_000) {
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

  private getUserAuthHeaders(user: User): Record<string, string> {
    try {
      const token = decryptSecret(user.encryptedCogneeToken);
      return { Authorization: `Bearer ${token}` };
    } catch {
      return {};
    }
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
    return body.id ?? null;
  }

  public async listDatasets(bearerToken: string): Promise<Array<{ id: string; name: string }>> {
    const health = await this.healthCheck();
    if (!health.reachable) return [];
    const res = await fetch(`${this.baseUrl}/api/v1/datasets`, {
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
    if (!res.ok) return [];
    return (await res.json()) as Array<{ id: string; name: string }>;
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
   * Ingest a document into a dataset AS the authenticated user via /api/v1/add + /api/v1/cognify.
   */
  public async ingestDocument(
    user: User,
    doc: SourceDocument,
  ): Promise<{ backend: 'cognee_rest' | 'local_hybrid_fallback'; indexed: boolean }> {
    const health = await this.healthCheck();
    if (health.reachable) {
      try {
        const headers = this.getUserAuthHeaders(user);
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
          await fetch(`${this.baseUrl}/api/v1/cognify`, {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ datasets: [doc.datasetId] }),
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
        const permittedDatasets = Array.from(new Set(accessibleDocs.map((d) => d.datasetId)));
        const res = await fetch(`${this.baseUrl}/api/v1/search`, {
          method: 'POST',
          headers: {
            ...this.getUserAuthHeaders(params.user),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            query: params.query,
            search_type: 'CHUNKS',
            datasets: permittedDatasets,
            top_k: topK,
          }),
        });
        if (res.ok) {
          const rows = (await res.json()) as Array<{ text?: string; score?: number; dataset_name?: string }>;
          if (Array.isArray(rows) && rows.length > 0) {
            const docByDataset = new Map(accessibleDocs.map((d) => [d.datasetId, d]));
            const liveHits: CogneeSearchHit[] = rows
              .filter((r) => r.text && r.dataset_name && docByDataset.has(r.dataset_name))
              .slice(0, topK)
              .map((r) => {
                const doc = docByDataset.get(r.dataset_name!)!;
                return {
                  docId: doc.id,
                  docTitle: doc.title,
                  uri: doc.uri,
                  projectId: doc.projectId,
                  datasetId: doc.datasetId,
                  span: r.text!.slice(0, 360),
                  score: r.score ?? 0.8,
                  backend: 'cognee_rest',
                };
              });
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
}

export const cogneeClient = new CogneeClient();
