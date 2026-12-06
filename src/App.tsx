import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Database,
  GitBranch,
  GitCompareArrows,
  LogOut,
  Menu,
  MessageSquare,
  Network,
  Plus,
  Radio,
  Shield,
  X,
} from 'lucide-react';
import type { ChatSession, Project, PublicUser } from './shared/types';
import { apiFetch, setAuthToken } from './lib/api';
import { EASE, Flip, ScrollTrigger, gsap, useGSAP } from '@/src/motion/gsap';
import { getReducedMotion, isMotionEnabled } from '@/src/motion/motionOK';
import { AuthCurtain } from '@/src/motion/AuthCurtain';
import { TabStage } from '@/src/motion/TabStage';
import { useSlidingIndicator } from '@/src/motion/hooks/useSlidingIndicator';
import { AdminView } from './components/AdminView';
import { ChatView } from './components/ChatView';
import { DecisionsView } from './components/DecisionsView';
import { EchoView } from './components/EchoView';
import { KnowledgeGraphView } from './components/KnowledgeGraphView';
import { LoginView } from './components/LoginView';
import { ProjectHistoryView } from './components/ProjectHistoryView';
import { SourcesView } from './components/SourcesView';

type NavTab = 'chat' | 'sources' | 'decisions' | 'echo' | 'graph' | 'history' | 'admin';

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}> = [
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'sources', label: 'Sources & Upload', icon: Database },
  { id: 'decisions', label: 'Decisions', icon: GitCompareArrows },
  { id: 'echo', label: 'Echo', icon: Radio },
  { id: 'graph', label: 'Knowledge Graph', icon: Network },
  { id: 'history', label: 'Project History', icon: GitBranch },
  { id: 'admin', label: 'Admin', icon: Shield, adminOnly: true },
];

export default function App() {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeTab, setActiveTab] = useState<NavTab>('chat');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showAuthCurtain, setShowAuthCurtain] = useState(false);
  const [headerScrolled, setHeaderScrolled] = useState(false);

  // Chat sessions synced between the Chat sub-tab bar in the sidebar column and ChatView
  const [chatSessions, setChatSessions] = useState<ChatSession[]>([]);
  const [activeChatSessionId, setActiveChatSessionId] = useState<string | null>(null);
  const [deletingChatSessionId, setDeletingChatSessionId] = useState<string | null>(null);

  const desktopNavRef = useRef<HTMLElement>(null);
  const mobileNavRef = useRef<HTMLElement>(null);
  const drawerWrapRef = useRef<HTMLDivElement>(null);
  const closingDrawerRef = useRef(false);
  const navIntroPlayedRef = useRef(false);
  const pendingSessionFlipRef = useRef<Flip.FlipState | null>(null);
  const prevMsgCountsRef = useRef<Map<string, number>>(new Map());
  const breadcrumbRef = useRef<HTMLSpanElement>(null);
  const prevNavLabelRef = useRef<string | null>(null);

  // Support ?autostart=1 for rapid verification while keeping real credential login as default
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1' && !user) {
      apiFetch<{ token: string; user: PublicUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: 'elena.manager@echohive.io',
          password: 'EchoHive2026!',
        }),
      })
        .then((res) => handleAuthenticated(res.token, res.user))
        .catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (!user) {
      setChatSessions([]);
      setActiveChatSessionId(null);
      navIntroPlayedRef.current = false;
      prevMsgCountsRef.current.clear();
      return;
    }
    apiFetch<{ sessions: ChatSession[] }>('/api/chat/sessions')
      .then((res) => {
        setChatSessions(res.sessions);
        setActiveChatSessionId(res.sessions.length > 0 ? res.sessions[0].id : null);
      })
      .catch(() => {});
  }, [user?.id]);

  const handleCurtainComplete = useCallback(() => {
    setShowAuthCurtain(false);
  }, []);

  async function handleAuthenticated(token: string, authedUser: PublicUser) {
    setAuthToken(token);
    if (isMotionEnabled()) {
      setShowAuthCurtain(true);
    }
    setUser(authedUser);
    setActiveTab('chat');
    try {
      const me = await apiFetch<{ user: PublicUser; projects: Project[] }>('/api/auth/me');
      setUser(me.user);
      setProjects(me.projects);
    } catch {
      // Keep initial user
    }
  }

  function handleLogout() {
    setShowAuthCurtain(false);
    setAuthToken(null);
    setUser(null);
    setProjects([]);
    setChatSessions([]);
    setActiveChatSessionId(null);
    setDeletingChatSessionId(null);
    setActiveTab('chat');
    setMobileMenuOpen(false);
  }

  function closeMobileDrawer(afterClose?: () => void) {
    if (!mobileMenuOpen) {
      afterClose?.();
      return;
    }
    const wrap = drawerWrapRef.current;
    if (getReducedMotion() || !wrap) {
      setMobileMenuOpen(false);
      afterClose?.();
      return;
    }
    if (closingDrawerRef.current) return;
    closingDrawerRef.current = true;
    const panel = wrap.querySelector('[data-drawer-panel]');
    const backdrop = wrap.querySelector('[data-drawer-backdrop]');
    const tl = gsap.timeline({
      onComplete: () => {
        closingDrawerRef.current = false;
        setMobileMenuOpen(false);
        afterClose?.();
      },
    });
    if (panel) {
      tl.to(panel, { x: -256, duration: 0.28, ease: EASE.inOut }, 0);
    }
    if (backdrop) {
      tl.to(backdrop, { opacity: 0, duration: 0.24, ease: EASE.out }, 0);
    }
  }

  function handleNewChat(closeMobile = false) {
    const apply = () => {
      setActiveChatSessionId(null);
      setActiveTab('chat');
    };
    if (closeMobile) {
      closeMobileDrawer(apply);
    } else {
      apply();
    }
  }

  function handleSelectChatSession(sessionId: string, closeMobile = false) {
    const apply = () => {
      setActiveChatSessionId(sessionId);
      setActiveTab('chat');
    };
    if (closeMobile) {
      closeMobileDrawer(apply);
    } else {
      apply();
    }
  }

  async function handleDeleteChatSession(sessionId: string) {
    if (deletingChatSessionId) return;
    setDeletingChatSessionId(sessionId);
    try {
      const res = await apiFetch<{ removedSessionId: string; sessions: ChatSession[] }>(
        `/api/chat/sessions/${encodeURIComponent(sessionId)}`,
        { method: 'DELETE' },
      );
      if (!getReducedMotion()) {
        const items = document.querySelectorAll<HTMLElement>(
          '[data-testid="chat-subtabs"] [data-chat-session]',
        );
        if (items.length > 0) {
          pendingSessionFlipRef.current = Flip.getState(items);
        }
      }
      prevMsgCountsRef.current.delete(sessionId);
      setChatSessions(res.sessions);
      if (activeChatSessionId === sessionId) {
        setActiveChatSessionId(res.sessions.length > 0 ? res.sessions[0].id : null);
      }
    } catch {
      // Keep current session list intact if deletion fails
    } finally {
      setDeletingChatSessionId(null);
    }
  }

  function handleChatSessionUpdated(updated: ChatSession) {
    if (!getReducedMotion()) {
      const items = document.querySelectorAll<HTMLElement>('[data-testid="chat-subtabs"] [data-chat-session]');
      if (items.length > 0) {
        pendingSessionFlipRef.current = Flip.getState(items);
      }
    }
    setChatSessions((prev) => {
      const exists = prev.some((s) => s.id === updated.id);
      return exists
        ? prev.map((s) => (s.id === updated.id ? updated : s))
        : [updated, ...prev];
    });
    setActiveChatSessionId(updated.id);
  }

  const visibleNav = user
    ? NAV_ITEMS.filter((item) => !item.adminOnly || user.role === 'admin')
    : [];
  const currentNavLabel = visibleNav.find((n) => n.id === activeTab)?.label || 'Chat';

  // A2: Sliding active tab indicators on desktop & mobile sidebars
  useSlidingIndicator(desktopNavRef, user ? activeTab : null, { mode: 'vertical' });
  useSlidingIndicator(mobileNavRef, user && mobileMenuOpen ? `${activeTab}-open` : null, {
    mode: 'vertical',
  });

  // A3: Stagger desktop sidebar nav items on first mount after curtain
  useGSAP(
    () => {
      if (!user || showAuthCurtain || navIntroPlayedRef.current || getReducedMotion()) return;
      const nav = desktopNavRef.current;
      if (!nav) return;
      const items = nav.querySelectorAll<HTMLElement>('[data-nav-item]');
      if (items.length === 0) return;
      navIntroPlayedRef.current = true;
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.from(items, {
          x: -12,
          opacity: 0,
          duration: 0.4,
          stagger: 0.05,
          ease: EASE.out,
          clearProps: 'opacity,transform',
        });
      });
      return () => mm.revert();
    },
    { scope: desktopNavRef, dependencies: [Boolean(user), showAuthCurtain] },
  );

  // A4: Flip chat sessions when list reorders or receives a new session + pop changed badge counts
  useGSAP(
    () => {
      if (!user) return;
      const reduced = getReducedMotion();
      const flipState = pendingSessionFlipRef.current;
      pendingSessionFlipRef.current = null;

      if (!reduced && flipState) {
        Flip.from(flipState, {
          duration: 0.4,
          ease: 'power2.out',
          clearProps: 'all',
          onEnter: (els) =>
            gsap.fromTo(
              els,
              { opacity: 0, x: -10 },
              { opacity: 1, x: 0, duration: 0.3, ease: EASE.out, clearProps: 'opacity,transform' },
            ),
        });
      }

      if (!reduced) {
        for (const s of chatSessions) {
          const prevCount = prevMsgCountsRef.current.get(s.id);
          if (prevCount !== undefined && prevCount !== s.messages.length) {
            const badges = document.querySelectorAll<HTMLElement>(`[data-session-count="${s.id}"]`);
            if (badges.length > 0) {
              gsap.fromTo(
                badges,
                { scale: 1.25 },
                { scale: 1, duration: 0.25, ease: EASE.pop, clearProps: 'transform' },
              );
            }
          }
        }
      }

      const nextMap = new Map<string, number>();
      for (const s of chatSessions) nextMap.set(s.id, s.messages.length);
      prevMsgCountsRef.current = nextMap;
    },
    { dependencies: [Boolean(user), chatSessions] },
  );

  // A5: Mobile drawer mount entrance
  useGSAP(
    () => {
      if (!mobileMenuOpen || getReducedMotion()) return;
      const wrap = drawerWrapRef.current;
      if (!wrap) return;
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        const panel = wrap.querySelector('[data-drawer-panel]');
        const backdrop = wrap.querySelector('[data-drawer-backdrop]');
        if (backdrop) {
          gsap.from(backdrop, { opacity: 0, duration: 0.25, ease: EASE.out, clearProps: 'opacity' });
        }
        if (panel) {
          gsap.from(panel, { x: -256, duration: 0.4, ease: EASE.out, clearProps: 'transform' });
        }
      });
      return () => mm.revert();
    },
    { scope: drawerWrapRef, dependencies: [mobileMenuOpen] },
  );

  // A6: Header breadcrumb swap & scroll-depth shadow toggle
  useGSAP(
    () => {
      if (!user) return;
      const trigger = ScrollTrigger.create({
        start: 'top -8',
        end: 999999,
        onEnter: () => setHeaderScrolled(true),
        onLeaveBack: () => setHeaderScrolled(false),
      });
      return () => trigger.kill();
    },
    { dependencies: [Boolean(user)] },
  );

  useGSAP(
    () => {
      if (!user) {
        prevNavLabelRef.current = null;
        return;
      }
      const prev = prevNavLabelRef.current;
      prevNavLabelRef.current = currentNavLabel;
      if (prev === null || prev === currentNavLabel || getReducedMotion()) return;
      const el = breadcrumbRef.current;
      if (!el) return;
      gsap.fromTo(
        el,
        { yPercent: 60, opacity: 0 },
        { yPercent: 0, opacity: 1, duration: 0.35, ease: EASE.out, clearProps: 'opacity,transform' },
      );
    },
    { dependencies: [Boolean(user), currentNavLabel] },
  );

  if (!user) {
    return (
      <>
        <AuthCurtain active={showAuthCurtain} onComplete={handleCurtainComplete} />
        <LoginView onAuthenticated={handleAuthenticated} />
      </>
    );
  }

  function renderNavItems(closeMobile = false) {
    return visibleNav.map((item) => {
      const Icon = item.icon;
      const active = activeTab === item.id;
      return (
        <div key={item.id}>
          <button
            type="button"
            data-nav-item={item.id}
            data-slide-active={active ? 'true' : undefined}
            onClick={() => {
              if (closeMobile) {
                closeMobileDrawer(() => setActiveTab(item.id));
              } else {
                setActiveTab(item.id);
              }
            }}
            className={`relative z-10 w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
              active
                ? 'text-[#09291B]'
                : 'text-[#DCEBE1] hover:text-[#FFF9EE] hover:bg-[#14472E]'
            }`}
          >
            <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#0C3320]' : 'text-[#8CB89C]'}`} />
            <span>{item.label}</span>
          </button>

          {/* Sub-tab bar under Chat in the sidebar column */}
          {item.id === 'chat' && (
            <div
              role="group"
              aria-label="Chat sessions"
              data-testid={closeMobile ? 'mobile-chat-subtabs' : 'chat-subtabs'}
              className="mt-1.5 ml-4 pl-2.5 border-l border-[#1E593B] space-y-0.5 max-h-52 overflow-y-auto"
            >
              <button
                type="button"
                onClick={() => handleNewChat(closeMobile)}
                aria-current={activeTab === 'chat' && activeChatSessionId === null ? 'page' : undefined}
                className={`w-full flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  activeTab === 'chat' && activeChatSessionId === null
                    ? 'bg-[#195336] text-[#FFF9EE]'
                    : 'text-[#B8D4C2] hover:text-[#FFF9EE] hover:bg-[#14472E]'
                }`}
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>New chat</span>
              </button>

              {chatSessions.map((session) => {
                const sessionActive = activeTab === 'chat' && activeChatSessionId === session.id;
                const isDeleting = deletingChatSessionId === session.id;
                return (
                  <div
                    key={session.id}
                    data-chat-session={session.id}
                    className={`group w-full flex items-center gap-1 rounded-md transition-colors ${
                      sessionActive
                        ? 'bg-[#195336] text-[#FFF9EE] font-medium'
                        : 'text-[#C8DFD0] hover:text-[#FFF9EE] hover:bg-[#14472E]'
                    } ${isDeleting ? 'opacity-50' : ''}`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectChatSession(session.id, closeMobile)}
                      aria-current={sessionActive ? 'page' : undefined}
                      title={session.title}
                      className="flex-1 min-w-0 flex items-center justify-between gap-1.5 pl-2.5 pr-1 py-1.5 text-xs text-left rounded-l-md focus:outline-none focus-visible:ring-1 focus-visible:ring-[#8CC1A1]"
                    >
                      <span className="truncate min-w-0">{session.title}</span>
                      <span
                        data-session-count={session.id}
                        className="font-mono text-[10px] text-[#8CB89C] tabular-nums shrink-0"
                      >
                        {session.messages.length}
                      </span>
                    </button>
                    <button
                      type="button"
                      data-testid={`delete-chat-session-${session.id}`}
                      onClick={() => void handleDeleteChatSession(session.id)}
                      disabled={Boolean(deletingChatSessionId)}
                      aria-label={`Remove chat "${session.title}"`}
                      title="Remove chat"
                      className="shrink-0 mr-1 p-1 rounded text-[#9BC4AA] opacity-75 group-hover:opacity-100 focus-visible:opacity-100 hover:text-[#FFE4DF] hover:bg-[#7D2622]/45 transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-[#8CC1A1] disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    });
  }

  return (
    <>
      <AuthCurtain active={showAuthCurtain} onComplete={handleCurtainComplete} />
      <div className="min-h-screen flex">
        {/* Desktop Sidebar (256px) */}
        <aside className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 bg-[#0C3320] border-r border-[#082416] z-20">
          <div className="h-14 px-5 flex items-center border-b border-[#15482F]">
            <span className="font-display text-lg font-bold tracking-tight text-[#FFF9EE] whitespace-nowrap">
              Echo Hive
            </span>
          </div>

          <nav
            ref={desktopNavRef}
            className="relative flex-1 px-3 py-4 space-y-1 overflow-y-auto"
            aria-label="Primary navigation"
          >
            <span
              data-nav-indicator
              aria-hidden="true"
              className="pointer-events-none absolute left-3 right-3 top-0 rounded-lg bg-[#FFF7E8] shadow-[0_0_16px_rgba(255,245,220,0.3)] z-0"
            />
            {renderNavItems(false)}
          </nav>

          <div className="p-4 border-t border-[#15482F] space-y-2.5">
            <div className="text-xs">
              <p className="font-semibold text-[#FFF9EE] truncate">{user.name}</p>
              <p className="text-[#B8D4C2] font-mono truncate">
                {user.role} · {user.email}
              </p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#FFF9EE] bg-[#14472E] hover:bg-[#1A5839] border border-[#216343] rounded-lg transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Switch User / Sign Out
            </button>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div ref={drawerWrapRef} className="fixed inset-0 z-40 md:hidden flex">
            <div
              data-drawer-panel
              className="w-64 bg-[#0C3320] border-r border-[#082416] flex flex-col"
            >
              <div className="h-14 px-5 flex items-center justify-between border-b border-[#15482F]">
                <span className="font-display text-lg font-bold text-[#FFF9EE]">Echo Hive</span>
                <button
                  type="button"
                  aria-label="Close navigation menu"
                  onClick={() => closeMobileDrawer()}
                  className="p-1.5 text-[#B8D4C2] hover:text-[#FFF9EE]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav ref={mobileNavRef} className="relative flex-1 p-3 space-y-1 overflow-y-auto">
                <span
                  data-nav-indicator
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 right-3 top-0 rounded-lg bg-[#FFF7E8] shadow-[0_0_16px_rgba(255,245,220,0.3)] z-0"
                />
                {renderNavItems(true)}
              </nav>
              <div className="p-4 border-t border-[#15482F]">
                <button
                  type="button"
                  onClick={handleLogout}
                  className="w-full py-2 text-xs font-medium text-[#FFF9EE] bg-[#14472E] border border-[#216343] rounded-lg"
                >
                  Switch User / Sign Out
                </button>
              </div>
            </div>
            <button
              type="button"
              data-drawer-backdrop
              aria-label="Dismiss menu backdrop"
              onClick={() => closeMobileDrawer()}
              className="flex-1 bg-[#082416]/45"
            />
          </div>
        )}

        {/* Main Content Area */}
        <div className="flex-1 md:pl-64 flex flex-col min-w-0">
          <header
            className={`h-14 bg-[#FFFDF8]/90 backdrop-blur-sm border-b border-[#E5D3B3] px-6 flex items-center justify-between gap-4 sticky top-0 z-10 transition-shadow duration-200 ${
              headerScrolled ? 'shadow-[0_4px_18px_rgba(12,51,32,0.08)]' : ''
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                aria-label="Open navigation menu"
                onClick={() => setMobileMenuOpen(true)}
                className="md:hidden p-1.5 text-stone-600 hover:text-[#0C3320]"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="flex items-center gap-2 text-xs text-stone-500 truncate">
                <span className="font-medium text-stone-700">Workspace</span>
                <span aria-hidden="true">/</span>
                <span className="inline-block overflow-hidden">
                  <span ref={breadcrumbRef} className="inline-block font-semibold text-[#162019]">
                    {currentNavLabel}
                  </span>
                </span>
              </div>
            </div>

            <div className="flex items-center gap-4 text-xs text-stone-600 shrink-0">
              <span className="hidden sm:inline font-mono capitalize whitespace-nowrap">
                {user.role} · {user.name}
              </span>
              <button
                type="button"
                onClick={handleLogout}
                className="px-3 py-1.5 text-xs font-medium text-[#0C3320] bg-[#FCF5E7] border border-[#DCC6A1] hover:bg-[#F5E7CE] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Switch Role
              </button>
            </div>
          </header>

          <main className="flex-1 p-6 max-w-7xl w-full mx-auto">
            <TabStage tabKey={activeTab}>
              {activeTab === 'chat' && (
                <ChatView
                  user={user}
                  sessions={chatSessions}
                  activeSessionId={activeChatSessionId}
                  onSessionUpdated={handleChatSessionUpdated}
                />
              )}
              {activeTab === 'sources' && (
                <SourcesView
                  user={user}
                  onProjectsUpdated={(nextProjects, updatedUser) => {
                    setProjects(nextProjects);
                    if (updatedUser) setUser(updatedUser);
                  }}
                />
              )}
              {activeTab === 'decisions' && <DecisionsView user={user} projects={projects} />}
              {activeTab === 'echo' && <EchoView user={user} projects={projects} />}
              {activeTab === 'graph' && <KnowledgeGraphView user={user} projects={projects} />}
              {activeTab === 'history' && <ProjectHistoryView user={user} projects={projects} />}
              {activeTab === 'admin' && <AdminView user={user} />}
            </TabStage>
          </main>
        </div>
      </div>
    </>
  );
}
