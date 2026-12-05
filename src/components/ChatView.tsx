import React, { useEffect, useState } from 'react';
import { BookOpen, CheckCircle2, FileText, Plus, Send, ShieldAlert } from 'lucide-react';
import type { ChatMessage, ChatSession, Citation, PublicUser } from '../shared/types';
import { apiFetch, formatDateTime } from '../lib/api';

interface ChatViewProps {
  user: PublicUser;
}

const SAMPLE_QUESTIONS = [
  'What is the Project Chimera NordicLedger acquisition budget and SOC2 penetration audit?',
  'Why did Project Atlas reverse its stateless JWT localStorage decision?',
  'How did Project Atlas solve Redis connection pool exhaustion during webhook bursts?',
  'What is the office espresso machine warranty number?',
];

export function ChatView({ user }: ChatViewProps) {
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [selectedCitations, setSelectedCitations] = useState<Citation[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ sessions: ChatSession[] }>('/api/chat/sessions')
      .then((res) => {
        setSessions(res.sessions);
        if (res.sessions.length > 0) {
          setActiveSessionId(res.sessions[0].id);
          const lastAssistant = [...res.sessions[0].messages].reverse().find((m) => m.role === 'assistant');
          if (lastAssistant) setSelectedCitations(lastAssistant.citations);
        } else {
          setActiveSessionId(null);
          setSelectedCitations([]);
        }
      })
      .catch(() => {});
  }, [user.id]);

  const activeSession = sessions.find((s) => s.id === activeSessionId) || null;

  async function askQuestion(qText: string) {
    const trimmed = qText.trim();
    if (!trimmed) {
      setError('Please enter a question to query organizational memory.');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ session: ChatSession; assistantMessage: ChatMessage }>(
        '/api/chat/query',
        {
          method: 'POST',
          body: JSON.stringify({
            question: trimmed,
            sessionId: activeSessionId || undefined,
          }),
        },
      );
      setSessions((prev) => {
        const exists = prev.some((s) => s.id === res.session.id);
        return exists
          ? prev.map((s) => (s.id === res.session.id ? res.session : s))
          : [res.session, ...prev];
      });
      setActiveSessionId(res.session.id);
      setSelectedCitations(res.assistantMessage.citations);
      setQuestion('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Query failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 h-[calc(100vh-8.5rem)] min-h-[580px]">
      {/* Sessions rail */}
      <aside className="lg:col-span-3 bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden">
        <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <h2 className="font-display text-sm font-semibold text-slate-900">Sessions</h2>
          <button
            type="button"
            onClick={() => {
              setActiveSessionId(null);
              setSelectedCitations([]);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" /> New chat
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {sessions.length === 0 ? (
            <div className="p-4 text-xs text-slate-500 leading-relaxed">
              Ask a question to start an ACL-verified memory session. Follow-ups automatically rewrite using session history.
            </div>
          ) : (
            sessions.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setActiveSessionId(s.id);
                  const lastA = [...s.messages].reverse().find((m) => m.role === 'assistant');
                  setSelectedCitations(lastA?.citations || []);
                }}
                className={`w-full text-left px-4 py-3 transition-colors ${
                  s.id === activeSessionId ? 'bg-blue-50/70 text-blue-900' : 'hover:bg-slate-50 text-slate-700'
                }`}
              >
                <p className="text-xs font-medium truncate">{s.title}</p>
                <p className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                  {s.messages.length} msgs · {formatDateTime(s.updatedAt)}
                </p>
              </button>
            ))
          )}
        </div>
      </aside>

      {/* Center chat stream */}
      <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-sm font-semibold text-slate-900">
              Grounded Memory Chat
            </h1>
            <p className="text-xs text-slate-500">
              Scoped to {user.role} · {user.projectIds.join(', ')} + org-public
            </p>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {!activeSession || activeSession.messages.length === 0 ? (
            <div className="space-y-4 py-4">
              <p className="text-sm text-slate-600 leading-relaxed">
                Ask about past engineering decisions, recurring incidents, deadlines, or policies. Every claim is verified against source spans you are authorized to read.
              </p>
              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-500">Try a verification prompt</p>
                {SAMPLE_QUESTIONS.map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    disabled={loading}
                    onClick={() => askQuestion(sample)}
                    className="w-full text-left px-3.5 py-2.5 text-xs text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            activeSession.messages.map((msg) => (
              <div
                key={msg.id}
                className={msg.role === 'user' ? 'flex justify-end' : 'flex justify-start'}
              >
                <div
                  className={`max-w-[92%] rounded-xl px-4 py-3 text-sm leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-50 border border-slate-200 text-slate-800'
                  }`}
                >
                  {msg.rewrittenQuery && (
                    <p className="text-[11px] font-mono text-slate-500 mb-2">
                      Rewritten query: {msg.rewrittenQuery}
                    </p>
                  )}
                  <div className="whitespace-pre-wrap">
                    {msg.content.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
                      part.startsWith('**') && part.endsWith('**') ? (
                        <strong key={i} className="font-semibold text-slate-900">
                          {part.slice(2, -2)}
                        </strong>
                      ) : (
                        <React.Fragment key={i}>{part}</React.Fragment>
                      ),
                    )}
                  </div>
                  {msg.role === 'assistant' && (
                    <div className="mt-3 pt-2.5 border-t border-slate-200 flex items-center justify-between gap-3 text-xs">
                      <span className="flex items-center gap-1.5 text-slate-600">
                        {msg.verificationStatus === 'verified' ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                            <span className="text-emerald-800 font-medium">Citations verified</span>
                          </>
                        ) : (
                          <>
                            <ShieldAlert className="w-3.5 h-3.5 text-amber-700" />
                            <span className="text-amber-800 font-medium">Not enough evidence</span>
                          </>
                        )}
                      </span>
                      {msg.citations.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedCitations(msg.citations)}
                          className="text-blue-700 hover:underline font-medium whitespace-nowrap"
                        >
                          Inspect {msg.citations.length} source{msg.citations.length === 1 ? '' : 's'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            askQuestion(question);
          }}
          className="p-4 border-t border-slate-200 bg-white space-y-2"
        >
          {error && (
            <p role="alert" className="text-xs text-red-700">
              {error}
            </p>
          )}
          <div className="flex items-center gap-2">
            <label htmlFor="chat-question-input" className="sr-only">
              Ask organizational memory
            </label>
            <input
              id="chat-question-input"
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask a question or follow up on previous context..."
              className="flex-1 px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            <button
              type="submit"
              disabled={loading}
              aria-label="Send question"
              className="px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <Send className="w-4 h-4" />
              {loading ? 'Searching...' : 'Ask'}
            </button>
          </div>
        </form>
      </section>

      {/* Right Sources Panel beside answers */}
      <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-slate-500" />
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Cited Sources
            </h2>
          </div>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {selectedCitations.length} verified
          </span>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-200">
          {selectedCitations.length === 0 ? (
            <div className="p-5 text-xs text-slate-500 leading-relaxed">
              Source spans, document URIs, and relevance scores for the selected answer appear here. If no authorized source supports an answer, Echo Hive returns &ldquo;Not enough evidence&rdquo;.
            </div>
          ) : (
            selectedCitations.map((cit, idx) => (
              <article key={`${cit.docId}-${idx}`} className="p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <FileText className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                    <h3 className="text-xs font-semibold text-slate-900 leading-snug">
                      [{idx + 1}] {cit.docTitle}
                    </h3>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                    {Math.round(cit.score * 100)}%
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed bg-slate-50 p-2.5 rounded-md border border-slate-200/80">
                  &ldquo;{cit.span}&rdquo;
                </p>
                <div className="text-[11px] text-slate-500 font-mono truncate">
                  {cit.projectId} · {cit.uri}
                </div>
              </article>
            ))
          )}
        </div>
      </aside>
    </div>
  );
}
