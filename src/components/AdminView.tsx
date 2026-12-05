import React, { useEffect, useState } from 'react';
import { Shield, Users } from 'lucide-react';
import type { AuditLogEntry, Project, PublicUser, Role, SttStatus } from '../shared/types';
import { apiFetch, formatDateTime } from '../lib/api';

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

  async function loadAdmin() {
    try {
      const res = await apiFetch<AdminOverview>('/api/admin/overview');
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin access required.');
    }
  }

  useEffect(() => {
    loadAdmin();
  }, [user.id]);

  async function handleRoleChange(targetId: string, newRole: Role) {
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
      setError(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setSavingId(null);
    }
  }

  async function handleToggleProject(target: PublicUser, projectId: string) {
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
      setError(err instanceof Error ? err.message : 'Membership update failed.');
    } finally {
      setSavingId(null);
    }
  }

  if (error) {
    return (
      <div className="bg-white border border-red-200 rounded-xl p-6 text-sm text-red-800">
        {error}
      </div>
    );
  }

  if (!data) {
    return <div className="p-6 text-sm text-slate-500">Loading governance console...</div>;
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">
          Admin & Access Governance
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Manage user roles, project dataset memberships, Cognee/LLM adapter configuration, and the immutable access audit log.
        </p>
      </div>

      {notice && (
        <div role="status" className="px-4 py-3 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-900">
          {notice}
        </div>
      )}

      {/* Users & Project Membership Matrix */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
          <Users className="w-4 h-4 text-slate-500" />
          <h2 className="font-display text-base font-semibold text-slate-900">
            Users, Roles & Project Dataset Grants
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="py-2.5 px-4">User</th>
                <th className="py-2.5 px-4">Cognee Principal</th>
                <th className="py-2.5 px-4">Role</th>
                <th className="py-2.5 px-4">Project Memberships</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.users.map((u) => (
                <tr key={u.id}>
                  <td className="py-3 px-4">
                    <p className="font-semibold text-slate-900">{u.name}</p>
                    <p className="font-mono text-slate-500">{u.email}</p>
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-500">{u.cogneeUserId}</td>
                  <td className="py-3 px-4">
                    <label htmlFor={`role-${u.id}`} className="sr-only">
                      Role for {u.name}
                    </label>
                    <select
                      id={`role-${u.id}`}
                      disabled={savingId === u.id}
                      value={u.role}
                      onChange={(e) => handleRoleChange(u.id, e.target.value as Role)}
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white capitalize"
                    >
                      <option value="admin">admin</option>
                      <option value="manager">manager</option>
                      <option value="member">member</option>
                      <option value="viewer">viewer</option>
                    </select>
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex flex-wrap gap-2">
                      {data.projects.map((p) => {
                        const checked = u.projectIds.includes(p.id);
                        return (
                          <label
                            key={p.id}
                            className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              disabled={savingId === u.id}
                              checked={checked}
                              onChange={() => handleToggleProject(u, p.id)}
                              className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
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
      <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2 text-xs">
          <h2 className="font-display text-sm font-semibold text-slate-900">
            Database & Vector Store
          </h2>
          <p className="text-slate-600 leading-relaxed">
            {data.database?.detail || 'Running seeded in-memory store.'}
          </p>
          <p className="font-mono text-slate-600">
            Mode: {data.database?.mode || 'in_memory_fallback'} ·{' '}
            {data.database?.embeddingDimensions || 384}d
          </p>
          <p className="font-mono text-slate-500 truncate">
            Embedding: {data.database?.embeddingModel || data.llmStatus.configuredModels.embedding || 'local-hash-384'}
          </p>
          {data.database && (
            <p className="font-mono text-slate-500 tabular-nums">
              Docs: {data.database.counts.documents} ({data.database.counts.embeddedDocuments} indexed) · Units: {data.database.counts.memoryUnits}
            </p>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2 text-xs">
          <h2 className="font-display text-sm font-semibold text-slate-900">Cognee Service Adapter</h2>
          <p className="text-slate-600 leading-relaxed">{data.cognee.detail}</p>
          <p className="font-mono text-slate-500">
            Endpoint: {data.cognee.baseUrl}
          </p>
          <p className="font-mono text-slate-500">
            Mode: {data.cognee.mode}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2 text-xs">
          <h2 className="font-display text-sm font-semibold text-slate-900">
            LLM Client Adapter
          </h2>
          <p className="text-slate-700 font-medium">
            {data.llmStatus.providerLabel || 'Deterministic Local Fallback'}
          </p>
          <p className="font-mono text-slate-600 truncate">
            Answer: {data.llmStatus.configuredModels.answer}
          </p>
          <p className="font-mono text-slate-500">
            Mode: {data.llmStatus.mode}
          </p>
          <p className="font-mono text-slate-500 tabular-nums">
            Calls logged: {data.llmStatus.totalCalls} · Cache hits: {data.llmStatus.cacheHits}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2 text-xs">
          <h2 className="font-display text-sm font-semibold text-slate-900">Speech-to-Text Adapter</h2>
          <p className="font-mono text-slate-600">
            Provider: {data.sttStatus?.provider || 'unconfigured'} · Status:{' '}
            {data.sttStatus?.configured ? 'enabled' : 'disabled'}
          </p>
          <p className="font-mono text-slate-500 truncate">
            Model: {data.sttStatus?.model || 'Trelis/whisper-small-llm-lingo'}
          </p>
        </div>
      </section>

      {/* Audit Log */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
          <Shield className="w-4 h-4 text-slate-500" />
          <h2 className="font-display text-base font-semibold text-slate-900">
            Query & Access Audit Log ({data.auditLogs.length})
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="py-2.5 px-4">Timestamp</th>
                <th className="py-2.5 px-4">User</th>
                <th className="py-2.5 px-4">Action</th>
                <th className="py-2.5 px-4">Query / Target</th>
                <th className="py-2.5 px-4">Sources Returned</th>
                <th className="py-2.5 px-4 text-right">ACL Filtered</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                    {formatDateTime(log.timestamp)}
                  </td>
                  <td className="py-2.5 px-4 whitespace-nowrap">
                    <span className="font-medium text-slate-900">{log.userEmail}</span>
                    <span className="text-slate-400"> · {log.userRole}</span>
                  </td>
                  <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">
                    {log.action}
                  </td>
                  <td className="py-2.5 px-4 text-slate-700 max-w-xs truncate">
                    {log.queryOrTarget}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-slate-500">
                    {log.returnedSourceIds.length > 0 ? log.returnedSourceIds.join(', ') : 'none'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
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
