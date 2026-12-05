import React, { useEffect, useState } from 'react';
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

  // Chat sessions synced between the Chat sub-tab bar in the sidebar column and ChatView
  const [chatSessions, setChatSessions] = useState<ChatSession[]>([]);
  const [activeChatSessionId, setActiveChatSessionId] = useState<string | null>(null);

  // Support ?autostart=1 for rapid verification while keeping real credential login as default
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1' && !user) {
      apiFetch<{ token: string; user: PublicUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: 'elena.manager@meridian-labs.io',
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
      return;
    }
    apiFetch<{ sessions: ChatSession[] }>('/api/chat/sessions')
      .then((res) => {
        setChatSessions(res.sessions);
        setActiveChatSessionId(res.sessions.length > 0 ? res.sessions[0].id : null);
      })
      .catch(() => {});
  }, [user?.id]);

  async function handleAuthenticated(token: string, authedUser: PublicUser) {
    setAuthToken(token);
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
    setAuthToken(null);
    setUser(null);
    setProjects([]);
    setChatSessions([]);
    setActiveChatSessionId(null);
    setActiveTab('chat');
    setMobileMenuOpen(false);
  }

  function handleNewChat(closeMobile = false) {
    setActiveChatSessionId(null);
    setActiveTab('chat');
    if (closeMobile) setMobileMenuOpen(false);
  }

  function handleSelectChatSession(sessionId: string, closeMobile = false) {
    setActiveChatSessionId(sessionId);
    setActiveTab('chat');
    if (closeMobile) setMobileMenuOpen(false);
  }

  function handleChatSessionUpdated(updated: ChatSession) {
    setChatSessions((prev) => {
      const exists = prev.some((s) => s.id === updated.id);
      return exists
        ? prev.map((s) => (s.id === updated.id ? updated : s))
        : [updated, ...prev];
    });
    setActiveChatSessionId(updated.id);
  }

  if (!user) {
    return <LoginView onAuthenticated={handleAuthenticated} />;
  }

  const visibleNav = NAV_ITEMS.filter((item) => !item.adminOnly || user.role === 'admin');
  const currentNavLabel = visibleNav.find((n) => n.id === activeTab)?.label || 'Chat';

  function renderNavItems(closeMobile = false) {
    return visibleNav.map((item) => {
      const Icon = item.icon;
      const active = activeTab === item.id;
      return (
        <div key={item.id}>
          <button
            type="button"
            onClick={() => {
              setActiveTab(item.id);
              if (closeMobile) setMobileMenuOpen(false);
            }}
            className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
              active
                ? 'bg-blue-50 text-blue-800'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
            }`}
          >
            <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-400'}`} />
            <span>{item.label}</span>
          </button>

          {/* Sub-tab bar under Chat in the sidebar column */}
          {item.id === 'chat' && (
            <div
              role="group"
              aria-label="Chat sessions"
              data-testid={closeMobile ? 'mobile-chat-subtabs' : 'chat-subtabs'}
              className="mt-1 ml-4 pl-2.5 border-l border-slate-200 space-y-0.5 max-h-52 overflow-y-auto"
            >
              <button
                type="button"
                onClick={() => handleNewChat(closeMobile)}
                aria-current={activeTab === 'chat' && activeChatSessionId === null ? 'page' : undefined}
                className={`w-full flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  activeTab === 'chat' && activeChatSessionId === null
                    ? 'bg-slate-100 text-slate-900'
                    : 'text-slate-500 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>New chat</span>
              </button>

              {chatSessions.map((session) => {
                const sessionActive = activeTab === 'chat' && activeChatSessionId === session.id;
                return (
                  <button
                    key={session.id}
                    type="button"
                    onClick={() => handleSelectChatSession(session.id, closeMobile)}
                    aria-current={sessionActive ? 'page' : undefined}
                    title={session.title}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs rounded-md transition-colors text-left ${
                      sessionActive
                        ? 'bg-blue-50/80 text-blue-800 font-medium'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                    }`}
                  >
                    <span className="truncate min-w-0">{session.title}</span>
                    <span className="font-mono text-[10px] text-slate-400 tabular-nums shrink-0">
                      {session.messages.length}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      );
    });
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      {/* Desktop Sidebar (256px) */}
      <aside className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 bg-white border-r border-slate-200 z-20">
        <div className="h-14 px-5 flex items-center border-b border-slate-200">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            Echo Hive
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Primary navigation">
          {renderNavItems(false)}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-2.5">
          <div className="text-xs">
            <p className="font-semibold text-slate-900 truncate">{user.name}</p>
            <p className="text-slate-500 font-mono truncate">
              {user.role} · {user.email}
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Switch User / Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 md:hidden flex">
          <div className="w-64 bg-white border-r border-slate-200 flex flex-col">
            <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200">
              <span className="font-display text-lg font-bold text-slate-900">Echo Hive</span>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {renderNavItems(true)}
            </nav>
            <div className="p-4 border-t border-slate-200">
              <button
                type="button"
                onClick={handleLogout}
                className="w-full py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg"
              >
                Switch User / Sign Out
              </button>
            </div>
          </div>
          <button
            type="button"
            aria-label="Dismiss menu backdrop"
            onClick={() => setMobileMenuOpen(false)}
            className="flex-1 bg-slate-900/30"
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 md:pl-64 flex flex-col min-w-0">
        <header className="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4 sticky top-0 z-10">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-1.5 text-slate-600 hover:text-slate-900"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 truncate">
              <span className="font-medium text-slate-700">Meridian Labs</span>
              <span aria-hidden="true">/</span>
              <span className="font-semibold text-slate-900">{currentNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-4 text-xs text-slate-600 shrink-0">
            <span className="hidden sm:inline font-mono capitalize whitespace-nowrap">
              {user.role} · {user.name}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Switch Role
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto">
          {activeTab === 'chat' && (
            <ChatView
              user={user}
              sessions={chatSessions}
              activeSessionId={activeChatSessionId}
              onSessionUpdated={handleChatSessionUpdated}
            />
          )}
          {activeTab === 'sources' && <SourcesView user={user} />}
          {activeTab === 'decisions' && <DecisionsView user={user} projects={projects} />}
          {activeTab === 'echo' && <EchoView user={user} projects={projects} />}
          {activeTab === 'graph' && <KnowledgeGraphView user={user} projects={projects} />}
          {activeTab === 'history' && <ProjectHistoryView user={user} projects={projects} />}
          {activeTab === 'admin' && <AdminView user={user} />}
        </main>
      </div>
    </div>
  );
}
