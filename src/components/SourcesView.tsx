import React, { useEffect, useRef, useState } from 'react';
import { FolderInput, FolderOpen, Mic, MicOff, RefreshCw, ShieldCheck, TextCursorInput } from 'lucide-react';
import type { AclLevel, ConnectorId, ConnectorStatus, Project, PublicUser, SourceDocument, SttStatus } from '../shared/types';
import { apiFetch, formatDateTime } from '../lib/api';

interface SourcesViewProps {
  user: PublicUser;
}

interface SourcesPayload {
  documents: SourceDocument[];
  connectors: ConnectorStatus[];
  projects: Project[];
  stt?: SttStatus;
  sttConfigured: boolean;
  cognee: { mode: string; detail: string; reachable: boolean };
}

interface FolderIngestFileSummary {
  path: string;
  status: 'ingested' | 'skipped_unchanged' | 'blocked_secret' | 'failed';
  reason?: string;
  extractedUnitsCount: number;
  conflictsCount: number;
  echoesCount: number;
}

interface FolderIngestSummary {
  folderPath: string;
  projectId: string;
  aclLevel: AclLevel;
  totalScanned: number;
  ingestedCount: number;
  skippedUnchangedCount: number;
  blockedSecretCount: number;
  skippedUnsupportedCount: number;
  skippedTooLargeCount: number;
  failedCount: number;
  truncatedByLimit: boolean;
  files: FolderIngestFileSummary[];
}

const BROWSER_UPLOAD_EXTENSIONS = new Set([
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

export function SourcesView({ user }: SourcesViewProps) {
  const [data, setData] = useState<SourcesPayload | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Paste transcript form
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteProject, setPasteProject] = useState('project-atlas');
  const [pasteAcl, setPasteAcl] = useState<AclLevel>('public');
  const [pasteContent, setPasteContent] = useState('');
  const [submittingPaste, setSubmittingPaste] = useState(false);

  // Project folder path ingestion form
  const [folderPath, setFolderPath] = useState('');
  const [folderProject, setFolderProject] = useState('project-atlas');
  const [folderAcl, setFolderAcl] = useState<AclLevel>('public');
  const [ingestingFolder, setIngestingFolder] = useState(false);
  const [folderSummary, setFolderSummary] = useState<FolderIngestSummary | null>(null);
  const localFolderInputRef = useRef<HTMLInputElement | null>(null);

  // Audio transcription upload form (Hugging Face Whisper STT)
  const [audioTitle, setAudioTitle] = useState('');
  const [audioProject, setAudioProject] = useState('project-atlas');
  const [audioAcl, setAudioAcl] = useState<AclLevel>('public');
  const [selectedAudio, setSelectedAudio] = useState<File | null>(null);
  const [transcribing, setTranscribing] = useState(false);

  const canWrite = user.role !== 'viewer';
  const canWriteRestricted = user.role === 'admin' || user.role === 'manager';

  async function loadSources() {
    const res = await apiFetch<SourcesPayload>('/api/sources');
    setData(res);
    if (res.projects.length > 0 && !res.projects.some((p) => p.id === pasteProject)) {
      setPasteProject(res.projects[0].id);
      setFolderProject(res.projects[0].id);
      setAudioProject(res.projects[0].id);
    }
  }

  useEffect(() => {
    loadSources().catch(() => {});
  }, [user.id]);

  async function handleSync(id: ConnectorId) {
    setSyncingId(id);
    setFeedback(null);
    try {
      const res = await apiFetch<{ connector: ConnectorStatus; ingested: number; skipped: number }>(
        `/api/connectors/${id}/sync`,
        { method: 'POST' },
      );
      setFeedback({
        type: 'ok',
        text: `Synced ${res.connector.name} (${res.connector.mode} mode): ${res.ingested} new ingested, ${res.skipped} unchanged skipped.`,
      });
      await loadSources();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Connector sync failed.' });
    } finally {
      setSyncingId(null);
    }
  }

  async function handlePasteSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!pasteTitle.trim() || !pasteContent.trim()) {
      setFeedback({ type: 'err', text: 'Title and text/transcript content are required.' });
      return;
    }
    setSubmittingPaste(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        status: string;
        extractedUnits: unknown[];
        evolutionActions: Array<{ action: string; reason: string }>;
        createdConflicts: unknown[];
        createdEchoes: unknown[];
      }>('/api/ingest/text', {
        method: 'POST',
        body: JSON.stringify({
          title: pasteTitle,
          projectId: pasteProject,
          aclLevel: pasteAcl,
          content: pasteContent,
        }),
      });
      const actions = res.evolutionActions.map((a) => a.action).join(', ') || 'new';
      setFeedback({
        type: 'ok',
        text:
          res.status === 'skipped_unchanged'
            ? 'Skipped unchanged document (matching SHA-256 hash).'
            : `Ingested "${pasteTitle}" — extracted ${res.extractedUnits.length} unit(s) [${actions}], ${res.createdConflicts.length} conflict(s), ${res.createdEchoes.length} echo(es).`,
      });
      setPasteTitle('');
      setPasteContent('');
      await loadSources();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Paste ingestion failed.' });
    } finally {
      setSubmittingPaste(false);
    }
  }

  async function handleAudioUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedAudio) {
      setFeedback({ type: 'err', text: 'Select an audio file to transcribe first.' });
      return;
    }
    setTranscribing(true);
    setFeedback(null);
    try {
      const form = new FormData();
      form.append('audio', selectedAudio);
      form.append('projectId', audioProject);
      form.append('aclLevel', audioAcl);
      if (audioTitle.trim()) form.append('title', audioTitle.trim());
      const res = await apiFetch<{
        status: string;
        sttModel?: string;
        extractedUnits: unknown[];
        createdConflicts: unknown[];
        createdEchoes: unknown[];
      }>('/api/ingest/audio', {
        method: 'POST',
        body: form,
      });
      setFeedback({
        type: 'ok',
        text:
          res.status === 'skipped_unchanged'
            ? 'Transcript already indexed with identical content hash.'
            : `Transcribed "${selectedAudio.name}" via ${res.sttModel || 'STT'} — extracted ${res.extractedUnits.length} unit(s), ${res.createdConflicts.length} conflict(s), ${res.createdEchoes.length} echo(es).`,
      });
      setSelectedAudio(null);
      setAudioTitle('');
      await loadSources();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Audio transcription failed.' });
    } finally {
      setTranscribing(false);
    }
  }

  async function handleFolderIngest(e: React.FormEvent) {
    e.preventDefault();
    if (!folderPath.trim()) {
      setFeedback({ type: 'err', text: 'Enter a project folder path to ingest (e.g., watched_docs).' });
      return;
    }
    setIngestingFolder(true);
    setFeedback(null);
    setFolderSummary(null);
    try {
      const res = await apiFetch<FolderIngestSummary>('/api/ingest/folder', {
        method: 'POST',
        body: JSON.stringify({
          folderPath: folderPath.trim(),
          projectId: folderProject,
          aclLevel: folderAcl,
        }),
      });
      setFolderSummary(res);
      setFeedback({
        type: 'ok',
        text: `Folder "${res.folderPath}": ${res.ingestedCount} ingested, ${res.skippedUnchangedCount} unchanged skipped${
          res.blockedSecretCount > 0 ? `, ${res.blockedSecretCount} blocked by secret scanner` : ''
        }${res.skippedUnsupportedCount > 0 ? `, ${res.skippedUnsupportedCount} unsupported skipped` : ''}.`,
      });
      await loadSources();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Folder ingestion failed.',
      });
    } finally {
      setIngestingFolder(false);
    }
  }

  async function handleLocalFolderSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    const filesArray = Array.from(fileList);
    const firstRel = (filesArray[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
    const folderLabel = firstRel.includes('/') ? firstRel.split('/')[0] : 'Selected Local Folder';

    setIngestingFolder(true);
    setFeedback(null);
    setFolderSummary(null);

    const summaries: FolderIngestFileSummary[] = [];
    let ingestedCount = 0;
    let skippedUnchangedCount = 0;
    let blockedSecretCount = 0;
    let skippedUnsupportedCount = 0;
    let failedCount = 0;

    try {
      for (const file of filesArray) {
        const relPath =
          (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
        const dotIdx = file.name.lastIndexOf('.');
        const ext = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : '';
        if (!BROWSER_UPLOAD_EXTENSIONS.has(ext)) {
          skippedUnsupportedCount++;
          continue;
        }
        const form = new FormData();
        form.append('file', file);
        form.append('projectId', folderProject);
        form.append('aclLevel', folderAcl);
        try {
          const res = await apiFetch<{
            results: Array<{
              status: 'ingested' | 'skipped_unchanged' | 'blocked_secret';
              reason?: string;
              extractedUnits?: unknown[];
              createdConflicts?: unknown[];
              createdEchoes?: unknown[];
            }>;
          }>('/api/ingest/upload', {
            method: 'POST',
            body: form,
          });
          for (const item of res.results) {
            if (item.status === 'ingested') ingestedCount++;
            else if (item.status === 'skipped_unchanged') skippedUnchangedCount++;
            else if (item.status === 'blocked_secret') blockedSecretCount++;
            summaries.push({
              path: relPath,
              status: item.status,
              reason: item.reason,
              extractedUnitsCount: item.extractedUnits?.length || 0,
              conflictsCount: item.createdConflicts?.length || 0,
              echoesCount: item.createdEchoes?.length || 0,
            });
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Upload failed';
          const isSecret = /blocked/i.test(msg);
          if (isSecret) blockedSecretCount++;
          else failedCount++;
          summaries.push({
            path: relPath,
            status: isSecret ? 'blocked_secret' : 'failed',
            reason: msg,
            extractedUnitsCount: 0,
            conflictsCount: 0,
            echoesCount: 0,
          });
        }
      }

      const summary: FolderIngestSummary = {
        folderPath: folderLabel,
        projectId: folderProject,
        aclLevel: folderAcl,
        totalScanned: summaries.length,
        ingestedCount,
        skippedUnchangedCount,
        blockedSecretCount,
        skippedUnsupportedCount,
        skippedTooLargeCount: 0,
        failedCount,
        truncatedByLimit: false,
        files: summaries,
      };
      setFolderSummary(summary);
      setFeedback({
        type: 'ok',
        text: `Local folder "${folderLabel}": ${ingestedCount} ingested, ${skippedUnchangedCount} unchanged skipped${
          blockedSecretCount > 0 ? `, ${blockedSecretCount} blocked by secret scanner` : ''
        }.`,
      });
      await loadSources();
    } finally {
      setIngestingFolder(false);
      e.target.value = '';
    }
  }

  if (!data) {
    return <div className="p-6 text-sm text-slate-500">Loading sources and connectors...</div>;
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Sources & Ingestion</h1>
          <p className="text-sm text-slate-600 mt-1">
            Ingest project folders, manage connectors, or paste meeting transcripts with automatic secret scanning, PII redaction, and hash deduplication.
          </p>
        </div>
        <div className="text-xs text-slate-500 font-mono">
          Indexing adapter: {data.cognee.mode === 'cognee_rest' ? 'Cognee REST (/api/v1)' : 'Cognee Adapter (Hybrid Fallback)'}
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`px-4 py-3 rounded-lg border text-sm ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Project Folder Path Ingestion */}
      <section
        aria-labelledby="folder-ingest-heading"
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <FolderInput className="w-4 h-4 text-blue-700" />
              <h2 id="folder-ingest-heading" className="font-display text-base font-semibold text-slate-900">
                Ingest Project Folder
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Enter a project folder path to recursively access and ingest all supported files (Markdown, TXT, PDF, DOCX, PPTX, CSV, XLSX, JSON, EML, ZIP, and source code) into Echo Hive.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500">
            Workspace-confined · ignores node_modules &amp; .git
          </span>
        </div>

        <form onSubmit={handleFolderIngest} className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-6">
            <label htmlFor="folder-path-input" className="block text-xs font-medium text-slate-700 mb-1">
              Project Folder Path
            </label>
            <input
              id="folder-path-input"
              type="text"
              disabled={!canWrite || ingestingFolder}
              value={folderPath}
              onChange={(e) => setFolderPath(e.target.value)}
              placeholder="e.g., watched_docs or ./ontology"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-50"
            />
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="folder-project" className="block text-xs font-medium text-slate-700 mb-1">
              Project
            </label>
            <select
              id="folder-project"
              disabled={!canWrite || ingestingFolder}
              value={folderProject}
              onChange={(e) => setFolderProject(e.target.value)}
              className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white disabled:bg-slate-50"
            >
              {data.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              <option value="org-public">Org Public</option>
            </select>
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="folder-acl" className="block text-xs font-medium text-slate-700 mb-1">
              ACL Level
            </label>
            <select
              id="folder-acl"
              disabled={!canWrite || ingestingFolder}
              value={folderAcl}
              onChange={(e) => setFolderAcl(e.target.value as AclLevel)}
              className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white disabled:bg-slate-50"
            >
              <option value="public">Public</option>
              <option value="member">Member</option>
              {canWriteRestricted && <option value="restricted">Restricted</option>}
            </select>
          </div>

          <div className="lg:col-span-2">
            <button
              type="submit"
              disabled={!canWrite || ingestingFolder || !folderPath.trim()}
              className="w-full py-2 px-4 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {ingestingFolder ? 'Ingesting...' : 'Ingest Folder'}
            </button>
          </div>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-slate-500">
          <div className="flex flex-wrap items-center gap-2">
            <span>Workspace examples:</span>
            <button
              type="button"
              disabled={!canWrite || ingestingFolder}
              onClick={() => setFolderPath('watched_docs')}
              className="font-mono text-blue-700 hover:text-blue-900 underline underline-offset-2 disabled:opacity-45"
            >
              watched_docs
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              disabled={!canWrite || ingestingFolder}
              onClick={() => setFolderPath('ontology')}
              className="font-mono text-blue-700 hover:text-blue-900 underline underline-offset-2 disabled:opacity-45"
            >
              ontology
            </button>
          </div>

          <div className="flex items-center gap-3">
            <input
              ref={localFolderInputRef}
              type="file"
              multiple
              {...({ webkitdirectory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
              disabled={!canWrite || ingestingFolder}
              onChange={handleLocalFolderSelected}
              className="hidden"
              aria-label="Select local folder from computer"
            />
            <button
              type="button"
              disabled={!canWrite || ingestingFolder}
              onClick={() => localFolderInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 disabled:opacity-45 whitespace-nowrap"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              Or pick folder from your computer
            </button>
          </div>
        </div>

        {folderSummary && (
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-medium text-slate-800">
                Scan results for <span className="font-mono">{folderSummary.folderPath}</span>
              </div>
              <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-slate-600">
                <span className="text-emerald-700 font-medium">
                  {folderSummary.ingestedCount} ingested
                </span>
                <span>{folderSummary.skippedUnchangedCount} unchanged</span>
                {folderSummary.blockedSecretCount > 0 && (
                  <span className="text-red-700 font-medium">
                    {folderSummary.blockedSecretCount} blocked
                  </span>
                )}
                {folderSummary.skippedUnsupportedCount > 0 && (
                  <span>{folderSummary.skippedUnsupportedCount} unsupported</span>
                )}
                {folderSummary.failedCount > 0 && (
                  <span className="text-red-700">{folderSummary.failedCount} failed</span>
                )}
              </div>
            </div>

            {folderSummary.files.length > 0 ? (
              <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                {folderSummary.files.map((item) => (
                  <div
                    key={item.path}
                    className="px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="font-mono text-slate-800 truncate">{item.path}</p>
                      {item.reason && (
                        <p className="text-[11px] text-red-700 mt-0.5">{item.reason}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-3 font-mono text-[11px] whitespace-nowrap shrink-0">
                      {item.status === 'ingested' && (
                        <span className="text-slate-500">
                          {item.extractedUnitsCount} units · {item.conflictsCount} conflicts · {item.echoesCount} echoes
                        </span>
                      )}
                      <span
                        className={`font-medium ${
                          item.status === 'ingested'
                            ? 'text-emerald-700'
                            : item.status === 'skipped_unchanged'
                              ? 'text-slate-500'
                              : 'text-red-700'
                        }`}
                      >
                        {item.status === 'ingested'
                          ? 'Ingested'
                          : item.status === 'skipped_unchanged'
                            ? 'Unchanged'
                            : item.status === 'blocked_secret'
                              ? 'Blocked'
                              : 'Failed'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                No supported documents found inside this folder.
              </p>
            )}
          </div>
        )}
      </section>

      {/* Connectors Grid */}
      <section aria-labelledby="connectors-heading">
        <div className="flex items-center justify-between mb-3">
          <h2 id="connectors-heading" className="font-display text-base font-semibold text-slate-900">
            Data Connectors
          </h2>
          <span className="text-xs text-slate-500">
            Unified ingestion interface · SHA-256 change detection
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {data.connectors.map((conn) => (
            <div
              key={conn.id}
              className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">{conn.name}</h3>
                  <span
                    className={`font-mono text-xs font-medium ${
                      conn.mode === 'live' ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    Mode: {conn.mode === 'live' ? 'Live' : 'Fixture'}
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">{conn.description}</p>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                  {conn.syncedCount} synced · {conn.skippedUnchangedCount} skipped
                  <br />
                  {conn.lastSyncAt ? formatDateTime(conn.lastSyncAt) : 'Never synced'}
                </div>
                <button
                  type="button"
                  disabled={!canWrite || syncingId === conn.id}
                  onClick={() => handleSync(conn.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingId === conn.id ? 'animate-spin' : ''}`} />
                  {syncingId === conn.id ? 'Syncing...' : 'Sync'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Paste Transcript + Audio Transcription Upload */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Paste text / meeting transcript */}
        <form
          onSubmit={handlePasteSubmit}
          className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <TextCursorInput className="w-4 h-4 text-blue-700" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              Paste Text / Meeting Transcript
            </h2>
          </div>
          <p className="text-xs text-slate-500">
            Ingest plain text, ADR drafts, or meeting transcripts directly into the extraction, evolution, and Echo pipelines.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label htmlFor="paste-title" className="block text-xs font-medium text-slate-700 mb-1">
                Document Title
              </label>
              <input
                id="paste-title"
                type="text"
                disabled={!canWrite}
                value={pasteTitle}
                onChange={(e) => setPasteTitle(e.target.value)}
                placeholder="e.g., ADR-024: Reversal to WebAuthn Passkey Sessions"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-50"
              />
            </div>

            <div>
              <label htmlFor="paste-project" className="block text-xs font-medium text-slate-700 mb-1">
                Project
              </label>
              <select
                id="paste-project"
                disabled={!canWrite}
                value={pasteProject}
                onChange={(e) => setPasteProject(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white disabled:bg-slate-50"
              >
                {data.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
                <option value="org-public">Org Public</option>
              </select>
            </div>

            <div>
              <label htmlFor="paste-acl" className="block text-xs font-medium text-slate-700 mb-1">
                Access Level (ACL)
              </label>
              <select
                id="paste-acl"
                disabled={!canWrite}
                value={pasteAcl}
                onChange={(e) => setPasteAcl(e.target.value as AclLevel)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white disabled:bg-slate-50"
              >
                <option value="public">Public (All project members & Viewers)</option>
                <option value="member">Member (Admin, Manager, Member)</option>
                {canWriteRestricted && <option value="restricted">Restricted (Admin & Manager only)</option>}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="paste-content" className="block text-xs font-medium text-slate-700 mb-1">
              Text or Transcript Content
            </label>
            <textarea
              id="paste-content"
              rows={4}
              disabled={!canWrite}
              value={pasteContent}
              onChange={(e) => setPasteContent(e.target.value)}
              placeholder="Paste decision text, reversal rationale, or meeting notes..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-50"
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500">
              {canWrite ? 'Secret scanner & PII redactor active.' : 'Viewer role is read-only.'}
            </span>
            <button
              type="submit"
              disabled={!canWrite || submittingPaste}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {submittingPaste ? 'Ingesting...' : 'Ingest Text'}
            </button>
          </div>
        </form>

        {/* Audio Upload (Hugging Face Trelis/whisper-small-llm-lingo via env) */}
        <div className="lg:col-span-5">
          <form
            onSubmit={handleAudioUpload}
            className={`border rounded-xl p-6 space-y-3 ${
              data.sttConfigured ? 'bg-white border-slate-200' : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {data.sttConfigured ? (
                  <Mic className="w-4 h-4 text-blue-700 shrink-0" />
                ) : (
                  <MicOff className="w-4 h-4 text-slate-400 shrink-0" />
                )}
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Audio Transcription Upload
                </h2>
              </div>
              <span
                className={`font-mono text-xs font-medium whitespace-nowrap ${
                  data.sttConfigured ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                {data.sttConfigured ? 'Enabled' : 'Disabled'}
              </span>
            </div>

            <p className="text-xs text-slate-500 leading-relaxed">
              {data.sttConfigured
                ? `Transcribes meeting audio (.mp3, .wav, .flac, .ogg, .m4a, .webm; 25MB cap) via ${data.stt?.provider} (${data.stt?.model}) into the extraction & Echo pipeline.`
                : 'Configured for Hugging Face STT (Trelis/whisper-small-llm-lingo). Set STT_PROVIDER, STT_MODEL, and STT_API_KEY in .env to enable audio upload.'}
            </p>

            {data.sttConfigured && (
              <>
                <div>
                  <label htmlFor="audio-title" className="block text-xs font-medium text-slate-700 mb-1">
                    Meeting / Recording Title (optional)
                  </label>
                  <input
                    id="audio-title"
                    type="text"
                    disabled={!canWrite}
                    value={audioTitle}
                    onChange={(e) => setAudioTitle(e.target.value)}
                    placeholder="e.g., Atlas Architecture Sync Recording"
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="audio-project" className="block text-xs font-medium text-slate-700 mb-1">
                      Project
                    </label>
                    <select
                      id="audio-project"
                      disabled={!canWrite}
                      value={audioProject}
                      onChange={(e) => setAudioProject(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      {data.projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                      <option value="org-public">Org Public</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="audio-acl" className="block text-xs font-medium text-slate-700 mb-1">
                      ACL Level
                    </label>
                    <select
                      id="audio-acl"
                      disabled={!canWrite}
                      value={audioAcl}
                      onChange={(e) => setAudioAcl(e.target.value as AclLevel)}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="public">Public</option>
                      <option value="member">Member</option>
                      {canWriteRestricted && <option value="restricted">Restricted</option>}
                    </select>
                  </div>
                </div>
                <div>
                  <label htmlFor="audio-file-input" className="block text-xs font-medium text-slate-700 mb-1">
                    Choose Audio File
                  </label>
                  <input
                    id="audio-file-input"
                    type="file"
                    disabled={!canWrite}
                    accept=".mp3,.wav,.flac,.ogg,.m4a,.webm,audio/*"
                    onChange={(e) => setSelectedAudio(e.target.files?.[0] || null)}
                    className="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 file:text-xs file:font-medium file:bg-slate-50 file:text-slate-700 hover:file:bg-slate-100"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!canWrite || transcribing || !selectedAudio}
                  className="w-full py-2 px-4 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap"
                >
                  {transcribing ? 'Transcribing & Indexing...' : 'Transcribe & Ingest Audio'}
                </button>
              </>
            )}
          </form>
        </div>
      </section>

      {/* Accessible Document Index Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-slate-500" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              Indexed Knowledge Corpus ({data.documents.length} accessible)
            </h2>
          </div>
          <span className="text-xs text-slate-500">
            Filtered by {user.role} permissions
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-4">Document</th>
                <th className="py-2.5 px-4">Project / Dataset</th>
                <th className="py-2.5 px-4">Source</th>
                <th className="py-2.5 px-4">ACL</th>
                <th className="py-2.5 px-4 text-right">Hash</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {data.documents.map((doc) => (
                <tr key={doc.id} className="hover:bg-slate-50/80 transition-colors">
                  <td className="py-3 px-4 max-w-sm">
                    <p className="font-medium text-slate-900 truncate">{doc.title}</p>
                    <p className="text-[11px] text-slate-500 font-mono truncate">{doc.uri}</p>
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap">
                    {doc.projectId}
                  </td>
                  <td className="py-3 px-4 text-slate-600 whitespace-nowrap">{doc.source}</td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <span
                      className={`font-medium capitalize ${
                        doc.aclLevel === 'restricted'
                          ? 'text-red-700'
                          : doc.aclLevel === 'member'
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                      }`}
                    >
                      {doc.aclLevel}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-slate-400">
                    {doc.versionHash.slice(0, 8)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
