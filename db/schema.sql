-- Echo Hive PostgreSQL + pgvector Schema
-- Every derived table carries project_id + acl_roles + acl_level so ACL filtering
-- is enforced inside SQL queries BEFORE data ever reaches the LLM.

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  description TEXT NOT NULL,
  dataset_id TEXT NOT NULL UNIQUE,
  restricted_dataset_id TEXT NOT NULL UNIQUE,
  owner_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'manager', 'member', 'viewer')),
  project_ids TEXT[] NOT NULL DEFAULT '{}',
  cognee_user_id TEXT NOT NULL UNIQUE,
  cognee_principal_id UUID NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  encrypted_cognee_token TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS source_documents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  source TEXT NOT NULL,
  uri TEXT NOT NULL,
  version_hash TEXT NOT NULL,
  author TEXT NOT NULL,
  timestamp TIMESTAMPTZ NOT NULL,
  content TEXT NOT NULL,
  embedding vector(384),
  embedding_model TEXT,
  project_id TEXT NOT NULL,
  dataset_id TEXT NOT NULL,
  acl_roles TEXT[] NOT NULL,
  acl_level TEXT NOT NULL CHECK (acl_level IN ('public', 'member', 'restricted')),
  mime_type TEXT NOT NULL,
  redacted_pii_count INTEGER NOT NULL DEFAULT 0,
  retrieval_count INTEGER NOT NULL DEFAULT 0,
  ingested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, version_hash)
);

CREATE INDEX IF NOT EXISTS idx_docs_project_acl ON source_documents (project_id, acl_level);
CREATE INDEX IF NOT EXISTS idx_docs_acl_roles ON source_documents USING GIN (acl_roles);
CREATE INDEX IF NOT EXISTS idx_docs_fts
  ON source_documents
  USING GIN (to_tsvector('english', COALESCE(title, '') || ' ' || COALESCE(content, '')));

CREATE TABLE IF NOT EXISTS memory_units (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('decision','problem','solution','deadline','event','project_update')),
  topic TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  rationale TEXT,
  alternatives TEXT[],
  owner TEXT,
  due_date DATE,
  source_doc_id TEXT NOT NULL REFERENCES source_documents(id),
  source_title TEXT,
  source_uri TEXT,
  source_span TEXT NOT NULL,
  confidence REAL NOT NULL,
  valid_from TIMESTAMPTZ NOT NULL,
  valid_to TIMESTAMPTZ,
  superseded_by TEXT REFERENCES memory_units(id),
  extends_id TEXT REFERENCES memory_units(id),
  project_id TEXT NOT NULL,
  dataset_id TEXT NOT NULL,
  acl_roles TEXT[] NOT NULL,
  acl_level TEXT NOT NULL CHECK (acl_level IN ('public', 'member', 'restricted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS conflicts (
  id TEXT PRIMARY KEY,
  topic TEXT NOT NULL,
  summary TEXT NOT NULL,
  unit_a_id TEXT NOT NULL REFERENCES memory_units(id),
  unit_b_id TEXT NOT NULL REFERENCES memory_units(id),
  source_doc_a_id TEXT NOT NULL REFERENCES source_documents(id),
  source_doc_b_id TEXT NOT NULL REFERENCES source_documents(id),
  reason TEXT NOT NULL,
  evidence_a TEXT NOT NULL,
  evidence_b TEXT NOT NULL,
  project_id TEXT NOT NULL,
  acl_roles TEXT[] NOT NULL,
  acl_level TEXT NOT NULL CHECK (acl_level IN ('public', 'member', 'restricted')),
  status TEXT NOT NULL CHECK (status IN ('open', 'resolved')),
  resolution_note TEXT,
  resolved_by TEXT,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS echoes (
  id TEXT PRIMARY KEY,
  trigger_type TEXT NOT NULL,
  trigger_title TEXT NOT NULL,
  trigger_project_id TEXT NOT NULL,
  matched_unit_id TEXT NOT NULL,
  matched_doc_id TEXT NOT NULL REFERENCES source_documents(id),
  matched_doc_title TEXT,
  matched_doc_uri TEXT,
  matched_project_id TEXT NOT NULL,
  matched_period TEXT,
  relevance_score REAL NOT NULL,
  why_this_matters TEXT NOT NULL,
  source_span TEXT NOT NULL,
  category TEXT NOT NULL,
  project_id TEXT NOT NULL,
  acl_roles TEXT[] NOT NULL,
  acl_level TEXT NOT NULL CHECK (acl_level IN ('public', 'member', 'restricted')),
  thumbs_up INTEGER NOT NULL DEFAULT 0,
  thumbs_down INTEGER NOT NULL DEFAULT 0,
  user_feedback JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS entities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  email TEXT,
  project_id TEXT NOT NULL,
  acl_roles TEXT[] NOT NULL,
  acl_level TEXT NOT NULL CHECK (acl_level IN ('public', 'member', 'restricted')),
  source_doc_ids TEXT[] NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS relations (
  id TEXT PRIMARY KEY,
  source_entity_id TEXT NOT NULL REFERENCES entities(id),
  target_entity_id TEXT NOT NULL REFERENCES entities(id),
  relation TEXT NOT NULL,
  project_id TEXT NOT NULL,
  acl_roles TEXT[] NOT NULL,
  acl_level TEXT NOT NULL CHECK (acl_level IN ('public', 'member', 'restricted')),
  source_doc_id TEXT NOT NULL REFERENCES source_documents(id)
);

CREATE TABLE IF NOT EXISTS connectors (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'fixture', 'disabled')),
  description TEXT NOT NULL,
  last_sync_at TIMESTAMPTZ,
  synced_count INTEGER NOT NULL DEFAULT 0,
  skipped_unchanged_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS chat_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  messages JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_sessions_user ON chat_sessions (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS jobs (
  id BIGSERIAL PRIMARY KEY,
  job_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  user_email TEXT NOT NULL,
  user_role TEXT NOT NULL,
  action TEXT NOT NULL,
  query_or_target TEXT NOT NULL,
  returned_source_ids TEXT[] NOT NULL DEFAULT '{}',
  denied_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
