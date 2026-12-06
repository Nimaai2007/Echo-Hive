import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  FilePlus2,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Mic,
  MicOff,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AclLevel,
  ConnectorId,
  ConnectorStatus,
  Project,
  PublicUser,
  SourceDocument,
  SttStatus,
} from '../shared/types';
import { apiFetch, formatDateTime } from '../lib/api';
import { EASE, gsap, useGSAP } from '@/src/motion/gsap';
import { getReducedMotion, useMotionEnabled } from '@/src/motion/motionOK';
import { useSlidingIndicator } from '@/src/motion/hooks/useSlidingIndicator';
import { useSpotlight } from '@/src/motion/hooks/useSpotlight';
import CountUp from './reactbits/CountUp';

function SpotlightProjectCard({
  children,
  className,
}: {
  children: React.ReactNode;
  className: string;
}) {
  const { spotlightHandlers, spotlightStyle } = useSpotlight('rgba(196, 125, 65, 0.16)', 240);
  return (
    <div data-project-card style={spotlightStyle} className={className} {...spotlightHandlers}>
      {children}
    </div>
  );
}

interface SourcesViewProps {
  user: PublicUser;
  onProjectsUpdated?: (projects: Project[], updatedUser?: PublicUser) => void;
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

export function SourcesView({ user, onProjectsUpdated }: SourcesViewProps) {
  const [data, setData] = useState<SourcesPayload | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Workspace projects (Add Project / Remove Project)
  const [showAddProject, setShowAddProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectCode, setNewProjectCode] = useState('');
  const [newProjectDescription, setNewProjectDescription] = useState('');
  const [creatingProject, setCreatingProject] = useState(false);
  const [confirmRemoveProjectId, setConfirmRemoveProjectId] = useState<string | null>(null);
  const [removingProjectId, setRemovingProjectId] = useState<string | null>(null);

  // Upload File / Paste Text ("Add to Project")
  const [uploadMode, setUploadMode] = useState<'file' | 'text'>('file');
  const [uploadProject, setUploadProject] = useState('project-atlas');
  const [uploadAcl, setUploadAcl] = useState<AclLevel>('public');
  const [selectedUploadFile, setSelectedUploadFile] = useState<File | null>(null);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteContent, setPasteContent] = useState('');
  const [addingToProject, setAddingToProject] = useState(false);
  const uploadFileInputRef = useRef<HTMLInputElement | null>(null);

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

  const motionEnabled = useMotionEnabled();
  const uploadModeGroupRef = useRef<HTMLDivElement>(null);
  const uploadPanelRef = useRef<HTMLDivElement>(null);
  const selectedFileChipRef = useRef<HTMLDivElement>(null);
  const scanBarRef = useRef<HTMLDivElement>(null);
  const feedbackRef = useRef<HTMLDivElement>(null);
  const folderRowsRef = useRef<HTMLDivElement>(null);

  useSlidingIndicator(uploadModeGroupRef, uploadMode, { mode: 'horizontal', duration: 0.25 });

  // D1: Crossfade/slide Upload File <-> Paste Text form panel
  useGSAP(
    () => {
      if (getReducedMotion() || !uploadPanelRef.current) return;
      gsap.from(uploadPanelRef.current, {
        opacity: 0,
        x: 12,
        duration: 0.25,
        ease: EASE.out,
        clearProps: 'opacity,transform',
      });
    },
    { dependencies: [uploadMode] },
  );

  // D2: Pop selected file chip
  useGSAP(
    () => {
      if (!selectedUploadFile || getReducedMotion() || !selectedFileChipRef.current) return;
      gsap.from(selectedFileChipRef.current, {
        scale: 0.9,
        opacity: 0,
        duration: 0.25,
        ease: EASE.pop,
        clearProps: 'opacity,transform',
      });
    },
    { dependencies: [selectedUploadFile?.name] },
  );

  // D2: 2px indeterminate scan bar sweep under submit while addingToProject
  useEffect(() => {
    const bar = scanBarRef.current;
    if (!addingToProject || !bar || getReducedMotion()) return;
    const tween = gsap.fromTo(
      bar,
      { xPercent: -100 },
      { xPercent: 250, duration: 1.05, ease: 'power1.inOut', repeat: -1 },
    );
    return () => {
      tween.kill();
    };
  }, [addingToProject]);

  // D3: Slide down status feedback notice
  useGSAP(
    () => {
      if (!feedback || getReducedMotion() || !feedbackRef.current) return;
      gsap.from(feedbackRef.current, {
        y: -8,
        opacity: 0,
        duration: 0.28,
        ease: EASE.out,
        clearProps: 'opacity,transform',
      });
    },
    { dependencies: [feedback?.text, feedback?.type] },
  );

  // D3: Animate folder ingest result rows by status
  useGSAP(
    () => {
      if (!folderSummary || getReducedMotion() || !folderRowsRef.current) return;
      const rows = Array.from(folderRowsRef.current.querySelectorAll<HTMLElement>('[data-ingest-row]'));
      if (rows.length === 0) return;

      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        rows.forEach((row, idx) => {
          const status = row.dataset.ingestRow;
          const delay = idx * 0.05;

          if (status === 'skipped_unchanged') {
            gsap.fromTo(
              row,
              { x: -10, opacity: 0 },
              { x: 0, opacity: 0.7, duration: 0.35, delay, ease: EASE.out, clearProps: 'transform' },
            );
            return;
          }

          gsap.from(row, {
            opacity: 0,
            y: 8,
            duration: 0.3,
            delay,
            ease: EASE.out,
            clearProps: 'opacity,transform',
          });

          if (status === 'ingested') {
            gsap.fromTo(
              row,
              { borderLeftWidth: '3px', borderLeftColor: '#2B8A57' },
              {
                borderLeftColor: 'transparent',
                duration: 0.7,
                delay: delay + 0.05,
                ease: EASE.out,
                clearProps: 'borderLeftColor,borderLeftWidth',
              },
            );
            const checkShapes = row.querySelectorAll('[data-ingest-check] path, [data-ingest-check] polyline');
            if (checkShapes.length > 0) {
              gsap.from(checkShapes, {
                drawSVG: '0%',
                duration: 0.35,
                delay: delay + 0.08,
                ease: EASE.out,
                clearProps: 'strokeDasharray,strokeDashoffset',
              });
            }
          } else if (status === 'blocked_secret') {
            gsap.fromTo(
              row,
              { backgroundColor: 'rgba(185, 28, 28, 0.14)' },
              {
                backgroundColor: 'rgba(185, 28, 28, 0)',
                duration: 0.65,
                delay: delay + 0.05,
                ease: EASE.out,
                clearProps: 'backgroundColor',
              },
            );
            gsap.fromTo(
              row,
              { x: 0 },
              {
                keyframes: [{ x: -4 }, { x: 4 }, { x: -3 }, { x: 3 }, { x: 0 }],
                duration: 0.35,
                delay: delay + 0.05,
                clearProps: 'transform',
              },
            );
            const shield = row.querySelector('[data-ingest-shield]');
            if (shield) {
              gsap.fromTo(
                shield,
                { scale: 0.7 },
                { scale: 1, duration: 0.3, delay: delay + 0.05, ease: EASE.pop, clearProps: 'transform' },
              );
            }
          } else if (status === 'failed') {
            gsap.fromTo(
              row,
              { backgroundColor: 'rgba(185, 28, 28, 0.14)' },
              {
                backgroundColor: 'rgba(185, 28, 28, 0)',
                duration: 0.65,
                delay: delay + 0.05,
                ease: EASE.out,
                clearProps: 'backgroundColor',
              },
            );
          }
        });
      });

      return () => mm.revert();
    },
    { scope: folderRowsRef, dependencies: [folderSummary] },
  );

  const canWrite = user.role !== 'viewer';
  const canWriteRestricted = user.role === 'admin' || user.role === 'manager';

  function canRemoveProject(proj: Project): boolean {
    if (user.role === 'admin' || user.role === 'manager') return true;
    return user.role === 'member' && proj.ownerId === user.id;
  }

  function syncSelectedProjects(projectsList: Project[]) {
    const fallback = projectsList[0]?.id || 'org-public';
    if (uploadProject !== 'org-public' && !projectsList.some((p) => p.id === uploadProject)) {
      setUploadProject(fallback);
    }
    if (folderProject !== 'org-public' && !projectsList.some((p) => p.id === folderProject)) {
      setFolderProject(fallback);
    }
    if (audioProject !== 'org-public' && !projectsList.some((p) => p.id === audioProject)) {
      setAudioProject(fallback);
    }
  }

  async function loadSources() {
    const res = await apiFetch<SourcesPayload>('/api/sources');
    setData(res);
    syncSelectedProjects(res.projects);
    return res;
  }

  useEffect(() => {
    loadSources().catch(() => {});
  }, [user.id]);

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    if (!canWrite) return;
    if (newProjectName.trim().length < 2) {
      setFeedback({ type: 'err', text: 'Enter a project name of at least 2 characters.' });
      return;
    }
    setCreatingProject(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        project: Project;
        projects: Project[];
        user: PublicUser;
      }>('/api/projects', {
        method: 'POST',
        body: JSON.stringify({
          name: newProjectName.trim(),
          code: newProjectCode.trim() || undefined,
          description: newProjectDescription.trim() || undefined,
        }),
      });
      onProjectsUpdated?.(res.projects, res.user);
      await loadSources();
      setUploadProject(res.project.id);
      setFolderProject(res.project.id);
      setAudioProject(res.project.id);
      setNewProjectName('');
      setNewProjectCode('');
      setNewProjectDescription('');
      setShowAddProject(false);
      setFeedback({
        type: 'ok',
        text: `Added project "${res.project.name}" (${res.project.code}). It is now available for ingestion and Project History.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to add project.',
      });
    } finally {
      setCreatingProject(false);
    }
  }

  async function handleRemoveProject(proj: Project) {
    setRemovingProjectId(proj.id);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        removedProject: Project;
        removedDocumentCount: number;
        projects: Project[];
        user: PublicUser;
      }>(`/api/projects/${encodeURIComponent(proj.id)}`, {
        method: 'DELETE',
      });
      setConfirmRemoveProjectId(null);
      onProjectsUpdated?.(res.projects, res.user);
      await loadSources();
      setFeedback({
        type: 'ok',
        text: `Removed project "${res.removedProject.name}" (${res.removedDocumentCount} linked document${res.removedDocumentCount === 1 ? '' : 's'} cleaned up).`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to remove project.',
      });
    } finally {
      setRemovingProjectId(null);
    }
  }

  async function handleAddToProject(e: React.FormEvent) {
    e.preventDefault();
    if (!canWrite) return;
    setFeedback(null);

    if (uploadMode === 'file') {
      if (!selectedUploadFile) {
        setFeedback({ type: 'err', text: 'Select a file to add to the project.' });
        return;
      }
      const uploadedFileName = selectedUploadFile.name;
      setAddingToProject(true);
      try {
        const form = new FormData();
        form.append('file', selectedUploadFile);
        form.append('projectId', uploadProject);
        form.append('aclLevel', uploadAcl);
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
        const ingested = res.results.filter((r) => r.status === 'ingested').length;
        const skipped = res.results.filter((r) => r.status === 'skipped_unchanged').length;
        const units = res.results.reduce((acc, r) => acc + (r.extractedUnits?.length || 0), 0);
        const projName =
          data?.projects.find((p) => p.id === uploadProject)?.name ||
          (uploadProject === 'org-public' ? 'Org Public' : uploadProject);
        setSelectedUploadFile(null);
        if (uploadFileInputRef.current) uploadFileInputRef.current.value = '';
        await loadSources();
        setFeedback({
          type: 'ok',
          text:
            ingested > 0
              ? `Added "${uploadedFileName}" to ${projName} (${ingested} ingested, ${units} memory unit${units === 1 ? '' : 's'} extracted).`
              : `Skipped ${skipped} unchanged file(s) already indexed in ${projName}.`,
        });
      } catch (err) {
        setFeedback({
          type: 'err',
          text: err instanceof Error ? err.message : 'Failed to add file to project.',
        });
      } finally {
        setAddingToProject(false);
      }
      return;
    }

    if (!pasteTitle.trim() || !pasteContent.trim()) {
      setFeedback({ type: 'err', text: 'Enter both a title and document/transcript content.' });
      return;
    }

    const submittedTitle = pasteTitle.trim();
    const submittedContent = pasteContent.trim();
    setAddingToProject(true);
    try {
      const res = await apiFetch<{
        status: 'ingested' | 'skipped_unchanged' | 'blocked_secret';
        reason?: string;
        extractedUnits: unknown[];
        createdConflicts: unknown[];
        createdEchoes: unknown[];
      }>('/api/ingest/text', {
        method: 'POST',
        body: JSON.stringify({
          title: submittedTitle,
          content: submittedContent,
          projectId: uploadProject,
          aclLevel: uploadAcl,
        }),
      });
      const projName =
        data?.projects.find((p) => p.id === uploadProject)?.name ||
        (uploadProject === 'org-public' ? 'Org Public' : uploadProject);
      setPasteTitle('');
      setPasteContent('');
      await loadSources();
      setFeedback({
        type: 'ok',
        text:
          res.status === 'skipped_unchanged'
            ? `Document already indexed with identical content hash in ${projName}.`
            : `Added "${submittedTitle}" to ${projName} — ${res.extractedUnits.length} unit(s), ${res.createdConflicts.length} conflict(s), ${res.createdEchoes.length} echo(es).`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to add text to project.',
      });
    } finally {
      setAddingToProject(false);
    }
  }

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
    return <div className="p-6 text-sm text-stone-600">Loading sources and connectors...</div>;
  }

  const docCountsByProject = new Map<string, number>();
  for (const doc of data.documents) {
    docCountsByProject.set(doc.projectId, (docCountsByProject.get(doc.projectId) || 0) + 1);
  }

  return (
    <div className="space-y-8">
      <div data-anim className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#162019]">Sources &amp; Ingestion</h1>
          <p className="text-sm text-stone-600 mt-1">
            Manage workspace projects, upload documents or folders to projects, sync connectors, or transcribe meeting audio with automatic secret scanning and PII redaction.
          </p>
        </div>
        <div className="text-xs text-stone-600 font-mono">
          Indexing adapter: {data.cognee.mode === 'cognee_rest' ? 'Cognee REST (/api/v1)' : 'Cognee Adapter (Hybrid Fallback)'}
        </div>
      </div>

      {feedback && (
        <div
          ref={feedbackRef}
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

      {/* Workspace Projects: Add Project & Remove Project */}
      <section
        data-anim
        aria-labelledby="workspace-projects-heading"
        className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <FolderPlus className="w-4 h-4 text-[#0C3320]" />
              <h2 id="workspace-projects-heading" className="font-display text-base font-semibold text-[#162019]">
                Workspace Projects ({data.projects.length})
              </h2>
            </div>
            <p className="text-xs text-stone-600 mt-1">
              Add a new isolated project dataset or remove an existing project from this workspace.
            </p>
          </div>

          <button
            type="button"
            disabled={!canWrite}
            onClick={() => setShowAddProject((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#FFF9EE] bg-[#0C3320] hover:bg-[#082416] disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {showAddProject ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            {showAddProject ? 'Cancel' : 'Add Project'}
          </button>
        </div>

        {showAddProject && (
          <form
            onSubmit={handleCreateProject}
            className="p-4 rounded-xl bg-[#FCF5E7]/85 border border-[#E5D3B3] grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
          >
            <div className="md:col-span-4">
              <label htmlFor="new-project-name" className="block text-xs font-medium text-stone-700 mb-1">
                Project Name
              </label>
              <input
                id="new-project-name"
                type="text"
                required
                value={newProjectName}
                onChange={(e) => setNewProjectName(e.target.value)}
                placeholder="e.g., Project Nova"
                className="w-full px-3 py-2 text-sm bg-[#FFFDF8] border border-[#DCC6A1] rounded-lg text-[#162019] placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-[#0C3320]"
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="new-project-code" className="block text-xs font-medium text-stone-700 mb-1">
                Code
              </label>
              <input
                id="new-project-code"
                type="text"
                maxLength={8}
                value={newProjectCode}
                onChange={(e) => setNewProjectCode(e.target.value.toUpperCase())}
                placeholder="NOV"
                className="w-full px-3 py-2 text-sm font-mono uppercase bg-[#FFFDF8] border border-[#DCC6A1] rounded-lg text-[#162019] placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-[#0C3320]"
              />
            </div>

            <div className="md:col-span-4">
              <label htmlFor="new-project-desc" className="block text-xs font-medium text-stone-700 mb-1">
                Description (optional)
              </label>
              <input
                id="new-project-desc"
                type="text"
                value={newProjectDescription}
                onChange={(e) => setNewProjectDescription(e.target.value)}
                placeholder="Scope, services, or compliance goals..."
                className="w-full px-3 py-2 text-sm bg-[#FFFDF8] border border-[#DCC6A1] rounded-lg text-[#162019] placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-[#0C3320]"
              />
            </div>

            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={creatingProject || newProjectName.trim().length < 2}
                className="w-full py-2 px-3 text-sm font-medium text-[#FFF9EE] bg-[#0C3320] hover:bg-[#082416] disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap"
              >
                {creatingProject ? 'Adding...' : 'Create Project'}
              </button>
            </div>
          </form>
        )}

        {data.projects.length === 0 ? (
          <p className="text-xs text-stone-500">
            No accessible projects. Click &ldquo;Add Project&rdquo; to create one.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {data.projects.map((proj) => {
              const docCount = docCountsByProject.get(proj.id) || 0;
              const confirming = confirmRemoveProjectId === proj.id;
              const removing = removingProjectId === proj.id;
              const allowedToRemove = canRemoveProject(proj);

              return (
                <SpotlightProjectCard
                  key={proj.id}
                  className="rounded-xl border border-[#E5D3B3] bg-[#FCF5E7]/65 p-4 flex flex-col justify-between gap-3 transition-[border-color] duration-200 hover:border-[#D4BA8B]"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm text-[#162019] truncate">
                        {proj.name}
                      </span>
                      <span className="font-mono text-[11px] px-2 py-0.5 rounded-full bg-[#FFFDF8] border border-[#DCC6A1] text-[#0C3320] shrink-0">
                        {proj.code}
                      </span>
                    </div>
                    <p className="text-xs text-stone-600 line-clamp-2 leading-relaxed">
                      {proj.description}
                    </p>
                  </div>

                  <div className="pt-2.5 border-t border-[#E5D3B3]/80 flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-stone-500 tabular-nums">
                      {docCount} doc{docCount === 1 ? '' : 's'}
                    </span>

                    {confirming ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={removing}
                          onClick={() => handleRemoveProject(proj)}
                          className="px-2.5 py-1 text-[11px] font-medium text-white bg-red-700 hover:bg-red-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                        >
                          {removing ? 'Removing...' : 'Confirm Remove'}
                        </button>
                        <button
                          type="button"
                          disabled={removing}
                          onClick={() => setConfirmRemoveProjectId(null)}
                          className="px-2 py-1 text-[11px] font-medium text-stone-600 hover:text-[#162019] rounded-md"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={!allowedToRemove || removing}
                        title={
                          allowedToRemove
                            ? `Remove ${proj.name}`
                            : 'Only Admin, Manager, or project owner can remove'
                        }
                        onClick={() => setConfirmRemoveProjectId(proj.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-800 bg-[#FFFDF8] hover:bg-red-50 border border-red-200 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove Project
                      </button>
                    )}
                  </div>
                </SpotlightProjectCard>
              );
            })}
          </div>
        )}
      </section>

      {/* Direct File / Text Upload: Add to Project */}
      <section
        data-anim
        aria-labelledby="add-to-project-heading"
        className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <FilePlus2 className="w-4 h-4 text-[#0C3320]" />
              <h2 id="add-to-project-heading" className="font-display text-base font-semibold text-[#162019]">
                Upload File or Note — Add to Project
              </h2>
            </div>
            <p className="text-xs text-stone-600 mt-1">
              Upload documents (PDF, DOCX, Markdown, TXT, CSV, XLSX, JSON, ZIP) or paste meeting notes directly into a project.
            </p>
          </div>

          <div
            ref={uploadModeGroupRef}
            className="relative flex items-center gap-1 p-1 bg-[#F5E7CE] border border-[#E5D3B3] rounded-lg shrink-0"
          >
            <span
              data-nav-indicator
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-0 rounded-md bg-[#FFFDF8] shadow-xs z-0"
            />
            <button
              type="button"
              data-slide-active={uploadMode === 'file' ? 'true' : undefined}
              onClick={() => setUploadMode('file')}
              className={`relative z-10 px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                uploadMode === 'file'
                  ? 'text-[#09291B]'
                  : 'text-stone-600 hover:text-[#162019]'
              }`}
            >
              Upload File
            </button>
            <button
              type="button"
              data-slide-active={uploadMode === 'text' ? 'true' : undefined}
              onClick={() => setUploadMode('text')}
              className={`relative z-10 px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                uploadMode === 'text'
                  ? 'text-[#09291B]'
                  : 'text-stone-600 hover:text-[#162019]'
              }`}
            >
              Paste Text / Transcript
            </button>
          </div>
        </div>

        <form onSubmit={handleAddToProject} className="space-y-3">
          <div ref={uploadPanelRef} data-upload-panel>
            {uploadMode === 'file' ? (
              <div className="space-y-2.5">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
                  <div className="lg:col-span-6">
                    <label htmlFor="upload-file-input" className="block text-xs font-medium text-stone-700 mb-1">
                      Document File
                    </label>
                    <input
                      ref={uploadFileInputRef}
                      id="upload-file-input"
                      type="file"
                      disabled={!canWrite || addingToProject}
                      accept=".pdf,.docx,.pptx,.txt,.md,.csv,.xlsx,.eml,.mbox,.zip,.log,.json"
                      onChange={(e) => setSelectedUploadFile(e.target.files?.[0] || null)}
                      className="block w-full text-xs text-stone-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border file:border-[#DCC6A1] file:text-xs file:font-medium file:bg-[#FCF5E7] file:text-[#0C3320] hover:file:bg-[#F5E7CE] disabled:opacity-60"
                    />
                  </div>

                  <div className="lg:col-span-2">
                    <label htmlFor="upload-project-select" className="block text-xs font-medium text-stone-700 mb-1">
                      Project
                    </label>
                    <select
                      id="upload-project-select"
                      disabled={!canWrite || addingToProject}
                      value={uploadProject}
                      onChange={(e) => setUploadProject(e.target.value)}
                      className="w-full px-2.5 py-2 text-sm bg-[#FCF5E7] border border-[#DCC6A1] rounded-lg text-[#162019] focus:outline-none focus:ring-2 focus:ring-[#0C3320] disabled:opacity-60"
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
                    <label htmlFor="upload-acl-select" className="block text-xs font-medium text-stone-700 mb-1">
                      ACL Level
                    </label>
                    <select
                      id="upload-acl-select"
                      disabled={!canWrite || addingToProject}
                      value={uploadAcl}
                      onChange={(e) => setUploadAcl(e.target.value as AclLevel)}
                      className="w-full px-2.5 py-2 text-sm bg-[#FCF5E7] border border-[#DCC6A1] rounded-lg text-[#162019] focus:outline-none focus:ring-2 focus:ring-[#0C3320] disabled:opacity-60"
                    >
                      <option value="public">Public</option>
                      <option value="member">Member</option>
                      {canWriteRestricted && <option value="restricted">Restricted</option>}
                    </select>
                  </div>

                  <div className="lg:col-span-2">
                    <button
                      type="submit"
                      disabled={!canWrite || addingToProject || !selectedUploadFile}
                      className="w-full py-2 px-4 text-sm font-medium text-[#FFF9EE] bg-[#0C3320] hover:bg-[#082416] disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      {addingToProject ? 'Adding...' : 'Add to Project'}
                    </button>
                  </div>
                </div>

                {selectedUploadFile && (
                  <div
                    ref={selectedFileChipRef}
                    data-selected-file-chip
                    className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#EAF4EE] border border-[#BFD9C9] text-xs font-mono text-[#0C3320]"
                  >
                    <span>{selectedUploadFile.name}</span>
                    <span className="text-stone-500">
                      ({Math.max(1, Math.round(selectedUploadFile.size / 1024))} KB)
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
                  <div className="lg:col-span-6">
                    <label htmlFor="paste-doc-title" className="block text-xs font-medium text-stone-700 mb-1">
                      Document / Decision Title
                    </label>
                    <input
                      id="paste-doc-title"
                      type="text"
                      disabled={!canWrite || addingToProject}
                      value={pasteTitle}
                      onChange={(e) => setPasteTitle(e.target.value)}
                      placeholder="e.g., ADR-024: Reversal to FIDO2 WebAuthn Passkey Sessions"
                      className="w-full px-3 py-2 text-sm bg-[#FCF5E7] border border-[#DCC6A1] rounded-lg text-[#162019] placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-[#0C3320] disabled:opacity-60"
                    />
                  </div>

                  <div className="lg:col-span-2">
                    <label htmlFor="paste-project-select" className="block text-xs font-medium text-stone-700 mb-1">
                      Project
                    </label>
                    <select
                      id="paste-project-select"
                      disabled={!canWrite || addingToProject}
                      value={uploadProject}
                      onChange={(e) => setUploadProject(e.target.value)}
                      className="w-full px-2.5 py-2 text-sm bg-[#FCF5E7] border border-[#DCC6A1] rounded-lg text-[#162019] focus:outline-none focus:ring-2 focus:ring-[#0C3320] disabled:opacity-60"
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
                    <label htmlFor="paste-acl-select" className="block text-xs font-medium text-stone-700 mb-1">
                      ACL Level
                    </label>
                    <select
                      id="paste-acl-select"
                      disabled={!canWrite || addingToProject}
                      value={uploadAcl}
                      onChange={(e) => setUploadAcl(e.target.value as AclLevel)}
                      className="w-full px-2.5 py-2 text-sm bg-[#FCF5E7] border border-[#DCC6A1] rounded-lg text-[#162019] focus:outline-none focus:ring-2 focus:ring-[#0C3320] disabled:opacity-60"
                    >
                      <option value="public">Public</option>
                      <option value="member">Member</option>
                      {canWriteRestricted && <option value="restricted">Restricted</option>}
                    </select>
                  </div>

                  <div className="lg:col-span-2">
                    <button
                      type="submit"
                      disabled={!canWrite || addingToProject || !pasteTitle.trim() || !pasteContent.trim()}
                      className="w-full py-2 px-4 text-sm font-medium text-[#FFF9EE] bg-[#0C3320] hover:bg-[#082416] disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      {addingToProject ? 'Adding...' : 'Add to Project'}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="paste-doc-content" className="block text-xs font-medium text-stone-700 mb-1">
                    Content / Meeting Transcript
                  </label>
                  <textarea
                    id="paste-doc-content"
                    rows={3}
                    disabled={!canWrite || addingToProject}
                    value={pasteContent}
                    onChange={(e) => setPasteContent(e.target.value)}
                    placeholder="Paste architectural decisions, meeting notes, or reversal rationale..."
                    className="w-full px-3 py-2 text-sm bg-[#FCF5E7] border border-[#DCC6A1] rounded-lg text-[#162019] placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-[#0C3320] disabled:opacity-60"
                  />
                </div>
              </div>
            )}
          </div>

          {addingToProject && (
            <div className="relative h-0.5 w-full bg-[#EFE1C9] overflow-hidden rounded-full">
              <div
                ref={scanBarRef}
                data-upload-scanbar
                className="h-full w-1/3 bg-[#2B8A57] rounded-full"
              />
            </div>
          )}
        </form>
      </section>

      {/* Project Folder Path Ingestion */}
      <section
        data-anim
        aria-labelledby="folder-ingest-heading"
        className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-6 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <FolderInput className="w-4 h-4 text-[#0C3320]" />
              <h2 id="folder-ingest-heading" className="font-display text-base font-semibold text-[#162019]">
                Ingest Project Folder
              </h2>
            </div>
            <p className="text-xs text-stone-600 mt-1">
              Enter a project folder path to recursively access and ingest all supported files (Markdown, TXT, PDF, DOCX, PPTX, CSV, XLSX, JSON, EML, ZIP, and source code) into Echo Hive.
            </p>
          </div>
          <span className="text-xs font-mono text-stone-500">
            Workspace-confined · ignores node_modules &amp; .git
          </span>
        </div>

        <form onSubmit={handleFolderIngest} className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-6">
            <label htmlFor="folder-path-input" className="block text-xs font-medium text-stone-700 mb-1">
              Project Folder Path
            </label>
            <input
              id="folder-path-input"
              type="text"
              disabled={!canWrite || ingestingFolder}
              value={folderPath}
              onChange={(e) => setFolderPath(e.target.value)}
              placeholder="e.g., watched_docs or ./ontology"
              className="w-full px-3 py-2 text-sm font-mono bg-[#FCF5E7] border border-[#DCC6A1] rounded-lg text-[#162019] placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-[#0C3320] focus:border-[#0C3320] disabled:opacity-60"
            />
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="folder-project" className="block text-xs font-medium text-stone-700 mb-1">
              Project
            </label>
            <select
              id="folder-project"
              disabled={!canWrite || ingestingFolder}
              value={folderProject}
              onChange={(e) => setFolderProject(e.target.value)}
              className="w-full px-2.5 py-2 text-sm bg-[#FCF5E7] border border-[#DCC6A1] rounded-lg text-[#162019] focus:outline-none focus:ring-2 focus:ring-[#0C3320] disabled:opacity-60"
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
            <label htmlFor="folder-acl" className="block text-xs font-medium text-stone-700 mb-1">
              ACL Level
            </label>
            <select
              id="folder-acl"
              disabled={!canWrite || ingestingFolder}
              value={folderAcl}
              onChange={(e) => setFolderAcl(e.target.value as AclLevel)}
              className="w-full px-2.5 py-2 text-sm bg-[#FCF5E7] border border-[#DCC6A1] rounded-lg text-[#162019] focus:outline-none focus:ring-2 focus:ring-[#0C3320] disabled:opacity-60"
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
              className="w-full py-2 px-4 text-sm font-medium text-[#FFF9EE] bg-[#0C3320] hover:bg-[#082416] disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {ingestingFolder ? 'Ingesting...' : 'Ingest Folder'}
            </button>
          </div>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-stone-600">
          <div className="flex flex-wrap items-center gap-2">
            <span>Workspace examples:</span>
            <button
              type="button"
              disabled={!canWrite || ingestingFolder}
              onClick={() => setFolderPath('watched_docs')}
              className="font-mono text-[#0C3320] hover:text-[#14472E] underline underline-offset-2 disabled:opacity-45"
            >
              watched_docs
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              disabled={!canWrite || ingestingFolder}
              onClick={() => setFolderPath('ontology')}
              className="font-mono text-[#0C3320] hover:text-[#14472E] underline underline-offset-2 disabled:opacity-45"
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
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0C3320] hover:text-[#14472E] disabled:opacity-45 whitespace-nowrap"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              Or pick folder from your computer
            </button>
          </div>
        </div>

        {folderSummary && (
          <div className="pt-4 border-t border-[#E5D3B3] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-medium text-[#162019]">
                Scan results for <span className="font-mono">{folderSummary.folderPath}</span>
              </div>
              <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-stone-600">
                <span className="text-emerald-800 font-medium">
                  {motionEnabled ? (
                    <CountUp to={folderSummary.ingestedCount} duration={0.9} trigger="load" />
                  ) : (
                    folderSummary.ingestedCount
                  )}{' '}
                  ingested
                </span>
                <span>
                  {motionEnabled ? (
                    <CountUp to={folderSummary.skippedUnchangedCount} duration={0.9} trigger="load" />
                  ) : (
                    folderSummary.skippedUnchangedCount
                  )}{' '}
                  unchanged
                </span>
                {folderSummary.blockedSecretCount > 0 && (
                  <span className="text-red-700 font-medium">
                    {motionEnabled ? (
                      <CountUp to={folderSummary.blockedSecretCount} duration={0.9} trigger="load" />
                    ) : (
                      folderSummary.blockedSecretCount
                    )}{' '}
                    blocked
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
              <div
                ref={folderRowsRef}
                className="max-h-56 overflow-y-auto border border-[#E5D3B3] rounded-lg divide-y divide-[#EFE1C9]"
              >
                {folderSummary.files.map((item) => (
                  <div
                    key={item.path}
                    data-ingest-row={item.status}
                    className="px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="font-mono text-[#162019] truncate">{item.path}</p>
                      {item.reason && (
                        <p className="text-[11px] text-red-700 mt-0.5">{item.reason}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-3 font-mono text-[11px] whitespace-nowrap shrink-0">
                      {item.status === 'ingested' && (
                        <span className="text-stone-500">
                          {item.extractedUnitsCount} units · {item.conflictsCount} conflicts · {item.echoesCount} echoes
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center gap-1 font-medium ${
                          item.status === 'ingested'
                            ? 'text-emerald-800'
                            : item.status === 'skipped_unchanged'
                              ? 'text-stone-500'
                              : 'text-red-700'
                        }`}
                      >
                        {item.status === 'ingested' && (
                          <Check data-ingest-check className="w-3 h-3 text-emerald-700" />
                        )}
                        {item.status === 'blocked_secret' && (
                          <ShieldAlert data-ingest-shield className="w-3 h-3 text-red-700" />
                        )}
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
              <p className="text-xs text-stone-500">
                No supported documents found inside this folder.
              </p>
            )}
          </div>
        )}
      </section>

      {/* Connectors Grid */}
      <section data-anim aria-labelledby="connectors-heading">
        <div className="flex items-center justify-between mb-3">
          <h2 id="connectors-heading" className="font-display text-base font-semibold text-[#162019]">
            Data Connectors
          </h2>
          <span className="text-xs text-stone-600">
            Unified ingestion interface · SHA-256 change detection
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {data.connectors.map((conn) => (
            <div
              key={conn.id}
              className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-4 flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[#162019]">{conn.name}</h3>
                  <span
                    className={`font-mono text-xs font-medium ${
                      conn.mode === 'live' ? 'text-emerald-800' : 'text-amber-800'
                    }`}
                  >
                    Mode: {conn.mode === 'live' ? 'Live' : 'Fixture'}
                  </span>
                </div>
                <p className="text-xs text-stone-600 mt-1.5 leading-relaxed">{conn.description}</p>
              </div>

              <div className="pt-3 border-t border-[#EFE1C9] flex items-center justify-between gap-2">
                <div className="text-[11px] text-stone-500 font-mono tabular-nums">
                  {conn.syncedCount} synced · {conn.skippedUnchangedCount} skipped
                  <br />
                  {conn.lastSyncAt ? formatDateTime(conn.lastSyncAt) : 'Never synced'}
                </div>
                <button
                  type="button"
                  disabled={!canWrite || syncingId === conn.id}
                  onClick={() => handleSync(conn.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0C3320] bg-[#FCF5E7] border border-[#DCC6A1] hover:bg-[#F5E7CE] disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingId === conn.id ? 'animate-spin' : ''}`} />
                  {syncingId === conn.id ? 'Syncing...' : 'Sync'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Audio Transcription Upload (Hugging Face Trelis/whisper-small-llm-lingo via env) */}
      <section data-anim>
        <form
          onSubmit={handleAudioUpload}
          className={`border rounded-xl p-6 space-y-3 shadow-[0_2px_16px_rgba(186,142,66,0.08)] ${
            data.sttConfigured
              ? 'bg-[#FFFDF8] border-[#E5D3B3]'
              : 'bg-[#FCF5E7] border-[#E5D3B3]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {data.sttConfigured ? (
                <Mic className="w-4 h-4 text-[#0C3320] shrink-0" />
              ) : (
                <MicOff className="w-4 h-4 text-stone-400 shrink-0" />
              )}
              <h2 className="font-display text-sm font-semibold text-[#162019]">
                Audio Transcription Upload
              </h2>
            </div>
            <span
              className={`font-mono text-xs font-medium whitespace-nowrap ${
                data.sttConfigured ? 'text-emerald-800' : 'text-stone-500'
              }`}
            >
              {data.sttConfigured ? 'Enabled' : 'Disabled'}
            </span>
          </div>

          <p className="text-xs text-stone-600 leading-relaxed">
            {data.sttConfigured
              ? `Transcribes meeting audio (.mp3, .wav, .flac, .ogg, .m4a, .webm; 25MB cap) via ${data.stt?.provider} (${data.stt?.model}) into the extraction & Echo pipeline.`
              : 'Configured for Hugging Face STT (Trelis/whisper-small-llm-lingo). Set STT_PROVIDER, STT_MODEL, and STT_API_KEY in .env to enable audio upload.'}
          </p>

          {data.sttConfigured && (
            <>
              <div>
                <label htmlFor="audio-title" className="block text-xs font-medium text-stone-700 mb-1">
                  Meeting / Recording Title (optional)
                </label>
                <input
                  id="audio-title"
                  type="text"
                  disabled={!canWrite}
                  value={audioTitle}
                  onChange={(e) => setAudioTitle(e.target.value)}
                  placeholder="e.g., Atlas Architecture Sync Recording"
                  className="w-full px-3 py-1.5 text-xs bg-[#FCF5E7] border border-[#DCC6A1] rounded-lg text-[#162019]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="audio-project" className="block text-xs font-medium text-stone-700 mb-1">
                    Project
                  </label>
                  <select
                    id="audio-project"
                    disabled={!canWrite}
                    value={audioProject}
                    onChange={(e) => setAudioProject(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs bg-[#FCF5E7] border border-[#DCC6A1] rounded-lg text-[#162019]"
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
                  <label htmlFor="audio-acl" className="block text-xs font-medium text-stone-700 mb-1">
                    ACL Level
                  </label>
                  <select
                    id="audio-acl"
                    disabled={!canWrite}
                    value={audioAcl}
                    onChange={(e) => setAudioAcl(e.target.value as AclLevel)}
                    className="w-full px-2.5 py-1.5 text-xs bg-[#FCF5E7] border border-[#DCC6A1] rounded-lg text-[#162019]"
                  >
                    <option value="public">Public</option>
                    <option value="member">Member</option>
                    {canWriteRestricted && <option value="restricted">Restricted</option>}
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="audio-file-input" className="block text-xs font-medium text-stone-700 mb-1">
                  Choose Audio File
                </label>
                <input
                  id="audio-file-input"
                  type="file"
                  disabled={!canWrite}
                  accept=".mp3,.wav,.flac,.ogg,.m4a,.webm,audio/*"
                  onChange={(e) => setSelectedAudio(e.target.files?.[0] || null)}
                  className="block w-full text-xs text-stone-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-[#DCC6A1] file:text-xs file:font-medium file:bg-[#FCF5E7] file:text-[#0C3320] hover:file:bg-[#F5E7CE]"
                />
              </div>
              <button
                type="submit"
                disabled={!canWrite || transcribing || !selectedAudio}
                className="w-full py-2 px-4 text-xs font-medium text-[#FFF9EE] bg-[#0C3320] hover:bg-[#082416] disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap"
              >
                {transcribing ? 'Transcribing & Indexing...' : 'Transcribe & Ingest Audio'}
              </button>
            </>
          )}
        </form>
      </section>

      {/* Accessible Document Index Table */}
      <section data-anim className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5D3B3] bg-[#FCF3E3]/70 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#0C3320]" />
            <h2 className="font-display text-base font-semibold text-[#162019]">
              Indexed Knowledge Corpus ({data.documents.length} accessible)
            </h2>
          </div>
          <span className="text-xs text-stone-600">
            Filtered by {user.role} permissions
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5D3B3] bg-[#FCF5E7] text-xs font-medium text-stone-600">
                <th className="py-2.5 px-4">Document</th>
                <th className="py-2.5 px-4">Project / Dataset</th>
                <th className="py-2.5 px-4">Source</th>
                <th className="py-2.5 px-4">ACL</th>
                <th className="py-2.5 px-4 text-right">Hash</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE1C9] text-xs">
              {data.documents.map((doc) => (
                <tr key={doc.id} className="hover:bg-[#FCF5E7]/70 transition-colors">
                  <td className="py-3 px-4 max-w-sm">
                    <p className="font-medium text-[#162019] truncate">{doc.title}</p>
                    <p className="text-[11px] text-stone-500 font-mono truncate">{doc.uri}</p>
                  </td>
                  <td className="py-3 px-4 font-mono text-stone-600 whitespace-nowrap">
                    {doc.projectId}
                  </td>
                  <td className="py-3 px-4 text-stone-600 whitespace-nowrap">{doc.source}</td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <span
                      className={`font-medium capitalize ${
                        doc.aclLevel === 'restricted'
                          ? 'text-red-800'
                          : doc.aclLevel === 'member'
                            ? 'text-amber-800'
                            : 'text-emerald-800'
                      }`}
                    >
                      {doc.aclLevel}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-stone-400">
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
