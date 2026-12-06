# Echo Hive

**AI Organizational Memory System** with dataset-level access control (RBAC/ACL), decision timeline evolution, contradiction detection, interactive knowledge graphs, and forgotten knowledge discovery ("Echoes").

---

## Overview

Echo Hive turns scattered engineering documents, postmortems, Architecture Decision Records (ADRs), meeting transcripts, audio recordings, and workspace repositories into a **citation-grounded, access-controlled organizational memory**.

Every piece of knowledge is tracked across time so teams can see:
- **What was decided, why, and what superseded it** (Decision Evolution & Git-style Project History)
- **Where active contradictions exist** (Conflict Branches with Manager/Admin resolution workflows)
- **Where today's issue echoes a past problem or precedent** (Cross-project Echo Discovery & Live Echo Probe)
- **Who is allowed to see what** (Zero-leak RBAC & project/dataset ACL enforced **before** retrieval scoring or LLM synthesis)

---

## Key Capabilities

### 1. Grounded Organizational Chat
- **Three chat modes**:
  - `Auto` — Routes greetings and conceptual engineering questions to General LLM while routing project/org facts to grounded Org Memory.
  - `Org Memory` — Strictly retrieves from authorized organizational sources with verified citations (`docId`, span, score).
  - `General LLM` — Scoped conversational assistant for engineering, database, GitHub, and workflow concepts without database access.
- Persistent multi-session chat history with query rewriting and evidence verification (`verified`, `partial`, `not_enough_evidence`, `general_llm`).

### 2. Multi-Source Ingestion & Connectors
- **6 Connector Adapters** (`github`, `local_folder`, `google_drive`, `onedrive`, `google_calendar`, `email_mbox`) supporting live API credentials or deterministic fixture mode.
- **File Uploads** (`.pdf`, `.docx`, `.pptx`, `.xlsx`, `.txt`, `.md`, `.csv`, `.eml`, `.mbox`, `.json`, `.log`, `.zip` up to 10 MB).
- **Confined Local Folder Ingestion** (`/api/ingest/folder`): Recursively scans workspace directories (documents + code/config files such as `.ts`, `.tsx`, `.js`, `.py`, `.sql`, `.yaml`, `.ttl`, `.sh`) with path-traversal and symlink-escape confinement.
- **Audio Transcription & Ingestion** (`/api/ingest/audio`): Transcribes `.mp3`, `.wav`, `.flac`, `.ogg`, `.m4a`, and `.webm` files (up to 25 MB) via Hugging Face Inference API or OpenAI-compatible Speech-to-Text endpoints.
- **Folder Watcher Worker** (`scripts/folder_agent.ts`): Background polling agent that hashes files with SHA-256 and uploads changes automatically.

### 3. Decision Evolution & Diff Comparison
- Automatically classifies extracted memory units (`decision`, `problem`, `solution`, `deadline`, `event`, `project_update`) as `new`, `extends`, `supersedes`, or `contradicts`.
- Side-by-side comparison and word-level diff view for superseded and conflicting decisions.

### 4. Echo — Forgotten Knowledge Discovery
- Surfaces `recurring_bug`, `redebated_decision`, `superseded_decision`, and `historical_precedent` highlights across projects.
- **Live Echo Probe**: Paste a current problem description in Project History to immediately scan authorized organizational memory for historical precedents.
- Upvote/downvote feedback loop on Echo cards.

### 5. Project History Git-Graph & Conflict Resolution
- Interactive **3-lane git-style timeline** (`Main Trunk`, `Conflict Branch`, `Echo Branch`) plus a `HEAD` project summary with recent commits, open issues, deadlines, and risk warnings.
- **Locked Conflict Masking**: If a conflict involves a `restricted` source that the current user cannot access, the node appears as a masked/locked conflict placeholder without leaking restricted content.
- Managers and Admins can resolve conflicts with a winning memory unit and resolution note.

### 6. Interactive Knowledge Graph
- Visualizes entities (`person`, `project`, `decision`, `problem`, `solution`, `deadline`, `event`, `meeting`, `file`, `concept`) and typed relations defined in `ontology/echo_hive.ttl`.
- Integrates with **Cognee** (`cognee/cognee:1.6.11`) when available, with an automatic ACL-filtered local graph fallback.

### 7. Security, Guardrails & Governance
- **Pre-LLM RBAC & ACL Enforcement**: Roles (`admin`, `manager`, `member`, `viewer`) and dataset ACL levels (`public`, `member`, `restricted`) are filtered at the SQL predicate level (`SQL_ACL_PREDICATE` in `src/server/db.ts`) and engine layer before scoring or LLM invocation.
- **Secret Scanning**: Rejects sensitive filenames (`.env`, `*.pem`, `*.key`, `*.p12`, `id_rsa`, `credentials.json`) and inline secret patterns (Private Keys, AWS keys, GitHub PATs, `sk-*` keys, Slack tokens, inline passwords).
- **PII Redaction**: Automatically redacts SSNs, credit card numbers, and phone numbers prior to storage.
- **ZIP Security Guards**: Enforces entry count caps, uncompressed size limits, compression-ratio checks (zip-bomb protection), path-traversal checks, and nested-archive rejection.
- **Crypto & Auth**: `scrypt` password hashing, stateless HMAC-SHA256 JWTs, and AES-256-GCM encryption for stored service tokens.
- **Admin Console**: Live database/LLM/STT/Cognee telemetry, user role/project assignment, and audit log viewer.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, GSAP (`@gsap/react`), Motion, Lucide React |
| **Backend** | Node.js, Express 4, `tsx`, Multer, `adm-zip` |
| **LLM & Embeddings** | Google Gemini (`@google/genai`, 384-dim embeddings), OpenAI-compatible / Adaption fallback, deterministic keyless fallback |
| **Memory & Graph** | Cognee (`cognee/cognee:1.6.11`) + OWL ontology (`ontology/echo_hive.ttl`), local hybrid fallback |
| **Database** | PostgreSQL 16 + `pgvector` (384-dim vectors + English FTS GIN index) with automatic in-memory fallback |
| **Speech-to-Text** | Hugging Face Inference API (`Trelis/whisper-small-llm-lingo`) or OpenAI-compatible STT |
| **Infrastructure** | Docker & Docker Compose (`postgres`, `cognee`, `api`, `worker`, `ui`) |

---

## Project Structure

```text
Echo-Hive/
├── db/
│   └── schema.sql                 # PostgreSQL + pgvector schema with ACL columns & FTS indexes
├── ontology/
│   └── echo_hive.ttl              # OWL ontology for Cognee entity/relation extraction
├── scripts/
│   └── folder_agent.ts            # Background directory watcher & ingestion agent
├── src/
│   ├── components/                # React views (Chat, Sources, Decisions, Echo, Graph, History, Admin, Login)
│   ├── lib/                       # Frontend API client & formatting helpers
│   ├── motion/                    # GSAP & reduced-motion utilities/components
│   ├── server/
│   │   ├── cognee_client.ts       # Cognee REST adapter & local hybrid search fallback
│   │   ├── connectors.ts          # File parsers (PDF/Office/Email/ZIP) & 6 source connectors
│   │   ├── db.ts                  # PostgreSQL + pgvector store & SQL_ACL_PREDICATE
│   │   ├── decision_view.ts       # Decision snapshot & diff builder
│   │   ├── engine.ts              # Core ingestion, evolution, RAG, echo & RBAC engine
│   │   ├── engine.test.ts         # Node test suite (security, RBAC, evolution, echo, graph)
│   │   ├── folder_ingest.ts       # Confined recursive workspace folder scanner
│   │   ├── history_builder.ts     # 3-lane git-graph & HEAD builder
│   │   ├── llm_client.ts          # Gemini / OpenAI-compatible / deterministic LLM & embedding client
│   │   ├── security.ts            # Password hashing, AES-256-GCM, JWT, RBAC, secret/PII/ZIP guards
│   │   ├── seed_data.ts           # Demo projects, users, documents, memory units, conflicts & echoes
│   │   └── stt_client.ts          # Speech-to-Text adapter (Hugging Face / OpenAI-compatible)
│   ├── shared/                    # Shared TypeScript types, graph layout & diff utilities
│   ├── App.tsx                    # Main workspace shell & navigation
│   └── main.tsx                   # React entrypoint
├── server.ts                      # Express API server, optional /api proxy, and Vite middleware
├── docker-compose.yml             # Full-stack Compose (postgres, cognee, api, worker, ui)
├── Dockerfile.api                 # Node 22 Alpine container image for API/UI/Worker
├── .env.example                   # Environment variable template
├── package.json
└── vite.config.ts
```

---

## Quick Start (Local Development)

### Prerequisites
- **Node.js 22+** and **npm**
- *(Optional)* **PostgreSQL 16 with `pgvector`** — if `DATABASE_URL` is omitted, Echo Hive automatically runs with a seeded in-memory store.
- *(Optional)* **Gemini API Key** (`GEMINI_API_KEY`) — if omitted, Echo Hive falls back to an OpenAI-compatible endpoint (`LLM_API_KEY`) or a deterministic keyless mode so you can explore the full UI immediately.

### Setup & Run

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Configure environment variables**
   ```bash
   cp .env.example .env
   ```
   Populate `.env` with any keys you want to enable (such as `GEMINI_API_KEY`, `DATABASE_URL`, `JWT_SECRET`, `TOKEN_ENCRYPTION_KEY`, `STT_API_KEY`).

3. **Start the development server**
   ```bash
   npm run dev
   ```
   The Express + Vite dev server starts at **`http://localhost:3000`**.

4. **Run typecheck & tests**
   ```bash
   npm run lint
   npm test
   ```

5. **Production build & start**
   ```bash
   npm run build
   npm start
   ```

---

## Full-Stack Deployment (Docker Compose)

The included [`docker-compose.yml`](docker-compose.yml) provisions five services:
- **`postgres`** (`pgvector/pgvector:pg16`) initialized with `db/schema.sql`
- **`cognee`** (`cognee/cognee:1.6.11`) configured with `ontology/echo_hive.ttl` (internal network only)
- **`api`** (port `${API_PORT:-8081}` -> `8080`)
- **`worker`** (`scripts/folder_agent.ts` watching `./watched_docs`)
- **`ui`** (port `${PORT:-3000}` -> `3000`, proxying `/api/*` to `api`)

Before starting Docker Compose, ensure `.env` defines `COGNEE_ADMIN_PASSWORD` and `POSTGRES_PASSWORD`:

```bash
cp .env.example .env
# Set COGNEE_ADMIN_PASSWORD, POSTGRES_PASSWORD, JWT_SECRET, TOKEN_ENCRYPTION_KEY, and GEMINI_API_KEY
docker compose up --build
```

Then open **`http://localhost:3000`**.

---

## Demo Accounts (Seeded RBAC Personas)

On startup, Echo Hive seeds three projects (**Project Atlas**, **Project Beacon**, **Project Chimera**) and four role-based demo accounts (all using password `EchoHive2026!`):

| User | Email | Role | Project Access | Visibility Behavior |
| :--- | :--- | :--- | :--- | :--- |
| **Alex Rivera** | `alex.admin@echohive.io` | `admin` | Atlas, Beacon, Chimera | Full org governance, all restricted docs, audit logs & user access management |
| **Elena Rostova** | `elena.manager@echohive.io` | `manager` | Atlas, Beacon, Chimera | Read/write across assigned projects including `restricted` M&A/security docs; can resolve conflicts |
| **Marcus Chen** | `marcus.member@echohive.io` | `member` | Atlas, Beacon | Read/write `public` & `member` docs in assigned projects; restricted items masked |
| **Priya Nair** | `priya.viewer@echohive.io` | `viewer` | Atlas | Read-only `public` & Atlas docs; zero restricted leakage |

---

## Available Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Starts Express + Vite HMR server on port `3000` |
| `npm run build` | Builds the frontend bundle into `dist/` |
| `npm start` | Runs `server.ts` (`NODE_ENV=production` serves `dist/`) |
| `npm run lint` | Runs TypeScript type checking (`tsc --noEmit`) |
| `npm test` | Runs unit & integration tests (`tsx --test src/server/engine.test.ts`) |
| `npx tsx scripts/folder_agent.ts` | Runs the standalone folder-watcher ingestion agent (`--once` for single scan) |

---

## Environment Variables

See [`.env.example`](.env.example) for the complete list. Key variables include:

- **Server & Proxy**: `PORT` (default `3000`), `API_PORT` (`8081`), `API_UPSTREAM_URL`, `NODE_ENV`
- **Database**: `DATABASE_URL`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`
- **Security**: `JWT_SECRET` (min 16 chars in production), `TOKEN_ENCRYPTION_KEY` (min 16 chars in production)
- **Google Gemini**: `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_MODEL_EXTRACT`, `GEMINI_MODEL_JUDGE`, `GEMINI_MODEL_ANSWER`, `GEMINI_EMBEDDING_MODEL`
- **OpenAI-Compatible Fallback**: `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL_EXTRACT`, `LLM_MODEL_JUDGE`, `LLM_MODEL_ANSWER`, `LLM_TIMEOUT_MS`, `LLM_MAX_RETRIES`
- **Cognee**: `COGNEE_BASE_URL`, `COGNEE_ADMIN_EMAIL`, `COGNEE_ADMIN_PASSWORD`, `COGNEE_AUTO_SEED`, `ENABLE_BACKEND_ACCESS_CONTROL`, `EMBEDDING_PROVIDER`, `EMBEDDING_MODEL`, `EMBEDDING_DIMENSIONS`
- **Speech-to-Text**: `STT_PROVIDER` (`huggingface` or OpenAI-compatible), `STT_BASE_URL`, `STT_API_KEY`, `STT_MODEL`, `STT_TIMEOUT_MS`
- **Connectors & Folder Ingestion**: `GITHUB_TOKEN`, `GITHUB_REPOS`, `LOCAL_WATCH_DIR`, `INGEST_FOLDER_ROOT`, and optional Google Drive / Calendar / OneDrive OAuth credentials

---

## API Endpoints Overview

- **Public**: `GET /api/health`, `GET /api/auth/demo-accounts`, `POST /api/auth/login`
- **Auth & Sessions**: `GET /api/auth/me`, `GET /api/chat/sessions`, `DELETE /api/chat/sessions/:id`, `POST /api/chat/query`
- **Sources & Ingestion**: `GET /api/sources`, `POST /api/projects`, `DELETE /api/projects/:id`, `POST /api/connectors/:id/sync`, `POST /api/ingest/text`, `POST /api/ingest/upload`, `POST /api/ingest/folder`, `POST /api/ingest/audio`
- **Timeline, Echoes & Graph**: `GET /api/projects/:id/history`, `GET /api/projects/:id/decisions`, `POST /api/conflicts/:id/resolve`, `GET /api/echoes`, `POST /api/echoes/:id/feedback`, `POST /api/echoes/probe`, `GET /api/graph`
- **Admin**: `GET /api/admin/overview`, `PATCH /api/admin/users/:id`
