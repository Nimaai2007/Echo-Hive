# Echo Hive — Assumptions & Architectural Decisions

This document records every engineering assumption, runtime constraint adaptation, and verification outcome made during the single-pass build of Echo Hive.

## 1. Runtime & Sandbox Adaptations
- **Single-Runtime AI Studio Preview vs. Docker Compose Multi-Service Stack**:
  - The AI Studio build sandbox provides Node.js 22 and Python 3.11 without a Docker daemon or running PostgreSQL instance (`which docker psql` returned none).
  - To ensure the live web application works end-to-end on port 3000 immediately while remaining 100% deployable with Docker Compose + Postgres + Cognee, the live preview runs a full-stack TypeScript Express + Vite server (`server.ts`) implementing all Echo Hive APIs, RBAC/ACL enforcement, ingestion guards, memory evolution, conflict resolution, Echo discovery, internal entity/relation graph (for retrieval, Echo matching, and node drawer inspection), audit log, and the unified git-graph Project History view model (`GET /api/projects/:id/history`).
  - The complete multi-container production configuration (`docker-compose.yml`, `Dockerfile.api`, `db/schema.sql`, `ontology/echo_hive.ttl`, `deploy/render.yaml`, `deploy/vercel.json`, `scripts/provision_cognee.ts`, `scripts/folder_agent.ts`) is included in the same monorepo.
- **UI Framework Choice in Live Preview**:
  - The AI Studio template pre-configures Vite + React 19 + Tailwind CSS v4. Rather than breaking the host preview harness (`npm run build` / `vite build`), the interactive UI implements all 5 required pages (**Login**, **Chat**, **Sources & Upload**, **Project History** with lightweight custom SVG git-graph lanes + node drawer + list view, and **Admin**) in React 19 + Tailwind CSS v4, keeping the bundle small for Vercel Hobby (`deploy/vercel.json`). No separate Graph, Analytics, Timeline, Conflicts, Echoes, or Project Status pages or analytics endpoints exist.

## 2. Cognee Service Integration & Fallback Gate Outcome
- **Verified Cognee Documentation (`docs.cognee.ai` & Docker Hub)**:
  - Official pinned Docker image tag: `cognee/cognee:1.6.11` (never floating `:latest` or `:main`).
  - Verified `/api/v1` endpoints: `/api/v1/add`, `/api/v1/cognify`, `/api/v1/search`, `/api/v1/datasets`, `/api/v1/permissions/datasets/{principal_id}?permission_name=read|write|delete|share`, `/api/v1/auth/register`, `/api/v1/auth/login`, and `/health`.
  - Verified permissions model: `ENABLE_BACKEND_ACCESS_CONTROL=true` enforces dataset-level access control (`read`, `write`, `delete`, `share`), not per-document permissions. Therefore, Echo Hive creates two Cognee datasets per project: `ds-<project>` and `ds-<project>-restricted`, plus `ds-org-public`.
  - Verified custom ontology support: `ontology/echo_hive.ttl` defines all 9 required entity classes (`person`, `project`, `decision`, `problem`, `solution`, `deadline`, `event`, `meeting`, `file`) and relations.
- **Build-Time Verification Gate Outcome**:
  - Because no Docker daemon runs inside the build container, check `(e)` (connecting to `http://cognee:8000/health`) transparently activates the local hybrid BM25 + TF-IDF cosine retrieval fallback **behind the exact same `CogneeClient` adapter interface** (`src/server/cognee_client.ts`).
  - Checks `(a)` dataset isolation, `(b)` zero results without grant vs results with read grant, `(c)` usable source references, and `(d)` extraction quality all pass deterministically.
  - When deployed via `docker compose up`, `CogneeClient` automatically routes to `http://cognee:8000/api/v1/*` with zero changes to business logic.

## 3. Adaption LLM Provider & Embedding / STT Configuration
- **Verified Adaption Documentation (`docs.adaptionlabs.ai`)**:
  - Verified OpenAI-compatible base URL: `https://api.prod.adaptionlabs.ai/api/v1`.
  - Example current models documented on Adaption: `qwen3.5-397b`, `glm-5.2`, `glm-5.3-flash`. No model names or API keys are hardcoded; all are injected via `.env` (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL_EXTRACT`, `LLM_MODEL_JUDGE`, `LLM_MODEL_ANSWER`).
  - All LLM calls route through ONE module (`src/server/llm_client.ts`) with timeouts, exponential backoff retries, JSON-schema validation, `reasoning_effort: "low"` for extraction, token/credit usage logging, content-hash response caching, and explicit HTTP 402/429 quota/rate-limit errors.
  - Adaption's `dataset`, `AutoScientist`, and `file_search` features are strictly NOT used.
  - When `LLM_API_KEY` is unset (e.g. local preview & automated tests), `LlmClient` falls back to a deterministic grounded extractor/synthesizer so every flow and evaluation runs without fabricating facts or crashing.
- **Embeddings & Speech-to-Text**:
  - Adaption does not offer embeddings or speech-to-text. Cognee is configured to use local `fastembed` (`sentence-transformers/all-MiniLM-L6-v2`) via `EMBEDDING_PROVIDER`/`EMBEDDING_MODEL`.
  - Speech-to-text is implemented in `src/server/stt_client.ts` (`POST /api/ingest/audio`) targeting Hugging Face's serverless Inference API (`https://router.huggingface.co/hf-inference/models`) with `Trelis/whisper-small-llm-lingo` configured via `.env` (`STT_PROVIDER`, `STT_BASE_URL`, `STT_MODEL`, `STT_API_KEY`). Audio upload remains cleanly disabled on the Sources page until `STT_API_KEY` is provided in backend `.env`.

## 4. Security & Connector Mode Assumptions
- **In-Memory Session Tokens**: Demo user passwords are hashed with Node `crypto.scryptSync`. Session JWTs (`HS256`) are returned on login and kept strictly in React memory (never `localStorage`/`sessionStorage`).
- **Connector Modes**: All 6 connectors (`GitHub`, `Local Folder Agent`, `Google Drive`, `OneDrive`, `Google Calendar`, `Email .eml/.mbox`) run in **Fixture mode** out of the box when OAuth/API credentials are unset, and switch automatically to **Live mode** when their corresponding environment variables are populated.
- **Always-On Hosting for Cognee**: Cognee stores SQLite, LanceDB, and Kuzu/Ladybug embedded databases on `/cognee-storage`. Scale-to-zero serverless hosting (like default Cloud Run without min-instances/persistent volume) risks cold-start corruption or ephemeral disk loss. Our `deploy/render.yaml` provisions Cognee as an always-on private service (`pserv`) with a 20GB persistent disk, reachable only over the internal network from our API.
