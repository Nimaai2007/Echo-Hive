# Echo Hive — AI Implementation & Responsible AI

## 1. Provider-Agnostic LLM Architecture (`src/server/llm_client.ts`)
All LLM calls in Echo Hive route through a single module (`LlmClient`) targeting **Adaption** (`https://api.prod.adaptionlabs.ai/api/v1/chat/completions`) via its OpenAI-compatible Chat Completions API.

- **Zero Hardcoded Secrets or Model IDs**: All credentials and model identifiers are injected strictly via server-side environment variables:
  - `LLM_BASE_URL` (default `https://api.prod.adaptionlabs.ai/api/v1`)
  - `LLM_API_KEY` (backend `.env` only — never exposed in client bundles, repo, logs, or Docker images)
  - `LLM_MODEL_EXTRACT` (fast/low-reasoning extraction, e.g. `glm-5.3-flash`)
  - `LLM_MODEL_JUDGE` (evolution & Echo relevance judge, e.g. `glm-5.2`)
  - `LLM_MODEL_ANSWER` (grounded answer synthesis, e.g. `qwen3.5-397b`)
- **Non-Usage of Adaption Hosted Retrieval**: Echo Hive strictly does **not** use Adaption's `dataset`, `AutoScientist`, or `file_search` features. All retrieval stays inside Cognee and our ACL-filtered backend layer.
- **Resilience & Cost Controls**:
  - Configurable HTTP timeout (`LLM_TIMEOUT_MS`) and exponential backoff retries (`LLM_MAX_RETRIES`).
  - `reasoning_effort: "low"` set on structured extraction and evolution calls.
  - Content-hash response caching (`sha256` of task + model + system + user prompts).
  - Token usage logging (`promptTokens`, `completionTokens`, `cached`, `provider`) without logging keys or restricted document text.
  - Clear `LlmQuotaOrRateLimitError` surfaced on HTTP `402` (credits exhausted) or `429` (rate limit).

## 2. Prompt Design & Validated Action Boundary (Rule #3)
The LLM **never writes directly to the database**. Every mutation follows a two-stage **Propose -> Validate -> Apply** contract:

1. **Memory Unit Extraction (`extractMemoryUnits`)**:
   - Prompt instructs JSON-only output with exact `sourceSpan` quotes and valid entity types (`decision | problem | solution | deadline | event | project_update`).
   - `validateExtractedUnits()` enforces enum membership, required fields, confidence clamping `[0.1, 1.0]`, and length caps before any unit is created.
2. **Memory Evolution (`proposeEvolution`)**:
   - Compares a newly extracted unit against top-3 similar active units in the same project.
   - LLM proposes `{ action: "new" | "duplicate" | "extends" | "supersedes" | "contradicts", oldId, reason, evidence }`.
   - `validateEvolutionProposal()` verifies `oldId` belongs to the retrieved active candidate set; invalid IDs or actions are rejected cleanly.
   - Application code applies state transitions: `supersedes` sets `valid_to` + `superseded_by` (history is never deleted); `contradicts` inserts a `conflicts` row inheriting the strictest ACL of both sources.
3. **Echo Relevance Judge (`judgeEchoRelevance`)**:
   - Evaluates cross-project and historical matches, returning `{ relevant, relevanceScore, category, whyThisMatters }`.
   - Application code enforces a minimum score threshold (`>= 0.50`), strict ACL verification on both trigger and source, and deduplication before surfacing any Echo card.
4. **Grounded Chat & Verification Pass (`synthesizeCitedAnswer`)**:
   - Prompt restricts synthesis strictly to retrieved evidence spans with inline `[1]`, `[2]` citations.
   - A post-generation verification pass checks lexical grounding of every cited span against the generated claims. When no permitted evidence supports the query, Echo Hive returns `"Not enough evidence"`.

## 3. Responsible AI & Security Controls
- **Pre-LLM Access Control**: Security never relies on prompt instructions ("do not mention secret documents"). Unauthorized rows and datasets are removed in query/adapter code **before** context assembly.
- **Conflict Non-Leakage**: Conflicts touching restricted documents are masked for unauthorized users as `"A conflict exists involving a restricted source — request access"` without revealing titles, topics, or evidence spans.
- **Ingestion Hygiene**: Automated secret scanning blocks credentials/`.env`/keys prior to indexing; PII redaction scrubs SSNs, card numbers, and phone numbers.
- **Full Provenance & Auditability**: Every chat query, Echo search, ingestion, conflict resolution, and role change is logged in `audit_logs` with caller identity, returned source IDs, and filtered-out document counts.
- **Third-Party Disclosure**: Adaption Labs (`docs.adaptionlabs.ai`), Cognee (`cognee/cognee:1.6.11`), and Hugging Face Inference API (`Trelis/whisper-small-llm-lingo` via `src/server/stt_client.ts` for optional audio transcription) are disclosed in both `README.md` and this document. All provider tokens live exclusively in server-side `.env`.
