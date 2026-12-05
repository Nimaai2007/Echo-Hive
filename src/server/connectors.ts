import path from 'node:path';
import AdmZip from 'adm-zip';
import type { AclLevel, ConnectorId, ConnectorRecord } from '../shared/types';
import {
  ALLOWED_EXTENSIONS,
  getAllowedRolesForAclLevel,
  MAX_UPLOAD_BYTES,
  MAX_ZIP_COMPRESSION_RATIO,
  MAX_ZIP_FILES,
  MAX_ZIP_UNCOMPRESSED_BYTES,
  sha256,
  validateArchiveEntryPath,
} from './security';

export interface ParsedFilePayload {
  filename: string;
  content: string;
  mimeType: string;
}

/**
 * Extracts text from uploaded documents:
 * PDF, DOCX, PPTX, TXT, MD, CSV, XLSX, EML, MBOX, JSON, LOG, and ZIP (safely unpacked).
 */
export function parseUploadedFile(
  filename: string,
  buffer: Buffer,
  mimeType = 'application/octet-stream',
): ParsedFilePayload[] {
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error(`File "${filename}" exceeds maximum allowed size of ${MAX_UPLOAD_BYTES / (1024 * 1024)}MB.`);
  }

  const ext = path.extname(filename).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error(`Unsupported file extension "${ext}". Supported: PDF, DOCX, PPTX, TXT, CSV, XLSX, EML/MBOX, ZIP.`);
  }

  if (ext === '.zip') {
    return unpackZipSafely(filename, buffer);
  }

  if (ext === '.docx' || ext === '.pptx' || ext === '.xlsx') {
    return [{ filename, content: extractOfficeXmlText(buffer, ext), mimeType }];
  }

  if (ext === '.pdf') {
    return [{ filename, content: extractPdfText(buffer), mimeType: 'application/pdf' }];
  }

  if (ext === '.eml' || ext === '.mbox') {
    return [{ filename, content: parseEmailText(buffer.toString('utf8')), mimeType: 'message/rfc822' }];
  }

  return [{ filename, content: buffer.toString('utf8'), mimeType }];
}

function unpackZipSafely(archiveName: string, buffer: Buffer): ParsedFilePayload[] {
  const zip = new AdmZip(buffer);
  const entries = zip.getEntries();

  if (entries.length > MAX_ZIP_FILES) {
    throw new Error(`ZIP archive "${archiveName}" exceeds maximum entry limit (${MAX_ZIP_FILES} files).`);
  }

  let totalUncompressed = 0;
  const results: ParsedFilePayload[] = [];

  for (const entry of entries) {
    if (entry.isDirectory) continue;

    // Path traversal + nested archive check
    const pathCheck = validateArchiveEntryPath(entry.entryName);
    if (!pathCheck.safe) {
      throw new Error(`ZIP security guard rejected "${archiveName}": ${pathCheck.reason}`);
    }

    // Zip-bomb decompression ratio and total size check
    const uncompressedSize = entry.header.size;
    const compressedSize = Math.max(1, entry.header.compressedSize);
    if (uncompressedSize / compressedSize > MAX_ZIP_COMPRESSION_RATIO) {
      throw new Error(`ZIP bomb guard triggered on "${entry.entryName}" (compression ratio > ${MAX_ZIP_COMPRESSION_RATIO}x).`);
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new Error(
        `ZIP bomb guard triggered: uncompressed total exceeds ${MAX_ZIP_UNCOMPRESSED_BYTES / (1024 * 1024)}MB.`,
      );
    }

    const entryExt = path.extname(entry.entryName).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(entryExt) || entryExt === '.zip') {
      continue;
    }

    const data = entry.getData();
    const parsed = parseUploadedFile(path.basename(entry.entryName), data);
    results.push(...parsed);
  }

  if (results.length === 0) {
    throw new Error(`ZIP archive "${archiveName}" contained no supported documents.`);
  }
  return results;
}

function extractOfficeXmlText(buffer: Buffer, ext: string): string {
  try {
    const zip = new AdmZip(buffer);
    const xmlTexts: string[] = [];
    for (const entry of zip.getEntries()) {
      const name = entry.entryName.toLowerCase();
      const isDocx = ext === '.docx' && name === 'word/document.xml';
      const isPptx = ext === '.pptx' && name.startsWith('ppt/slides/slide') && name.endsWith('.xml');
      const isXlsx = ext === '.xlsx' && (name === 'xl/sharedstrings.xml' || name.startsWith('xl/worksheets/sheet'));
      if (isDocx || isPptx || isXlsx) {
        const xml = entry.getData().toString('utf8');
        const cleaned = xml
          .replace(/<[^>]+>/g, ' ')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/\s+/g, ' ')
          .trim();
        if (cleaned) xmlTexts.push(cleaned);
      }
    }
    return xmlTexts.join('\n') || buffer.toString('utf8').replace(/[^\x20-\x7E\n\r\t]/g, ' ');
  } catch {
    // Allow plain-text fixture files saved with .docx/.pptx/.xlsx extension
    return buffer.toString('utf8');
  }
}

function extractPdfText(buffer: Buffer): string {
  const raw = buffer.toString('latin1');
  // Extract text inside PDF Tj / TJ string operators if binary PDF, otherwise treat as UTF-8 text
  const chunks: string[] = [];
  const regex = /\(([^()]{3,400})\)\s*Tj/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    chunks.push(match[1].replace(/\\([()\\])/g, '$1'));
  }
  if (chunks.length > 0) {
    return chunks.join(' ').replace(/\s+/g, ' ').trim();
  }
  return buffer.toString('utf8').replace(/[^\x20-\x7E\n\r\t]/g, ' ').replace(/\s+/g, ' ').trim();
}

function parseEmailText(raw: string): string {
  const lines = raw.split(/\r?\n/);
  const headers: string[] = [];
  let inBody = false;
  const bodyLines: string[] = [];
  for (const line of lines) {
    if (!inBody && line.trim() === '') {
      inBody = true;
      continue;
    }
    if (!inBody) {
      if (/^(From|To|Date|Subject):/i.test(line)) headers.push(line.trim());
    } else {
      bodyLines.push(line);
    }
  }
  return [...headers, '', ...bodyLines].join('\n').trim();
}

// --- Unified Connector Fixture Sync Payloads ---
// Each connector outputs standardized ConnectorRecord objects.

export async function fetchConnectorRecords(connectorId: ConnectorId): Promise<{
  mode: 'live' | 'fixture';
  records: ConnectorRecord[];
}> {
  // Live GitHub read-only sync if GITHUB_TOKEN + GITHUB_REPOS are configured
  if (connectorId === 'github' && process.env.GITHUB_TOKEN && process.env.GITHUB_REPOS) {
    const repo = process.env.GITHUB_REPOS.split(',')[0].trim();
    try {
      const res = await fetch(`https://api.github.com/repos/${repo}/commits?per_page=5`, {
        headers: {
          Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
          Accept: 'application/vnd.github+json',
        },
      });
      if (res.ok) {
        const commits = (await res.json()) as Array<{
          sha: string;
          html_url: string;
          commit: { message: string; author: { name: string; date: string } };
        }>;
        const records: ConnectorRecord[] = commits.map((c) => ({
          source: 'github',
          uri: c.html_url,
          versionHash: sha256(c.sha + c.commit.message),
          author: c.commit.author.name,
          timestamp: c.commit.author.date,
          content: `Commit ${c.sha.slice(0, 7)}: ${c.commit.message}`,
          acl: getAllowedRolesForAclLevel('public'),
          aclLevel: 'public',
          project: 'project-atlas',
          title: `Commit ${c.sha.slice(0, 7)}: ${c.commit.message.split('\n')[0]}`,
          mimeType: 'text/plain',
        }));
        return { mode: 'live', records };
      }
    } catch {
      // Fall back to fixture records below
    }
  }

  // Deterministic fixture sync records for each connector
  const now = new Date().toISOString();
  const makeFixture = (
    title: string,
    uri: string,
    author: string,
    project: string,
    aclLevel: AclLevel,
    content: string,
    mimeType = 'text/plain',
  ): ConnectorRecord => ({
    source: connectorId,
    uri,
    versionHash: sha256(content),
    author,
    timestamp: now,
    content,
    acl: getAllowedRolesForAclLevel(aclLevel),
    aclLevel,
    project,
    title,
    mimeType,
  });

  switch (connectorId) {
    case 'github':
      return {
        mode: 'fixture',
        records: [
          makeFixture(
            'PR #418: Draft Beacon Redis pool increase and backpressure semaphore',
            'github://meridian-labs/beacon-relay/pull/418',
            'Marcus Chen <marcus.member@meridian-labs.io>',
            'project-beacon',
            'member',
            'PR #418 (Project Beacon): Applies Project Atlas PM-2026-014 Redis pool sizing (maxConnections=64, idleTimeoutMs=15000, 48-permit semaphore) to beacon-relay workers to resolve GitHub Issue #412 ETIMEDOUT stalls.',
          ),
        ],
      };
    case 'local_folder':
      return {
        mode: 'fixture',
        records: [
          makeFixture(
            'Server Log Snapshot: beacon-relay-eu-west-1 (Dec 2026)',
            'file:///watched_docs/logs/beacon-relay-2026-12-03.log',
            'Folder Agent (beacon-ops)',
            'project-beacon',
            'member',
            '2026-12-03T08:12:41Z WARN beacon-relay redis_pool_wait_ms=1920 active=10/10 queued=148\n2026-12-03T08:12:43Z ERROR beacon-relay ETIMEDOUT acquiring Redis socket during campaign burst.',
          ),
        ],
      };
    case 'google_drive':
      return {
        mode: 'fixture',
        records: [
          makeFixture(
            'Atlas v3.4 Rollback Runbook & Canary Checklist',
            'gdrive://meridian-labs/atlas/runbooks/atlas-v34-rollback.docx',
            'Elena Rostova <elena.manager@meridian-labs.io>',
            'project-atlas',
            'public',
            'Runbook: During the Dec 12 Atlas v3.4 billing cutover, route 5% canary traffic for 30 minutes and monitor billing-quota-cache miss ratio. Roll back immediately if billing leakage exceeds 0.5% or p99 exceeds 120ms.',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          ),
        ],
      };
    case 'onedrive':
      return {
        mode: 'fixture',
        records: [
          makeFixture(
            'Q4 Enterprise Customer SLA Commitments Matrix',
            'onedrive://operations/sla/q4-enterprise-sla-matrix.xlsx',
            'Elena Rostova <elena.manager@meridian-labs.io>',
            'org-public',
            'public',
            'Enterprise SLA Tier Gold: 99.95% gateway uptime, billing quota accuracy within 0.5% tolerance, webhook delivery replay window minimum 14 days, Sev-1 incident postmortem delivered within 48 hours.',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          ),
        ],
      };
    case 'google_calendar':
      return {
        mode: 'fixture',
        records: [
          makeFixture(
            'Calendar Event: Q4 Security & Billing Cache Sign-Off Sync',
            'gcal://meridian-labs/atlas/evt-cache-signoff',
            'Alex Rivera <alex.admin@meridian-labs.io>',
            'project-atlas',
            'public',
            'Meeting scheduled for 2026-12-07: Alex Rivera, Elena Rostova, Marcus Chen to resolve the Atlas billing cache TTL contradiction (300s SLA vs 3600s cost memo) ahead of the Dec 8 code freeze.',
            'text/calendar',
          ),
        ],
      };
    case 'email_mbox':
      return {
        mode: 'fixture',
        records: [
          makeFixture(
            'Email Thread: Customer Escalation on Delayed Beacon Campaign Webhooks',
            'mbox://support-escalations/2026-12/beacon-webhook-delay.eml',
            'Elena Rostova <elena.manager@meridian-labs.io>',
            'project-beacon',
            'member',
            'From: elena.manager@meridian-labs.io\nSubject: Re: Beacon webhook delivery delays\n\nCustomer Northstar Retail reported 5-minute notification delays during their flash sale. Please prioritize Issue #412 and check if Project Atlas already documented a Redis pool fix.',
            'message/rfc822',
          ),
        ],
      };
  }
}
