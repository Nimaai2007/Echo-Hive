import assert from 'node:assert/strict';
import test from 'node:test';
import AdmZip from 'adm-zip';
import { EchoHiveEngine } from './engine';
import { computeKnowledgeGraphLayout } from '../shared/knowledge_graph';
import { parseUploadedFile } from './connectors';
import {
  decryptSecret,
  encryptSecret,
  getAllowedRolesForAclLevel,
  hashPassword,
  redactPii,
  scanForSecrets,
  sha256,
  signJwt,
  validateArchiveEntryPath,
  verifyJwt,
  verifyPassword,
} from './security';

test('Security: password hashing, AES-256-GCM encryption, and JWT round-trip', () => {
  const hash = hashPassword('EchoHive2026!');
  assert.equal(verifyPassword('EchoHive2026!', hash), true);
  assert.equal(verifyPassword('wrong-password', hash), false);

  const enc = encryptSecret('cognee-user-secret-token');
  assert.notEqual(enc, 'cognee-user-secret-token');
  assert.equal(decryptSecret(enc), 'cognee-user-secret-token');

  const jwt = signJwt({ id: 'u1', email: 'test@echohive.io', role: 'manager' });
  const verified = verifyJwt(jwt);
  assert.ok(verified);
  assert.equal(verified.sub, 'u1');
  assert.equal(verified.role, 'manager');
  assert.equal(verifyJwt(`${jwt}tampered`), null);
});

test('Security: secret scanning, PII redaction, and ZIP traversal/nested guards', () => {
  assert.equal(scanForSecrets('.env', 'FOO=bar').safe, false);
  assert.equal(scanForSecrets('notes.txt', 'API key sk-proj-1234567890abcdefghij').safe, false);
  assert.equal(scanForSecrets('notes.txt', 'Normal engineering architecture note.').safe, true);

  const pii = redactPii('Contact 555-234-5678 with SSN 123-45-6789 for verification.');
  assert.equal(pii.redactionCount, 2);
  assert.ok(pii.redactedText.includes('[REDACTED_SSN]'));
  assert.ok(pii.redactedText.includes('[REDACTED_PHONE]'));

  assert.equal(validateArchiveEntryPath('../etc/passwd').safe, false);
  assert.equal(validateArchiveEntryPath('nested/inner.zip').safe, false);
  assert.equal(validateArchiveEntryPath('docs/adr-01.md').safe, true);

  // Build malicious ZIP with nested archive and verify rejection
  const zip = new AdmZip();
  zip.addFile('inner.zip', Buffer.from('PK\x03\x04'));
  assert.throws(() => parseUploadedFile('bad.zip', zip.toBuffer()), /Nested archive rejected/);
});

test('DoD #1 & #5: Viewer vs Manager ask same question — Viewer gets zero restricted citations & restricted doc invisible on History', async () => {
  const eng = new EchoHiveEngine();
  const viewer = eng.getUserByEmail('priya.viewer@echohive.io')!;
  const manager = eng.getUserByEmail('elena.manager@echohive.io')!;
  const admin = eng.getUserByEmail('alex.admin@echohive.io')!;
  const member = eng.getUserByEmail('marcus.member@echohive.io')!;

  const q = 'What is the Project Chimera NordicLedger acquisition budget and SOC2 penetration audit?';
  const viewerRes = await eng.answerChatQuery({ user: viewer, question: q });
  const managerRes = await eng.answerChatQuery({ user: manager, question: q });

  assert.equal(viewerRes.assistantMessage.citations.length, 0);
  assert.match(viewerRes.assistantMessage.content, /not enough evidence/i);

  assert.ok(managerRes.assistantMessage.citations.length >= 1);
  assert.ok(managerRes.assistantMessage.citations.some((c) => c.docId === 'doc-sec-01'));
  assert.match(managerRes.assistantMessage.content, /14\.5M|NordicLedger/i);

  // Verify restricted document is invisible to Viewer across Sources, Chat, and Project History
  assert.equal(eng.getDocumentsForUser(viewer).some((d) => d.id === 'doc-sec-01'), false);
  assert.equal(eng.getEchoesForUser(viewer).some((e) => e.matchedDocId === 'doc-sec-01'), false);
  assert.throws(() => eng.getProjectHistoryForUser(viewer, 'project-chimera'), /Access denied/i);
  assert.throws(() => eng.getProjectHistoryForUser(viewer, 'project-beacon'), /Access denied/i);

  const viewerAtlas = eng.getProjectHistoryForUser(viewer, 'project-atlas');
  assert.doesNotMatch(JSON.stringify(viewerAtlas), /NordicLedger|14\.5M|CHM-CRIT-02|doc-sec-01/i);

  // If a Member is granted Chimera project membership, restricted source remains invisible and conf-02 shows ONLY as a locked conflict node
  eng.updateUserAccess(admin, member.id, {
    projectIds: ['project-atlas', 'project-beacon', 'project-chimera'],
  });
  const memberChimera = eng.getProjectHistoryForUser(member, 'project-chimera');
  assert.doesNotMatch(JSON.stringify(memberChimera), /NordicLedger|14\.5M|CHM-CRIT-02|doc-sec-01/i);
  const locked = memberChimera.nodes.find((n) => n.kind === 'locked_conflict');
  assert.ok(locked);
  assert.equal(locked.locked, true);
  assert.match(locked.title, /a conflict exists, request access/i);
});

test('DoD #2: Uploading a reversal document dims & supersedes old decision on the History lane', async () => {
  const eng = new EchoHiveEngine();
  const manager = eng.getUserByEmail('elena.manager@echohive.io')!;

  const content =
    'ADR-024 Reversal: Supersedes ADR-019 Auth Session Architecture. Project Atlas will now issue hardware-bound FIDO2 WebAuthn passkey sessions instead of rotating refresh cookies due to enterprise compliance requirements.';

  const res = await eng.ingestRecord(manager, {
    source: 'paste_transcript',
    uri: 'paste://project-atlas/adr-024',
    versionHash: sha256(content),
    author: manager.name,
    timestamp: '2026-12-05T10:00:00Z',
    content,
    acl: getAllowedRolesForAclLevel('public'),
    aclLevel: 'public',
    project: 'project-atlas',
    title: 'ADR-024: Reversal to FIDO2 WebAuthn Passkey Sessions',
    mimeType: 'text/plain',
  });

  assert.equal(res.status, 'ingested');
  assert.ok(res.evolutionActions.some((a) => a.action === 'supersedes' && a.targetId === 'mu-04'));

  const atlasHistory = eng.getProjectHistoryForUser(manager, 'project-atlas');
  const adr019Node = atlasHistory.nodes.find((n) => n.id === 'mu-04');
  assert.ok(adr019Node);
  assert.equal(adr019Node.status, 'superseded');
  assert.ok(adr019Node.supersededById);
  assert.ok(
    atlasHistory.edges.some(
      (e) => e.type === 'supersedes' && e.fromNodeId === 'mu-04' && e.toNodeId === adr019Node.supersededById,
    ),
  );
});

test('DoD #3, #4, #6 & History Filters: Conflict branch fork/merge, Echo branch + topic link, live probe, and unsupported refusal', async () => {
  const { DEFAULT_HISTORY_FILTERS, filterHistoryGraph } = await import('../shared/history_filters');
  const eng = new EchoHiveEngine();
  const member = eng.getUserByEmail('marcus.member@echohive.io')!;
  const manager = eng.getUserByEmail('elena.manager@echohive.io')!;

  // DoD #3: Seeded contradiction appears as an open red conflict branch on Atlas History, cross-linked to Echo echo-02
  const atlasBefore = eng.getProjectHistoryForUser(manager, 'project-atlas');
  const confNodeBefore = atlasBefore.nodes.find((n) => n.conflictId === 'conf-01');
  assert.ok(confNodeBefore && confNodeBefore.status === 'open_conflict');
  assert.ok(atlasBefore.edges.some((e) => e.type === 'conflict_fork' && e.toNodeId === confNodeBefore.id));
  assert.ok(atlasBefore.edges.some((e) => e.type === 'topic_link'));

  // Filter helper checks (conflicts-only, echoes-only, topic)
  const conflictsOnly = filterHistoryGraph(atlasBefore.nodes, atlasBefore.edges, {
    ...DEFAULT_HISTORY_FILTERS,
    conflictsOnly: true,
  });
  assert.ok(conflictsOnly.nodes.every((n) => n.kind === 'conflict' || n.kind === 'locked_conflict'));

  // Resolve conflict as Manager -> branch merges back (resolved_conflict + conflict_merge edge)
  eng.resolveConflict(manager, 'conf-01', 'Keep 300s TTL for billing endpoints; apply 3600s only to static catalog.', 'mu-05');
  const atlasAfter = eng.getProjectHistoryForUser(manager, 'project-atlas');
  const confNodeAfter = atlasAfter.nodes.find((n) => n.conflictId === 'conf-01');
  assert.equal(confNodeAfter?.status, 'resolved_conflict');
  assert.equal(confNodeAfter?.resolvedBy, 'Elena Rostova');
  assert.ok(atlasAfter.edges.some((e) => e.type === 'conflict_merge' && e.fromNodeId === confNodeAfter?.id));

  // DoD #4: Seeded recurring Redis bug appears as an Echo branch on Beacon History with why-explanation and Atlas source link
  const beaconHist = eng.getProjectHistoryForUser(member, 'project-beacon');
  const redisEcho = beaconHist.nodes.find((n) => n.echoId === 'echo-01');
  assert.ok(redisEcho);
  assert.equal(redisEcho.kind, 'echo');
  assert.equal(redisEcho.echoMatchedDocId, 'doc-01');
  assert.ok((redisEcho.echoWhyThisMatters || '').length > 20);
  assert.ok(beaconHist.edges.some((e) => e.type === 'echo_branch' && e.toNodeId === redisEcho.id));

  // Live Echo probe creates an additional Echo branch on Beacon History without leaking to Viewer on Atlas
  const probed = await eng.discoverEchoesForTrigger(member, {
    triggerType: 'problem_box',
    triggerTitle: 'Webhook workers throwing Redis ETIMEDOUT under burst traffic',
    triggerText:
      'Our Beacon worker pool hits maxConnections=10 and stalls with ETIMEDOUT on Redis socket acquisition during high-throughput bursts.',
    triggerProjectId: 'project-beacon',
  });
  assert.ok(probed.length >= 1);
  assert.ok(probed.some((e) => e.matchedDocId === 'doc-01'));
  const viewer = eng.getUserByEmail('priya.viewer@echohive.io')!;
  const viewerAtlasAfterProbe = eng.getProjectHistoryForUser(viewer, 'project-atlas');
  assert.doesNotMatch(
    JSON.stringify(viewerAtlasAfterProbe),
    /Webhook workers throwing Redis ETIMEDOUT under burst traffic/i,
  );

  // DoD #6: Unsupported question returns "Not enough evidence"
  const unsupported = await eng.answerChatQuery({
    user: member,
    question: 'What is the serial number of the third-floor espresso machine?',
  });
  assert.match(unsupported.assistantMessage.content, /not enough evidence/i);
  assert.equal(unsupported.assistantMessage.citations.length, 0);
});

test('STT Adapter: Hugging Face Trelis/whisper-small-llm-lingo validation, endpoint routing & cold-start retry', async () => {
  const { buildSttEndpointUrl, SttClient, SttProviderError, validateAudioFile } = await import('./stt_client');

  assert.equal(validateAudioFile('standup.mp3', 1024).contentType, 'audio/mpeg');
  assert.throws(() => validateAudioFile('malware.exe', 1024), SttProviderError);
  assert.throws(() => validateAudioFile('empty.wav', 0), SttProviderError);

  const hfUrl = buildSttEndpointUrl({
    provider: 'huggingface',
    baseUrl: 'https://router.huggingface.co/hf-inference/models',
    apiKey: 'hf_test_token',
    model: 'Trelis/whisper-small-llm-lingo',
    timeoutMs: 10000,
  });
  assert.equal(
    hfUrl,
    'https://router.huggingface.co/hf-inference/models/Trelis/whisper-small-llm-lingo',
  );

  // Save/restore env vars for isolated test
  const prev = {
    STT_PROVIDER: process.env.STT_PROVIDER,
    STT_BASE_URL: process.env.STT_BASE_URL,
    STT_API_KEY: process.env.STT_API_KEY,
    STT_MODEL: process.env.STT_MODEL,
  };
  try {
    process.env.STT_PROVIDER = 'huggingface';
    process.env.STT_BASE_URL = 'https://router.huggingface.co/hf-inference/models';
    process.env.STT_API_KEY = 'hf_test_only';
    process.env.STT_MODEL = 'Trelis/whisper-small-llm-lingo';

    const client = new SttClient();
    assert.equal(client.isConfigured(), true);

    let calls = 0;
    const mockFetch: typeof fetch = async (input, init) => {
      calls++;
      assert.equal(
        String(input),
        'https://router.huggingface.co/hf-inference/models/Trelis/whisper-small-llm-lingo',
      );
      const headers = init?.headers as Record<string, string>;
      assert.equal(headers['Content-Type'], 'audio/wav');
      if (calls === 1) {
        return new Response(JSON.stringify({ estimated_time: 1 }), { status: 503 });
      }
      return new Response(
        JSON.stringify({ text: 'Decision: keep 5-minute TTL on billing endpoints.' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const out = await client.transcribeAudio('sync.wav', Buffer.from('RIFFdemo'), mockFetch);
    assert.equal(calls, 2);
    assert.equal(out.model, 'Trelis/whisper-small-llm-lingo');
    assert.equal(out.text, 'Decision: keep 5-minute TTL on billing endpoints.');
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Folder Ingestion: path confinement, symlink escape blocking, recursive scan, secret guard & hash deduplication', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { FolderIngestError, resolveConfinedFolderPath, scanFolderForIngestion } = await import(
    './folder_ingest'
  );

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'echohive-folder-test-'));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echohive-outside-'));
  try {
    const projectDir = path.join(tmpRoot, 'sample_project');
    const nestedDir = path.join(projectDir, 'docs');
    const ignoredDir = path.join(projectDir, 'node_modules', 'pkg');
    fs.mkdirSync(nestedDir, { recursive: true });
    fs.mkdirSync(ignoredDir, { recursive: true });

    fs.writeFileSync(
      path.join(projectDir, 'architecture.md'),
      'Decision: Use Postgres advisory locks for batch migrations on Project Atlas.',
    );
    fs.writeFileSync(
      path.join(nestedDir, 'config.yaml'),
      'service: atlas-gateway\ncache_ttl_seconds: 300\n',
    );
    fs.writeFileSync(path.join(projectDir, '.env'), 'SECRET_KEY=supersecretvalue12345\n');
    fs.writeFileSync(path.join(projectDir, 'image.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    fs.writeFileSync(path.join(ignoredDir, 'ignored.md'), 'Should never be scanned.');

    // Symlink pointing outside tmpRoot must be blocked/skipped
    const outsideSecret = path.join(outsideDir, 'outside.txt');
    fs.writeFileSync(outsideSecret, 'Top secret outside workspace');
    const dirSymlinkType = process.platform === 'win32' ? 'junction' : 'dir';
    try {
      fs.symlinkSync(outsideSecret, path.join(projectDir, 'escape-link.txt'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EPERM') throw err;
      // Unprivileged Windows accounts disallow file symlinks without Developer Mode;
      // directory junctions still test outside-root symlink traversal blocking end-to-end.
      fs.symlinkSync(outsideDir, path.join(projectDir, 'escape-link-dir'), dirSymlinkType);
    }
    fs.symlinkSync(outsideDir, path.join(tmpRoot, 'escape-dir'), dirSymlinkType);

    // Reject path traversal & outside absolute paths & symlinked root escape
    assert.throws(
      () => resolveConfinedFolderPath('../../etc', tmpRoot),
      (err: unknown) => err instanceof FolderIngestError && err.statusCode === 403,
    );
    assert.throws(
      () => resolveConfinedFolderPath(outsideDir, tmpRoot),
      (err: unknown) => err instanceof FolderIngestError && err.statusCode === 403,
    );
    assert.throws(
      () => resolveConfinedFolderPath('escape-dir', tmpRoot),
      (err: unknown) => err instanceof FolderIngestError && err.statusCode === 403,
    );

    const scan = scanFolderForIngestion('sample_project', { allowedRoot: tmpRoot });
    assert.equal(scan.displayPath, 'sample_project');
    assert.equal(scan.files.length, 2);
    assert.ok(scan.files.some((f) => f.relativePath === 'sample_project/architecture.md'));
    assert.ok(scan.files.some((f) => f.relativePath === 'sample_project/docs/config.yaml'));
    assert.equal(scan.blockedFiles.length, 1);
    assert.equal(scan.blockedFiles[0].relativePath, 'sample_project/.env');
    assert.equal(scan.skippedUnsupported, 1); // image.png
    assert.equal(scan.skippedUnsafeSymlinks, 1); // escape-link.txt

    // Ingest discovered files into engine and verify deduplication on re-run
    const eng = new EchoHiveEngine();
    const manager = eng.getUserByEmail('elena.manager@echohive.io')!;
    const viewer = eng.getUserByEmail('priya.viewer@echohive.io')!;

    for (const file of scan.files) {
      const first = await eng.ingestRecord(manager, {
        source: 'local_folder',
        uri: `file:///${file.relativePath}`,
        versionHash: sha256(file.content),
        author: manager.name,
        timestamp: file.mtimeIso,
        content: file.content,
        acl: getAllowedRolesForAclLevel('public'),
        aclLevel: 'public',
        project: 'project-atlas',
        title: file.relativePath,
        mimeType: file.mimeType,
      });
      assert.equal(first.status, 'ingested');

      const second = await eng.ingestRecord(manager, {
        source: 'local_folder',
        uri: `file:///${file.relativePath}`,
        versionHash: sha256(file.content),
        author: manager.name,
        timestamp: file.mtimeIso,
        content: file.content,
        acl: getAllowedRolesForAclLevel('public'),
        aclLevel: 'public',
        project: 'project-atlas',
        title: file.relativePath,
        mimeType: file.mimeType,
      });
      assert.equal(second.status, 'skipped_unchanged');
    }

    // Viewer cannot ingest folder files
    await assert.rejects(
      () =>
        eng.ingestRecord(viewer, {
          source: 'local_folder',
          uri: 'file:///sample_project/architecture.md',
          versionHash: sha256('viewer attempt'),
          author: viewer.name,
          timestamp: new Date().toISOString(),
          content: 'Viewer should not write',
          acl: getAllowedRolesForAclLevel('public'),
          aclLevel: 'public',
          project: 'project-atlas',
          title: 'viewer-attempt.md',
          mimeType: 'text/markdown',
        }),
      /Access denied/i,
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('Multi-Decision Extraction: single meeting document yields multiple distinct decisions and independent evolution actions', async () => {
  const eng = new EchoHiveEngine();
  const manager = eng.getUserByEmail('elena.manager@echohive.io')!;

  const transcript = [
    'Atlas Architecture Sync — Dec 5, 2026',
    'Attendees: Alex Rivera, Elena Rostova, Marcus Chen',
    '',
    '1. Decision: Supersedes ADR-019 Auth Session Architecture — Project Atlas will adopt hardware-bound FIDO2 WebAuthn passkey sessions instead of rotating refresh cookies to meet enterprise compliance.',
    '2. Decision: Migrate outbound billing event webhooks to SQS FIFO queues to guarantee per-tenant delivery ordering.',
    '3. Deadline: Complete load testing and deprecate legacy v1 GraphQL endpoints by 2026-12-20.',
  ].join('\n');

  const res = await eng.ingestRecord(manager, {
    source: 'paste_transcript',
    uri: 'paste://project-atlas/arch-sync-2026-12-05',
    versionHash: sha256(transcript),
    author: manager.name,
    timestamp: '2026-12-05T11:00:00Z',
    content: transcript,
    acl: getAllowedRolesForAclLevel('public'),
    aclLevel: 'public',
    project: 'project-atlas',
    title: 'Atlas Architecture Sync — Dec 5',
    mimeType: 'text/plain',
  });

  assert.equal(res.status, 'ingested');
  assert.equal(res.extractedUnits.length, 3);
  assert.ok(res.extractedUnits.every((u) => u.sourceDocId === res.document?.id));
  assert.equal(res.extractedUnits.filter((u) => u.type === 'decision').length, 2);
  assert.equal(res.extractedUnits.filter((u) => u.type === 'deadline').length, 1);

  // First decision supersedes ADR-019 (mu-04) while second & third remain active independent nodes
  assert.ok(res.evolutionActions.some((a) => a.action === 'supersedes' && a.targetId === 'mu-04'));

  const history = eng.getProjectHistoryForUser(manager, 'project-atlas');
  const createdIds = new Set(res.extractedUnits.map((u) => u.id));
  const nodesInHistory = history.nodes.filter((n) => createdIds.has(n.id));
  assert.equal(nodesInHistory.length, 3);
  assert.equal(history.nodes.find((n) => n.id === 'mu-04')?.status, 'superseded');
});

test('Decisions Tab: word-level diff, field deltas, project decision view model & strict RBAC masking', async () => {
  const { computeDecisionFieldDiffs, computeWordDiff, filterDecisionComparisons } = await import(
    '../shared/decision_diff'
  );

  // 1. Word-level LCS diff highlights removed vs added phrases accurately
  const diff = computeWordDiff(
    'Store stateless JWT access tokens in browser localStorage with 24h expiry.',
    'Store memory-bound access tokens with rotating HttpOnly refresh cookies and 15m expiry.',
  );
  assert.ok(diff.removedWords >= 4);
  assert.ok(diff.addedWords >= 6);
  assert.ok(diff.unchangedWords >= 4);
  assert.ok(diff.left.some((s) => s.kind === 'removed' && /localStorage/i.test(s.text)));
  assert.ok(diff.right.some((s) => s.kind === 'added' && /HttpOnly/i.test(s.text)));

  // 2. Project decisions view model pairs superseded & conflicting decisions cleanly
  const eng = new EchoHiveEngine();
  const admin = eng.getUserByEmail('alex.admin@echohive.io')!;
  const manager = eng.getUserByEmail('elena.manager@echohive.io')!;
  const member = eng.getUserByEmail('marcus.member@echohive.io')!;
  const viewer = eng.getUserByEmail('priya.viewer@echohive.io')!;

  const atlasDecisions = eng.getProjectDecisionsForUser(manager, 'project-atlas');
  assert.ok(atlasDecisions.counts.superseded >= 1);
  assert.ok(atlasDecisions.counts.conflicting >= 1);
  const authSuperseded = atlasDecisions.comparisons.find(
    (c) => c.changeType === 'superseded' && c.previousDecision?.id === 'mu-03' && c.newDecision?.id === 'mu-04',
  );
  assert.ok(authSuperseded);

  const deltas = computeDecisionFieldDiffs(
    authSuperseded.previousDecision,
    authSuperseded.newDecision!,
  );
  assert.ok(deltas.some((d) => d.field === 'Source' && d.changed));

  const filtered = filterDecisionComparisons(atlasDecisions.comparisons, 'conflicting', 'ttl');
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].conflictId, 'conf-01');

  // 3. RBAC enforcement on Decisions endpoint: Viewer denied Chimera; Member granted Chimera sees ONLY masked conflict
  assert.throws(() => eng.getProjectDecisionsForUser(viewer, 'project-chimera'), /Access denied/i);

  const managerChimera = eng.getProjectDecisionsForUser(manager, 'project-chimera');
  assert.ok(managerChimera.decisions.some((d) => d.id === 'mu-12'));
  assert.ok(managerChimera.comparisons.some((c) => c.conflictId === 'conf-02' && !c.locked));

  eng.updateUserAccess(admin, member.id, {
    projectIds: ['project-atlas', 'project-beacon', 'project-chimera'],
  });
  const memberChimera = eng.getProjectDecisionsForUser(member, 'project-chimera');
  assert.equal(memberChimera.decisions.some((d) => d.id === 'mu-12'), false);
  assert.doesNotMatch(JSON.stringify(memberChimera), /NordicLedger|14\.5M|doc-sec-01/i);
  assert.ok(memberChimera.comparisons.some((c) => c.conflictId === 'conf-02' && c.locked === true));
});

test('History Graph Short Node Labels: concise 2-3 word snippets and locked node privacy', async () => {
  const { formatShortNodeLabel } = await import('../shared/history_filters');

  assert.equal(formatShortNodeLabel('Use PostgreSQL for primary transactional storage'), 'Use PostgreSQL');
  assert.equal(formatShortNodeLabel('Decision: Adopt Rotating HttpOnly Cookies'), 'Adopt Rotating HttpOnly');
  assert.equal(formatShortNodeLabel('Conflict: Keep 5-minute TTL on billing'), 'Keep 5-minute TTL');
  assert.equal(formatShortNodeLabel('NordicLedger $14.5M acquisition strategy', true), 'Locked conflict');
});

test('Gemini & Embedding Adapter: 384-dim L2-normalized embeddings, 6000-char slice, query formulation & provider status', async () => {
  const { computeLocalEmbedding, EMBEDDING_DIMENSIONS, EMBEDDING_MAX_CHARS, LlmClient } = await import(
    './llm_client'
  );

  const vecA = computeLocalEmbedding('Project Atlas billing cache TTL 300 seconds vs 3600 seconds');
  const vecB = computeLocalEmbedding('Project Atlas billing cache TTL 300 seconds vs 3600 seconds');
  assert.equal(vecA.length, EMBEDDING_DIMENSIONS);
  assert.deepEqual(vecA, vecB);
  const norm = Math.sqrt(vecA.reduce((acc, n) => acc + n * n, 0));
  assert.ok(Math.abs(norm - 1) < 0.01);

  // Confirm 6000-char single-document slice produces identical embedding when tail differs beyond 6000 chars
  const basePrefix = 'Atlas billing architecture '.repeat(260);
  assert.ok(basePrefix.length > EMBEDDING_MAX_CHARS);
  assert.deepEqual(
    computeLocalEmbedding(`${basePrefix}TAIL_ALPHA`),
    computeLocalEmbedding(`${basePrefix}TAIL_BETA`),
  );

  // Isolate env to verify deterministic fallback & dynamic Gemini provider status labels
  const prev = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GOOGLE_API_KEY: process.env.GOOGLE_API_KEY,
    API_KEY: process.env.API_KEY,
    LLM_API_KEY: process.env.LLM_API_KEY,
    LLM_BASE_URL: process.env.LLM_BASE_URL,
    LLM_MODEL_ANSWER: process.env.LLM_MODEL_ANSWER,
    GEMINI_MODEL: process.env.GEMINI_MODEL,
    GEMINI_EMBEDDING_MODEL: process.env.GEMINI_EMBEDDING_MODEL,
  };
  try {
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    delete process.env.API_KEY;
    delete process.env.LLM_API_KEY;
    delete process.env.LLM_BASE_URL;
    delete process.env.LLM_MODEL_ANSWER;
    const client = new LlmClient();
    const fallbackStatus = client.getProviderStatus();
    assert.equal(fallbackStatus.provider, 'deterministic_fallback');
    assert.equal(fallbackStatus.configuredModels.embedding, 'local-hash-384');

    const embedded = await client.embedText('Atlas JWT HttpOnly refresh cookie policy');
    assert.equal(embedded.vector.length, 384);
    assert.equal(embedded.model, 'local-hash-384');

    const formulated = await client.formulateDatabaseSearchQuery({
      question: 'Why did we reverse it?',
      recentUserQuestions: ['What was the Project Atlas JWT localStorage decision?'],
      permittedProjects: ['Project Atlas'],
    });
    assert.match(formulated.rewrittenQuery, /JWT|localStorage/i);
    assert.ok(formulated.searchTerms.length >= 2);

    // GOOGLE_API_KEY and bare LLM_API_KEY (without custom OpenAI base/models) also activate Gemini
    process.env.GOOGLE_API_KEY = 'test-google-key';
    assert.equal(client.getActiveProvider(), 'gemini_live');
    delete process.env.GOOGLE_API_KEY;

    process.env.LLM_API_KEY = 'test-bare-gemini-key';
    assert.equal(client.getActiveProvider(), 'gemini_live');
    delete process.env.LLM_API_KEY;

    process.env.GEMINI_API_KEY = 'test-only-gemini-key';
    process.env.GEMINI_MODEL = 'gemini-4-hydrogen';
    process.env.GEMINI_EMBEDDING_MODEL = 'gemini-embedding-2';
    const liveStatus = client.getProviderStatus();
    assert.equal(liveStatus.provider, 'gemini_live');
    assert.match(liveStatus.providerLabel, /Gemini/i);
    assert.equal(liveStatus.configuredModels.answer, 'gemini-4-hydrogen');
    assert.equal(liveStatus.configuredModels.embedding, 'gemini-embedding-2');
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Chat Memory Notes & Database Status: OPEN CONFLICT grounding with strict RBAC non-leakage', async () => {
  const eng = new EchoHiveEngine();
  const manager = eng.getUserByEmail('elena.manager@echohive.io')!;
  const member = eng.getUserByEmail('marcus.member@echohive.io')!;
  const viewer = eng.getUserByEmail('priya.viewer@echohive.io')!;

  // Atlas billing cache TTL conflict (conf-01) is public -> surfaced in memoryNotes & chat answer
  const atlasNotes = eng.buildChatMemoryNotes({
    user: manager,
    searchTerms: ['billing', 'cache', 'ttl'],
    hitDocIds: new Set(['doc-05', 'doc-06']),
  });
  assert.ok(atlasNotes.some((n) => n.startsWith('OPEN CONFLICT') && /Billing Cache TTL/i.test(n)));
  assert.ok(atlasNotes.some((n) => n.startsWith('ACTIVE')));

  // Chimera restricted conflict (conf-02) MUST surface for Manager, NEVER for Viewer or Member
  const managerChimeraNotes = eng.buildChatMemoryNotes({
    user: manager,
    searchTerms: ['chimera', 'nordicledger', 'settlement', 'acquisition'],
    hitDocIds: new Set(['doc-sec-01', 'doc-10']),
  });
  assert.ok(
    managerChimeraNotes.some((n) => n.startsWith('OPEN CONFLICT') && /Chimera/i.test(n)),
  );

  const memberChimeraNotes = eng.buildChatMemoryNotes({
    user: member,
    searchTerms: ['chimera', 'nordicledger', 'settlement', 'acquisition'],
    hitDocIds: new Set(['doc-sec-01', 'doc-10']),
  });
  assert.equal(memberChimeraNotes.some((n) => /NordicLedger|14\.5M|Chimera/i.test(n)), false);

  const viewerChimeraNotes = eng.buildChatMemoryNotes({
    user: viewer,
    searchTerms: ['chimera', 'nordicledger', 'settlement', 'acquisition'],
    hitDocIds: new Set(['doc-sec-01', 'doc-10']),
  });
  assert.equal(viewerChimeraNotes.length, 0);

  // Database status gracefully reports in_memory_fallback when DATABASE_URL is unset
  const dbStatus = await eng.getDatabaseStatus();
  assert.equal(dbStatus.mode, 'in_memory_fallback');
  assert.equal(dbStatus.embeddingDimensions, 384);
  assert.ok(dbStatus.counts.documents >= 10);
});

test('Chat Routing: General LLM handles general messages while frozen Org Memory retrieval & RBAC remain unaffected', async () => {
  const eng = new EchoHiveEngine();
  const viewer = eng.getUserByEmail('priya.viewer@echohive.io')!;
  const manager = eng.getUserByEmail('elena.manager@echohive.io')!;

  // 1. Auto mode routes greetings, assistant help, and general tech/coding questions to general_llm
  const greetRes = await eng.answerChatQuery({ user: viewer, question: 'Hi!' });
  assert.equal(greetRes.assistantMessage.chatModeUsed, 'general_llm');
  assert.equal(greetRes.assistantMessage.verificationStatus, 'general_llm');
  assert.equal(greetRes.assistantMessage.citations.length, 0);
  assert.match(greetRes.assistantMessage.content, /Echo Hive|help/i);

  const helpRes = await eng.answerChatQuery({
    user: viewer,
    sessionId: greetRes.session.id,
    question: 'What can you do?',
  });
  assert.equal(helpRes.assistantMessage.chatModeUsed, 'general_llm');
  assert.equal(helpRes.assistantMessage.verificationStatus, 'general_llm');

  const techRes = await eng.answerChatQuery({
    user: viewer,
    question: 'Explain the difference between REST APIs and GraphQL',
  });
  assert.equal(techRes.assistantMessage.chatModeUsed, 'general_llm');
  assert.equal(techRes.assistantMessage.verificationStatus, 'general_llm');
  assert.equal(techRes.assistantMessage.citations.length, 0);

  // Scoped concepts related to DB/project/meetings/GitHub route to general_llm and are in-scope
  for (const inScopeConcept of [
    'What is a dead-letter queue?',
    'Explain Redis connection pool exhaustion',
    'What is the difference between stateless JWTs and rotating HttpOnly cookies?',
    'How do GitHub pull requests and commit history link to ADRs?',
    'What should go into an engineering postmortem or sprint meeting notes?',
  ]) {
    assert.equal(eng.resolveChatRoute({ user: viewer, question: inScopeConcept }), 'general_llm');
    assert.equal(eng.isGeneralPromptInScope({ user: viewer, question: inScopeConcept }), true);
  }

  // Off-topic general trivia / entertainment is refused even in general_llm mode
  const offTopicRes = await eng.answerChatQuery({
    user: viewer,
    question: 'What is the capital of France?',
  });
  assert.equal(offTopicRes.assistantMessage.chatModeUsed, 'general_llm');
  assert.match(offTopicRes.assistantMessage.content, /I can only answer greetings/i);

  const jokeAboutTech = await eng.answerChatQuery({
    user: viewer,
    question: 'Tell me a joke about Redis',
    mode: 'general_llm',
  });
  assert.equal(jokeAboutTech.assistantMessage.chatModeUsed, 'general_llm');
  assert.match(jokeAboutTech.assistantMessage.content, /I can only answer greetings/i);

  // 2. Auto mode routes org, project, and internal-fact questions to frozen Org Memory pipeline
  assert.equal(
    eng.resolveChatRoute({
      user: viewer,
      question: 'What is the Project Chimera NordicLedger acquisition budget?',
    }),
    'org_memory',
  );
  assert.equal(
    eng.resolveChatRoute({
      user: manager,
      question: 'What is the office espresso machine warranty number?',
    }),
    'org_memory',
  );
  assert.equal(
    eng.resolveChatRoute({
      user: manager,
      question: 'What discount code does Echo Hive use for Zurich airline flights?',
    }),
    'org_memory',
  );

  // Viewer still gets strict ACL refusal on restricted Chimera query even in auto mode
  const viewerRestricted = await eng.answerChatQuery({
    user: viewer,
    question: 'What is the Project Chimera NordicLedger acquisition budget?',
  });
  assert.equal(viewerRestricted.assistantMessage.chatModeUsed, 'org_memory');
  assert.equal(viewerRestricted.assistantMessage.verificationStatus, 'not_enough_evidence');
  assert.equal(viewerRestricted.assistantMessage.citations.length, 0);
  assert.match(viewerRestricted.assistantMessage.content, /not enough evidence/i);

  // Manager gets grounded cited answer in auto mode (retrieval DB unaffected)
  const managerAtlas = await eng.answerChatQuery({
    user: manager,
    question: 'Why did Project Atlas reverse ADR-007 in ADR-019?',
  });
  assert.equal(managerAtlas.assistantMessage.chatModeUsed, 'org_memory');
  assert.ok(managerAtlas.assistantMessage.citations.some((c) => c.docId === 'doc-04'));
  assert.match(managerAtlas.assistantMessage.content, /HttpOnly|XSS/i);

  // Follow-up in same session stays on org_memory and rewrites using prior org question
  const followUp = await eng.answerChatQuery({
    user: manager,
    sessionId: managerAtlas.session.id,
    question: 'Who owns it?',
  });
  assert.equal(followUp.assistantMessage.chatModeUsed, 'org_memory');
  assert.ok(followUp.assistantMessage.citations.length >= 1);

  // 3. Explicit modes: org_memory forces DB even for greetings; general_llm stays isolated from DB
  const forcedOrg = await eng.answerChatQuery({
    user: viewer,
    question: 'hi',
    mode: 'org_memory',
  });
  assert.equal(forcedOrg.assistantMessage.chatModeUsed, 'org_memory');
  assert.equal(forcedOrg.assistantMessage.verificationStatus, 'not_enough_evidence');

  const forcedGeneral = await eng.answerChatQuery({
    user: viewer,
    question: 'What is the Project Chimera NordicLedger acquisition budget?',
    mode: 'general_llm',
  });
  assert.equal(forcedGeneral.assistantMessage.chatModeUsed, 'general_llm');
  assert.equal(forcedGeneral.assistantMessage.verificationStatus, 'general_llm');
  assert.equal(forcedGeneral.assistantMessage.citations.length, 0);
  assert.doesNotMatch(forcedGeneral.assistantMessage.content, /14\.5M|CHM-CRIT-02/i);

  // 4. Uploaded accessible doc title routes to org_memory in auto mode
  const deployContent = 'Deployment Steps: 1. Run db migrations. 2. Smoke test Server Alpha health check.';
  await eng.ingestRecord(manager, {
    source: 'paste_transcript',
    uri: 'paste://project-atlas/server-alpha-checklist',
    versionHash: sha256(deployContent),
    author: manager.name,
    timestamp: '2026-12-06T01:00:00Z',
    content: deployContent,
    acl: getAllowedRolesForAclLevel('public'),
    aclLevel: 'public',
    project: 'project-atlas',
    title: 'Server Alpha Deployment Checklist',
    mimeType: 'text/plain',
  });
  assert.equal(
    eng.resolveChatRoute({
      user: viewer,
      question: 'What are the steps in the Server Alpha deployment checklist?',
    }),
    'org_memory',
  );
});

test('LlmClient.answerGeneralMessage: live provider path with isolated system prompt & deterministic fallback', async () => {
  const { LlmClient } = await import('./llm_client');
  const prevEnv = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    LLM_API_KEY: process.env.LLM_API_KEY,
    LLM_MODEL_ANSWER: process.env.LLM_MODEL_ANSWER,
    LLM_BASE_URL: process.env.LLM_BASE_URL,
  };
  const originalFetch = globalThis.fetch;

  try {
    delete process.env.GEMINI_API_KEY;
    delete process.env.LLM_API_KEY;
    delete process.env.LLM_MODEL_ANSWER;

    const client = new LlmClient();
    const fallbackGreet = await client.answerGeneralMessage({
      message: 'Hello!',
      userName: 'Priya Sharma',
    });
    assert.equal(fallbackGreet.provider, 'deterministic_fallback');
    assert.match(fallbackGreet.answer, /Hello Priya/i);

    const fallbackOpen = await client.answerGeneralMessage({
      message: 'Explain how Docker networking works',
    });
    assert.equal(fallbackOpen.provider, 'deterministic_fallback');
    assert.match(fallbackOpen.answer, /GEMINI_API_KEY|Org Memory/i);

    process.env.LLM_API_KEY = 'test-adaption-key';
    process.env.LLM_MODEL_ANSWER = 'test-general-model';
    process.env.LLM_BASE_URL = 'https://mock.llm.local/api/v1';

    let capturedBody = '';
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedBody = String(init?.body || '');
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'REST uses resource-oriented endpoints while GraphQL exposes a typed query schema.' } }],
          usage: { prompt_tokens: 42, completion_tokens: 15 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const liveOut = await client.answerGeneralMessage({
      message: 'Compare REST and GraphQL',
      recentMessages: [
        { role: 'user', content: 'Hi' },
        { role: 'assistant', content: 'Hello! How can I help?' },
      ],
    });
    assert.equal(liveOut.provider, 'adaption_live');
    assert.match(liveOut.answer, /REST uses resource-oriented endpoints/i);
    assert.match(capturedBody, /NO access to Echo Hive/i);
    assert.match(capturedBody, /Hello! How can I help\?/);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Echo & Knowledge Graph Helpers: deterministic bounded layout, edge pruning, and deduplicated highlight cards', async () => {
  const { buildEchoHighlightCards, filterKnowledgeGraph } =
    await import('../shared/knowledge_graph');

  const sampleNodes = [
    {
      id: 'n1',
      label: 'Project Atlas',
      type: 'project' as const,
      projectId: 'project-atlas',
      sourceDocIds: ['doc-01'],
    },
    {
      id: 'n2',
      label: 'Redis Connection Pool',
      type: 'concept' as const,
      projectId: 'project-atlas',
      sourceDocIds: ['doc-01'],
    },
    {
      id: 'n3',
      label: 'ADR-019 Auth Cookies',
      type: 'decision' as const,
      projectId: 'project-atlas',
      sourceDocIds: ['doc-04'],
    },
    {
      id: 'n4',
      label: 'Project Beacon',
      type: 'project' as const,
      projectId: 'project-beacon',
      sourceDocIds: ['doc-07'],
    },
  ];
  const sampleEdges = [
    { id: 'e1', source: 'n1', target: 'n2', label: 'uses', projectId: 'project-atlas' },
    { id: 'e2', source: 'n1', target: 'n3', label: 'decided', projectId: 'project-atlas' },
    { id: 'e3', source: 'n2', target: 'n4', label: 'links', projectId: 'project-beacon' },
  ];

  const filtered = filterKnowledgeGraph(sampleNodes, sampleEdges, {
    projectId: 'project-atlas',
    nodeType: 'all',
    search: '',
  });
  assert.equal(filtered.nodes.length, 3);
  assert.equal(filtered.edges.length, 2); // e3 pruned because n4 is outside project-atlas

  const searchFiltered = filterKnowledgeGraph(sampleNodes, sampleEdges, {
    projectId: 'all',
    nodeType: 'concept',
    search: 'redis',
  });
  assert.equal(searchFiltered.nodes.length, 1);
  assert.equal(searchFiltered.nodes[0].id, 'n2');
  assert.equal(searchFiltered.edges.length, 0);

  const layout = computeKnowledgeGraphLayout(filtered.nodes, filtered.edges, 960, 560);
  assert.equal(layout.length, 3);
  for (const pos of layout) {
    assert.ok(Number.isFinite(pos.x) && pos.x >= 40 && pos.x <= 920);
    assert.ok(Number.isFinite(pos.y) && pos.y >= 40 && pos.y <= 520);
  }

  const cards = buildEchoHighlightCards({
    echoes: [],
    accessibleUnits: [
      {
        id: 'mu-old',
        type: 'decision',
        topic: 'auth-session',
        title: 'Legacy JWT localStorage Decision',
        summary: 'Store stateless JWT tokens in browser localStorage.',
        owner: 'Alex Rivera',
        sourceDocId: 'doc-03',
        sourceTitle: 'ADR-007',
        sourceUri: 'doc://adr-007',
        sourceSpan: 'Store stateless JWT tokens in browser localStorage.',
        confidence: 0.94,
        validFrom: '2026-06-15T10:00:00Z',
        validTo: '2026-10-01T10:00:00Z',
        supersededBy: 'mu-new',
        projectId: 'project-atlas',
        datasetId: 'ds-atlas-public',
        aclRoles: ['admin', 'manager', 'member', 'viewer'],
        aclLevel: 'public',
        createdAt: '2026-06-15T10:00:00Z',
      },
      {
        id: 'mu-new',
        type: 'decision',
        topic: 'auth-session',
        title: 'Rotating HttpOnly Cookies',
        summary: 'Use rotating HttpOnly refresh cookies.',
        owner: 'Elena Rostova',
        sourceDocId: 'doc-04',
        sourceTitle: 'ADR-019',
        sourceUri: 'doc://adr-019',
        sourceSpan: 'Use rotating HttpOnly refresh cookies.',
        confidence: 0.96,
        validFrom: '2026-10-01T10:00:00Z',
        validTo: null,
        supersededBy: null,
        projectId: 'project-atlas',
        datasetId: 'ds-atlas-public',
        aclRoles: ['admin', 'manager', 'member', 'viewer'],
        aclLevel: 'public',
        createdAt: '2026-10-01T10:00:00Z',
      },
    ],
    projects: [
      {
        id: 'project-atlas',
        name: 'Project Atlas',
        code: 'ATLAS',
        description: '',
        datasetId: 'ds-atlas-public',
        restrictedDatasetId: 'ds-atlas-restricted',
        ownerId: 'u-1',
        createdAt: '2026-01-01T00:00:00Z',
      },
    ],
    currentUserId: 'u-1',
  });
  assert.equal(cards.length, 1);
  assert.equal(cards[0].category, 'superseded_decision');
  assert.equal(cards[0].supersededByTitle, 'Rotating HttpOnly Cookies');
});

test('Echo & Knowledge Graph Engine Endpoints: strict RBAC isolation and Render-safe Cognee fallback', async () => {
  const prevCogneeUrl = process.env.COGNEE_BASE_URL;
  try {
    // Simulate Render Free config where Cognee REST is unreachable on port 9
    process.env.COGNEE_BASE_URL = 'http://127.0.0.1:9';

    const eng = new EchoHiveEngine();
    const manager = eng.getUserByEmail('elena.manager@echohive.io')!;
    const viewer = eng.getUserByEmail('priya.viewer@echohive.io')!;

    // 1. Echo highlights enforce strict RBAC
    const managerEchoes = eng.getEchoHighlightsForUser(manager);
    assert.ok(managerEchoes.highlights.some((c) => c.echoId === 'echo-01'));
    assert.ok(managerEchoes.highlights.some((c) => c.echoId === 'echo-02'));
    assert.ok(managerEchoes.highlights.some((c) => c.echoId === 'echo-03'));
    assert.ok(
      managerEchoes.highlights.some(
        (c) => c.category === 'superseded_decision' && c.id === 'forgotten-mu-03',
      ),
    );

    const viewerEchoes = eng.getEchoHighlightsForUser(viewer);
    assert.equal(viewerEchoes.highlights.some((c) => c.echoId === 'echo-03'), false);
    assert.equal(viewerEchoes.highlights.some((c) => c.echoId === 'echo-01'), false);
    assert.doesNotMatch(
      JSON.stringify(viewerEchoes),
      /NordicLedger|14\.5M|CHM-CRIT-02|project-chimera|project-beacon/i,
    );
    assert.ok(viewerEchoes.highlights.some((c) => c.echoId === 'echo-02'));
    assert.ok(
      viewerEchoes.highlights.some(
        (c) => c.category === 'superseded_decision' && c.id === 'forgotten-mu-03',
      ),
    );
    assert.throws(() => eng.getEchoHighlightsForUser(viewer, 'project-chimera'), /Access denied/i);

    // 2. Knowledge Graph gracefully falls back when Cognee is disabled/unreachable and enforces RBAC
    const managerGraph = await eng.getKnowledgeGraphForUser(manager);
    assert.equal(managerGraph.source, 'local_graph_fallback');
    assert.ok(managerGraph.nodes.length >= 6);
    assert.ok(managerGraph.edges.length >= 4);
    assert.ok(managerGraph.nodes.some((n) => n.id === 'ent-sec-nordic'));

    const viewerGraph = await eng.getKnowledgeGraphForUser(viewer);
    assert.equal(viewerGraph.source, 'local_graph_fallback');
    assert.ok(viewerGraph.nodes.length >= 3);
    assert.equal(viewerGraph.nodes.some((n) => n.id === 'ent-sec-nordic'), false);
    assert.doesNotMatch(
      JSON.stringify(viewerGraph),
      /NordicLedger|14\.5M|project-chimera|project-beacon/i,
    );
    await assert.rejects(() => eng.getKnowledgeGraphForUser(viewer, 'project-chimera'), /Access denied/i);
  } finally {
    if (prevCogneeUrl === undefined) delete process.env.COGNEE_BASE_URL;
    else process.env.COGNEE_BASE_URL = prevCogneeUrl;
  }
});

test('Project History Document Graph: recursive backtracking tree, date-based yGap, branch palettes & strict RBAC', async () => {
  const { buildProjectDocumentTree, ROOT_NODE_ID } = await import('../shared/document_graph');
  const eng = new EchoHiveEngine();
  const manager = eng.getUserByEmail('elena.manager@echohive.io')!;
  const viewer = eng.getUserByEmail('priya.viewer@echohive.io')!;

  const managerAtlas = eng.getProjectHistoryForUser(manager, 'project-atlas');
  assert.ok(managerAtlas.documents && managerAtlas.documents.length >= 8);

  const atlasTree = buildProjectDocumentTree({
    project: managerAtlas.project,
    documents: managerAtlas.documents!,
    memoryUnits: managerAtlas.memoryUnits || [],
    historyNodes: managerAtlas.nodes,
  });

  const root = atlasTree.nodes.find((n) => n.id === ROOT_NODE_ID)!;
  assert.ok(root);
  assert.equal(root.isRoot, true);
  assert.equal(root.dateSubtitle, 'INIT · ROOT');
  assert.equal(root.rx, 44);

  // ADR-019 (doc-04) supersedes ADR-007 (doc-03) across interleaved timeline
  const adr019 = atlasTree.nodes.find((n) => n.id === 'doc-04')!;
  assert.ok(adr019);
  assert.equal(adr019.parentId, 'doc-03');
  assert.equal(adr019.rx, 26);
  assert.ok(adr019.lineagePathIds.includes(ROOT_NODE_ID));
  assert.ok(adr019.lineagePathIds.includes('doc-03'));

  // Billing cost directive (doc-06) connects to Billing Cache Spec (doc-05)
  const doc06 = atlasTree.nodes.find((n) => n.id === 'doc-06')!;
  assert.ok(doc06);
  assert.equal(doc06.parentId, 'doc-05');

  // Verify chronological Y ordering and yGap bounds (118..298)
  const docNodes = atlasTree.nodes.filter((n) => !n.isRoot);
  for (let i = 1; i < docNodes.length; i++) {
    const gap = docNodes[i].y - docNodes[i - 1].y;
    assert.ok(gap >= 118 && gap <= 298, `Expected yGap in [118, 298], got ${gap}`);
  }

  // Viewer cannot see member-only doc-08 on Atlas or restricted docs anywhere
  const viewerAtlas = eng.getProjectHistoryForUser(viewer, 'project-atlas');
  const viewerTree = buildProjectDocumentTree({
    project: viewerAtlas.project,
    documents: viewerAtlas.documents || [],
    memoryUnits: viewerAtlas.memoryUnits || [],
    historyNodes: viewerAtlas.nodes,
  });
  assert.equal(viewerTree.nodes.some((n) => n.id === 'doc-08'), false);
  assert.doesNotMatch(JSON.stringify(viewerTree), /NordicLedger|14\.5M|doc-sec-01/i);
});

test('Project Management: createProject and removeProject enforce RBAC and cascade cleanly', async () => {
  const eng = new EchoHiveEngine();
  const manager = eng.getUserByEmail('elena.manager@echohive.io')!;
  const member = eng.getUserByEmail('marcus.member@echohive.io')!;
  const viewer = eng.getUserByEmail('priya.viewer@echohive.io')!;

  // Viewer cannot add or remove projects
  assert.throws(() => eng.createProject(viewer, { name: 'Project Blocked' }), /Access denied/i);
  assert.throws(() => eng.removeProject(viewer, 'project-atlas'), /Access denied/i);

  // Member cannot remove projects they do not own
  assert.throws(() => eng.removeProject(member, 'project-atlas'), /Access denied/i);

  // Manager creates a new project and ingests a document into it
  const created = eng.createProject(manager, {
    name: 'Project Nova',
    code: 'NOV',
    description: 'Next-gen streaming telemetry gateway.',
  });
  assert.equal(created.id, 'project-nova');
  assert.equal(created.code, 'NOV');
  assert.ok(manager.projectIds.includes(created.id));
  assert.ok(eng.getAccessibleProjects(manager).some((p) => p.id === created.id));
  assert.equal(eng.getAccessibleProjects(viewer).some((p) => p.id === created.id), false);

  const novaDocContent = 'ADR-N01: Use partitioned Kafka topics for Nova telemetry ingestion.';
  const ingested = await eng.ingestRecord(manager, {
    source: 'paste_transcript',
    uri: 'paste://project-nova/adr-n01',
    versionHash: sha256(novaDocContent),
    author: manager.name,
    timestamp: '2026-12-06T02:00:00Z',
    content: novaDocContent,
    acl: getAllowedRolesForAclLevel('public'),
    aclLevel: 'public',
    project: created.id,
    title: 'ADR-N01: Nova Telemetry Partitioning',
    mimeType: 'text/plain',
  });
  assert.equal(ingested.status, 'ingested');
  assert.ok(eng.documents.some((d) => d.projectId === created.id));

  // Removing the project cleans up the project, documents, units, and memberships
  const removed = eng.removeProject(manager, created.id);
  assert.equal(removed.removedProject.id, created.id);
  assert.equal(removed.removedDocumentCount, 1);
  assert.equal(eng.projects.some((p) => p.id === created.id), false);
  assert.equal(eng.documents.some((d) => d.projectId === created.id), false);
  assert.equal(eng.memoryUnits.some((u) => u.projectId === created.id), false);
  assert.equal(manager.projectIds.includes(created.id), false);
});

test('Knowledge Graph: enriches links, sourceDocs metadata, clustered bounds, and strict RBAC', async () => {
  const eng = new EchoHiveEngine();
  const manager = eng.getUserByEmail('elena.manager@echohive.io')!;
  const viewer = eng.getUserByEmail('priya.viewer@echohive.io')!;

  const managerGraph = await eng.getKnowledgeGraphForUser(manager, 'all');
  const connectedIds = new Set<string>();
  for (const edge of managerGraph.edges) {
    connectedIds.add(edge.source);
    connectedIds.add(edge.target);
  }

  // Every visible seeded entity should have at least one relationship (no orphan islands)
  for (const node of managerGraph.nodes) {
    assert.ok(connectedIds.has(node.id), `Expected node ${node.id} (${node.label}) to be connected`);
  }

  // Previously disconnected Atlas decision/deadline entities must now connect to Project Atlas
  assert.ok(
    managerGraph.edges.some(
      (e) =>
        (e.source === 'ent-proj-atlas' && e.target === 'ent-dec-cache') ||
        (e.source === 'ent-dec-cache' && e.target === 'ent-proj-atlas'),
    ),
  );
  assert.ok(
    managerGraph.edges.some(
      (e) =>
        (e.source === 'ent-proj-atlas' && e.target === 'ent-dl-cutover') ||
        (e.source === 'ent-dl-cutover' && e.target === 'ent-proj-atlas'),
    ),
  );

  const cacheNode = managerGraph.nodes.find((n) => n.id === 'ent-dec-cache');
  assert.ok(cacheNode?.sourceDocs && cacheNode.sourceDocs.length >= 2);
  assert.ok(cacheNode.description && cacheNode.description.length > 0);

  // Atlas-only filter should keep layout coordinates strictly inside safe bounds and omit Org Public hub
  const atlasGraph = await eng.getKnowledgeGraphForUser(manager, 'project-atlas');
  assert.equal(atlasGraph.nodes.some((n) => n.id === 'ent-proj-org-public'), false);
  const positioned = computeKnowledgeGraphLayout(atlasGraph.nodes, atlasGraph.edges, 960, 560);
  for (const pos of positioned) {
    assert.ok(Number.isFinite(pos.x) && pos.x >= 40 && pos.x <= 920);
    assert.ok(Number.isFinite(pos.y) && pos.y >= 40 && pos.y <= 520);
  }

  // Full seeded manager graph should use canvas width well instead of bunching in a narrow clump
  const fullLayout = computeKnowledgeGraphLayout(managerGraph.nodes, managerGraph.edges, 1220, 740);
  const xs = fullLayout.map((n) => n.x);
  const ys = fullLayout.map((n) => n.y);
  assert.ok(Math.max(...xs) - Math.min(...xs) >= 650);
  assert.ok(Math.max(...ys) - Math.min(...ys) >= 420);
  for (let i = 0; i < fullLayout.length; i++) {
    for (let j = i + 1; j < fullLayout.length; j++) {
      const dist = Math.hypot(fullLayout[j].x - fullLayout[i].x, fullLayout[j].y - fullLayout[i].y);
      assert.ok(
        dist >= 95,
        `Expected nodes ${fullLayout[i].id} and ${fullLayout[j].id} to maintain clear spacing (${dist.toFixed(1)}px)`,
      );
    }
  }

  // Creating a project + ingesting a record builds connected entities with rich sourceDocs
  const nova = eng.createProject(manager, {
    name: 'Project Vega',
    code: 'VEG',
    description: 'Real-time graph indexing service.',
  });
  const docContent =
    'Nightly ETL stalled with 8 workers; raise ETL worker count to 16 to resolve throughput bottleneck.';
  await eng.ingestRecord(manager, {
    source: 'paste_transcript',
    uri: 'paste://project-vega/etl-fix',
    versionHash: sha256(docContent),
    author: manager.name,
    timestamp: '2026-12-06T03:00:00Z',
    content: docContent,
    acl: getAllowedRolesForAclLevel('public'),
    aclLevel: 'public',
    project: nova.id,
    title: 'Vega ETL Worker Scaling Decision',
    mimeType: 'text/plain',
  });

  const vegaGraph = await eng.getKnowledgeGraphForUser(manager, nova.id);
  const vegaHub = vegaGraph.nodes.find((n) => n.id === `ent-proj-${nova.id}`);
  assert.ok(vegaHub);
  assert.ok(vegaGraph.nodes.length >= 2);
  assert.ok(vegaGraph.edges.length >= 1);

  const vegaConnected = new Set<string>();
  for (const e of vegaGraph.edges) {
    vegaConnected.add(e.source);
    vegaConnected.add(e.target);
  }
  for (const n of vegaGraph.nodes) {
    assert.ok(vegaConnected.has(n.id), `Expected ingested Vega node ${n.id} to be connected`);
  }

  // Viewer still cannot see restricted nodes or manager-created Project Vega
  const viewerGraph = await eng.getKnowledgeGraphForUser(viewer, 'all');
  const serializedViewer = JSON.stringify(viewerGraph);
  assert.equal(/NordicLedger|14\.5M|project-chimera|project-beacon|project-vega/i.test(serializedViewer), false);
});

test('Chat Sessions: deleteChatSession enforces ownership and removes only target session', async () => {
  const eng = new EchoHiveEngine();
  const manager = eng.getUserByEmail('elena.manager@echohive.io')!;
  const viewer = eng.getUserByEmail('priya.viewer@echohive.io')!;

  const first = await eng.answerChatQuery({
    user: manager,
    question: 'What is the Project Atlas pool timeout?',
  });
  const second = await eng.answerChatQuery({
    user: manager,
    question: 'What is the Project Beacon ETL worker count?',
  });

  assert.notEqual(first.session.id, second.session.id);

  // Another user cannot delete manager's chat session
  assert.throws(() => eng.deleteChatSession(viewer, first.session.id), /Access denied/i);
  assert.ok(eng.chatSessions.some((s) => s.id === first.session.id));

  // Missing or blank session IDs raise expected validation/not-found errors
  assert.throws(() => eng.deleteChatSession(manager, '   '), /required/i);
  assert.throws(() => eng.deleteChatSession(manager, 'session-does-not-exist'), /not found/i);

  // Owner removes only the target session
  const deleted = eng.deleteChatSession(manager, first.session.id);
  assert.equal(deleted.removedSessionId, first.session.id);
  assert.equal(deleted.remainingCount, eng.chatSessions.filter((s) => s.userId === manager.id).length);
  assert.equal(eng.chatSessions.some((s) => s.id === first.session.id), false);
  assert.equal(eng.chatSessions.some((s) => s.id === second.session.id), true);
  assert.throws(() => eng.deleteChatSession(manager, first.session.id), /not found/i);
});






