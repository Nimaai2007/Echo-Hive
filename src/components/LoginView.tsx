import React, { Suspense, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Cloud,
  Cpu,
  Database,
  Eye,
  EyeOff,
  GitBranch,
  KeyRound,
  Lock,
  Mail,
  Radio,
  ShieldCheck,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import type { PublicUser, Role } from '../shared/types';
import { apiFetch } from '../lib/api';
import { EASE, SplitText, gsap, useGSAP } from '@/src/motion/gsap';
import {
  getReducedMotion,
  hasWebGL,
  isDesktopViewport,
  supportsFinePointer,
  useMotionEnabled,
} from '@/src/motion/motionOK';
import DecryptedText from './reactbits/DecryptedText';
import Magnet from './reactbits/Magnet';
import LogoLoop, { type LogoNodeItem } from './LogoLoop';

const LazyAurora = React.lazy(() => import('./reactbits/Aurora'));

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

const ROLE_BADGE_STYLES: Record<Role, string> = {
  admin: 'bg-amber-100/90 text-amber-800 border-amber-200/80',
  manager: 'bg-emerald-100/90 text-emerald-800 border-emerald-200/80',
  member: 'bg-sky-100/90 text-sky-800 border-sky-200/80',
  viewer: 'bg-stone-200/80 text-stone-700 border-stone-300/70',
};

const KNOWLEDGE_LOGOS: LogoNodeItem[] = [
  { node: <GitBranch className="w-[1em] h-[1em]" />, title: 'GitHub ADRs', hoverColor: '#86EFAC' },
  { node: <Cloud className="w-[1em] h-[1em]" />, title: 'Google Drive', hoverColor: '#86EFAC' },
  { node: <Database className="w-[1em] h-[1em]" />, title: 'Local Vault', hoverColor: '#86EFAC' },
  { node: <Calendar className="w-[1em] h-[1em]" />, title: 'Calendar Sync', hoverColor: '#86EFAC' },
  { node: <Mail className="w-[1em] h-[1em]" />, title: 'Email Threads', hoverColor: '#86EFAC' },
  { node: <Radio className="w-[1em] h-[1em]" />, title: 'Echo Memory', hoverColor: '#86EFAC' },
];

const SECURITY_LOGOS: LogoNodeItem[] = [
  { node: <ShieldCheck className="w-[1em] h-[1em]" />, title: 'Zero-Leak ACL' },
  { node: <Lock className="w-[1em] h-[1em]" />, title: 'AES-256-GCM' },
  { node: <KeyRound className="w-[1em] h-[1em]" />, title: 'JWT Memory Auth' },
  { node: <Cpu className="w-[1em] h-[1em]" />, title: 'Cited Retrieval' },
];

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function LoginView({ onAuthenticated }: LoginViewProps) {
  const [accounts, setAccounts] = useState<DemoAccount[]>([]);
  const [authMode, setAuthMode] = useState<'roles' | 'credentials'>('roles');
  const [email, setEmail] = useState('elena.manager@echohive.io');
  const [password, setPassword] = useState('EchoHive2026!');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const motionEnabled = useMotionEnabled();
  const [canRenderAurora, setCanRenderAurora] = useState(false);
  const [auroraPaused, setAuroraPaused] = useState(false);

  const leftPanelRef = useRef<HTMLElement>(null);
  const heroSplitPrefixRef = useRef<HTMLSpanElement>(null);
  const heroSplitWordRef = useRef<HTMLSpanElement>(null);
  const underlinePathRef = useRef<SVGPathElement>(null);
  const heroSubRef = useRef<HTMLParagraphElement>(null);
  const credentialsFormRef = useRef<HTMLFormElement>(null);
  const finePointer = supportsFinePointer();

  useEffect(() => {
    apiFetch<{ accounts: DemoAccount[] }>('/api/auth/demo-accounts')
      .then((res) => setAccounts(res.accounts))
      .catch(() => {});
  }, []);

  // B1: Gate WebGL Aurora background to desktop >=1024px, WebGL2 support, motion enabled, and visible viewport/tab
  useEffect(() => {
    const updateCapable = () => {
      setCanRenderAurora(motionEnabled && isDesktopViewport() && hasWebGL());
    };
    updateCapable();
    window.addEventListener('resize', updateCapable);
    return () => window.removeEventListener('resize', updateCapable);
  }, [motionEnabled]);

  useEffect(() => {
    if (!canRenderAurora) return;
    const panel = leftPanelRef.current;
    let inView = true;

    const syncPause = () => {
      setAuroraPaused(!inView || document.hidden || getReducedMotion());
    };

    const observer =
      panel && typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver((entries) => {
            inView = entries.some((entry) => entry.isIntersecting);
            syncPause();
          })
        : null;
    if (panel && observer) observer.observe(panel);
    document.addEventListener('visibilitychange', syncPause);
    syncPause();

    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', syncPause);
    };
  }, [canRenderAurora]);

  // B3: SplitText hero headline rise + hand-drawn amber DrawSVG underline + subtitle fade
  useGSAP(
    () => {
      const prefixEl = heroSplitPrefixRef.current;
      const wordEl = heroSplitWordRef.current;
      const pathEl = underlinePathRef.current;
      const subEl = heroSubRef.current;
      if (!prefixEl || !wordEl || !pathEl) return;

      if (getReducedMotion()) {
        gsap.set(pathEl, { drawSVG: '100%', opacity: 1 });
        return;
      }

      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        const splitPrefix = new SplitText(prefixEl, { type: 'words,lines', mask: 'lines' });
        const splitLineage = new SplitText(wordEl, { type: 'words,lines', mask: 'lines' });
        const allWords = [...splitPrefix.words, ...splitLineage.words];

        gsap.set(pathEl, { drawSVG: '0%', opacity: 1 });

        const tl = gsap.timeline({
          onComplete: () => {
            splitPrefix.revert();
            splitLineage.revert();
          },
        });

        tl.from(allWords, {
          yPercent: 110,
          duration: 0.7,
          stagger: 0.05,
          ease: EASE.out,
          clearProps: 'transform',
        });

        tl.to(
          pathEl,
          {
            drawSVG: '100%',
            duration: 0.6,
            ease: EASE.out,
          },
          '-=0.08',
        );

        if (subEl) {
          gsap.from(subEl, {
            opacity: 0,
            y: 12,
            duration: 0.5,
            delay: 0.3,
            ease: EASE.out,
            clearProps: 'opacity,transform',
          });
        }

        return () => {
          splitPrefix.revert();
          splitLineage.revert();
        };
      });

      return () => mm.revert();
    },
    { scope: leftPanelRef, dependencies: [motionEnabled] },
  );

  // B4: Shake credentials form when sign-in error appears
  useGSAP(
    () => {
      if (!error || getReducedMotion()) return;
      const formEl = credentialsFormRef.current;
      if (formEl) {
        gsap.fromTo(
          formEl,
          { x: 0 },
          {
            keyframes: [{ x: -8 }, { x: 8 }, { x: -6 }, { x: 6 }, { x: -3 }, { x: 3 }, { x: 0 }],
            duration: 0.4,
            ease: 'power2.out',
            clearProps: 'transform',
          },
        );
      }
    },
    { dependencies: [error] },
  );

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
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex items-center justify-center p-4 sm:p-8">
        <motion.div
          initial={{ opacity: 0, y: 12, scale: 0.99 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
          className="w-full max-w-6xl rounded-3xl overflow-hidden border border-[#DCC6A1] shadow-[0_24px_60px_rgba(12,51,32,0.16)] bg-[#FFFDF8] grid grid-cols-1 lg:grid-cols-12"
        >
          {/* Left Botanical Showcase Panel */}
          <section
            ref={leftPanelRef}
            className="lg:col-span-7 relative bg-[#0C3320] text-[#FFF9EE] p-8 sm:p-10 flex flex-col justify-between gap-7 overflow-hidden"
          >
            {canRenderAurora && (
              <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0">
                <Suspense fallback={null}>
                  <LazyAurora
                    colorStops={['#216E46', '#2B8A57', '#C47D41']}
                    amplitude={0.42}
                    opacity={0.35}
                    dpr={1.5}
                    mouseInteraction={false}
                    paused={auroraPaused}
                  />
                </Suspense>
              </div>
            )}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-24 -left-24 w-96 h-96 rounded-full bg-[#216E46]/45 blur-3xl z-[1]"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-24 -right-24 w-80 h-80 rounded-full bg-[#C47D41]/25 blur-3xl z-[1]"
            />

            {/* Top Header + Hero Copy */}
            <div className="relative z-10 space-y-6">
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span className="w-8 h-8 rounded-lg bg-[#FFF9EE] text-[#0C3320] font-display font-bold text-xs tracking-tight flex items-center justify-center shadow-xs shrink-0">
                    EH
                  </span>
                  <span className="font-display text-xl font-bold tracking-tight text-[#FFF9EE] whitespace-nowrap">
                    Echo Hive
                  </span>
                </div>
                <span className="px-3 py-1 rounded-full bg-[#13422B]/90 border border-[#246041] text-[11px] font-medium text-[#CBE2D3] whitespace-nowrap">
                  Enterprise ACL
                </span>
              </div>

              <div className="space-y-3.5 pt-1">
                <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#8CC1A1]">
                  {motionEnabled ? (
                    <DecryptedText
                      text="INSTITUTIONAL MEMORY • DECISION LINEAGE"
                      characters="ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789•"
                      speed={40}
                      maxIterations={8}
                      sequential
                      animateOn="view"
                    />
                  ) : (
                    <>INSTITUTIONAL MEMORY &bull; DECISION LINEAGE</>
                  )}
                </p>
                <h1 className="font-display text-3xl sm:text-[39px] font-bold tracking-tight text-[#FFF9EE] [text-wrap:balance] leading-[1.12]">
                  <span ref={heroSplitPrefixRef}>Every decision has a </span>
                  <span className="relative inline-block whitespace-nowrap">
                    <span ref={heroSplitWordRef}>lineage.</span>
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 132 14"
                      fill="none"
                      className="pointer-events-none absolute -bottom-1.5 left-0 w-full h-3 overflow-visible"
                    >
                      <path
                        ref={underlinePathRef}
                        d="M 2 9 Q 42 3 82 7 T 130 4"
                        stroke="#E5C185"
                        strokeWidth="2.6"
                        strokeLinecap="round"
                      />
                    </svg>
                  </span>
                </h1>
                <p ref={heroSubRef} className="text-sm text-[#D6E7DC] leading-relaxed max-w-xl">
                  Connect engineering docs, meeting transcripts, and threads into an ACL-enforced
                  knowledge tree that remembers why decisions were made—and surfaces forgotten
                  Echoes.
                </p>
              </div>
            </div>

            {/* React Bits LogoLoop Arc Showcase + Security Loop */}
            <div className="relative z-10 space-y-4">
              <div className="relative rounded-2xl bg-[#092919]/75 border border-[#1B5336]/85 px-4 py-1 overflow-hidden shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-72 h-32 rounded-full bg-[#2B8A57]/18 blur-2xl"
                />
                <LogoLoop
                  logos={KNOWLEDGE_LOGOS}
                  speed={72}
                  direction="left"
                  logoHeight={28}
                  gap={54}
                  hoverSpeed={0}
                  scaleOnHover
                  layout="arc"
                  bend={0.5}
                  magnify={0.42}
                  labels="hover"
                  fadeOut
                  fadeOutWidth={0.18}
                  intro
                  className="text-[#D4EAD9]"
                  ariaLabel="Supported organizational knowledge sources"
                />
              </div>

              <LogoLoop
                logos={SECURITY_LOGOS}
                speed={42}
                direction="right"
                logoHeight={14}
                gap={28}
                hoverSpeed={0}
                fadeOut
                fadeOutWidth={0.14}
                draggable={false}
                intro
                ariaLabel="Security and retrieval guarantees"
                renderItem={(item) => (
                  <span className="inline-flex items-center gap-2 text-xs text-[#B8D4C2]">
                    <span className="text-[#E5C185] inline-flex items-center shrink-0">
                      {item.node}
                    </span>
                    <span className="font-mono whitespace-nowrap">{item.title}</span>
                  </span>
                )}
              />
            </div>

            {/* Bottom Security Notice */}
            <div className="relative z-10 pt-5 border-t border-[#1A5236] flex items-center gap-2.5 text-xs text-[#B8D4C2]">
              <ShieldCheck className="w-4 h-4 text-[#A9D5B9] shrink-0" />
              <span>
                Session tokens stay strictly in browser memory and are enforced server-side on every
                query.
              </span>
            </div>
          </section>

          {/* Right Warm Ivory Authentication Panel */}
          <section className="lg:col-span-5 bg-[#FFFDF8] p-8 sm:p-10 flex flex-col justify-between">
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-2xl sm:text-[26px] font-bold tracking-tight text-[#162019]">
                  Access Workspace
                </h2>
                <p className="text-xs text-stone-600 mt-1.5 leading-relaxed">
                  Choose a role pass for instant inspection or sign in with your work credentials.
                </p>
              </div>

              {/* Animated Mode Switcher */}
              <div
                role="tablist"
                aria-label="Sign-in method"
                className="grid grid-cols-2 gap-1 p-1 bg-[#F5E7CE] rounded-xl border border-[#E6D3B1]/60"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={authMode === 'roles'}
                  onClick={() => {
                    setAuthMode('roles');
                    setError(null);
                  }}
                  className={`relative z-10 py-2 px-3 text-xs font-medium rounded-lg transition-colors whitespace-nowrap inline-flex items-center justify-center gap-1.5 ${
                    authMode === 'roles' ? 'text-[#09291B]' : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {authMode === 'roles' && (
                    <motion.span
                      layoutId="eh-auth-mode-pill"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute inset-0 bg-[#FFFDF8] rounded-lg shadow-xs -z-10"
                    />
                  )}
                  <KeyRound className="w-3.5 h-3.5 shrink-0" />
                  <span>Quick Role Pass</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={authMode === 'credentials'}
                  onClick={() => {
                    setAuthMode('credentials');
                    setError(null);
                  }}
                  className={`relative z-10 py-2 px-3 text-xs font-medium rounded-lg transition-colors whitespace-nowrap inline-flex items-center justify-center gap-1.5 ${
                    authMode === 'credentials'
                      ? 'text-[#09291B]'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {authMode === 'credentials' && (
                    <motion.span
                      layoutId="eh-auth-mode-pill"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute inset-0 bg-[#FFFDF8] rounded-lg shadow-xs -z-10"
                    />
                  )}
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>Credentials</span>
                </button>
              </div>

              {error && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  role="alert"
                  className="text-xs text-red-900 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5"
                >
                  {error}
                </motion.div>
              )}

              <AnimatePresence mode="wait" initial={false}>
                {authMode === 'roles' ? (
                  <motion.div
                    key="roles-panel"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18, ease: 'easeOut' }}
                    className="space-y-2.5"
                  >
                    {accounts.map((acc, idx) => (
                      <motion.button
                        key={acc.id}
                        type="button"
                        disabled={loading}
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.22, delay: idx * 0.04, ease: 'easeOut' }}
                        whileHover={{ y: -1 }}
                        whileTap={{ scale: 0.99 }}
                        onClick={() => {
                          setEmail(acc.email);
                          setPassword('EchoHive2026!');
                          submitLogin(acc.email, 'EchoHive2026!');
                        }}
                        className="group w-full text-left px-3.5 py-3 bg-[#FCF5E7]/80 hover:bg-[#F5E7CE]/80 border border-[#E5D3B3] hover:border-[#C9AF82] rounded-xl transition-colors flex items-center gap-3.5 focus-visible:outline-2 focus-visible:outline-[#0C3320] disabled:opacity-50"
                      >
                        <span className="w-9 h-9 rounded-full bg-[#0C3320] text-[#FFF9EE] font-display font-bold text-xs flex items-center justify-center shrink-0 shadow-xs transition-transform duration-200 group-hover:scale-105">
                          {getInitials(acc.name)}
                        </span>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-[13.5px] text-[#162019] truncate">
                              {acc.name}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium capitalize border shrink-0 ${ROLE_BADGE_STYLES[acc.role]}`}
                            >
                              {acc.role}
                            </span>
                          </div>
                          <p className="text-[11.5px] text-stone-600 mt-0.5 line-clamp-1">
                            {ROLE_DESCRIPTIONS[acc.role]}
                          </p>
                        </div>

                        <ArrowRight className="w-4 h-4 text-stone-400 group-hover:text-[#0C3320] shrink-0 transition-all duration-200 group-hover:translate-x-0.5" />
                      </motion.button>
                    ))}
                  </motion.div>
                ) : (
                  <motion.form
                    ref={credentialsFormRef}
                    key="credentials-panel"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18, ease: 'easeOut' }}
                    onSubmit={handleFormSubmit}
                    className="space-y-4"
                  >
                    <div>
                      <label
                        htmlFor="login-email"
                        className="block text-xs font-medium text-stone-700 mb-1.5"
                      >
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
                          className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-[#FCF5E7] border border-[#DCC6A1] rounded-xl text-[#162019] placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-[#0C3320] focus:border-[#0C3320] transition-shadow"
                          placeholder="name@echohive.io"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="login-password"
                        className="block text-xs font-medium text-stone-700 mb-1.5"
                      >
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
                          className="w-full pl-10 pr-10 py-2.5 text-sm bg-[#FCF5E7] border border-[#DCC6A1] rounded-xl text-[#162019] placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-[#0C3320] focus:border-[#0C3320] transition-shadow"
                          placeholder="Enter your password"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-500 hover:text-[#0C3320] p-1 transition-colors"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    <Magnet
                      padding={64}
                      magnetStrength={10}
                      maxOffset={5}
                      disabled={!motionEnabled || !finePointer || loading}
                      wrapperClassName="w-full"
                      style={{ display: 'block', width: '100%' }}
                    >
                      <motion.button
                        type="submit"
                        disabled={loading}
                        whileHover={{ scale: 1.008 }}
                        whileTap={{ scale: 0.99 }}
                        className="group w-full py-2.5 px-4 text-sm font-semibold text-[#FFF9EE] bg-[#0C3320] hover:bg-[#082416] disabled:opacity-50 rounded-xl transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shadow-xs"
                      >
                        <span>{loading ? 'Authenticating...' : 'Sign In to Echo Hive'}</span>
                        <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5" />
                      </motion.button>
                    </Magnet>
                  </motion.form>
                )}
              </AnimatePresence>
            </div>

            <div className="mt-8 pt-4 border-t border-[#EFE1C9] flex items-center justify-between gap-2 text-xs text-stone-500">
              <span className="font-mono">Demo pass: EchoHive2026!</span>
              <span>Role-scoped ACL active</span>
            </div>
          </section>
        </motion.div>
      </div>
    </MotionConfig>
  );
}
