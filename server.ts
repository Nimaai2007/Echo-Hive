import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import type { AclLevel, ChatMode, ConnectorId, Role, User } from './src/shared/types';
import { cogneeClient } from './src/server/cognee_client';
import { parseUploadedFile } from './src/server/connectors';
import { engine } from './src/server/engine';
import { FolderIngestError, scanFolderForIngestion } from './src/server/folder_ingest';
import { llmClient, LlmQuotaOrRateLimitError } from './src/server/llm_client';
import { MAX_AUDIO_BYTES, sttClient, SttProviderError } from './src/server/stt_client';
import {
  canUserWriteProject,
  getAllowedRolesForAclLevel,
  MAX_UPLOAD_BYTES,
  sha256,
  signJwt,
  verifyJwt,
  verifyPassword,
} from './src/server/security';

declare global {
  namespace Express {
    interface Request {
      authUser?: User;
    }
  }
}

const app = express();

// Optional /api reverse proxy when UI container forwards to a dedicated API upstream
const RAW_API_UPSTREAM = (process.env.API_UPSTREAM_URL || '').trim();
let validatedUpstreamBase: string | null = null;
if (RAW_API_UPSTREAM) {
  try {
    const parsed = new URL(RAW_API_UPSTREAM);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      validatedUpstreamBase = parsed.origin + parsed.pathname.replace(/\/+$/, '');
    } else {
      console.warn(`[proxy] Ignoring API_UPSTREAM_URL with unsupported protocol: ${parsed.protocol}`);
    }
  } catch {
    console.warn(`[proxy] Ignoring invalid API_UPSTREAM_URL: ${RAW_API_UPSTREAM}`);
  }
}

const STRIPPED_PROXY_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'host',
  'expect',
]);

if (validatedUpstreamBase) {
  app.use('/api', async (req, res) => {
    try {
      const targetUrl = `${validatedUpstreamBase}${req.originalUrl}`;
      const forwardHeaders: Record<string, string> = {};
      for (const [key, val] of Object.entries(req.headers)) {
        if (val === undefined) continue;
        if (STRIPPED_PROXY_HEADERS.has(key.toLowerCase())) continue;
        forwardHeaders[key] = Array.isArray(val) ? val.join(', ') : val;
      }

      const hasBody = !['GET', 'HEAD'].includes(req.method.toUpperCase());
      let bodyBuffer: Buffer | undefined;
      if (hasBody) {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        bodyBuffer = Buffer.concat(chunks);
      }

      const upstreamRes = await fetch(targetUrl, {
        method: req.method,
        headers: forwardHeaders,
        body: bodyBuffer && bodyBuffer.length > 0 ? new Uint8Array(bodyBuffer) : undefined,
      });

      res.status(upstreamRes.status);
      upstreamRes.headers.forEach((value, key) => {
        if (!STRIPPED_PROXY_HEADERS.has(key.toLowerCase())) {
          res.setHeader(key, value);
        }
      });

      const responseBytes = Buffer.from(await upstreamRes.arrayBuffer());
      res.send(responseBytes);
    } catch (err) {
      res.status(502).json({
        error: `Upstream API proxy error: ${err instanceof Error ? err.message : 'Bad Gateway'}`,
      });
    }
  });
}

app.use(express.json({ limit: '2mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
});

const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_AUDIO_BYTES, files: 1 },
});

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    res.status(401).json({ error: 'Authentication required. Missing Bearer token.' });
    return;
  }
  const payload = verifyJwt(match[1]);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired session token.' });
    return;
  }
  const user = engine.getUserById(payload.sub);
  if (!user) {
    res.status(401).json({ error: 'User account no longer exists.' });
    return;
  }
  req.authUser = user;
  next();
}

// ============================================================================
// PUBLIC ROUTES (Health & Auth)
// ============================================================================

app.get('/api/health', async (_req, res) => {
  const [cognee, database] = await Promise.all([
    cogneeClient.healthCheck(),
    engine.getDatabaseStatus(),
  ]);
  const llm = llmClient.getProviderStatus();
  const stt = sttClient.getStatus();
  res.json({
    ok: true,
    service: 'echo-hive-api',
    database,
    cognee,
    llm,
    stt,
    sttConfigured: stt.configured,
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/auth/demo-accounts', (_req, res) => {
  // Expose demo identities (no passwords/hashes/tokens) for one-click RBAC switching on login
  res.json({
    accounts: engine.users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      projectIds: u.projectIds,
    })),
  });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body as { email?: string; password?: string };
  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }
  const user = engine.getUserByEmail(email);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  const token = signJwt(user);
  res.json({
    token,
    user: engine.toPublicUser(user),
  });
});

// ============================================================================
// AUTHENTICATED ROUTES (Server-side RBAC + ACL enforced before LLM)
// ============================================================================

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({
    user: engine.toPublicUser(req.authUser!),
    projects: engine.getAccessibleProjects(req.authUser!),
    stt: sttClient.getStatus(),
    sttConfigured: sttClient.isConfigured(),
  });
});

// --- Chat & Sessions ---

app.get('/api/chat/sessions', requireAuth, (req, res) => {
  const sessions = engine.chatSessions.filter((s) => s.userId === req.authUser!.id);
  res.json({ sessions });
});

app.delete('/api/chat/sessions/:id', requireAuth, (req, res) => {
  try {
    const result = engine.deleteChatSession(req.authUser!, String(req.params.id ?? ''));
    const sessions = engine.chatSessions.filter((s) => s.userId === req.authUser!.id);
    res.json({
      removedSessionId: result.removedSessionId,
      sessions,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to delete chat session.';
    const status = /Access denied/i.test(message) ? 403 : /not found/i.test(message) ? 404 : 400;
    res.status(status).json({ error: message });
  }
});

app.post('/api/chat/query', requireAuth, async (req, res) => {
  try {
    const { question, sessionId, mode } = req.body as {
      question?: string;
      sessionId?: string;
      mode?: ChatMode;
    };
    if (!question || !question.trim()) {
      res.status(400).json({ error: 'Please enter a question.' });
      return;
    }
    const validMode: ChatMode =
      mode === 'org_memory' || mode === 'general_llm' || mode === 'auto' ? mode : 'auto';
    const result = await engine.answerChatQuery({
      user: req.authUser!,
      sessionId,
      question,
      mode: validMode,
    });
    res.json(result);
  } catch (err) {
    if (err instanceof LlmQuotaOrRateLimitError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: err instanceof Error ? err.message : 'Chat query failed.' });
  }
});

// --- Sources, Connectors, Upload & Paste Transcript ---

app.get('/api/sources', requireAuth, async (req, res) => {
  const cognee = await cogneeClient.healthCheck();
  const stt = sttClient.getStatus();
  res.json({
    documents: engine.getDocumentsForUser(req.authUser!),
    connectors: engine.connectors,
    projects: engine.getAccessibleProjects(req.authUser!),
    cognee,
    stt,
    sttConfigured: stt.configured,
  });
});

app.post('/api/projects', requireAuth, (req, res) => {
  try {
    const { name, code, description } = req.body as {
      name?: string;
      code?: string;
      description?: string;
    };
    const project = engine.createProject(req.authUser!, {
      name: name || '',
      code,
      description,
    });
    res.status(201).json({
      project,
      projects: engine.getAccessibleProjects(req.authUser!),
      user: engine.toPublicUser(req.authUser!),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to create project.';
    res.status(/Access denied/i.test(message) ? 403 : 400).json({ error: message });
  }
});

app.delete('/api/projects/:id', requireAuth, (req, res) => {
  try {
    const result = engine.removeProject(req.authUser!, req.params.id);
    res.json({
      ...result,
      projects: engine.getAccessibleProjects(req.authUser!),
      user: engine.toPublicUser(req.authUser!),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to remove project.';
    const status = /Access denied/i.test(message)
      ? 403
      : /not found/i.test(message)
        ? 404
        : 400;
    res.status(status).json({ error: message });
  }
});

app.post('/api/connectors/:id/sync', requireAuth, async (req, res) => {
  try {
    const connectorId = req.params.id as ConnectorId;
    const result = await engine.syncConnector(req.authUser!, connectorId);
    res.json(result);
  } catch (err) {
    res.status(403).json({ error: err instanceof Error ? err.message : 'Sync failed.' });
  }
});

app.post('/api/ingest/text', requireAuth, async (req, res) => {
  try {
    const { title, content, projectId, aclLevel } = req.body as {
      title?: string;
      content?: string;
      projectId?: string;
      aclLevel?: AclLevel;
    };
    if (!title?.trim() || !content?.trim() || !projectId) {
      res.status(400).json({ error: 'Title, project, and content are required.' });
      return;
    }
    const level: AclLevel =
      aclLevel === 'restricted' || aclLevel === 'member' || aclLevel === 'public'
        ? aclLevel
        : 'public';

    const result = await engine.ingestRecord(req.authUser!, {
      source: 'paste_transcript',
      uri: `paste://${projectId}/${Date.now()}`,
      versionHash: sha256(content),
      author: `${req.authUser!.name} <${req.authUser!.email}>`,
      timestamp: new Date().toISOString(),
      content: content.trim(),
      acl: getAllowedRolesForAclLevel(level),
      aclLevel: level,
      project: projectId,
      title: title.trim(),
      mimeType: 'text/plain',
    });

    if (result.status === 'blocked_secret') {
      res.status(422).json({ error: result.reason, result });
      return;
    }
    res.status(201).json(result);
  } catch (err) {
    res.status(403).json({ error: err instanceof Error ? err.message : 'Ingestion failed.' });
  }
});

app.post('/api/ingest/upload', requireAuth, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No file uploaded.' });
      return;
    }
    const projectId = String(req.body.projectId || 'project-atlas');
    const rawAcl = String(req.body.aclLevel || 'public');
    const aclLevel: AclLevel =
      rawAcl === 'restricted' || rawAcl === 'member' || rawAcl === 'public' ? rawAcl : 'public';

    const parsedFiles = parseUploadedFile(
      req.file.originalname,
      req.file.buffer,
      req.file.mimetype,
    );

    const results = [];
    for (const pf of parsedFiles) {
      const r = await engine.ingestRecord(req.authUser!, {
        source: 'manual_upload',
        uri: `upload://${projectId}/${pf.filename}`,
        versionHash: sha256(pf.content),
        author: `${req.authUser!.name} <${req.authUser!.email}>`,
        timestamp: new Date().toISOString(),
        content: pf.content,
        acl: getAllowedRolesForAclLevel(aclLevel),
        aclLevel,
        project: projectId,
        title: pf.filename,
        mimeType: pf.mimeType,
      });
      results.push(r);
    }

    const blocked = results.find((r) => r.status === 'blocked_secret');
    if (blocked && results.length === 1) {
      res.status(422).json({ error: blocked.reason, results });
      return;
    }
    res.status(201).json({ results });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'File upload failed.' });
  }
});

app.post('/api/ingest/folder', requireAuth, async (req, res) => {
  try {
    const { folderPath, projectId, aclLevel: rawAcl } = req.body as {
      folderPath?: string;
      projectId?: string;
      aclLevel?: AclLevel;
    };

    if (!folderPath || !folderPath.trim()) {
      res.status(400).json({ error: 'Project folder path is required.' });
      return;
    }

    const targetProject = String(projectId || 'project-atlas');
    const validProject =
      targetProject === 'org-public' || engine.projects.some((p) => p.id === targetProject);
    if (!validProject) {
      res.status(400).json({ error: `Unknown project "${targetProject}".` });
      return;
    }

    const aclLevel: AclLevel =
      rawAcl === 'restricted' || rawAcl === 'member' || rawAcl === 'public' ? rawAcl : 'public';

    // Enforce RBAC write permissions BEFORE touching the filesystem
    if (!canUserWriteProject(req.authUser!, targetProject, aclLevel)) {
      res.status(403).json({
        error: `Access denied: role "${req.authUser!.role}" cannot ingest "${aclLevel}" files into "${targetProject}".`,
      });
      return;
    }

    const scan = scanFolderForIngestion(folderPath);

    const fileSummaries: Array<{
      path: string;
      status: 'ingested' | 'skipped_unchanged' | 'blocked_secret' | 'failed';
      reason?: string;
      extractedUnitsCount: number;
      conflictsCount: number;
      echoesCount: number;
    }> = [];

    for (const blocked of scan.blockedFiles) {
      fileSummaries.push({
        path: blocked.relativePath,
        status: 'blocked_secret',
        reason: blocked.reason,
        extractedUnitsCount: 0,
        conflictsCount: 0,
        echoesCount: 0,
      });
    }

    for (const parseErr of scan.parseErrors) {
      fileSummaries.push({
        path: parseErr.relativePath,
        status: 'failed',
        reason: parseErr.reason,
        extractedUnitsCount: 0,
        conflictsCount: 0,
        echoesCount: 0,
      });
    }

    let ingestedCount = 0;
    let skippedUnchangedCount = 0;
    let blockedSecretCount = scan.blockedFiles.length;
    let failedCount = scan.parseErrors.length;

    for (const file of scan.files) {
      try {
        const result = await engine.ingestRecord(req.authUser!, {
          source: 'local_folder',
          uri: `file:///${file.relativePath}`,
          versionHash: sha256(file.content),
          author: `${req.authUser!.name} <${req.authUser!.email}>`,
          timestamp: file.mtimeIso,
          content: file.content,
          acl: getAllowedRolesForAclLevel(aclLevel),
          aclLevel,
          project: targetProject,
          title: file.relativePath,
          mimeType: file.mimeType,
        });

        if (result.status === 'ingested') {
          ingestedCount++;
        } else if (result.status === 'skipped_unchanged') {
          skippedUnchangedCount++;
        } else if (result.status === 'blocked_secret') {
          blockedSecretCount++;
        }

        fileSummaries.push({
          path: file.relativePath,
          status: result.status,
          reason: result.reason,
          extractedUnitsCount: result.extractedUnits.length,
          conflictsCount: result.createdConflicts.length,
          echoesCount: result.createdEchoes.length,
        });
      } catch (err) {
        failedCount++;
        fileSummaries.push({
          path: file.relativePath,
          status: 'failed',
          reason: err instanceof Error ? err.message : 'Ingestion failed',
          extractedUnitsCount: 0,
          conflictsCount: 0,
          echoesCount: 0,
        });
      }
    }

    const folderConnector = engine.connectors.find((c) => c.id === 'local_folder');
    if (folderConnector) {
      folderConnector.mode = 'live';
      folderConnector.lastSyncAt = new Date().toISOString();
      folderConnector.syncedCount += ingestedCount;
      folderConnector.skippedUnchangedCount += skippedUnchangedCount;
    }

    res.status(201).json({
      folderPath: scan.displayPath,
      projectId: targetProject,
      aclLevel,
      totalScanned: fileSummaries.length,
      ingestedCount,
      skippedUnchangedCount,
      blockedSecretCount,
      skippedUnsupportedCount: scan.skippedUnsupported,
      skippedTooLargeCount: scan.skippedTooLarge,
      skippedUnsafeSymlinks: scan.skippedUnsafeSymlinks,
      failedCount,
      truncatedByLimit: scan.truncatedByLimit,
      files: fileSummaries,
    });
  } catch (err) {
    if (err instanceof FolderIngestError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: err instanceof Error ? err.message : 'Folder ingestion failed.' });
  }
});

app.post('/api/ingest/audio', requireAuth, audioUpload.single('audio'), async (req, res) => {
  try {
    if (!sttClient.isConfigured()) {
      res.status(503).json({
        error: 'Audio transcription is disabled. Configure STT_PROVIDER, STT_MODEL, and STT_API_KEY in .env.',
      });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'No audio file uploaded.' });
      return;
    }
    const projectId = String(req.body.projectId || 'project-atlas');
    const rawAcl = String(req.body.aclLevel || 'public');
    const aclLevel: AclLevel =
      rawAcl === 'restricted' || rawAcl === 'member' || rawAcl === 'public' ? rawAcl : 'public';
    const title = String(req.body.title || '').trim() || `Audio Transcript: ${req.file.originalname}`;

    const transcribed = await sttClient.transcribeAudio(req.file.originalname, req.file.buffer);
    const result = await engine.ingestRecord(req.authUser!, {
      source: 'audio_transcript',
      uri: `audio://${projectId}/${req.file.originalname}`,
      versionHash: sha256(transcribed.text),
      author: `${req.authUser!.name} <${req.authUser!.email}>`,
      timestamp: new Date().toISOString(),
      content: transcribed.text,
      acl: getAllowedRolesForAclLevel(aclLevel),
      aclLevel,
      project: projectId,
      title,
      mimeType: req.file.mimetype || 'audio/mpeg',
    });

    if (result.status === 'blocked_secret') {
      res.status(422).json({ error: result.reason, result });
      return;
    }
    res.status(201).json({
      ...result,
      transcriptPreview: transcribed.text.slice(0, 300),
      sttModel: transcribed.model,
      sttProvider: transcribed.provider,
    });
  } catch (err) {
    if (err instanceof SttProviderError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: err instanceof Error ? err.message : 'Audio transcription failed.' });
  }
});

// --- Project History (Unified Git-Graph View Model: nodes, edges, head) ---

app.get('/api/projects/:id/history', requireAuth, (req, res) => {
  try {
    const history = engine.getProjectHistoryForUser(req.authUser!, req.params.id);
    res.json(history);
  } catch (err) {
    res.status(403).json({
      error: err instanceof Error ? err.message : 'Access denied to project history.',
    });
  }
});

app.get('/api/projects/:id/decisions', requireAuth, (req, res) => {
  try {
    const decisions = engine.getProjectDecisionsForUser(req.authUser!, req.params.id);
    res.json(decisions);
  } catch (err) {
    res.status(403).json({
      error: err instanceof Error ? err.message : 'Access denied to project decisions.',
    });
  }
});

// --- History Actions: Conflict Resolution, Echo Feedback, Live Echo Probe ---

app.post('/api/conflicts/:id/resolve', requireAuth, (req, res) => {
  try {
    const { resolutionNote, winningUnitId } = req.body as {
      resolutionNote?: string;
      winningUnitId?: string;
    };
    const resolved = engine.resolveConflict(
      req.authUser!,
      req.params.id,
      resolutionNote || '',
      winningUnitId,
    );
    res.json({ conflict: resolved });
  } catch (err) {
    res.status(403).json({ error: err instanceof Error ? err.message : 'Could not resolve conflict.' });
  }
});

app.get('/api/echoes', requireAuth, (req, res) => {
  try {
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : undefined;
    const data = engine.getEchoHighlightsForUser(req.authUser!, projectId);
    res.json(data);
  } catch (err) {
    res.status(403).json({
      error: err instanceof Error ? err.message : 'Access denied to Echo highlights.',
    });
  }
});

app.get('/api/graph', requireAuth, async (req, res) => {
  try {
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : undefined;
    const graph = await engine.getKnowledgeGraphForUser(req.authUser!, projectId);
    res.json(graph);
  } catch (err) {
    res.status(403).json({
      error: err instanceof Error ? err.message : 'Access denied to Knowledge Graph.',
    });
  }
});

app.post('/api/echoes/:id/feedback', requireAuth, (req, res) => {
  try {
    const { vote } = req.body as { vote?: 'up' | 'down' };
    if (vote !== 'up' && vote !== 'down') {
      res.status(400).json({ error: 'Vote must be "up" or "down".' });
      return;
    }
    const updated = engine.submitEchoFeedback(req.authUser!, req.params.id, vote);
    res.json({ echo: updated });
  } catch (err) {
    res.status(403).json({ error: err instanceof Error ? err.message : 'Feedback failed.' });
  }
});

app.post('/api/echoes/probe', requireAuth, async (req, res) => {
  try {
    const { problemText, projectId } = req.body as { problemText?: string; projectId?: string };
    if (!problemText?.trim() || problemText.trim().length < 10) {
      res.status(400).json({ error: 'Please describe your current problem (at least 10 characters).' });
      return;
    }
    const accessible = engine.getAccessibleProjects(req.authUser!);
    const targetProjectId = projectId || accessible[0]?.id;
    if (!targetProjectId || !accessible.some((p) => p.id === targetProjectId)) {
      res.status(403).json({ error: 'Access denied to target project.' });
      return;
    }

    const echoes = await engine.discoverEchoesForTrigger(req.authUser!, {
      triggerType: 'problem_box',
      triggerTitle: problemText.trim().slice(0, 96),
      triggerText: problemText.trim(),
      triggerProjectId: targetProjectId,
    });
    const history = engine.getProjectHistoryForUser(req.authUser!, targetProjectId);
    res.json({ echoes, history });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Echo probe failed.' });
  }
});


// --- Admin ---

app.get('/api/admin/overview', requireAuth, async (req, res) => {
  if (req.authUser!.role !== 'admin') {
    res.status(403).json({ error: 'Admin role required.' });
    return;
  }
  const [cognee, database] = await Promise.all([
    cogneeClient.healthCheck(),
    engine.getDatabaseStatus(),
  ]);
  res.json({
    users: engine.users.map((u) => engine.toPublicUser(u)),
    projects: engine.projects,
    auditLogs: engine.auditLogs.slice(0, 100),
    database,
    llmStatus: llmClient.getProviderStatus(),
    sttStatus: sttClient.getStatus(),
    cognee,
  });
});

app.patch('/api/admin/users/:id', requireAuth, (req, res) => {
  try {
    const { role, projectIds } = req.body as { role?: Role; projectIds?: string[] };
    const updated = engine.updateUserAccess(req.authUser!, req.params.id, { role, projectIds });
    res.json({ user: updated });
  } catch (err) {
    res.status(403).json({ error: err instanceof Error ? err.message : 'Update failed.' });
  }
});

// ============================================================================
// SERVER STARTUP (Express + Vite Middleware on Port 3000)
// ============================================================================

async function startServer() {
  const PORT = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!validatedUpstreamBase) {
    await engine.initPersistence();
    if (process.env.COGNEE_AUTO_SEED === 'true') {
      void cogneeClient
        .provisionAndSyncCorpus({
          projects: engine.projects,
          users: engine.users,
          documents: engine.documents,
        })
        .catch((err) => {
          console.warn('[cognee] Auto-seed skipped:', err instanceof Error ? err.message : String(err));
        });
    }
  }

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[Echo Hive] Server running on http://0.0.0.0:${PORT}${
        validatedUpstreamBase ? ` (proxying /api -> ${validatedUpstreamBase})` : ''
      }`,
    );
  });
}

startServer();
