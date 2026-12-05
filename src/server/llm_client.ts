import { GoogleGenAI } from '@google/genai';
import { sha256 } from './security';
import type { Citation, EvolutionAction, MemoryUnit, MemoryUnitType } from '../shared/types';

export const EMBEDDING_DIMENSIONS = 384;
export const EMBEDDING_MAX_CHARS = 6000;

export interface LlmConfig {
  geminiApiKey: string;
  geminiModelExtract: string;
  geminiModelJudge: string;
  geminiModelAnswer: string;
  geminiEmbeddingModel: string;
  baseUrl: string;
  apiKey: string;
  modelExtract: string;
  modelJudge: string;
  modelAnswer: string;
  timeoutMs: number;
  maxRetries: number;
}

export type ActiveLlmProvider = 'gemini_live' | 'adaption_live' | 'deterministic_fallback';

export interface TokenUsageRecord {
  timestamp: string;
  task: 'extract' | 'evolution' | 'judge_echo' | 'rewrite' | 'formulate' | 'answer' | 'general' | 'embed' | 'verify';
  model: string;
  promptTokens: number;
  completionTokens: number;
  cached: boolean;
  provider: ActiveLlmProvider;
}

export interface ExtractedUnitProposal {
  type: MemoryUnitType;
  topic: string;
  title: string;
  summary: string;
  rationale?: string;
  alternatives?: string[];
  owner?: string;
  dueDate?: string;
  sourceSpan: string;
  confidence: number;
}

export interface EvolutionProposal {
  action: EvolutionAction;
  oldId: string | null;
  reason: string;
  evidence: string;
}

export interface EchoJudgmentProposal {
  relevant: boolean;
  relevanceScore: number;
  category: 'recurring_bug' | 'redebated_decision' | 'historical_precedent';
  whyThisMatters: string;
}

export interface FormulatedSearchQuery {
  rewrittenQuery: string;
  searchTerms: string[];
}

export interface EmbeddingResult {
  vector: number[];
  model: string;
  provider: 'gemini_live' | 'deterministic_fallback';
}

export class LlmQuotaOrRateLimitError extends Error {
  constructor(message: string, public readonly statusCode: number) {
    super(message);
    this.name = 'LlmQuotaOrRateLimitError';
  }
}

const DEFAULT_GEMINI_TEXT_MODEL = 'gemini-4-hydrogen';
const FALLBACK_GEMINI_TEXT_CANDIDATES = [
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash',
];
const DEFAULT_GEMINI_EMBEDDING_MODEL = 'gemini-embedding-2';
const FALLBACK_GEMINI_EMBEDDING_CANDIDATES = ['gemini-embedding-2', 'gemini-embedding-001'];

function loadConfig(): LlmConfig {
  const defaultGemini = (process.env.GEMINI_MODEL || DEFAULT_GEMINI_TEXT_MODEL).trim();
  const explicitGeminiKey = (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.API_KEY ||
    ''
  ).trim();
  const rawLlmApiKey = (process.env.LLM_API_KEY || '').trim();
  const hasCustomLlmBase = Boolean((process.env.LLM_BASE_URL || '').trim());
  const hasCustomLlmModel = Boolean(
    (process.env.LLM_MODEL_EXTRACT || '').trim() ||
      (process.env.LLM_MODEL_JUDGE || '').trim() ||
      (process.env.LLM_MODEL_ANSWER || '').trim(),
  );
  const geminiApiKey =
    explicitGeminiKey || (!hasCustomLlmBase && !hasCustomLlmModel && rawLlmApiKey ? rawLlmApiKey : '');

  return {
    geminiApiKey,
    geminiModelExtract: (process.env.GEMINI_MODEL_EXTRACT || defaultGemini).trim(),
    geminiModelJudge: (process.env.GEMINI_MODEL_JUDGE || defaultGemini).trim(),
    geminiModelAnswer: (process.env.GEMINI_MODEL_ANSWER || defaultGemini).trim(),
    geminiEmbeddingModel: (process.env.GEMINI_EMBEDDING_MODEL || DEFAULT_GEMINI_EMBEDDING_MODEL).trim(),
    baseUrl: (process.env.LLM_BASE_URL || 'https://api.prod.adaptionlabs.ai/api/v1').replace(/\/+$/, ''),
    apiKey: rawLlmApiKey,
    modelExtract: (process.env.LLM_MODEL_EXTRACT || '').trim(),
    modelJudge: (process.env.LLM_MODEL_JUDGE || '').trim(),
    modelAnswer: (process.env.LLM_MODEL_ANSWER || '').trim(),
    timeoutMs: Math.max(3000, Number(process.env.LLM_TIMEOUT_MS || 25000)),
    maxRetries: Math.min(5, Math.max(1, Number(process.env.LLM_MAX_RETRIES || 3))),
  };
}

function dedupeModels(primary: string, fallbacks: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of [primary, ...fallbacks]) {
    const clean = m.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function extractErrorStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const obj = err as Record<string, unknown>;
  const direct = Number(obj.status ?? obj.statusCode ?? obj.code);
  if (Number.isFinite(direct) && direct >= 400 && direct < 600) return direct;
  const msg = String(obj.message || '');
  const match = msg.match(/\b(402|404|429|500|502|503)\b/);
  return match ? Number(match[1]) : null;
}

function normalizeVector(raw: number[], dim = EMBEDDING_DIMENSIONS): number[] {
  const vec = new Array<number>(dim).fill(0);
  const limit = Math.min(raw.length, dim);
  let normSq = 0;
  for (let i = 0; i < limit; i++) {
    const v = Number.isFinite(raw[i]) ? raw[i] : 0;
    vec[i] = v;
    normSq += v * v;
  }
  const norm = Math.sqrt(normSq);
  if (norm > 1e-12) {
    for (let i = 0; i < dim; i++) {
      vec[i] = Number((vec[i] / norm).toFixed(6));
    }
  }
  return vec;
}

/**
 * Deterministic 384-dimensional local L2-normalized signed feature-hashing embedding.
 * Slices input at 6,000 characters to match single-document embedding bounds.
 */
export function computeLocalEmbedding(text: string): number[] {
  const sliced = text.slice(0, EMBEDDING_MAX_CHARS).toLowerCase();
  const tokens = sliced
    .replace(/[^a-z0-9+#._-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  const vec = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  if (tokens.length === 0) return vec;

  const hashFeature = (feat: string, weight: number) => {
    let h1 = 2166136261;
    let h2 = 16777619;
    for (let i = 0; i < feat.length; i++) {
      const c = feat.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619);
      h2 = Math.imul(h2 ^ (c + 31), 2654435761);
    }
    const idx = Math.abs(h1) % EMBEDDING_DIMENSIONS;
    const sign = (h2 & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  };

  for (let i = 0; i < tokens.length; i++) {
    hashFeature(tokens[i], 1.0);
    if (tokens[i].length >= 6) {
      hashFeature(`stem:${tokens[i].slice(0, 6)}`, 0.45);
    }
    if (i + 1 < tokens.length) {
      hashFeature(`${tokens[i]}_${tokens[i + 1]}`, 0.65);
    }
  }

  return normalizeVector(vec, EMBEDDING_DIMENSIONS);
}

const QUERY_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were',
  'what', 'when', 'where', 'which', 'about', 'into', 'have', 'has', 'had',
  'did', 'does', 'how', 'why', 'our', 'your', 'their', 'all', 'can', 'will',
  'not', 'but', 'any', 'some', 'more', 'than', 'then', 'also', 'been', 'being',
  'should', 'would', 'could', 'there', 'here', 'they', 'them', 'details',
  'tell', 'show', 'give', 'explain', 'please', 'currently', 'project', 'document',
]);

function extractFallbackTerms(text: string): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  const raw = text
    .toLowerCase()
    .replace(/[^a-z0-9+#._-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !QUERY_STOPWORDS.has(w));
  for (const w of raw) {
    if (!seen.has(w)) {
      seen.add(w);
      terms.push(w);
      if (terms.length >= 6) break;
    }
  }
  return terms;
}

/**
 * Dual-provider LLM & Embedding client:
 * 1. Native Google Gemini (@google/genai) when GEMINI_API_KEY is configured
 * 2. OpenAI-compatible / Adaption fallback when LLM_API_KEY + model are configured
 * 3. Deterministic local fallback when offline/unkeyed
 */
export class LlmClient {
  private cache = new Map<string, string>();
  private embeddingCache = new Map<string, EmbeddingResult>();
  private geminiClientCache: { apiKey: string; client: GoogleGenAI } | null = null;
  public usageLog: TokenUsageRecord[] = [];

  private getGeminiClient(apiKey: string): GoogleGenAI {
    if (this.geminiClientCache && this.geminiClientCache.apiKey === apiKey) {
      return this.geminiClientCache.client;
    }
    const client = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    this.geminiClientCache = { apiKey, client };
    return client;
  }

  public getActiveProvider(): ActiveLlmProvider {
    const cfg = loadConfig();
    if (cfg.geminiApiKey) return 'gemini_live';
    if (cfg.apiKey && (cfg.modelExtract || cfg.modelJudge || cfg.modelAnswer)) {
      return 'adaption_live';
    }
    return 'deterministic_fallback';
  }

  public isLiveConfigured(): boolean {
    return this.getActiveProvider() !== 'deterministic_fallback';
  }

  public getActiveEmbeddingModel(): string {
    const cfg = loadConfig();
    return cfg.geminiApiKey ? cfg.geminiEmbeddingModel : 'local-hash-384';
  }

  public getProviderStatus(): {
    mode: 'live' | 'fallback';
    provider: ActiveLlmProvider;
    providerLabel: string;
    baseUrl: string;
    configuredModels: { extract: string; judge: string; answer: string; embedding: string };
    totalCalls: number;
    cacheHits: number;
  } {
    const cfg = loadConfig();
    const provider = this.getActiveProvider();

    if (provider === 'gemini_live') {
      return {
        mode: 'live',
        provider,
        providerLabel: 'Google Gemini (@google/genai)',
        baseUrl: 'generativelanguage.googleapis.com',
        configuredModels: {
          extract: cfg.geminiModelExtract,
          judge: cfg.geminiModelJudge,
          answer: cfg.geminiModelAnswer,
          embedding: cfg.geminiEmbeddingModel,
        },
        totalCalls: this.usageLog.length,
        cacheHits: this.usageLog.filter((u) => u.cached).length,
      };
    }

    if (provider === 'adaption_live') {
      return {
        mode: 'live',
        provider,
        providerLabel: 'OpenAI-Compatible (Adaption)',
        baseUrl: cfg.baseUrl,
        configuredModels: {
          extract: cfg.modelExtract || '(unset)',
          judge: cfg.modelJudge || '(unset)',
          answer: cfg.modelAnswer || '(unset)',
          embedding: 'local-hash-384',
        },
        totalCalls: this.usageLog.length,
        cacheHits: this.usageLog.filter((u) => u.cached).length,
      };
    }

    return {
      mode: 'fallback',
      provider,
      providerLabel: 'Deterministic Local Fallback',
      baseUrl: cfg.baseUrl,
      configuredModels: {
        extract: 'deterministic-extractor',
        judge: 'deterministic-judge',
        answer: 'deterministic-grounded-synthesizer',
        embedding: 'local-hash-384',
      },
      totalCalls: this.usageLog.length,
      cacheHits: this.usageLog.filter((u) => u.cached).length,
    };
  }

  // --- Embeddings (384-dim Gemini or deterministic local hash) ---

  public async embedText(text: string): Promise<EmbeddingResult> {
    const sliced = text.slice(0, EMBEDDING_MAX_CHARS);
    const cfg = loadConfig();
    const activeModel = cfg.geminiApiKey ? cfg.geminiEmbeddingModel : 'local-hash-384';
    const cacheKey = sha256(`${activeModel}:${sliced}`);

    const cached = this.embeddingCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    if (cfg.geminiApiKey) {
      const ai = this.getGeminiClient(cfg.geminiApiKey);
      const candidates = dedupeModels(cfg.geminiEmbeddingModel, FALLBACK_GEMINI_EMBEDDING_CANDIDATES);

      for (const candidateModel of candidates) {
        try {
          const response = await ai.models.embedContent({
            model: candidateModel,
            contents: sliced,
            config: {
              outputDimensionality: EMBEDDING_DIMENSIONS,
            },
          });

          const rawValues = response.embeddings?.[0]?.values;
          if (Array.isArray(rawValues) && rawValues.length > 0) {
            const result: EmbeddingResult = {
              vector: normalizeVector(rawValues, EMBEDDING_DIMENSIONS),
              model: candidateModel,
              provider: 'gemini_live',
            };
            this.embeddingCache.set(cacheKey, result);
            this.usageLog.push({
              timestamp: new Date().toISOString(),
              task: 'embed',
              model: candidateModel,
              promptTokens: Math.ceil(sliced.length / 4),
              completionTokens: 0,
              cached: false,
              provider: 'gemini_live',
            });
            return result;
          }
        } catch (err) {
          const status = extractErrorStatus(err);
          if (status === 402 || status === 429) {
            throw new LlmQuotaOrRateLimitError(
              `Gemini embedding quota or rate limit exceeded (HTTP ${status}).`,
              status,
            );
          }
          if (status === 404) {
            continue;
          }
          console.warn(`[llm_client] Gemini embedContent failed for ${candidateModel}:`, String(err));
          break;
        }
      }
    }

    const fallback: EmbeddingResult = {
      vector: computeLocalEmbedding(sliced),
      model: 'local-hash-384',
      provider: 'deterministic_fallback',
    };
    this.embeddingCache.set(cacheKey, fallback);
    return fallback;
  }

  // --- Unified Text Completion (Gemini -> OpenAI-compatible -> null fallback) ---

  private async callGeminiCompletion(params: {
    task: TokenUsageRecord['task'];
    preferredModel: string;
    systemPrompt: string;
    userPrompt: string;
    jsonMode?: boolean;
    disableCache?: boolean;
  }): Promise<string | null> {
    const cfg = loadConfig();
    if (!cfg.geminiApiKey) return null;

    const candidates = dedupeModels(params.preferredModel, FALLBACK_GEMINI_TEXT_CANDIDATES);
    const cacheKey = sha256(
      JSON.stringify({
        provider: 'gemini_live',
        task: params.task,
        model: candidates[0],
        system: params.systemPrompt,
        user: params.userPrompt,
        json: Boolean(params.jsonMode),
      }),
    );

    const cached = params.disableCache ? undefined : this.cache.get(cacheKey);
    if (cached) {
      this.usageLog.push({
        timestamp: new Date().toISOString(),
        task: params.task,
        model: candidates[0],
        promptTokens: 0,
        completionTokens: 0,
        cached: true,
        provider: 'gemini_live',
      });
      return cached;
    }

    const ai = this.getGeminiClient(cfg.geminiApiKey);
    let lastError: unknown = null;

    for (const candidateModel of candidates) {
      for (let attempt = 0; attempt < cfg.maxRetries; attempt++) {
        try {
          const config: Record<string, unknown> = {
            systemInstruction: params.systemPrompt,
          };
          if (params.jsonMode) {
            config.responseMimeType = 'application/json';
          }

          const response = await ai.models.generateContent({
            model: candidateModel,
            contents: params.userPrompt,
            config,
          });

          const text = response.text?.trim();
          if (!text) {
            throw new Error('Empty response text from Gemini');
          }

          if (!params.disableCache) {
            this.cache.set(cacheKey, text);
          }
          this.usageLog.push({
            timestamp: new Date().toISOString(),
            task: params.task,
            model: candidateModel,
            promptTokens: response.usageMetadata?.promptTokenCount ?? 0,
            completionTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
            cached: false,
            provider: 'gemini_live',
          });
          return text;
        } catch (err) {
          const status = extractErrorStatus(err);
          if (status === 402 || status === 429) {
            throw new LlmQuotaOrRateLimitError(
              `Gemini API quota or rate limit exceeded (HTTP ${status}). Check your quota in Settings > Secrets.`,
              status,
            );
          }
          if (status === 404) {
            lastError = err;
            break; // Try next candidate model
          }
          lastError = err;
          const backoffMs = Math.min(3000, 250 * 2 ** attempt);
          await new Promise((r) => setTimeout(r, backoffMs));
        }
      }
    }

    console.warn(`[llm_client] Gemini completion failed after candidate fallback:`, String(lastError));
    return null;
  }

  private async callChatCompletion(params: {
    task: TokenUsageRecord['task'];
    geminiModel: string;
    adaptionModel: string;
    systemPrompt: string;
    userPrompt: string;
    jsonMode?: boolean;
    lowReasoning?: boolean;
    disableCache?: boolean;
  }): Promise<string | null> {
    const cfg = loadConfig();

    // 1. Prefer Google Gemini (@google/genai) when GEMINI_API_KEY is configured
    if (cfg.geminiApiKey) {
      const geminiResult = await this.callGeminiCompletion({
        task: params.task,
        preferredModel: params.geminiModel,
        systemPrompt: params.systemPrompt,
        userPrompt: params.userPrompt,
        jsonMode: params.jsonMode,
        disableCache: params.disableCache,
      });
      if (geminiResult) return geminiResult;
    }

    // 2. Fallback to OpenAI-compatible / Adaption endpoint if configured
    if (!cfg.apiKey || !params.adaptionModel) {
      return null;
    }

    const cacheKey = sha256(
      JSON.stringify({
        provider: 'adaption_live',
        task: params.task,
        model: params.adaptionModel,
        system: params.systemPrompt,
        user: params.userPrompt,
        json: Boolean(params.jsonMode),
      }),
    );

    const cached = params.disableCache ? undefined : this.cache.get(cacheKey);
    if (cached) {
      this.usageLog.push({
        timestamp: new Date().toISOString(),
        task: params.task,
        model: params.adaptionModel,
        promptTokens: 0,
        completionTokens: 0,
        cached: true,
        provider: 'adaption_live',
      });
      return cached;
    }

    const url = `${cfg.baseUrl}/chat/completions`;
    const body: Record<string, unknown> = {
      model: params.adaptionModel,
      temperature: params.task === 'general' ? 0.5 : params.task === 'answer' ? 0.1 : 0,
      messages: [
        { role: 'system', content: params.systemPrompt },
        { role: 'user', content: params.userPrompt },
      ],
    };

    if (params.jsonMode) {
      body.response_format = { type: 'json_object' };
    }
    if (params.lowReasoning) {
      body.reasoning_effort = 'low';
    }

    let lastError: unknown = null;
    for (let attempt = 0; attempt < cfg.maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cfg.apiKey}`,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (res.status === 402 || res.status === 429) {
          throw new LlmQuotaOrRateLimitError(
            `LLM provider credits exhausted or rate limit exceeded (HTTP ${res.status}). Check your provider quota.`,
            res.status,
          );
        }

        if (!res.ok) {
          throw new Error(`LLM HTTP ${res.status}`);
        }

        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        const content = data.choices?.[0]?.message?.content?.trim();
        if (!content) {
          throw new Error('Empty completion from LLM provider');
        }

        if (!params.disableCache) {
          this.cache.set(cacheKey, content);
        }
        this.usageLog.push({
          timestamp: new Date().toISOString(),
          task: params.task,
          model: params.adaptionModel,
          promptTokens: data.usage?.prompt_tokens ?? 0,
          completionTokens: data.usage?.completion_tokens ?? 0,
          cached: false,
          provider: 'adaption_live',
        });
        return content;
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof LlmQuotaOrRateLimitError) {
          throw err;
        }
        lastError = err;
        const backoffMs = Math.min(4000, 300 * 2 ** attempt);
        await new Promise((r) => setTimeout(r, backoffMs));
      }
    }

    console.warn(`[llm_client] Falling back after ${cfg.maxRetries} failed attempts:`, String(lastError));
    return null;
  }

  // --- Structured Output Validators (Rule #3: LLM proposes JSON, validated code applies) ---

  public validateExtractedUnits(raw: unknown): ExtractedUnitProposal[] {
    const validTypes = new Set<MemoryUnitType>([
      'decision',
      'problem',
      'solution',
      'deadline',
      'event',
      'project_update',
    ]);
    const list = Array.isArray(raw)
      ? raw
      : raw && typeof raw === 'object' && Array.isArray((raw as { units?: unknown[] }).units)
        ? (raw as { units: unknown[] }).units
        : [];

    const validated: ExtractedUnitProposal[] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const type = String(obj.type || 'project_update') as MemoryUnitType;
      if (!validTypes.has(type)) continue;
      const topic = String(obj.topic || '').trim();
      const title = String(obj.title || '').trim();
      const summary = String(obj.summary || '').trim();
      const sourceSpan = String(obj.sourceSpan || '').trim();
      if (!topic || !title || !summary || !sourceSpan) continue;
      const confidence = Math.min(1, Math.max(0.1, Number(obj.confidence ?? 0.85)));
      validated.push({
        type,
        topic: topic.slice(0, 120),
        title: title.slice(0, 180),
        summary: summary.slice(0, 600),
        rationale: obj.rationale ? String(obj.rationale).slice(0, 400) : undefined,
        alternatives: Array.isArray(obj.alternatives)
          ? obj.alternatives.map((a) => String(a).slice(0, 120)).slice(0, 5)
          : undefined,
        owner: obj.owner ? String(obj.owner).slice(0, 80) : undefined,
        dueDate: obj.dueDate ? String(obj.dueDate).slice(0, 30) : undefined,
        sourceSpan: sourceSpan.slice(0, 400),
        confidence,
      });
    }
    return validated;
  }

  public validateEvolutionProposal(raw: unknown, validOldIds: Set<string>): EvolutionProposal {
    const fallback: EvolutionProposal = {
      action: 'new',
      oldId: null,
      reason: 'No conflicting or superseded prior unit detected.',
      evidence: '',
    };
    if (!raw || typeof raw !== 'object') return fallback;
    const obj = raw as Record<string, unknown>;
    const allowed: EvolutionAction[] = ['new', 'duplicate', 'extends', 'supersedes', 'contradicts'];
    const action = allowed.includes(obj.action as EvolutionAction)
      ? (obj.action as EvolutionAction)
      : 'new';
    const oldId = obj.oldId && validOldIds.has(String(obj.oldId)) ? String(obj.oldId) : null;
    if (action !== 'new' && !oldId) {
      return fallback;
    }
    return {
      action,
      oldId,
      reason: String(obj.reason || fallback.reason).slice(0, 500),
      evidence: String(obj.evidence || '').slice(0, 400),
    };
  }

  // --- High-level Tasks ---

  public async extractMemoryUnits(
    title: string,
    content: string,
    author: string,
  ): Promise<ExtractedUnitProposal[]> {
    const cfg = loadConfig();
    const liveRaw = await this.callChatCompletion({
      task: 'extract',
      geminiModel: cfg.geminiModelExtract,
      adaptionModel: cfg.modelExtract,
      jsonMode: true,
      lowReasoning: true,
      systemPrompt:
        'Extract ALL distinct organizational memory units from the document or transcript. If a single document contains multiple decisions, problems, solutions, deadlines, or events, output a separate entry in "units" for EACH distinct item (do not merge unrelated decisions into one unit). Return strict JSON: {"units":[{"type":"decision|problem|solution|deadline|event|project_update","topic":"...","title":"...","summary":"...","rationale":"...","alternatives":["..."],"owner":"...","dueDate":"YYYY-MM-DD","sourceSpan":"exact quote from document","confidence":0.9}]}. Never fabricate quotes.',
      userPrompt: `Title: ${title}\nAuthor: ${author}\nContent:\n${content.slice(0, 8000)}`,
    });

    if (liveRaw) {
      try {
        const parsed = JSON.parse(liveRaw);
        const validated = this.validateExtractedUnits(parsed);
        if (validated.length > 0) return validated;
      } catch {
        // Fall through to deterministic extractor if provider returns invalid JSON
      }
    }

    this.usageLog.push({
      timestamp: new Date().toISOString(),
      task: 'extract',
      model: 'deterministic-extractor',
      promptTokens: 0,
      completionTokens: 0,
      cached: false,
      provider: 'deterministic_fallback',
    });

    return this.heuristicExtract(title, content, author);
  }

  private classifyUnitType(text: string): MemoryUnitType {
    const trimmed = text.trim();
    if (/^(?:decision|decided|adr[-\s]?\w+|policy|resolution)\s*[:—-]/i.test(trimmed)) {
      return 'decision';
    }
    if (/^(?:deadline|milestone|due date|cutover)\s*[:—-]/i.test(trimmed)) {
      return 'deadline';
    }
    if (/^(?:solution|fix|mitigation|applied mitigation|resolution)\s*[:—-]/i.test(trimmed)) {
      return 'solution';
    }
    if (/^(?:problem|issue|bug|incident|risk|recurring issue)\s*[:—-]/i.test(trimmed)) {
      return 'problem';
    }
    if (/^(?:event|meeting|sync|review)\s*[:—-]/i.test(trimmed)) {
      return 'event';
    }

    const lower = trimmed.toLowerCase();
    if (
      /\b(decided|decision|agreed to|adr|revers|supersed|mandates|policy|switch to|adopt|standardize|deprecate|migrate|ttl)\b/i.test(
        lower,
      )
    ) {
      return 'decision';
    }
    if (/\b(fixed|solution|resolved|mitigation|pr #|raised .* to)\b/i.test(lower)) {
      return 'solution';
    }
    if (/\b(bug|error|etimedout|exhaustion|stall|incident|outage|crash|issue)\b/i.test(lower)) {
      return 'problem';
    }
    if (/\b(deadline|cutover|freeze|due |scheduled for|launch date|by 202[5-9])\b/i.test(lower)) {
      return 'deadline';
    }
    if (/\b(meeting|sync|review|calendar|attendees)\b/i.test(lower)) {
      return 'event';
    }
    return 'project_update';
  }

  private inferTopic(title: string, text: string): string {
    const lower = `${title} ${text}`.toLowerCase();
    if (/auth|jwt|session|token|cookie|passkey|webauthn/i.test(lower)) {
      return 'Auth Session Architecture';
    }
    if (/cache|ttl|billing.*cache/i.test(lower)) {
      return 'Atlas Billing Cache TTL';
    }
    if (/redis|pool|etimedout|socket|semaphore/i.test(lower)) {
      return 'Redis Connection Pool Exhaustion';
    }
    if (/dead-letter|dlq/i.test(lower)) {
      return 'Beacon Dead-Letter Queue';
    }
    if (/chimera|nordicledger|ledger|acquisition/i.test(lower)) {
      return 'Chimera Settlement Build Strategy';
    }
    const clean = title
      .replace(/^(ADR-\w+:|Postmortem [^:]+:|Commit [^:]+:|GitHub Issue #\d+:|Decision\s*\d*[:—-]|Deadline\s*\d*[:—-]|Action\s*\d*[:—-]|Problem\s*\d*[:—-]|Solution\s*\d*[:—-])\s*/i, '')
      .trim();
    return (clean || 'Engineering Architecture').slice(0, 64).trim();
  }

  private buildSegmentTitle(segmentText: string, fallbackTitle: string): string {
    const cleaned = segmentText
      .replace(/^(?:\d+[.)]\s+|[-*•]\s+)/, '')
      .replace(/^(?:decision|decided|deadline|solution|mitigation|problem|issue|action|event)\s*\d*\s*[:—-]\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    const firstClause = cleaned.split(/(?<=[.!?])\s+/)[0] || cleaned;
    const candidate = firstClause.replace(/[.!?]+$/, '').trim();
    if (candidate.length >= 12) {
      return candidate.slice(0, 120);
    }
    return fallbackTitle.slice(0, 140);
  }

  private extractMultiSegments(content: string): Array<{ heading?: string; text: string }> {
    const normalized = content.replace(/\r\n/g, '\n').trim();
    const lines = normalized.split('\n');

    const explicitItemPattern =
      /^(?:\d+[.)]\s+|[-*•]\s+)(?:(?:decision|decided|deadline|solution|fix|mitigation|problem|issue|bug|action|event|policy|adr[-\s]?\w+)\s*\d*\s*[:—-]|.*\b(?:decided to|agreed to|we will|must |adopt |switch to |migrate |deprecate |standardize |supersedes |reverses |freeze |deadline )\b)/i;

    const listItems: Array<{ text: string }> = [];
    let currentItem: string | null = null;
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        if (currentItem) {
          listItems.push({ text: currentItem.trim() });
          currentItem = null;
        }
        continue;
      }
      if (/^(?:\d+[.)]\s+|[-*•]\s+)/.test(line)) {
        if (currentItem) {
          listItems.push({ text: currentItem.trim() });
          currentItem = null;
        }
        if (explicitItemPattern.test(line) && line.length >= 24) {
          currentItem = line;
        }
      } else if (currentItem && !/^#{1,4}\s+/.test(line)) {
        currentItem += ` ${line}`;
      }
    }
    if (currentItem) {
      listItems.push({ text: currentItem.trim() });
    }
    if (listItems.length >= 2) {
      return listItems.slice(0, 8);
    }

    const sections: Array<{ heading: string; text: string }> = [];
    let curHeading: string | null = null;
    let curBody: string[] = [];
    for (const rawLine of lines) {
      const headingMatch = rawLine.match(/^#{2,3}\s+(.+)$/);
      if (headingMatch) {
        if (curHeading && curBody.join(' ').trim().length >= 24) {
          sections.push({ heading: curHeading, text: curBody.join(' ').trim() });
        }
        curHeading = headingMatch[1].trim();
        curBody = [];
      } else if (curHeading) {
        if (rawLine.trim()) curBody.push(rawLine.trim());
      }
    }
    if (curHeading && curBody.join(' ').trim().length >= 24) {
      sections.push({ heading: curHeading, text: curBody.join(' ').trim() });
    }
    const substantiveSections = sections.filter((s) =>
      /\b(decision|decided|adr|policy|revers|supersed|mitigation|solution|problem|issue|deadline|action|architecture)\b/i.test(
        `${s.heading} ${s.text}`,
      ),
    );
    if (substantiveSections.length >= 2) {
      return substantiveSections.slice(0, 8);
    }

    const sentences = normalized
      .replace(/\s+/g, ' ')
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 25);

    const decisionSentencePattern =
      /\b(decided to|agreed to|decision:|we will adopt|we will switch to|we will migrate|we will deprecate|mandates that|standardize |supersedes |reverses |deadline is|freeze .* by 202[5-9]|must be completed by)\b/i;

    const matchingSentences = sentences.filter((s) => decisionSentencePattern.test(s));
    if (matchingSentences.length >= 2) {
      return matchingSentences.slice(0, 8).map((text) => ({ text }));
    }

    return [];
  }

  private heuristicExtract(
    title: string,
    content: string,
    author: string,
  ): ExtractedUnitProposal[] {
    const cleanAuthor = author.replace(/<[^>]+>/g, '').trim() || 'Engineering Team';
    const segments = this.extractMultiSegments(content);

    if (segments.length >= 2) {
      const seenTitles = new Set<string>();
      const proposals: ExtractedUnitProposal[] = [];

      for (const seg of segments) {
        const cleanedText = seg.text.replace(/^(?:\d+[.)]\s+|[-*•]\s+)/, '').trim();
        const type = this.classifyUnitType(seg.heading ? `${seg.heading}: ${cleanedText}` : cleanedText);
        const unitTitle = seg.heading && seg.heading.length >= 10
          ? seg.heading.slice(0, 140)
          : this.buildSegmentTitle(cleanedText, title);
        const dedupeKey = unitTitle.toLowerCase();
        if (seenTitles.has(dedupeKey)) continue;
        seenTitles.add(dedupeKey);

        const topic = this.inferTopic(unitTitle, cleanedText);
        const dateMatch = cleanedText.match(/\b(202[5-9]-\d{2}-\d{2})\b/);
        const summary = cleanedText.slice(0, 420);

        proposals.push({
          type,
          topic,
          title: unitTitle,
          summary,
          rationale:
            type === 'decision'
              ? (cleanedText.match(/(?:because|due to|to |in order to|for )[^.!?]+[.!?]?/i)?.[0] || summary).slice(
                  0,
                  260,
                )
              : undefined,
          owner: cleanAuthor,
          dueDate: dateMatch?.[1],
          sourceSpan: cleanedText.slice(0, 320),
          confidence: 0.89,
        });
      }

      if (proposals.length >= 2) {
        return proposals;
      }
    }

    const sentences = content
      .replace(/\s+/g, ' ')
      .split(/(?<=[.!?])\s+/)
      .filter((s) => s.trim().length > 15);
    const firstSpan = (sentences[0] || content).slice(0, 280).trim();
    const summary = sentences.slice(0, 2).join(' ').slice(0, 420) || content.slice(0, 320);
    const type = this.classifyUnitType(`${title} ${content}`);
    const topic = this.inferTopic(title, content);
    const dateMatch = content.match(/\b(202[5-9]-\d{2}-\d{2})\b/);

    return [
      {
        type,
        topic,
        title: title.slice(0, 140),
        summary,
        rationale:
          type === 'decision'
            ? (sentences.find((s) => /rationale|because|to |prevent|exposes|reduces/i.test(s)) || summary).slice(0, 260)
            : undefined,
        owner: cleanAuthor,
        dueDate: dateMatch?.[1],
        sourceSpan: firstSpan,
        confidence: 0.91,
      },
    ];
  }

  public async proposeEvolution(
    newUnit: ExtractedUnitProposal,
    similarActiveUnits: MemoryUnit[],
  ): Promise<EvolutionProposal> {
    if (similarActiveUnits.length === 0) {
      return { action: 'new', oldId: null, reason: 'First active memory unit on this topic.', evidence: newUnit.sourceSpan };
    }

    const validIds = new Set(similarActiveUnits.map((u) => u.id));
    const cfg = loadConfig();

    const liveRaw = await this.callChatCompletion({
      task: 'evolution',
      geminiModel: cfg.geminiModelJudge,
      adaptionModel: cfg.modelJudge,
      jsonMode: true,
      lowReasoning: true,
      systemPrompt:
        'Compare a newly extracted organizational memory unit against existing active memory units. Propose strictly one JSON object: {"action":"new|duplicate|extends|supersedes|contradicts","oldId":"id or null","reason":"...","evidence":"quote"}. Use "supersedes" when the new unit explicitly reverses, replaces, or updates an old decision. Use "contradicts" when two active statements conflict without explicit reversal.',
      userPrompt: JSON.stringify({
        newUnit: { topic: newUnit.topic, title: newUnit.title, summary: newUnit.summary, span: newUnit.sourceSpan },
        existingActiveUnits: similarActiveUnits.map((u) => ({
          id: u.id,
          topic: u.topic,
          title: u.title,
          summary: u.summary,
          span: u.sourceSpan,
        })),
      }),
    });

    if (liveRaw) {
      try {
        return this.validateEvolutionProposal(JSON.parse(liveRaw), validIds);
      } catch {
        // Fallback below
      }
    }

    const newText = `${newUnit.title} ${newUnit.summary} ${newUnit.sourceSpan}`.toLowerCase();
    const target = similarActiveUnits[0];
    const oldText = `${target.title} ${target.summary} ${target.sourceSpan}`.toLowerCase();

    if (
      /\b(revers|supersed|replac|deprecat|override|rolling back|switch back|no longer use|instead of)\b/i.test(
        newText,
      )
    ) {
      return {
        action: 'supersedes',
        oldId: target.id,
        reason: `New document explicitly reverses or supersedes "${target.title}".`,
        evidence: newUnit.sourceSpan,
      };
    }

    const newNums = newText.match(/\b\d+\s*(minutes?|min|seconds?|s|days?|hours?|%)\b/g) || [];
    const oldNums = oldText.match(/\b\d+\s*(minutes?|min|seconds?|s|days?|hours?|%)\b/g) || [];
    const hasOpposingNumbers =
      newNums.length > 0 && oldNums.length > 0 && newNums[0] !== oldNums[0];
    const hasNegationClash =
      (/\bno exceptions|all endpoints|must use|always\b/.test(newText) &&
        /\bprohibit|strict maximum|must not|never|zero\b/.test(oldText)) ||
      (/\bcontradict|conflict|incompatible\b/.test(newText));

    if (hasOpposingNumbers || hasNegationClash) {
      return {
        action: 'contradicts',
        oldId: target.id,
        reason: `Detected conflicting directive against active memory "${target.title}" on topic "${target.topic}".`,
        evidence: newUnit.sourceSpan,
      };
    }

    if (newUnit.title.toLowerCase() === target.title.toLowerCase()) {
      return {
        action: 'duplicate',
        oldId: target.id,
        reason: 'Matches an existing active memory unit with identical title and topic.',
        evidence: newUnit.sourceSpan,
      };
    }

    return {
      action: 'extends',
      oldId: target.id,
      reason: `Adds new context to existing topic "${target.topic}".`,
      evidence: newUnit.sourceSpan,
    };
  }

  public async judgeEchoRelevance(params: {
    triggerTitle: string;
    triggerText: string;
    candidateTitle: string;
    candidateSummary: string;
    candidateProject: string;
    triggerProject: string;
  }): Promise<EchoJudgmentProposal> {
    const cfg = loadConfig();
    const liveRaw = await this.callChatCompletion({
      task: 'judge_echo',
      geminiModel: cfg.geminiModelJudge,
      adaptionModel: cfg.modelJudge,
      jsonMode: true,
      lowReasoning: true,
      systemPrompt:
        'Judge whether an older/cross-project organizational memory solves or informs a current problem/event. Return JSON: {"relevant":true|false,"relevanceScore":0.0-1.0,"category":"recurring_bug|redebated_decision|historical_precedent","whyThisMatters":"2 concise sentences citing specific technical details"}.',
      userPrompt: JSON.stringify(params),
    });

    if (liveRaw) {
      try {
        const obj = JSON.parse(liveRaw) as Record<string, unknown>;
        return {
          relevant: Boolean(obj.relevant),
          relevanceScore: Math.min(1, Math.max(0, Number(obj.relevanceScore ?? 0))),
          category:
            obj.category === 'recurring_bug' ||
            obj.category === 'redebated_decision' ||
            obj.category === 'historical_precedent'
              ? obj.category
              : 'historical_precedent',
          whyThisMatters: String(obj.whyThisMatters || '').slice(0, 500),
        };
      } catch {
        // Fallback below
      }
    }

    const combined = `${params.triggerTitle} ${params.triggerText}`.toLowerCase();
    const isBug = /\b(bug|error|etimedout|exhaust|stall|pool|redis|crash|timeout|latency|socket)\b/.test(combined);
    const isDecision = /\b(jwt|auth|cache|ttl|policy|dlq|decision|adr)\b/.test(combined);
    const category = isBug
      ? 'recurring_bug'
      : isDecision
        ? 'redebated_decision'
        : 'historical_precedent';

    const whyThisMatters = isBug
      ? `This mirrors an earlier incident in ${params.candidateProject} ("${params.candidateTitle}"). ${params.candidateSummary}`
      : `Prior institutional memory from ${params.candidateProject} ("${params.candidateTitle}") directly informs this work: ${params.candidateSummary}`;

    return {
      relevant: true,
      relevanceScore: 0.89,
      category,
      whyThisMatters,
    };
  }

  public async rewriteQueryWithHistory(
    query: string,
    recentUserQuestions: string[],
  ): Promise<string> {
    if (recentUserQuestions.length === 0) return query;
    const needsContext =
      query.split(/\s+/).length <= 8 &&
      /\b(it|that|this|they|them|those|why|what about|who|when|how did we)\b/i.test(query);
    if (!needsContext) return query;

    const cfg = loadConfig();
    const live = await this.callChatCompletion({
      task: 'rewrite',
      geminiModel: cfg.geminiModelExtract,
      adaptionModel: cfg.modelExtract,
      lowReasoning: true,
      systemPrompt:
        'Rewrite the follow-up question into a standalone search query using the prior question. Output ONLY the rewritten question.',
      userPrompt: `Prior question: ${recentUserQuestions[recentUserQuestions.length - 1]}\nFollow-up: ${query}`,
    });

    if (live && live.length > 5 && live.length < 240) return live;
    return `${recentUserQuestions[recentUserQuestions.length - 1]} — ${query}`;
  }

  /**
   * Rewrites follow-up questions into standalone database search queries and extracts
   * up to 6 high-signal search terms scoped to the user's permitted projects.
   */
  public async formulateDatabaseSearchQuery(params: {
    question: string;
    recentUserQuestions: string[];
    permittedProjects: string[];
  }): Promise<FormulatedSearchQuery> {
    const rewrittenFallback = await this.rewriteQueryWithHistory(
      params.question,
      params.recentUserQuestions,
    );

    const cfg = loadConfig();
    if (cfg.geminiApiKey || (cfg.apiKey && cfg.modelExtract)) {
      const liveRaw = await this.callChatCompletion({
        task: 'formulate',
        geminiModel: cfg.geminiModelExtract,
        adaptionModel: cfg.modelExtract,
        jsonMode: true,
        lowReasoning: true,
        systemPrompt:
          'You formulate standalone database search queries for an organizational memory system. Return strict JSON: {"rewrittenQuery":"standalone question","searchTerms":["up to 6 concise keywords/identifiers"]}. Never invent project names outside the user permitted list.',
        userPrompt: JSON.stringify({
          question: params.question,
          priorQuestion: params.recentUserQuestions[params.recentUserQuestions.length - 1] || null,
          permittedProjects: params.permittedProjects,
        }),
      });

      if (liveRaw) {
        try {
          const parsed = JSON.parse(liveRaw) as { rewrittenQuery?: unknown; searchTerms?: unknown };
          const rq =
            typeof parsed.rewrittenQuery === 'string' && parsed.rewrittenQuery.trim().length >= 3
              ? parsed.rewrittenQuery.trim().slice(0, 260)
              : rewrittenFallback;
          const terms = Array.isArray(parsed.searchTerms)
            ? parsed.searchTerms
                .map((t) => String(t).trim())
                .filter((t) => t.length >= 2)
                .slice(0, 6)
            : extractFallbackTerms(rq);
          return {
            rewrittenQuery: rq,
            searchTerms: terms.length > 0 ? terms : extractFallbackTerms(rq),
          };
        } catch {
          // Fall through cleanly
        }
      }
    }

    return {
      rewrittenQuery: rewrittenFallback,
      searchTerms: extractFallbackTerms(rewrittenFallback),
    };
  }

  public async synthesizeCitedAnswer(params: {
    question: string;
    evidence: Array<{
      docId: string;
      docTitle: string;
      uri: string;
      projectId: string;
      span: string;
      score: number;
    }>;
    memoryNotes?: string[];
  }): Promise<{
    answer: string;
    citations: Citation[];
    verificationStatus: 'verified' | 'not_enough_evidence' | 'partial';
  }> {
    if (params.evidence.length === 0) {
      return {
        answer:
          'Not enough evidence. No accessible documents in your permitted datasets contain verified information to answer this question.',
        citations: [],
        verificationStatus: 'not_enough_evidence',
      };
    }

    const cfg = loadConfig();
    const topEvidence = params.evidence.slice(0, 4);
    const notesBlock =
      params.memoryNotes && params.memoryNotes.length > 0
        ? `\n\nStructured Decision & Conflict Memory Notes (ACTIVE / SUPERSEDED / OPEN CONFLICT):\n${params.memoryNotes
            .slice(0, 8)
            .map((note) => `- ${note}`)
            .join('\n')}`
        : '';

    const liveAnswer = await this.callChatCompletion({
      task: 'answer',
      geminiModel: cfg.geminiModelAnswer,
      adaptionModel: cfg.modelAnswer,
      systemPrompt:
        'You are Echo Hive, an organizational memory assistant. Answer ONLY from the provided evidence spans and structured memory notes. Explicitly note when a decision has been SUPERSEDED or is flagged in an OPEN CONFLICT when shown in the records. Cite factual claims inline as [1], [2], etc. matching the evidence index. If the evidence does not directly answer the question, respond strictly with "Not enough evidence."',
      userPrompt: `Question: ${params.question}\n\nEvidence:\n${topEvidence
        .map((e, i) => `[${i + 1}] ${e.docTitle} (${e.projectId}): ${e.span}`)
        .join('\n\n')}${notesBlock}`,
    });

    let answerText: string;
    if (liveAnswer) {
      if (/not enough evidence/i.test(liveAnswer)) {
        return {
          answer:
            'Not enough evidence. The retrieved documents do not contain enough grounded facts to answer this question.',
          citations: [],
          verificationStatus: 'not_enough_evidence',
        };
      }
      answerText = liveAnswer;
    } else {
      this.usageLog.push({
        timestamp: new Date().toISOString(),
        task: 'answer',
        model: 'deterministic-grounded-synthesizer',
        promptTokens: 0,
        completionTokens: 0,
        cached: false,
        provider: 'deterministic_fallback',
      });

      const lines = topEvidence.map(
        (e, idx) => `According to **${e.docTitle}** [${idx + 1}], ${e.span}`,
      );
      const conflictNotes = (params.memoryNotes || []).filter((n) => n.startsWith('OPEN CONFLICT:'));
      if (conflictNotes.length > 0) {
        lines.push(`**Active Policy Conflict**: ${conflictNotes[0].replace(/^OPEN CONFLICT:\s*/, '')}`);
      }
      answerText = lines.join('\n\n');
    }

    // Verification pass: verify every cited source has lexical token overlap with answer text
    const answerTokens = new Set(
      answerText
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 3),
    );

    const citations: Citation[] = topEvidence.map((e) => {
      const spanTokens = e.span
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 3);
      const overlap = spanTokens.filter((t) => answerTokens.has(t)).length;
      const verified = overlap >= Math.min(2, spanTokens.length);
      return {
        docId: e.docId,
        docTitle: e.docTitle,
        uri: e.uri,
        projectId: e.projectId,
        span: e.span,
        score: Number(e.score.toFixed(3)),
        verified,
      };
    });

    const verifiedCount = citations.filter((c) => c.verified).length;
    return {
      answer: answerText,
      citations,
      verificationStatus:
        verifiedCount === citations.length
          ? 'verified'
          : verifiedCount > 0
            ? 'partial'
            : 'not_enough_evidence',
    };
  }

  /**
   * Answers scoped general messages (greetings, assistant guidance, and conceptual questions
   * related to project, meeting, GitHub, and database domains) strictly isolated from DB records.
   */
  public async answerGeneralMessage(params: {
    message: string;
    recentMessages?: Array<{ role: 'user' | 'assistant'; content: string }>;
    userName?: string;
  }): Promise<{ answer: string; provider: ActiveLlmProvider }> {
    const cfg = loadConfig();
    const historyBlock = (params.recentMessages || [])
      .slice(-6)
      .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content.slice(0, 600)}`)
      .join('\n');

    const userPrompt = historyBlock
      ? `Recent conversation:\n${historyBlock}\n\nUser: ${params.message}`
      : params.message;

    const liveReply = await this.callChatCompletion({
      task: 'general',
      geminiModel: cfg.geminiModelAnswer,
      adaptionModel: cfg.modelAnswer,
      disableCache: true,
      systemPrompt:
        'You are Echo Hive\'s scoped assistant. You may ONLY answer: (1) greetings, acknowledgements, and questions about how Echo Hive works, and (2) conceptual questions about topics related to software projects, architecture decisions (ADRs), databases/pgvector, Redis/caching/queues, auth/security/SOC2, APIs, engineering meetings/postmortems, and GitHub workflows. Politely refuse unrelated trivia, recipes, entertainment, or off-topic requests. IMPORTANT: You are running in General LLM mode with NO access to Meridian Labs\' internal databases, private documents, or project records. Never fabricate or speculate about internal company decisions, budgets, secrets, or proprietary records—if asked for internal company facts, advise the user to switch to Org Memory mode.',
      userPrompt,
    });

    if (liveReply) {
      return { answer: liveReply, provider: this.getActiveProvider() };
    }

    this.usageLog.push({
      timestamp: new Date().toISOString(),
      task: 'general',
      model: 'deterministic-general-fallback',
      promptTokens: 0,
      completionTokens: 0,
      cached: false,
      provider: 'deterministic_fallback',
    });

    const trimmed = params.message.trim().toLowerCase();
    const firstName = params.userName ? ` ${params.userName.split(/\s+/)[0]}` : '';

    if (/^(hi+|hello+|hey+|heya|yo|sup|howdy|greetings|good\s+(morning|afternoon|evening|night))\b/i.test(trimmed)) {
      return {
        answer: `Hello${firstName}! How can I help you today? I can answer greetings, explain general concepts related to your projects, meetings, GitHub, and database topics, or search Org Memory for verified project records.`,
        provider: 'deterministic_fallback',
      };
    }

    if (/^(how\s+are\s+you|how\s+r\s+u|how'?s\s+it\s+going|what'?s\s+up|whats\s+up|how\s+do\s+you\s+do)\b/i.test(trimmed)) {
      return {
        answer: `Doing well${firstName}, thanks for asking! Ask me a conceptual question about your project, meeting, GitHub, or database topics, or query Org Memory for verified records.`,
        provider: 'deterministic_fallback',
      };
    }

    if (/^(thanks|thank\s+you|thx|ty|cheers|bye|goodbye|see\s+you|cya|ok|okay|cool|awesome|great|nice|got\s+it|sounds\s+good)\b/i.test(trimmed)) {
      return {
        answer: 'You\'re welcome! Let me know whenever you want to chat about project concepts or search Org Memory.',
        provider: 'deterministic_fallback',
      };
    }

    if (/^(who\s+are\s+you|what\s+are\s+you|what\s+can\s+you\s+do|how\s+do\s+you\s+work|help(\s+me)?)\b/i.test(trimmed)) {
      return {
        answer:
          'I\'m Echo Hive. In **Auto** mode, I handle greetings and general conceptual questions related to your projects, meetings, GitHub, and database topics using **General LLM**, while routing organizational, project, and factual queries through **Org Memory** (ACL-filtered document retrieval with verified citations and conflict checks).',
        provider: 'deterministic_fallback',
      };
    }

    const configured = this.isLiveConfigured();
    return {
      answer: configured
        ? 'The live LLM provider is currently unreachable for this message. Your Org Memory retrieval pipeline remains unaffected—switch to Org Memory mode to query indexed documents, or check your network/API configuration.'
        : 'No live LLM API key is configured for conceptual General LLM responses (set GEMINI_API_KEY in your Render service Environment Variables or local .env). Your Org Memory retrieval pipeline works independently—switch to Org Memory mode to search indexed documents.',
      provider: 'deterministic_fallback',
    };
  }
}

export const llmClient = new LlmClient();
