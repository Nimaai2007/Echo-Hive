import crypto from 'node:crypto';
import path from 'node:path';
import type { AclLevel, Role, User } from '../shared/types';

const EPHEMERAL_JWT_SECRET = crypto.randomBytes(32).toString('hex');
const EPHEMERAL_ENC_KEY = crypto.randomBytes(32);

function getJwtSecret(): string {
  return process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16
    ? process.env.JWT_SECRET.trim()
    : EPHEMERAL_JWT_SECRET;
}

function getEncryptionKey(): Buffer {
  const raw = process.env.TOKEN_ENCRYPTION_KEY?.trim();
  if (raw && raw.length >= 16) {
    return crypto.createHash('sha256').update(raw).digest();
  }
  return EPHEMERAL_ENC_KEY;
}

// --- Password Hashing (scrypt, zero external dependencies) ---

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

// --- AES-256-GCM Encryption for stored Cognee & OAuth tokens ---

export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${authTag.toString('base64')}.${encrypted.toString('base64')}`;
}

export function decryptSecret(ciphertext: string): string {
  const parts = ciphertext.split('.');
  if (parts.length !== 3) throw new Error('Invalid encrypted secret format');
  const [ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getEncryptionKey(),
    Buffer.from(ivB64, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

// --- Stateless HMAC-SHA256 JWT ---

export interface JwtPayload {
  sub: string;
  email: string;
  role: Role;
  iat: number;
  exp: number;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf8');
}

export function signJwt(user: Pick<User, 'id' | 'email' | 'role'>, ttlSeconds = 8 * 3600): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      role: user.role,
      iat: now,
      exp: now + ttlSeconds,
    } satisfies JwtPayload),
  );
  const signature = base64UrlEncode(
    crypto.createHmac('sha256', getJwtSecret()).update(`${header}.${payload}`).digest(),
  );
  return `${header}.${payload}.${signature}`;
}

export function verifyJwt(token: string): JwtPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, signature] = parts;
    const expectedSig = base64UrlEncode(
      crypto.createHmac('sha256', getJwtSecret()).update(`${header}.${payload}`).digest(),
    );
    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const decoded = JSON.parse(base64UrlDecode(payload)) as JwtPayload;
    if (!decoded.sub || !decoded.role || decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

// --- Strict ACL & RBAC Enforcement (Always Applied BEFORE LLM) ---

export function getAllowedRolesForAclLevel(level: AclLevel): Role[] {
  switch (level) {
    case 'public':
      return ['admin', 'manager', 'member', 'viewer'];
    case 'member':
      return ['admin', 'manager', 'member'];
    case 'restricted':
      return ['admin', 'manager'];
  }
}

export function strictestAcl(
  a: { aclRoles: Role[]; aclLevel: AclLevel },
  b: { aclRoles: Role[]; aclLevel: AclLevel },
): { aclRoles: Role[]; aclLevel: AclLevel } {
  const rank: Record<AclLevel, number> = { public: 0, member: 1, restricted: 2 };
  const aclLevel: AclLevel = rank[a.aclLevel] >= rank[b.aclLevel] ? a.aclLevel : b.aclLevel;
  const setB = new Set(b.aclRoles);
  const intersection = a.aclRoles.filter((r) => setB.has(r));
  const aclRoles: Role[] = intersection.length > 0 ? intersection : ['admin'];
  return { aclRoles, aclLevel };
}

/**
 * Core deterministic RBAC + Project membership check.
 * Enforced in every query path: chat, timeline, graph, status, analytics, echoes, conflicts.
 */
export function canUserAccessResource(
  user: Pick<User, 'role' | 'projectIds'>,
  resource: { projectId: string; aclRoles: Role[]; aclLevel: AclLevel },
): boolean {
  // Admin can access everything across the organization
  if (user.role === 'admin') {
    return true;
  }

  // Must have role permitted by resource's ACL
  if (!resource.aclRoles.includes(user.role)) {
    return false;
  }

  // Org-public items with projectId === 'org-public' are readable by all roles
  if (resource.projectId === 'org-public' && resource.aclLevel === 'public') {
    return true;
  }

  // Restricted documents require explicit membership in the project AND manager/admin role
  if (resource.aclLevel === 'restricted') {
    return user.role === 'manager' && user.projectIds.includes(resource.projectId);
  }

  // Project-scoped documents require membership in that project
  return user.projectIds.includes(resource.projectId);
}

export function canUserWriteProject(
  user: Pick<User, 'role' | 'projectIds'>,
  projectId: string,
  aclLevel: AclLevel,
): boolean {
  if (user.role === 'admin') return true;
  if (user.role === 'viewer') return false;
  if (!user.projectIds.includes(projectId) && projectId !== 'org-public') return false;
  if (aclLevel === 'restricted' && user.role !== 'manager') return false;
  return true;
}

export function canUserResolveConflicts(user: Pick<User, 'role'>): boolean {
  return user.role === 'admin' || user.role === 'manager';
}

// --- Ingestion Safety Guards: Secret Scanning, PII Redaction, Path/ZIP Safety ---

const BLOCKED_FILENAMES = [
  /^\.env(\..+)?$/i,
  /id_rsa(\.pub)?$/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /credentials\.json$/i,
  /service[-_]?account.*\.json$/i,
];

const SECRET_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'Private Key Block', regex: /-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/ },
  { name: 'AWS Access Key', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'GitHub PAT', regex: /\bgh[pousr]_[A-Za-z0-9_]{30,}\b/ },
  { name: 'OpenAI/Provider Secret Key', regex: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
  { name: 'Slack Token', regex: /\bxox[baprs]-[0-9]{10,}-[A-Za-z0-9-]{16,}\b/ },
  { name: 'Inline Password Assignment', regex: /\b(DB_PASSWORD|API_SECRET|SECRET_KEY|AWS_SECRET_ACCESS_KEY)\s*=\s*["']?[^\s"']{8,}/i },
];

export function scanForSecrets(
  filename: string,
  content: string,
): { safe: boolean; reason?: string } {
  const base = path.basename(filename);
  for (const pat of BLOCKED_FILENAMES) {
    if (pat.test(base)) {
      return { safe: false, reason: `Blocked sensitive filename "${base}" (credential/env file).` };
    }
  }
  for (const { name, regex } of SECRET_PATTERNS) {
    if (regex.test(content)) {
      return { safe: false, reason: `Blocked ingestion: detected ${name} in "${base}".` };
    }
  }
  return { safe: true };
}

export function redactPii(text: string): { redactedText: string; redactionCount: number } {
  let count = 0;
  let out = text;

  // SSN pattern
  out = out.replace(/\b\d{3}-\d{2}-\d{4}\b/g, () => {
    count++;
    return '[REDACTED_SSN]';
  });

  // Credit card numbers (13-19 digits with optional spaces/dashes)
  out = out.replace(/\b(?:\d[ -]*?){13,16}\b/g, (match) => {
    const digits = match.replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 16 && /^(4|5[1-5]|3[47]|6011)/.test(digits)) {
      count++;
      return '[REDACTED_CARD]';
    }
    return match;
  });

  // Personal phone numbers (US/Intl formatted)
  out = out.replace(/(?<!\w)(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}(?!\w)/g, () => {
    count++;
    return '[REDACTED_PHONE]';
  });

  return { redactedText: out, redactionCount: count };
}

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB per upload
export const MAX_ZIP_UNCOMPRESSED_BYTES = 25 * 1024 * 1024; // 25 MB total
export const MAX_ZIP_FILES = 50;
export const MAX_ZIP_COMPRESSION_RATIO = 100;

export const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.docx',
  '.pptx',
  '.txt',
  '.md',
  '.csv',
  '.xlsx',
  '.eml',
  '.mbox',
  '.zip',
  '.log',
  '.json',
]);

export const NESTED_ARCHIVE_EXTENSIONS = new Set([
  '.zip',
  '.tar',
  '.gz',
  '.tgz',
  '.bz2',
  '.7z',
  '.rar',
]);

export function validateArchiveEntryPath(entryName: string): { safe: boolean; reason?: string } {
  if (!entryName || entryName.includes('\0')) {
    return { safe: false, reason: 'Invalid null byte or empty entry path' };
  }
  if (entryName.startsWith('/') || entryName.startsWith('\\') || /^[a-zA-Z]:/.test(entryName)) {
    return { safe: false, reason: `Absolute path rejected: ${entryName}` };
  }
  const normalized = path.posix.normalize(entryName.replace(/\\/g, '/'));
  if (normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) {
    return { safe: false, reason: `Path traversal rejected: ${entryName}` };
  }
  const ext = path.extname(normalized).toLowerCase();
  if (NESTED_ARCHIVE_EXTENSIONS.has(ext)) {
    return { safe: false, reason: `Nested archive rejected: ${entryName}` };
  }
  return { safe: true };
}

export function sha256(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}
