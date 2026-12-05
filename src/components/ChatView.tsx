import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Database, Loader2, Send, ShieldAlert, Sparkles } from 'lucide-react';
import type { ChatMessage, ChatMode, ChatSession, PublicUser } from '../shared/types';
import { apiFetch } from '../lib/api';

interface ChatViewProps {
  user: PublicUser;
  sessions: ChatSession[];
  activeSessionId: string | null;
  onSessionUpdated: (session: ChatSession) => void;
}

const SAMPLE_QUESTIONS = [
  'What is the Project Chimera NordicLedger acquisition budget and SOC2 penetration audit?',
  'Why did Project Atlas reverse its stateless JWT localStorage decision?',
  'How did Project Atlas solve Redis connection pool exhaustion during webhook bursts?',
  'What is the office espresso machine warranty number?',
];

const GENERAL_SAMPLE_PROMPTS = [
  'Hi! What can you help me with?',
  'Explain how dead-letter queues and Redis connection pooling work',
];

const CHAT_MODE_OPTIONS: Array<{
  id: ChatMode;
  label: string;
  description: string;
}> = [
  {
    id: 'auto',
    label: 'Auto',
    description: 'Greetings & project/DB-related concepts use General LLM; project facts & docs use frozen Org Memory.',
  },
  {
    id: 'org_memory',
    label: 'Org Memory',
    description: 'Strictly searches authorized organizational memory with ACL checks and citations.',
  },
  {
    id: 'general_llm',
    label: 'General LLM',
    description: 'Scoped to greetings and concepts related to projects, meetings, GitHub, and database topics (no DB access).',
  },
];

export function ChatView({
  user,
  sessions,
  activeSessionId,
  onSessionUpdated,
}: ChatViewProps) {
  const [question, setQuestion] = useState('');
  const [chatMode, setChatMode] = useState<ChatMode>('auto');
  const [pendingQuestion, setPendingQuestion] = useState<{ text: string; mode: ChatMode } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const lastUserMsgRef = useRef<HTMLDivElement>(null);
  const prevSessionIdRef = useRef<string | null>(activeSessionId);
  const justSubmittedRef = useRef(false);

  const activeSession = sessions.find((s) => s.id === activeSessionId) || null;
  const activeModeMeta = CHAT_MODE_OPTIONS.find((m) => m.id === chatMode) || CHAT_MODE_OPTIONS[0];
  const messageCount = activeSession?.messages.length ?? 0;

  let lastUserIdx = -1;
  if (activeSession) {
    for (let i = activeSession.messages.length - 1; i >= 0; i--) {
      if (activeSession.messages[i].role === 'user') {
        lastUserIdx = i;
        break;
      }
    }
  }

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const sessionChanged = prevSessionIdRef.current !== activeSessionId;
    prevSessionIdRef.current = activeSessionId;

    const frame = window.requestAnimationFrame(() => {
      if (pendingQuestion) {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
        return;
      }

      if (sessionChanged && !justSubmittedRef.current) {
        el.scrollTop = el.scrollHeight;
        return;
      }

      justSubmittedRef.current = false;
      const lastUserEl = lastUserMsgRef.current;
      if (lastUserEl && el.scrollHeight - lastUserEl.offsetTop > el.clientHeight) {
        el.scrollTo({ top: Math.max(0, lastUserEl.offsetTop - 16), behavior: 'smooth' });
      } else {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      }
    });

    return () => window.cancelAnimationFrame(frame);
  }, [activeSessionId, messageCount, pendingQuestion]);

  async function askQuestion(qText: string, overrideMode?: ChatMode) {
    if (loading) return;
    const trimmed = qText.trim();
    if (!trimmed) {
      setError('Please enter a message or question.');
      return;
    }
    const modeToSend = overrideMode ?? chatMode;
    const isDirectInput = overrideMode === undefined;
    setError(null);
    if (isDirectInput) {
      setQuestion('');
    }
    justSubmittedRef.current = true;
    setPendingQuestion({ text: trimmed, mode: modeToSend });
    setLoading(true);
    try {
      const res = await apiFetch<{ session: ChatSession; assistantMessage: ChatMessage }>(
        '/api/chat/query',
        {
          method: 'POST',
          body: JSON.stringify({
            question: trimmed,
            sessionId: activeSessionId || undefined,
            mode: modeToSend,
          }),
        },
      );
      setPendingQuestion(null);
      onSessionUpdated(res.session);
    } catch (err) {
      justSubmittedRef.current = false;
      setPendingQuestion(null);
      if (isDirectInput) {
        setQuestion(trimmed);
      }
      setError(err instanceof Error ? err.message : 'Query failed.');
    } finally {
      setLoading(false);
    }
  }

  const showConversation = (activeSession && activeSession.messages.length > 0) || Boolean(pendingQuestion);

  return (
    <div className="h-[calc(100vh-8.5rem)] min-h-[580px] flex flex-col">
      {/* Full-width grounded chat stream */}
      <section className="flex-1 bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E5D3B3] bg-[#FCF3E3]/70 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-display text-sm font-semibold text-[#162019] truncate">
              {activeSession ? activeSession.title : 'Echo Hive Chat'}
            </h1>
            <p className="text-xs text-stone-600 mt-0.5 truncate">
              Scoped to {user.role} · {user.projectIds.join(', ')} + org-public
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <div
              role="group"
              aria-label="Chat mode"
              className="inline-flex items-center p-0.5 bg-[#F5E7CE] border border-[#E5D3B3] rounded-lg"
            >
              {CHAT_MODE_OPTIONS.map((opt) => {
                const selected = chatMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={selected}
                    title={opt.description}
                    onClick={() => setChatMode(opt.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap inline-flex items-center gap-1 ${
                      selected
                        ? 'bg-[#FFFDF8] text-[#09291B] shadow-xs border border-[#E5D3B3]'
                        : 'text-stone-600 hover:text-[#162019]'
                    }`}
                  >
                    {opt.id === 'general_llm' && <Sparkles className="w-3 h-3 text-amber-700" />}
                    {opt.id === 'org_memory' && <Database className="w-3 h-3 text-[#0C3320]" />}
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
            {activeSession && (
              <span className="font-mono text-[11px] text-stone-500 tabular-nums shrink-0">
                {activeSession.messages.length} msg{activeSession.messages.length === 1 ? '' : 's'}
              </span>
            )}
          </div>
        </div>

        <div ref={scrollContainerRef} className="relative flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {!showConversation ? (
            <div className="max-w-2xl mx-auto space-y-5 py-6">
              <div className="space-y-1.5">
                <p className="text-sm text-stone-700 leading-relaxed">
                  Ask about past engineering decisions, recurring incidents, deadlines, or ask greetings and conceptual questions related to project, meeting, GitHub, and database topics. Database answers remain strictly ACL-verified.
                </p>
                <p className="text-xs text-stone-500">{activeModeMeta.description}</p>
              </div>
              <div className="space-y-2">
                <p className="text-xs font-medium text-stone-600">Org Memory verification prompts</p>
                {SAMPLE_QUESTIONS.map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    disabled={loading}
                    onClick={() => askQuestion(sample, chatMode === 'general_llm' ? 'org_memory' : chatMode)}
                    className="w-full text-left px-4 py-3 text-xs text-[#162019] bg-[#FCF5E7] hover:bg-[#F5E7CE] border border-[#E5D3B3] rounded-lg transition-colors"
                  >
                    {sample}
                  </button>
                ))}
              </div>
              <div className="space-y-2">
                <p className="text-xs font-medium text-stone-600">General LLM prompts</p>
                <div className="grid sm:grid-cols-2 gap-2">
                  {GENERAL_SAMPLE_PROMPTS.map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      disabled={loading}
                      onClick={() => askQuestion(sample, chatMode === 'org_memory' ? 'general_llm' : chatMode)}
                      className="text-left px-4 py-3 text-xs text-[#09291B] bg-[#EAF4EE] hover:bg-[#DCECE2] border border-[#BBD7C5] rounded-lg transition-colors"
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="max-w-3xl mx-auto space-y-5">
              {activeSession?.messages.map((msg, idx) => (
                <div
                  key={msg.id}
                  ref={idx === lastUserIdx && !pendingQuestion ? lastUserMsgRef : undefined}
                  className={msg.role === 'user' ? 'flex justify-end' : 'flex justify-start'}
                >
                  <div
                    className={`max-w-[85%] rounded-xl px-4 py-3 text-sm leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-[#0C3320] text-[#FFF9EE]'
                        : 'bg-[#FCF5E7] border border-[#E5D3B3] text-[#162019]'
                    }`}
                  >
                    {msg.rewrittenQuery && (
                      <p className="text-[11px] font-mono text-stone-500 mb-2">
                        Rewritten query: {msg.rewrittenQuery}
                      </p>
                    )}
                    <div className="whitespace-pre-wrap">
                      {msg.content.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
                        part.startsWith('**') && part.endsWith('**') ? (
                          <strong
                            key={i}
                            className={`font-semibold ${msg.role === 'user' ? 'text-[#FFF9EE]' : 'text-[#09291B]'}`}
                          >
                            {part.slice(2, -2)}
                          </strong>
                        ) : (
                          <React.Fragment key={i}>{part}</React.Fragment>
                        ),
                      )}
                    </div>
                    {msg.role === 'assistant' && (
                      <div className="mt-3 pt-2.5 border-t border-[#E5D3B3] flex items-center justify-between gap-3 text-xs">
                        <span className="flex items-center gap-1.5 text-stone-600">
                          {msg.verificationStatus === 'general_llm' ? (
                            <>
                              <Sparkles className="w-3.5 h-3.5 text-amber-700" />
                              <span className="text-amber-900 font-medium">
                                General LLM · Not retrieved from org database
                              </span>
                            </>
                          ) : msg.verificationStatus === 'verified' ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                              <span className="text-emerald-900 font-medium">
                                Verified against authorized memory
                              </span>
                            </>
                          ) : msg.verificationStatus === 'partial' ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-amber-700" />
                              <span className="text-amber-900 font-medium">
                                Partially verified against authorized memory
                              </span>
                            </>
                          ) : (
                            <>
                              <ShieldAlert className="w-3.5 h-3.5 text-amber-700" />
                              <span className="text-amber-900 font-medium">Not enough evidence</span>
                            </>
                          )}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              ))}
              {pendingQuestion && (
                <>
                  <div ref={lastUserMsgRef} className="flex justify-end">
                    <div className="max-w-[85%] rounded-xl px-4 py-3 text-sm leading-relaxed bg-[#0C3320] text-[#FFF9EE]">
                      <div className="whitespace-pre-wrap">{pendingQuestion.text}</div>
                    </div>
                  </div>
                  <div className="flex justify-start">
                    <div className="max-w-[85%] rounded-xl px-4 py-3 text-sm leading-relaxed bg-[#FCF5E7] border border-[#E5D3B3] text-stone-600 inline-flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-[#0C3320] shrink-0" />
                      <span>
                        {pendingQuestion.mode === 'org_memory'
                          ? 'Searching authorized org memory...'
                          : 'Thinking...'}
                      </span>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            askQuestion(question);
          }}
          className="px-6 py-4 border-t border-[#E5D3B3] bg-[#FFFDF8] space-y-2"
        >
          {error && (
            <p role="alert" className="text-xs text-red-800 max-w-3xl mx-auto">
              {error}
            </p>
          )}
          <div className="max-w-3xl mx-auto flex items-center gap-2">
            <label htmlFor="chat-question-input" className="sr-only">
              Ask organizational memory or general assistant
            </label>
            <input
              id="chat-question-input"
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={
                chatMode === 'general_llm'
                  ? 'Send a general message or question to the LLM...'
                  : chatMode === 'org_memory'
                    ? 'Ask a question strictly against authorized org memory...'
                    : 'Ask about org memory or send a general message...'
              }
              className="flex-1 px-3.5 py-2.5 text-sm bg-[#FCF5E7] border border-[#DCC6A1] rounded-lg text-[#162019] placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-[#0C3320] focus:border-[#0C3320]"
            />
            <button
              type="submit"
              disabled={loading}
              aria-label="Send question"
              className="px-4 py-2.5 text-sm font-medium text-[#FFF9EE] bg-[#0C3320] hover:bg-[#082416] disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <Send className="w-4 h-4" />
              {loading
                ? chatMode === 'org_memory'
                  ? 'Searching...'
                  : 'Thinking...'
                : chatMode === 'general_llm'
                  ? 'Send'
                  : 'Ask'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
