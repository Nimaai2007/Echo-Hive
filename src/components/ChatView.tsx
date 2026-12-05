import React, { useState } from 'react';
import { CheckCircle2, Send, ShieldAlert } from 'lucide-react';
import type { ChatMessage, ChatSession, PublicUser } from '../shared/types';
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

export function ChatView({
  user,
  sessions,
  activeSessionId,
  onSessionUpdated,
}: ChatViewProps) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      onSessionUpdated(res.session);
      setQuestion('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Query failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="h-[calc(100vh-8.5rem)] min-h-[580px] flex flex-col">
      {/* Full-width grounded chat stream */}
      <section className="flex-1 bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-display text-sm font-semibold text-slate-900 truncate">
              {activeSession ? activeSession.title : 'Grounded Memory Chat'}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              Scoped to {user.role} · {user.projectIds.join(', ')} + org-public
            </p>
          </div>
          {activeSession && (
            <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
              {activeSession.messages.length} msg{activeSession.messages.length === 1 ? '' : 's'}
            </span>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {!activeSession || activeSession.messages.length === 0 ? (
            <div className="max-w-2xl mx-auto space-y-4 py-8">
              <p className="text-sm text-slate-600 leading-relaxed">
                Ask about past engineering decisions, recurring incidents, deadlines, or policies. Every claim is verified against sources you are authorized to read.
              </p>
              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-500">Try a verification prompt</p>
                {SAMPLE_QUESTIONS.map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    disabled={loading}
                    onClick={() => askQuestion(sample)}
                    className="w-full text-left px-4 py-3 text-xs text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="max-w-3xl mx-auto space-y-5">
              {activeSession.messages.map((msg) => (
                <div
                  key={msg.id}
                  className={msg.role === 'user' ? 'flex justify-end' : 'flex justify-start'}
                >
                  <div
                    className={`max-w-[85%] rounded-xl px-4 py-3 text-sm leading-relaxed ${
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
                              <span className="text-emerald-800 font-medium">Verified against authorized memory</span>
                            </>
                          ) : (
                            <>
                              <ShieldAlert className="w-3.5 h-3.5 text-amber-700" />
                              <span className="text-amber-800 font-medium">Not enough evidence</span>
                            </>
                          )}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            askQuestion(question);
          }}
          className="px-6 py-4 border-t border-slate-200 bg-white space-y-2"
        >
          {error && (
            <p role="alert" className="text-xs text-red-700 max-w-3xl mx-auto">
              {error}
            </p>
          )}
          <div className="max-w-3xl mx-auto flex items-center gap-2">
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
    </div>
  );
}
