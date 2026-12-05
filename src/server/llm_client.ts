import { sha256 } from './security';
import type { Citation, EvolutionAction, MemoryUnit, MemoryUnitType } from '../shared/types';

export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  modelExtract: string;
  modelJudge: string;
  modelAnswer: string;
  timeoutMs: number;
  maxRetries: number;
}

export interface TokenUsageRecord {
  timestamp: string;
  task: 'extract' | 'evolution' | 'judge_echo' | 'rewrite' | 'answer' | 'verify';
  model: string;
  promptTokens: number;
  completionTokens: number;
  cached: boolean;
  provider: 'adaption_live' | 'deterministic_fallback';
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

export class LlmQuotaOrRateLimitError extends Error {
  constructor(message: string, public readonly statusCode: number) {
    super(message);
    this.name = 'LlmQuotaOrRateLimitError';
  }
}

function loadConfig(): LlmConfig {
  return {
    baseUrl: (process.env.LLM_BASE_URL || 'https://api.prod.adaptionlabs.ai/api/v1').replace(/\/+$/, ''),
    apiKey: (process.env.LLM_API_KEY || '').trim(),
    modelExtract: (process.env.LLM_MODEL_EXTRACT || '').trim(),
    modelJudge: (process.env.LLM_MODEL_JUDGE || '').trim(),
    modelAnswer: (process.env.LLM_MODEL_ANSWER || '').trim(),
    timeoutMs: Math.max(3000, Number(process.env.LLM_TIMEOUT_MS || 25000)),
    maxRetries: Math.min(5, Math.max(1, Number(process.env.LLM_MAX_RETRIES || 3))),
  };
}

/**
 * Single provider-agnostic OpenAI-compatible LLM client.
 * Configured for Adaption (docs.adaptionlabs.ai) via env vars with:
 * - timeouts + exponential backoff retries
 * - strict JSON-schema validation of structured outputs
 * - low reasoning effort for extraction
 * - token/credit usage logging (keys never logged)
 * - content-hash response caching
 * - explicit 402/429 quota/rate-limit error handling
 * - deterministic local fallback when LLM_API_KEY is not configured
 */
export class LlmClient {
  private cache = new Map<string, string>();
  public usageLog: TokenUsageRecord[] = [];

  public isLiveConfigured(): boolean {
    const cfg = loadConfig();
    return Boolean(cfg.apiKey && (cfg.modelExtract || cfg.modelJudge || cfg.modelAnswer));
  }

  public getProviderStatus(): {
    mode: 'live' | 'fallback';
    baseUrl: string;
    configuredModels: { extract: string; judge: string; answer: string };
    totalCalls: number;
    cacheHits: number;
  } {
    const cfg = loadConfig();
    return {
      mode: this.isLiveConfigured() ? 'live' : 'fallback',
      baseUrl: cfg.baseUrl,
      configuredModels: {
        extract: cfg.modelExtract || '(env unset — fallback)',
        judge: cfg.modelJudge || '(env unset — fallback)',
        answer: cfg.modelAnswer || '(env unset — fallback)',
      },
      totalCalls: this.usageLog.length,
      cacheHits: this.usageLog.filter((u) => u.cached).length,
    };
  }

  private async callChatCompletion(params: {
    task: TokenUsageRecord['task'];
    model: string;
    systemPrompt: string;
    userPrompt: string;
    jsonMode?: boolean;
    lowReasoning?: boolean;
  }): Promise<string | null> {
    const cfg = loadConfig();
    if (!cfg.apiKey || !params.model) {
      return null;
    }

    const cacheKey = sha256(
      JSON.stringify({
        task: params.task,
        model: params.model,
        system: params.systemPrompt,
        user: params.userPrompt,
        json: Boolean(params.jsonMode),
      }),
    );

    const cached = this.cache.get(cacheKey);
    if (cached) {
      this.usageLog.push({
        timestamp: new Date().toISOString(),
        task: params.task,
        model: params.model,
        promptTokens: 0,
        completionTokens: 0,
        cached: true,
        provider: 'adaption_live',
      });
      return cached;
    }

    const url = `${cfg.baseUrl}/chat/completions`;
    const body: Record<string, unknown> = {
      model: params.model,
      temperature: params.task === 'answer' ? 0.1 : 0,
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
            `LLM provider credits exhausted or rate limit exceeded (HTTP ${res.status}). Check your Adaption quota.`,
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

        this.cache.set(cacheKey, content);
        this.usageLog.push({
          timestamp: new Date().toISOString(),
          task: params.task,
          model: params.model,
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
      model: cfg.modelExtract,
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

    // Deterministic extraction fallback (supports multiple decisions/units per document)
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

    // 1. Check for numbered or bulleted explicit items (e.g., "1. Decision: ...", "- Decided to ...")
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

    // 2. Check for multiple Markdown sections (## Decision 1 ..., ## Decision 2 ...)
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

    // 3. Check for multiple explicit decision/deadline sentences in prose transcripts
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

    // Single-unit extraction for focused documents (ADRs, postmortems, commits)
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
      model: cfg.modelJudge,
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

    // Deterministic evolution analyzer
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

    // Detect numeric/policy contradiction on same topic (e.g. TTL 5 min vs 60 min, or "must not" vs "must")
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
      model: cfg.modelJudge,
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
      model: cfg.modelExtract,
      lowReasoning: true,
      systemPrompt:
        'Rewrite the follow-up question into a standalone search query using the prior question. Output ONLY the rewritten question.',
      userPrompt: `Prior question: ${recentUserQuestions[recentUserQuestions.length - 1]}\nFollow-up: ${query}`,
    });

    if (live && live.length > 5 && live.length < 240) return live;
    return `${recentUserQuestions[recentUserQuestions.length - 1]} — ${query}`;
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

    const liveAnswer = await this.callChatCompletion({
      task: 'answer',
      model: cfg.modelAnswer,
      systemPrompt:
        'You are Echo Hive, an organizational memory assistant. Answer ONLY from the provided evidence spans. Cite every factual claim inline as [1], [2], etc. matching the evidence index. If the evidence does not directly answer the question, respond strictly with "Not enough evidence."',
      userPrompt: `Question: ${params.question}\n\nEvidence:\n${topEvidence
        .map((e, i) => `[${i + 1}] ${e.docTitle} (${e.projectId}): ${e.span}`)
        .join('\n\n')}`,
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
      // Deterministic grounded synthesis citing exact retrieved spans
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
}

export const llmClient = new LlmClient();
