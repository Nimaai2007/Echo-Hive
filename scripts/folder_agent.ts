/**
 * Local / Server Folder Watcher Agent
 * Watches a configured directory, computes SHA-256 hashes, skips unchanged files,
 * and pushes changed documents to Echo Hive's /api/ingest/upload endpoint.
 *
 * Run: npx tsx scripts/folder_agent.ts
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { ALLOWED_EXTENSIONS, sha256 } from '../src/server/security';

const WATCH_DIR = path.resolve(process.env.LOCAL_WATCH_DIR || './watched_docs');
const API_BASE = (process.env.API_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const AGENT_EMAIL = process.env.AGENT_EMAIL || 'marcus.member@meridian-labs.io';
const AGENT_PASSWORD = process.env.AGENT_PASSWORD || 'EchoHive2026!';
const POLL_MS = Number(process.env.AGENT_POLL_MS || 15_000);

const seenHashes = new Map<string, string>();

async function login(): Promise<string> {
  const res = await fetch(`${API_BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: AGENT_EMAIL, password: AGENT_PASSWORD }),
  });
  if (!res.ok) throw new Error(`Folder agent login failed: HTTP ${res.status}`);
  const data = (await res.json()) as { token: string };
  return data.token;
}

async function scanOnce(token: string) {
  if (!fs.existsSync(WATCH_DIR)) {
    fs.mkdirSync(WATCH_DIR, { recursive: true });
    return;
  }

  const files = fs.readdirSync(WATCH_DIR);
  for (const name of files) {
    const full = path.join(WATCH_DIR, name);
    const stat = fs.statSync(full);
    if (!stat.isFile()) continue;

    const ext = path.extname(name).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) continue;

    const buf = fs.readFileSync(full);
    const hash = sha256(buf);
    if (seenHashes.get(full) === hash) continue;

    const form = new FormData();
    form.append('file', new Blob([buf]), name);
    form.append('projectId', process.env.AGENT_PROJECT_ID || 'project-atlas');
    form.append('aclLevel', process.env.AGENT_ACL_LEVEL || 'member');

    const res = await fetch(`${API_BASE}/api/ingest/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });

    if (res.ok) {
      seenHashes.set(full, hash);
      console.log(`[folder-agent] Synced ${name} (${hash.slice(0, 8)})`);
    } else {
      console.warn(`[folder-agent] Skipped/rejected ${name}: HTTP ${res.status}`);
    }
  }
}

async function main() {
  console.log(`[folder-agent] Watching ${WATCH_DIR} -> ${API_BASE}`);
  const token = await login();
  await scanOnce(token);
  if (process.argv.includes('--once')) return;
  setInterval(() => {
    scanOnce(token).catch((err) => console.error('[folder-agent] Scan error:', err));
  }, POLL_MS);
}

main().catch((err) => {
  console.error('[folder-agent] Fatal:', err);
  process.exit(1);
});
