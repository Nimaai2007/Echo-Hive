import React, { useEffect, useState } from 'react';
import { ArrowRight, Lock, ShieldCheck } from 'lucide-react';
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
  admin: 'Full organization access, conflict resolution, user & dataset governance',
  manager: 'Read/write/share across assigned projects including restricted M&A datasets',
  member: 'Read/write on Atlas & Beacon plus org-public docs; no restricted Chimera access',
  viewer: 'Read-only on Atlas & org-public docs; restricted sources invisible everywhere',
};

export function LoginView({ onAuthenticated }: LoginViewProps) {
  const [accounts, setAccounts] = useState<DemoAccount[]>([]);
  const [email, setEmail] = useState('elena.manager@meridian-labs.io');
  const [password, setPassword] = useState('EchoHive2026!');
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
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col justify-between">
      <header className="w-full border-b border-slate-200 bg-white px-8 py-4 flex items-center justify-between gap-8">
        <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          Echo Hive
        </span>
        <span className="text-xs text-slate-500 whitespace-nowrap shrink-0">
          Meridian Labs Organizational Memory
        </span>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          {/* Left column: Value prop & Role-based demo sign-in */}
          <section className="lg:col-span-7 flex flex-col justify-between bg-white border border-slate-200 rounded-xl p-8">
            <div>
              <p className="text-xs font-medium text-blue-700 mb-3">
                Dataset-Level Access Control · Cited Retrieval · Decision Intelligence
              </p>
              <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900 [text-wrap:balance] leading-tight">
                Institutional memory that remembers why decisions happened.
              </h1>
              <p className="mt-3 text-sm text-slate-600 leading-relaxed max-w-xl">
                Sign in with any Meridian Labs role below to inspect how access control filters chat citations,
                sources, and the unified git-style Project History view before data reaches the LLM.
              </p>

              <div className="mt-8">
                <h2 className="text-xs font-semibold text-slate-500 mb-3">
                  Seeded Demo Accounts (One-Click Sign In)
                </h2>
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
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
                      className="w-full text-left px-4 py-3.5 bg-white hover:bg-slate-50 transition-colors flex items-center justify-between gap-4 focus-visible:outline-2 focus-visible:outline-blue-600"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm">
                          <span className="font-semibold text-slate-900">{acc.name}</span>
                          <span className="text-slate-300" aria-hidden="true">·</span>
                          <span className="font-mono text-xs text-blue-700 capitalize">{acc.role}</span>
                          <span className="text-slate-300" aria-hidden="true">·</span>
                          <span className="font-mono text-xs text-slate-500 truncate">{acc.email}</span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {ROLE_DESCRIPTIONS[acc.role]}
                        </p>
                      </div>
                      <span className="text-xs font-medium text-slate-700 flex items-center gap-1 whitespace-nowrap shrink-0">
                        Sign in <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-6 pt-5 border-t border-slate-100 flex items-center gap-2 text-xs text-slate-500">
              <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0" />
              <span>
                Session tokens are held strictly in browser memory and enforced server-side on every query.
              </span>
            </div>
          </section>

          {/* Right column: Standard credentials form */}
          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-8 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 text-slate-900 mb-6">
                <Lock className="w-4 h-4 text-blue-700" />
                <h2 className="font-display text-lg font-semibold">Sign in with credentials</h2>
              </div>

              <form onSubmit={handleFormSubmit} className="space-y-4">
                <div>
                  <label htmlFor="login-email" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Work Email
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    placeholder="name@meridian-labs.io"
                  />
                </div>

                <div>
                  <label htmlFor="login-password" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Password
                  </label>
                  <input
                    id="login-password"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    placeholder="Enter password"
                  />
                </div>

                {error && (
                  <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  {loading ? 'Signing in...' : 'Sign in to Echo Hive'}
                </button>
              </form>
            </div>

            <div className="mt-8 pt-5 border-t border-slate-100 text-xs text-slate-500 space-y-1">
              <p className="font-medium text-slate-700">Demo workspace password</p>
              <p className="font-mono text-slate-600">EchoHive2026!</p>
            </div>
          </section>
        </div>
      </main>

      <footer className="px-8 py-4 border-t border-slate-200 bg-white text-xs text-slate-500 flex items-center justify-between">
        <span>Echo Hive · Project Echo</span>
        <span>All answers require verified source citations</span>
      </footer>
    </div>
  );
}
