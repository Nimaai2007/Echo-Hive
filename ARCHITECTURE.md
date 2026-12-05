# Echo Hive — Architecture & Engineering Design

## 1. High-Level System Architecture

```
                         ┌─────────────────────────────────────┐
                         │   Web UI (React + Tailwind, Vercel) │
                         │   Login · Chat · Sources · Timeline │
                         │   Conflicts · Echoes · Graph · Admin│
                         └──────────────────┬──────────────────┘
                                            │ HTTPS (Authorization: Bearer JWT in memory)
                                            ▼
┌──────────────────────────────┐  ┌────────────────────────────────────────────┐
│  Local Folder Agent / Worker │─▶│   Echo Hive Backend API (Express / Port 8080)
│  (SHA-256 hash sync loop)    │  │   - Auth (scrypt + HS256 JWT + AES-256-GCM)│
└──────────────────────────────┘  │   - Ingestion Safety (Secret scan, PII, ZIP)
                                  │   - ACL Pre-Filter (BEFORE retrieval & LLM)│
                                  │   - Memory Evolution, Conflicts, Echo Layer│
                                  │   - Audit Logger                           │
                                  └───────┬───────────────────────┬────────────┘
                                          │ Internal Network Only │ HTTPS (server-side key only)
                        ┌─────────────────┴──────────┐            ▼
                        ▼                            ▼    ┌────────────────────────────┐
         ┌──────────────────────────┐  ┌─────────────────┐│ Adaption Chat Completions  │
         │ Cognee Service (:8000)   │  │ Postgres +      ││ (via single llm_client.ts) │
         │ cognee/cognee:1.6.11     │  │ pgvector        ││ No dataset/file_search APIs│
         │ ENABLE_BACKEND_ACCESS_   │  │ (schema.sql)    │└────────────────────────────┘
         │   CONTROL=true           │  │ Derived tables  │
         │ Persistent /cognee-storage  │ + jobs + audit  │
         └──────────────────────────┘  └─────────────────┘
```

## 2. Core Data Flows

### Ingestion & Memory Evolution Flow
1. User uploads a file, pastes a meeting transcript, or triggers a connector sync (`GitHub`, `Local Folder`, `Google Drive`, `OneDrive`, `Google Calendar`, `Email .eml/.mbox`).
2. **RBAC Write Gate** verifies the caller is allowed to write the requested `aclLevel` into the target `projectId`.
3. **Safety Pipeline** runs before persistence:
   - ZIP archives are checked for path traversal (`..`, absolute paths), nested archives (`.zip`, `.tar`, `.gz`), entry count (≤50), compression ratio (≤100x), and uncompressed total size (≤25MB).
   - Secret scanner rejects `.env`, private key headers, `AKIA`, `ghp_`, `sk-`, `xox*`, and inline password assignments.
   - PII redactor masks SSNs, payment card numbers, and phone numbers.
   - SHA-256 content hash skips already-indexed identical documents.
4. Document is indexed into the project's standard or `-restricted` dataset via `CogneeClient.ingestDocument(user, doc)`.
5. `LlmClient.extractMemoryUnits()` proposes structured JSON memory units; validated code checks schemas and calls `LlmClient.proposeEvolution()` against similar active units.
6. **Validated Application Layer** applies the proposal:
   - `supersedes` sets `valid_to` and `superseded_by` on the prior unit (history is never deleted).
   - `contradicts` creates a `conflicts` row inheriting the **strictest ACL** of both sources.
7. Newly ingested documents automatically trigger `discoverEchoesForTrigger()` to detect recurring bugs or re-debated decisions across older periods and other projects.

### Retrieval & Cited Chat Flow
1. Backend verifies JWT and loads the caller's role + project memberships.
2. Follow-up questions are rewritten using recent session history.
3. **ACL Enforcement Before Retrieval**: `CogneeClient.search()` calls Cognee `/api/v1/search` AS the authenticated user (or applies the identical dataset/ACL filter in fallback mode), filtering out every unauthorized document **before** any text reaches the LLM.
4. Graph expansion pulls ACL-filtered linked documents, increments retrieval analytics counters, and passes only permitted spans to `LlmClient.synthesizeCitedAnswer()`.
5. A claim-to-span verification pass checks every citation. If no verified evidence supports the query, the assistant replies `"Not enough evidence"`.
6. Every query logs `(userId, role, query, returnedSourceIds, deniedCount)` to `audit_logs`.

## 3. Technology Choices and Justification

| Component | Technology Choice | Justification |
| --- | --- | --- |
| **Memory & Graph Engine** | **Cognee (`cognee/cognee:1.6.11`)** behind `CogneeClient` | Provides turnkey ingestion, chunking, knowledge-graph extraction with custom RDF/OWL ontologies (`ontology/echo_hive.ttl`), and built-in dataset-level permissions (`ENABLE_BACKEND_ACCESS_CONTROL=true`). Running it as an unmodified pinned Docker service behind a single adapter keeps custom Echo/conflict logic cleanly decoupled and swappable. |
| **Relational & Vector Store** | **PostgreSQL 16 + `pgvector`** (`db/schema.sql`) | ACID guarantees for immutable history (`valid_from`/`valid_to`), strict SQL row-level ACL filtering (`project_id`, `acl_roles`, `acl_level`), GIN indexing on role arrays, a lightweight `jobs` table (avoiding heavy workflow engines), and optional pgvector embeddings for fallback retrieval. |
| **Backend API & Worker** | **Express (Node/TypeScript) live preview + FastAPI/Docker parity** | Lean single-monorepo runtime serving authenticated REST APIs, multipart upload guards, AES-256-GCM token encryption, and the SHA-256 folder watcher worker (`scripts/folder_agent.ts`) without external queue infrastructure. |
| **Web Frontend** | **React 19 + Tailwind CSS v4 (Vite / Vercel-ready)** | Fast client-side navigation across all 10 Echo Hive views without leaking session JWTs to `localStorage`/`sessionStorage`, zero-bloat SVG visualizations for Knowledge Graph and Analytics, and strict accessible markup. |
| **LLM Provider** | **Adaption (`https://api.prod.adaptionlabs.ai/api/v1`)** via single `llm_client.ts` | OpenAI-compatible Chat Completions interface allowing role-specific model routing (`LLM_MODEL_EXTRACT`, `LLM_MODEL_JUDGE`, `LLM_MODEL_ANSWER`) via `.env` with low reasoning effort on extraction, content-hash response caching, and zero vendor lock-in. |
| **Embedding Provider** | **Cognee local `fastembed` (`all-MiniLM-L6-v2`) / configurable `EMBEDDING_*`** | Adaption does not offer an embeddings endpoint; local embeddings eliminate extra API latency and per-token embedding costs while keeping private organizational documents off additional third-party embedding APIs. |
| **Hosting & Deployment** | **Vercel (UI) + Render Private Services (`deploy/render.yaml`)** | Vercel serves static UI assets globally and proxies `/api/*` without ever holding backend secrets. Cognee uses embedded SQLite, LanceDB, and Kuzu/Ladybug databases under `/cognee-storage`, which **do not tolerate scale-to-zero ephemeral containers**. Therefore, Cognee is configured as an **always-on private service (`pserv`)** with a persistent 20GB disk reachable strictly over the internal network from the API container. |

## 4. Reliability, Scalability & Cost Decisions
- **Reliability**: Exponential backoff retries + strict request timeouts in `llm_client.ts`; deterministic fallback behind `CogneeClient` so searches degrade gracefully rather than exposing unauthorized data; idempotent provisioning script (`scripts/provision_cognee.ts`).
- **Scalability**: SHA-256 content-hash deduplication skips unchanged files during connector syncs; PostgreSQL GIN indexes on `acl_roles` keep ACL-filtered queries sub-10ms; background ingestion jobs decouple heavy parsing from interactive chat latency.
- **Cost Control**: Content-hash caching in `llm_client.ts` avoids redundant LLM calls; extraction uses `reasoning_effort: "low"` and a lightweight extract model (`LLM_MODEL_EXTRACT`), reserving higher-capacity models only for synthesis (`LLM_MODEL_ANSWER`); local embeddings avoid recurring embedding API bills.
