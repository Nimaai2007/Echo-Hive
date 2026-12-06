import React, { useEffect, useRef, useState } from 'react';
import { Shield, Users } from 'lucide-react';
import type { AuditLogEntry, Project, PublicUser, Role, SttStatus } from '../shared/types';
import { apiFetch, formatDateTime } from '../lib/api';
import { EASE, Flip, gsap, useGSAP } from '@/src/motion/gsap';
import { getReducedMotion, useMotionEnabled } from '@/src/motion/motionOK';
import CountUp from './reactbits/CountUp';

interface AdminViewProps {
  user: PublicUser;
}

interface AdminOverview {
  users: PublicUser[];
  projects: Project[];
  auditLogs: AuditLogEntry[];
  database?: {
    mode: 'postgres_pgvector' | 'in_memory_fallback';
    configured: boolean;
    connected: boolean;
    embeddingModel: string;
    embeddingDimensions: number;
    detail: string;
    counts: {
      documents: number;
      embeddedDocuments: number;
      memoryUnits: number;
      conflicts: number;
      echoes: number;
      chatSessions: number;
    };
  };
  llmStatus: {
    mode: string;
    provider?: string;
    providerLabel?: string;
    baseUrl: string;
    configuredModels: { extract: string; judge: string; answer: string; embedding?: string };
    totalCalls: number;
    cacheHits: number;
  };
  sttStatus?: SttStatus;
  cognee: { reachable: boolean; mode: string; baseUrl: string; detail: string };
}

export function AdminView({ user }: AdminViewProps) {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const motionEnabled = useMotionEnabled();
  const rootRef = useRef<HTMLDivElement>(null);
  const usersIntroDoneRef = useRef(false);
  const lastSavedUserIdRef = useRef<string | null>(null);
  const pendingAuditFlipRef = useRef<Flip.FlipState | null>(null);

  async function loadAdmin() {
    try {
      const res = await apiFetch<AdminOverview>('/api/admin/overview');
      if (!getReducedMotion() && rootRef.current) {
        const auditRows = rootRef.current.querySelectorAll<HTMLElement>('[data-audit-row]');
        if (auditRows.length > 0) {
          pendingAuditFlipRef.current = Flip.getState(auditRows);
        }
      }
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin access required.');
    }
  }

  useEffect(() => {
    loadAdmin();
  }, [user.id]);

  // I1: Stagger user table rows once on load
  useGSAP(
    () => {
      if (!data || usersIntroDoneRef.current || getReducedMotion() || !rootRef.current) return;
      const rows = rootRef.current.querySelectorAll<HTMLElement>('[data-admin-user-row]');
      if (rows.length === 0) return;
      usersIntroDoneRef.current = true;
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.from(rows, {
          opacity: 0,
          y: 8,
          duration: 0.3,
          stagger: 0.03,
          ease: EASE.out,
          clearProps: 'opacity,transform',
        });
      });
      return () => mm.revert();
    },
    { scope: rootRef, dependencies: [Boolean(data)] },
  );

  // I1: Flash saved user row when savingId clears + notice appears
  useGSAP(
    () => {
      if (savingId || !notice || !lastSavedUserIdRef.current || getReducedMotion() || !rootRef.current) {
        return;
      }
      const savedRow = rootRef.current.querySelector<HTMLElement>(
        `[data-admin-user-row="${CSS.escape(lastSavedUserIdRef.current)}"]`,
      );
      lastSavedUserIdRef.current = null;
      if (savedRow) {
        gsap.fromTo(
          savedRow,
          { backgroundColor: '#EAF4EE' },
          {
            backgroundColor: 'rgba(234, 244, 238, 0)',
            duration: 0.8,
            ease: EASE.out,
            clearProps: 'backgroundColor',
          },
        );
      }
    },
    { scope: rootRef, dependencies: [savingId, notice] },
  );

  // I1: Slide newly added audit log rows via Flip after refresh
  useGSAP(
    () => {
      const state = pendingAuditFlipRef.current;
      pendingAuditFlipRef.current = null;
      if (!state || getReducedMotion()) return;
      Flip.from(state, {
        duration: 0.35,
        ease: EASE.out,
        clearProps: 'all',
        onEnter: (els) =>
          gsap.fromTo(
            els,
            { opacity: 0, y: -10 },
            { opacity: 1, y: 0, duration: 0.3, stagger: 0.03, ease: EASE.out, clearProps: 'opacity,transform' },
          ),
      });
    },
    { scope: rootRef, dependencies: [data?.auditLogs.length] },
  );

  async function handleRoleChange(targetId: string, newRole: Role) {
    lastSavedUserIdRef.current = targetId;
    setSavingId(targetId);
    setNotice(null);
    try {
      await apiFetch(`/api/admin/users/${targetId}`, {
        method: 'PATCH',
        body: JSON.stringify({ role: newRole }),
      });
      setNotice('Updated user role and logged audit entry.');
      await loadAdmin();
    } catch (err) {
      lastSavedUserIdRef.current = null;
      setError(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setSavingId(null);
    }
  }

  async function handleToggleProject(target: PublicUser, projectId: string) {
    lastSavedUserIdRef.current = target.id;
    setSavingId(target.id);
    setNotice(null);
    const has = target.projectIds.includes(projectId);
    const nextIds = has
      ? target.projectIds.filter((id) => id !== projectId)
      : [...target.projectIds, projectId];
    try {
      await apiFetch(`/api/admin/users/${target.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ projectIds: nextIds }),
      });
      setNotice(`Updated project membership for ${target.name}.`);
      await loadAdmin();
    } catch (err) {
      lastSavedUserIdRef.current = null;
      setError(err instanceof Error ? err.message : 'Membership update failed.');
    } finally {
      setSavingId(null);
    }
  }

  if (error) {
    return (
      <div className="bg-[#FEF2F2] border border-red-200 rounded-xl p-6 text-sm text-red-900">
        {error}
      </div>
    );
  }

  if (!data) {
    return <div className="p-6 text-sm text-stone-500">Loading governance console...</div>;
  }

  return (
    <div ref={rootRef} className="space-y-8">
      <div data-anim>
        <h1 className="font-display text-2xl font-bold text-[#162019]">
          Admin & Access Governance
        </h1>
        <p className="text-sm text-stone-600 mt-1">
          Manage user roles, project dataset memberships, Cognee/LLM adapter configuration, and the immutable access audit log.
        </p>
      </div>

      {notice && (
        <div role="status" className="px-4 py-3 rounded-lg bg-[#EAF4EE] border border-[#BBD8C6] text-sm text-[#09291B]">
          {notice}
        </div>
      )}

      {/* Users & Project Membership Matrix */}
      <section data-anim className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5D3B3] bg-[#FCF3E3]/55 flex items-center gap-2">
          <Users className="w-4 h-4 text-[#0C3320]" />
          <h2 className="font-display text-base font-semibold text-[#162019]">
            Users, Roles & Project Dataset Grants
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#E5D3B3] bg-[#FCF3E3] text-stone-600">
                <th className="py-2.5 px-4">User</th>
                <th className="py-2.5 px-4">Cognee Principal</th>
                <th className="py-2.5 px-4">Role</th>
                <th className="py-2.5 px-4">Project Memberships</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE1C9]">
              {data.users.map((u) => (
                <tr key={u.id} data-admin-user-row={u.id} className="hover:bg-[#FCF5E7]/65 transition-colors">
                  <td className="py-3 px-4">
                    <p className="font-semibold text-[#162019]">{u.name}</p>
                    <p className="font-mono text-stone-500">{u.email}</p>
                  </td>
                  <td className="py-3 px-4 font-mono text-stone-500">{u.cogneeUserId}</td>
                  <td className="py-3 px-4">
                    <label htmlFor={`role-${u.id}`} className="sr-only">
                      Role for {u.name}
                    </label>
                    <select
                      id={`role-${u.id}`}
                      disabled={savingId === u.id}
                      value={u.role}
                      onChange={(e) => handleRoleChange(u.id, e.target.value as Role)}
                      className="px-2.5 py-1.5 text-xs border border-[#DCC6A1] rounded-md bg-[#FCF5E7] text-[#162019] capitalize focus:outline-none focus:ring-2 focus:ring-[#0C3320]/20 focus:border-[#0C3320]"
                    >
                      <option value="admin">admin</option>
                      <option value="manager">manager</option>
                      <option value="member">member</option>
                      <option value="viewer">viewer</option>
                    </select>
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex flex-wrap gap-2.5">
                      {data.projects.map((p) => {
                        const checked = u.projectIds.includes(p.id);
                        return (
                          <label
                            key={p.id}
                            className="inline-flex items-center gap-1.5 text-xs text-stone-700 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              disabled={savingId === u.id}
                              checked={checked}
                              onChange={() => handleToggleProject(u, p.id)}
                              className="rounded border-[#C9AF82] accent-[#0C3320] text-[#0C3320] focus:ring-[#0C3320]"
                            />
                            <span>{p.name}</span>
                          </label>
                        );
                      })}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Adapter Configuration Summary */}
      <section data-anim className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
        <div className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-5 space-y-2 text-xs">
          <h2 className="font-display text-sm font-semibold text-[#162019]">
            Database & Vector Store
          </h2>
          <p className="text-stone-600 leading-relaxed">
            {data.database?.detail || 'Running seeded in-memory store.'}
          </p>
          <p className="font-mono text-stone-700">
            Mode: {data.database?.mode || 'in_memory_fallback'} ·{' '}
            {data.database?.embeddingDimensions || 384}d
          </p>
          <p className="font-mono text-stone-500 truncate">
            Embedding: {data.database?.embeddingModel || data.llmStatus.configuredModels.embedding || 'local-hash-384'}
          </p>
          {data.database && (
            <p className="font-mono text-stone-500 tabular-nums">
              Docs: {data.database.counts.documents} ({data.database.counts.embeddedDocuments} indexed) · Units: {data.database.counts.memoryUnits}
            </p>
          )}
        </div>

        <div className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-5 space-y-2 text-xs">
          <h2 className="font-display text-sm font-semibold text-[#162019]">Cognee Service Adapter</h2>
          <p className="text-stone-600 leading-relaxed">{data.cognee.detail}</p>
          <p className="font-mono text-stone-500">
            Endpoint: {data.cognee.baseUrl}
          </p>
          <p className="font-mono text-stone-500">
            Mode: {data.cognee.mode}
          </p>
        </div>

        <div className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-5 space-y-2 text-xs">
          <h2 className="font-display text-sm font-semibold text-[#162019]">
            LLM Client Adapter
          </h2>
          <p className="text-[#0C3320] font-medium">
            {data.llmStatus.providerLabel || 'Deterministic Local Fallback'}
          </p>
          <p className="font-mono text-stone-700 truncate">
            Answer: {data.llmStatus.configuredModels.answer}
          </p>
          <p className="font-mono text-stone-500">
            Mode: {data.llmStatus.mode}
          </p>
          <p className="font-mono text-stone-500 tabular-nums">
            Calls logged:{' '}
            {motionEnabled ? (
              <CountUp to={data.llmStatus.totalCalls} duration={0.8} trigger="load" />
            ) : (
              data.llmStatus.totalCalls
            )}{' '}
            · Cache hits:{' '}
            {motionEnabled ? (
              <CountUp to={data.llmStatus.cacheHits} duration={0.8} trigger="load" />
            ) : (
              data.llmStatus.cacheHits
            )}
          </p>
        </div>

        <div className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-5 space-y-2 text-xs">
          <h2 className="font-display text-sm font-semibold text-[#162019]">Speech-to-Text Adapter</h2>
          <p className="font-mono text-stone-700">
            Provider: {data.sttStatus?.provider || 'unconfigured'} · Status:{' '}
            {data.sttStatus?.configured ? 'enabled' : 'disabled'}
          </p>
          <p className="font-mono text-stone-500 truncate">
            Model: {data.sttStatus?.model || 'Trelis/whisper-small-llm-lingo'}
          </p>
        </div>
      </section>

      {/* Audit Log */}
      <section data-anim className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5D3B3] bg-[#FCF3E3]/55 flex items-center gap-2">
          <Shield className="w-4 h-4 text-[#0C3320]" />
          <h2 className="font-display text-base font-semibold text-[#162019]">
            Query & Access Audit Log ({data.auditLogs.length})
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#E5D3B3] bg-[#FCF3E3] text-stone-600">
                <th className="py-2.5 px-4">Timestamp</th>
                <th className="py-2.5 px-4">User</th>
                <th className="py-2.5 px-4">Action</th>
                <th className="py-2.5 px-4">Query / Target</th>
                <th className="py-2.5 px-4">Sources Returned</th>
                <th className="py-2.5 px-4 text-right">ACL Filtered</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE1C9]">
              {data.auditLogs.map((log) => (
                <tr key={log.id} data-audit-row={log.id} className="hover:bg-[#FCF5E7]/65 transition-colors">
                  <td className="py-2.5 px-4 font-mono tabular-nums text-stone-500 whitespace-nowrap">
                    {formatDateTime(log.timestamp)}
                  </td>
                  <td className="py-2.5 px-4 whitespace-nowrap">
                    <span className="font-medium text-[#162019]">{log.userEmail}</span>
                    <span className="text-stone-400"> · {log.userRole}</span>
                  </td>
                  <td className="py-2.5 px-4 font-mono text-stone-600 whitespace-nowrap">
                    {log.action}
                  </td>
                  <td className="py-2.5 px-4 text-stone-700 max-w-xs truncate">
                    {log.queryOrTarget}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-stone-500">
                    {log.returnedSourceIds.length > 0 ? log.returnedSourceIds.join(', ') : 'none'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-stone-700">
                    {log.deniedCount}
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
