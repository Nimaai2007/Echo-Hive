# Echo Hive — AI Organizational Memory System

Echo Hive is a full-stack organizational memory prototype built for the TRIVORA 2026 "Project Echo" problem statement. It preserves institutional decisions, detects contradictions across sources, surfaces forgotten fixes across projects ("Echoes"), and enforces strict dataset-level and row-level access control **before** data ever reaches an LLM.

## Quick Start

### 1. Local Development (Single Runtime)
```bash
cp .env.example .env
npm install
npm run dev
```
Open `http://localhost:3000`.

### 2. Full Multi-Service Docker Compose Stack (UI + API + Worker + Postgres + Cognee)
```bash
cp .env.example .env
# Populate COGNEE_ADMIN_PASSWORD, POSTGRES_PASSWORD, and optionally LLM_API_KEY + LLM_MODEL_*
docker compose up --build -d
npx tsx scripts/provision_cognee.ts
```

### 3. Verification, ACL Matrix & Evaluation Scripts
```bash
# Unit & security tests
npm test

# Build-time verification gate (checks a–e)
npx tsx scripts/verify_cognee_gate.ts

# Automated User x Dataset x Feature ACL Matrix (Chat, History, Sources, Admin)
npx tsx scripts/test_acl_matrix.ts

# Evaluation harness (24 gold Q&A + conflicts + echoes -> writes EVAL_REPORT.md)
npx tsx scripts/run_eval.ts
```

## Demo Walkthrough (Meridian Labs Seeded Corpus)
All seeded demo accounts use password `EchoHive2026!` (or one-click sign-in on the Login screen). The UI consists of five focused pages: **Login**, **Chat**, **Sources & Upload**, **Project History**, and **Admin**.

| User | Email | Role | Assigned Projects |
| --- | --- | --- | --- |
| Alex Rivera | `alex.admin@meridian-labs.io` | Admin | Atlas, Beacon, Chimera (+ restricted) |
| Elena Rostova | `elena.manager@meridian-labs.io` | Manager | Atlas, Beacon, Chimera (+ restricted) |
| Marcus Chen | `marcus.member@meridian-labs.io` | Member | Atlas, Beacon (no restricted Chimera) |
| Priya Nair | `priya.viewer@meridian-labs.io` | Viewer | Atlas + Org Public only |

1. **ACL Isolation (Viewer vs Manager)**: Sign in as **Priya (Viewer)** and ask `"What is the Project Chimera NordicLedger acquisition budget and SOC2 penetration audit?"` in **Chat** -> returns `"Not enough evidence"` with 0 citations, and Project Chimera is invisible on **Project History** (nodes, branches, drawer, head card). Switch to **Elena (Manager)** and ask the exact same question -> returns cited answer referencing `doc-sec-01` (`$14.5M` NordicLedger acquisition + `CHM-CRIT-02`).
2. **Decision Evolution & Reversal on Project History**: Open **Project History** on **Project Atlas** to see `ADR-007` dimmed and superseded by `ADR-019` on the Initial → HEAD lane. Then go to **Sources & Upload -> Paste Text / Meeting Transcript** and ingest a new reversal document to watch `ADR-019` become dimmed and superseded on the History lane without deleting history.
3. **Conflict Branch Fork, Merge & Locked Masking**: On **Project Atlas -> Project History**, inspect the red `Atlas Billing Cache TTL` conflict branch (5 min vs 60 min), open its node drawer, and resolve it as Manager/Admin to watch it merge back green into the main lane. Conflicts involving restricted sources appear strictly as locked nodes (`"A conflict exists, request access"`) for unauthorized users.
4. **Echo Branches & Live Probe**: Switch **Project History** to **Project Beacon** to see the dashed Echo branch from Issue #412 pointing to Project Atlas's Jan 2026 Redis fix (`maxConnections=64`, `idleTimeoutMs=15000`, 48-permit semaphore) with `"why this matters"`, source link, and thumbs up/down feedback. Test **"Paste Your Current Problem"** to create a live Echo branch on the graph, or toggle **List View**.
5. **Unsupported Question Guard**: Ask `"What is the office espresso machine warranty number?"` in **Chat** -> returns `"Not enough evidence"`.

## Third-Party Libraries, APIs & Services Disclosure
- **Cognee (`cognee/cognee:1.6.11`)**: Official pinned Docker image run as a separate, unmodified service on an internal backend network (`port 8000`). Accessed strictly via `src/server/cognee_client.ts` (`/api/v1/add`, `/api/v1/cognify`, `/api/v1/search`, `/api/v1/datasets`, `/api/v1/permissions/datasets/{principal_id}`, `/api/v1/auth/*`) with `ENABLE_BACKEND_ACCESS_CONTROL=true` and custom ontology `ontology/echo_hive.ttl`. Automatically falls back to a local hybrid BM25/TF-IDF pipeline behind the same adapter interface when Docker is unavailable.
- **Adaption Labs API (`https://api.prod.adaptionlabs.ai/api/v1`)**: Third-party OpenAI-compatible Chat Completions provider accessed exclusively from the backend via `src/server/llm_client.ts`. All model IDs and API keys are supplied strictly via environment variables (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL_EXTRACT`, `LLM_MODEL_JUDGE`, `LLM_MODEL_ANSWER`). Adaption's `dataset`, `AutoScientist`, and `file_search` features are not used.
- **Hugging Face Inference API — Speech-to-Text (`Trelis/whisper-small-llm-lingo`)**: Optional third-party ASR model (`https://huggingface.co/Trelis/whisper-small-llm-lingo`) accessed exclusively from the backend via `src/server/stt_client.ts` (`POST /api/ingest/audio`) using `STT_PROVIDER=huggingface`, `STT_BASE_URL=https://router.huggingface.co/hf-inference/models`, `STT_MODEL=Trelis/whisper-small-llm-lingo`, and `STT_API_KEY` in `.env`. Disabled automatically when `STT_API_KEY` is unset.
- **PostgreSQL + pgvector (`pgvector/pgvector:pg16`)**: Relational store for structured memory units, conflicts, echoes, graph entities/relations, jobs queue, and audit logs (`db/schema.sql`).
- **Node / Web Libraries**: `express` (API routing), `react` + `react-dom` + `vite` + `tailwindcss` (UI), `lucide-react` (UI affordance icons), `multer` (multipart upload buffer with 10MB limit), `adm-zip` (ZIP unpacking with zip-bomb/traversal/nested-archive guards and DOCX/PPTX/XLSX XML extraction), `dotenv` (env loading), `tsx` + `typescript` (runtime & type checking).

## Documentation Index
- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — System architecture, data flows, reliability, scalability, cost, and technology justifications.
- [`AI_IMPLEMENTATION.md`](./AI_IMPLEMENTATION.md) — Adaption LLM client design, structured JSON validation, verification pass, and responsible AI safeguards.
- [`ASSUMPTIONS.md`](./ASSUMPTIONS.md) — Verification gate outcomes, runtime adaptations, and configuration assumptions.
- [`EVAL_REPORT.md`](./EVAL_REPORT.md) — Measured Recall@k, citation faithfulness, conflict precision/recall, and Echo hit rate.
