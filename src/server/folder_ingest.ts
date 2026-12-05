import fs from 'node:fs';
import path from 'node:path';
import { parseUploadedFile } from './connectors';
import { ALLOWED_EXTENSIONS, MAX_UPLOAD_BYTES, scanForSecrets } from './security';

export const MAX_FOLDER_DEPTH = 8;
export const MAX_FOLDER_FILES = 100;
export const MAX_FOLDER_TOTAL_BYTES = 25 * 1024 * 1024; // 25 MB cumulative scan cap

const IGNORED_DIRECTORIES = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.playwright-cli',
  '.aistudio',
  'coverage',
  '__pycache__',
  '.venv',
  'venv',
  '.turbo',
  '.cache',
]);

export const FOLDER_CODE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.sql',
  '.yaml',
  '.yml',
  '.toml',
  '.ttl',
  '.html',
  '.css',
  '.sh',
]);

export const FOLDER_SUPPORTED_EXTENSIONS = new Set([
  ...ALLOWED_EXTENSIONS,
  ...FOLDER_CODE_EXTENSIONS,
]);

export class FolderIngestError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'FolderIngestError';
    this.statusCode = statusCode;
  }
}

export interface DiscoveredFolderFile {
  relativePath: string;
  filename: string;
  content: string;
  mimeType: string;
  mtimeIso: string;
}

export interface FolderBlockedFile {
  relativePath: string;
  reason: string;
}

export interface FolderParseError {
  relativePath: string;
  reason: string;
}

export interface FolderScanResult {
  resolvedDir: string;
  displayPath: string;
  files: DiscoveredFolderFile[];
  blockedFiles: FolderBlockedFile[];
  parseErrors: FolderParseError[];
  skippedUnsupported: number;
  skippedTooLarge: number;
  skippedUnsafeSymlinks: number;
  truncatedByLimit: boolean;
}

function isWithinRoot(targetPath: string, rootDir: string): boolean {
  if (targetPath === rootDir) return true;
  const prefix = rootDir.endsWith(path.sep) ? rootDir : `${rootDir}${path.sep}`;
  return targetPath.startsWith(prefix);
}

export function getAllowedFolderRoot(overrideRoot?: string): string {
  const configured = overrideRoot?.trim() || process.env.INGEST_FOLDER_ROOT?.trim() || process.cwd();
  return fs.realpathSync(path.resolve(configured));
}

/**
 * Resolves a user-supplied folder path strictly within the allowed workspace root.
 * Checks both lexical containment (preventing existence-oracle probing) and realpath
 * containment (preventing symlink escapes).
 */
export function resolveConfinedFolderPath(
  inputPath: string,
  allowedRoot?: string,
): { resolvedDir: string; rootDir: string; displayPath: string } {
  const trimmed = (inputPath || '').trim();
  if (!trimmed) {
    throw new FolderIngestError('Please enter a project folder path.', 400);
  }
  if (trimmed.includes('\0')) {
    throw new FolderIngestError('Invalid folder path.', 400);
  }

  const rootDir = getAllowedFolderRoot(allowedRoot);
  const candidate = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(rootDir, trimmed);

  // Lexical confinement check before any filesystem stat to prevent path probing outside root
  if (!isWithinRoot(candidate, rootDir)) {
    throw new FolderIngestError(
      'Access denied: folder path must stay inside the allowed workspace directory.',
      403,
    );
  }

  if (!fs.existsSync(candidate)) {
    throw new FolderIngestError(`Folder not found: "${trimmed}".`, 404);
  }

  let resolvedDir: string;
  try {
    resolvedDir = fs.realpathSync(candidate);
  } catch {
    throw new FolderIngestError(`Unable to resolve folder path "${trimmed}".`, 400);
  }

  // Realpath confinement check to block symlinks pointing outside root
  if (!isWithinRoot(resolvedDir, rootDir)) {
    throw new FolderIngestError(
      'Access denied: folder resolves outside the allowed workspace directory.',
      403,
    );
  }

  const stat = fs.statSync(resolvedDir);
  if (!stat.isDirectory()) {
    throw new FolderIngestError(`Path "${trimmed}" is a file, not a directory.`, 400);
  }

  const rel = path.relative(rootDir, resolvedDir).replace(/\\/g, '/');
  return {
    resolvedDir,
    rootDir,
    displayPath: rel || '.',
  };
}

function guessMimeType(ext: string): string {
  switch (ext) {
    case '.md':
      return 'text/markdown';
    case '.json':
      return 'application/json';
    case '.csv':
      return 'text/csv';
    case '.pdf':
      return 'application/pdf';
    case '.html':
      return 'text/html';
    case '.css':
      return 'text/css';
    case '.ttl':
      return 'text/turtle';
    case '.yaml':
    case '.yml':
      return 'text/yaml';
    default:
      return 'text/plain';
  }
}

export interface ScanFolderOptions {
  allowedRoot?: string;
  maxDepth?: number;
  maxFiles?: number;
  maxTotalBytes?: number;
}

/**
 * Recursively scans a confined directory, parses supported documents and source files,
 * blocks sensitive credential filenames, skips noisy directories/binaries, and enforces
 * depth, file-count, and cumulative byte caps.
 */
export function scanFolderForIngestion(
  inputPath: string,
  options: ScanFolderOptions = {},
): FolderScanResult {
  const { resolvedDir, rootDir, displayPath } = resolveConfinedFolderPath(
    inputPath,
    options.allowedRoot,
  );
  const maxDepth = options.maxDepth ?? MAX_FOLDER_DEPTH;
  const maxFiles = options.maxFiles ?? MAX_FOLDER_FILES;
  const maxTotalBytes = options.maxTotalBytes ?? MAX_FOLDER_TOTAL_BYTES;

  const files: DiscoveredFolderFile[] = [];
  const blockedFiles: FolderBlockedFile[] = [];
  const parseErrors: FolderParseError[] = [];
  const visitedDirs = new Set<string>([resolvedDir]);

  let skippedUnsupported = 0;
  let skippedTooLarge = 0;
  let skippedUnsafeSymlinks = 0;
  let truncatedByLimit = false;
  let totalBytesRead = 0;
  let processedFileSlots = 0;

  function toRelativePath(absPath: string): string {
    const basePrefix = displayPath === '.' ? '' : `${displayPath}/`;
    const inner = path.relative(resolvedDir, absPath).replace(/\\/g, '/');
    return `${basePrefix}${inner}`;
  }

  function walk(currentDir: string, depth: number): void {
    if (truncatedByLimit || depth > maxDepth) return;

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch (err) {
      parseErrors.push({
        relativePath: toRelativePath(currentDir),
        reason: err instanceof Error ? err.message : 'Unable to read directory',
      });
      return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (truncatedByLimit) return;

      const entryPath = path.join(currentDir, entry.name);
      const relPath = toRelativePath(entryPath);

      let lstat: fs.Stats;
      try {
        lstat = fs.lstatSync(entryPath);
      } catch {
        continue;
      }

      let targetReal = entryPath;
      let stat = lstat;
      if (lstat.isSymbolicLink()) {
        try {
          targetReal = fs.realpathSync(entryPath);
          if (!isWithinRoot(targetReal, rootDir)) {
            skippedUnsafeSymlinks++;
            continue;
          }
          stat = fs.statSync(targetReal);
        } catch {
          skippedUnsafeSymlinks++;
          continue;
        }
      }

      if (stat.isDirectory()) {
        if (IGNORED_DIRECTORIES.has(entry.name) || entry.name.startsWith('.')) {
          continue;
        }
        if (visitedDirs.has(targetReal)) {
          continue;
        }
        visitedDirs.add(targetReal);
        walk(entryPath, depth + 1);
        continue;
      }

      if (!stat.isFile()) continue;

      // Flag sensitive filenames (e.g., .env, *.pem, *.key, credentials.json) before skipping dotfiles
      const filenameGuard = scanForSecrets(entry.name, '');
      if (!filenameGuard.safe) {
        blockedFiles.push({
          relativePath: relPath,
          reason: filenameGuard.reason || 'Blocked sensitive filename.',
        });
        continue;
      }

      // Skip hidden system dotfiles (e.g. .DS_Store, .gitignore)
      if (entry.name.startsWith('.')) {
        skippedUnsupported++;
        continue;
      }

      const ext = path.extname(entry.name).toLowerCase();
      if (!FOLDER_SUPPORTED_EXTENSIONS.has(ext)) {
        skippedUnsupported++;
        continue;
      }

      if (stat.size === 0) {
        continue;
      }

      if (stat.size > MAX_UPLOAD_BYTES || totalBytesRead + stat.size > maxTotalBytes) {
        skippedTooLarge++;
        continue;
      }

      if (processedFileSlots >= maxFiles) {
        truncatedByLimit = true;
        return;
      }

      let buffer: Buffer;
      try {
        buffer = fs.readFileSync(targetReal);
      } catch (err) {
        parseErrors.push({
          relativePath: relPath,
          reason: err instanceof Error ? err.message : 'Unable to read file',
        });
        continue;
      }

      totalBytesRead += buffer.length;
      const mtimeIso = stat.mtime.toISOString();

      if (ALLOWED_EXTENSIONS.has(ext)) {
        try {
          const parsed = parseUploadedFile(entry.name, buffer, guessMimeType(ext));
          for (const pf of parsed) {
            if (processedFileSlots >= maxFiles) {
              truncatedByLimit = true;
              break;
            }
            const trimmedContent = pf.content.trim();
            if (!trimmedContent) continue;
            const entryRelPath =
              ext === '.zip' ? `${relPath}!/${pf.filename}` : relPath;
            files.push({
              relativePath: entryRelPath,
              filename: pf.filename,
              content: trimmedContent,
              mimeType: pf.mimeType,
              mtimeIso,
            });
            processedFileSlots++;
          }
        } catch (err) {
          parseErrors.push({
            relativePath: relPath,
            reason: err instanceof Error ? err.message : 'Failed to parse document',
          });
        }
      } else {
        // Plain-text source/config file: reject binary files containing null bytes
        if (buffer.includes(0)) {
          skippedUnsupported++;
          continue;
        }
        const text = buffer.toString('utf8').trim();
        if (!text) continue;
        files.push({
          relativePath: relPath,
          filename: entry.name,
          content: text,
          mimeType: guessMimeType(ext),
          mtimeIso,
        });
        processedFileSlots++;
      }
    }
  }

  walk(resolvedDir, 0);

  return {
    resolvedDir,
    displayPath,
    files,
    blockedFiles,
    parseErrors,
    skippedUnsupported,
    skippedTooLarge,
    skippedUnsafeSymlinks,
    truncatedByLimit,
  };
}
