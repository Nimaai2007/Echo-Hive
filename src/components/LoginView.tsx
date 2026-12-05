import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Cloud,
  Cpu,
  Database,
  Eye,
  EyeOff,
  FileText,
  GitBranch,
  GitCompareArrows,
  KeyRound,
  Lock,
  Mail,
  Network,
  Radio,
  ShieldCheck,
} from 'lucide-react';
import type { PublicUser, Role } from '../shared/types';
import { apiFetch } from '../lib/api';

interface DemoAccount {
  id: string;
  name: string;
  email: string;
  role: Role;
  projectIds: string[];
}

interface LoginViewProps {
  onAuthenticated: (token: string, user: PublicUser) => void;
}

const ROLE_DESCRIPTIONS: Record<Role, string> = {
  admin: 'Full organization governance, conflicts & dataset ACLs',
  manager: 'Read/write across assigned projects including restricted M&A',
  member: 'Atlas & Beacon + public docs; restricted sources masked',
  viewer: 'Read-only Atlas & public docs; zero restricted leakage',
};

const ROLE_TONE: Record<Role, string> = {
  admin: 'text-amber-800',
  manager: 'text-[#0C3320]',
  member: 'text-teal-800',
  viewer: 'text-stone-600',
};

const KNOWLEDGE_ITEMS = [
  { icon: GitBranch, label: 'GitHub ADRs' },
  { icon: Cloud, label: 'Google Drive' },
  { icon: Database, label: 'Local Vault' },
  { icon: Calendar, label: 'Calendar Sync' },
  { icon: Mail, label: 'Email Threads' },
  { icon: Radio, label: 'Echo Memory' },
  { icon: GitCompareArrows, label: 'Decision Diffs' },
  { icon: Network, label: 'Knowledge Graph' },
];

const SECURITY_ITEMS = [
  { icon: ShieldCheck, label: 'Zero-Leak ACL' },
  { icon: Lock, label: 'AES-256-GCM' },
  { icon: KeyRound, label: 'JWT Memory Auth' },
  { icon: Cpu, label: 'Cited Retrieval' },
  { icon: FileText, label: 'Audit Trail' },
];

export function LoginView({ onAuthenticated }: LoginViewProps) {
  const [accounts, setAccounts] = useState<DemoAccount[]>([]);
  const [authMode, setAuthMode] = useState<'roles' | 'credentials'>('roles');
  const [email, setEmail] = useState('elena.manager@meridian-labs.io');
  const [password, setPassword] = useState('EchoHive2026!');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    apiFetch<{ accounts: DemoAccount[] }>('/api/auth/demo-accounts')
      .then((res) => setAccounts(res.accounts))
      .catch(() => {});
  }, []);

  async function submitLogin(loginEmail: string, loginPassword: string) {
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: PublicUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: loginEmail.trim(), password: loginPassword }),
      });
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError('Please enter both email and password.');
      return;
    }
    submitLogin(email, password);
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-6xl rounded-3xl overflow-hidden border border-[#DCC6A1] shadow-[0_24px_60px_rgba(12,51,32,0.16)] bg-[#FFFDF8] grid grid-cols-1 lg:grid-cols-12">
        {/* Left Botanical Showcase Panel with Animated Connector Marquee */}
        <section className="lg:col-span-7 relative bg-[#0C3320] text-[#FFF9EE] p-8 sm:p-10 flex flex-col justify-between gap-10 overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -left-24 w-96 h-96 rounded-full bg-[#216E46]/45 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-24 -right-24 w-80 h-80 rounded-full bg-[#C47D41]/25 blur-3xl"
          />

          <div className="relative z-10 space-y-6">
            <div className="flex items-center justify-between gap-4">
              <span className="font-display text-xl font-bold tracking-tight text-[#FFF9EE] whitespace-nowrap">
                Echo Hive
              </span>
              <span className="text-xs font-mono text-[#B8D4C2] whitespace-nowrap">
                Meridian Labs Workspace
              </span>
            </div>

            <div className="space-y-4 pt-2">
              <p className="text-xs font-medium text-[#A9D5B9] tracking-wide">
                Dataset-Level Access Control · Cited Retrieval · Decision Intelligence
              </p>
              <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#FFF9EE] [text-wrap:balance] leading-tight">
                Institutional memory that remembers why decisions happened.
              </h1>
              <p className="text-sm text-[#D6E7DC] leading-relaxed max-w-xl">
                Connect documents, decision records, and project timelines under strict role-based
                access control—surfacing forgotten precedents, resolving conflicts, and mapping
                relationships before data ever reaches the model.
              </p>
            </div>
          </div>

          {/* Animated Knowledge & Security Marquee */}
          <div className="relative z-10 space-y-4 py-2 eh-marquee-group" aria-label="Supported sources and security guarantees">
            <div className="relative overflow-hidden">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-[#0C3320] to-transparent z-10"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-[#0C3320] to-transparent z-10"
              />
              <div className="eh-marquee-track gap-6">
                {[...KNOWLEDGE_ITEMS, ...KNOWLEDGE_ITEMS].map((item, idx) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={`${item.label}-${idx}`}
                      className="inline-flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-[#13422B]/80 border border-[#1E5C3C] text-[#EEF7F1] shrink-0"
                    >
                      <Icon className="w-4 h-4 text-[#A9D5B9] shrink-0" />
                      <span className="text-xs font-medium whitespace-nowrap">{item.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="relative overflow-hidden">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-[#0C3320] to-transparent z-10"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-[#0C3320] to-transparent z-10"
              />
              <div className="eh-marquee-track-reverse gap-5">
                {[...SECURITY_ITEMS, ...SECURITY_ITEMS].map((item, idx) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={`${item.label}-${idx}`}
                      className="inline-flex items-center gap-2 text-xs text-[#B8D4C2] shrink-0"
                    >
                      <Icon className="w-3.5 h-3.5 text-[#E5C185] shrink-0" />
                      <span className="font-mono whitespace-nowrap">{item.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="relative z-10 pt-5 border-t border-[#1A5236] flex items-center gap-2.5 text-xs text-[#B8D4C2]">
            <ShieldCheck className="w-4 h-4 text-[#A9D5B9] shrink-0" />
            <span>
              Session tokens are held strictly in browser memory and enforced server-side on every query.
            </span>
          </div>
        </section>

        {/* Right Warm Ivory Authentication Panel */}
        <section className="lg:col-span-5 bg-[#FFFDF8] p-8 sm:p-10 flex flex-col justify-between">
          <div className="space-y-6">
            <div>
              <h2 className="font-display text-2xl font-bold text-[#162019]">Sign in</h2>
              <p className="text-xs text-stone-600 mt-1">
                Pick a Meridian Labs role for instant verification or sign in with credentials.
              </p>
            </div>

            {/* Mode Switcher */}
            <div
              role="tablist"
              aria-label="Sign-in method"
              className="grid grid-cols-2 gap-1 p-1 bg-[#F5E7CE] rounded-xl"
            >
              <button
                type="button"
                role="tab"
                aria-selected={authMode === 'roles'}
                onClick={() => {
                  setAuthMode('roles');
                  setError(null);
                }}
                className={`py-2 px-3 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  authMode === 'roles'
                    ? 'bg-[#FFFDF8] text-[#09291B] shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                Demo Roles
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={authMode === 'credentials'}
                onClick={() => {
                  setAuthMode('credentials');
                  setError(null);
                }}
                className={`py-2 px-3 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  authMode === 'credentials'
                    ? 'bg-[#FFFDF8] text-[#09291B] shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                Email &amp; Password
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="text-xs text-red-900 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5"
              >
                {error}
              </div>
            )}

            {authMode === 'roles' ? (
              <div className="space-y-2.5">
                {accounts.map((acc) => (
                  <button
                    key={acc.id}
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setEmail(acc.email);
                      setPassword('EchoHive2026!');
                      submitLogin(acc.email, 'EchoHive2026!');
                    }}
                    className="group w-full text-left px-4 py-3.5 bg-[#FCF5E7]/75 hover:bg-[#F5E7CE]/80 border border-[#E5D3B3] hover:border-[#C9AF82] rounded-xl transition-colors flex items-center justify-between gap-3 focus-visible:outline-2 focus-visible:outline-[#0C3320] disabled:opacity-50"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-sm">
                        <span className="font-semibold text-[#162019]">{acc.name}</span>
                        <span className="text-stone-400" aria-hidden="true">·</span>
                        <span className={`font-mono text-xs capitalize font-medium ${ROLE_TONE[acc.role]}`}>
                          {acc.role}
                        </span>
                      </div>
                      <p className="text-xs text-stone-600 mt-0.5 line-clamp-1">
                        {ROLE_DESCRIPTIONS[acc.role]}
                      </p>
                      <p className="font-mono text-[11px] text-stone-500 mt-0.5 truncate">
                        {acc.email}
                      </p>
                    </div>
                    <ArrowRight className="w-4 h-4 text-[#0C3320] shrink-0 transition-transform group-hover:translate-x-0.5" />
                  </button>
                ))}
              </div>
            ) : (
              <form onSubmit={handleFormSubmit} className="space-y-4">
                <div>
                  <label htmlFor="login-email" className="block text-xs font-medium text-stone-700 mb-1.5">
                    Work Email
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-email"
                      type="email"
                      autoComplete="username"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-[#FCF5E7] border border-[#DCC6A1] rounded-xl text-[#162019] placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-[#0C3320] focus:border-[#0C3320]"
                      placeholder="name@meridian-labs.io"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="login-password" className="block text-xs font-medium text-stone-700 mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full pl-10 pr-10 py-2.5 text-sm bg-[#FCF5E7] border border-[#DCC6A1] rounded-xl text-[#162019] placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-[#0C3320] focus:border-[#0C3320]"
                      placeholder="Enter your password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-500 hover:text-[#0C3320] p-1"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 text-sm font-semibold text-[#FFF9EE] bg-[#0C3320] hover:bg-[#082416] disabled:opacity-50 rounded-xl transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <span>{loading ? 'Authenticating...' : 'Sign In to Echo Hive'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            )}
          </div>

          <div className="mt-8 pt-4 border-t border-[#EFE1C9] flex items-center justify-between gap-2 text-xs text-stone-500">
            <span className="font-mono">Demo pass: EchoHive2026!</span>
            <span>Role-scoped ACL active</span>
          </div>
        </section>
      </div>
    </div>
  );
}
