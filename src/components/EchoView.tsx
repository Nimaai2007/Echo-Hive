import React, { useEffect, useMemo, useState } from 'react';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import type {
  EchoHighlightCard,
  EchoHighlightsResponse,
  Project,
  PublicUser,
} from '../shared/types';
import { apiFetch } from '../lib/api';

interface EchoViewProps {
  user: PublicUser;
  projects: Project[];
}

type CategoryFilter =
  | 'all'
  | 'redebated_decision'
  | 'superseded_decision'
  | 'recurring_bug'
  | 'historical_precedent';

const CATEGORY_LABELS: Record<EchoHighlightCard['category'], string> = {
  redebated_decision: 'Redebated decision',
  superseded_decision: 'Superseded decision',
  recurring_bug: 'Recurring issue',
  historical_precedent: 'Past precedent',
};

const FILTER_OPTIONS: Array<{ id: CategoryFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'redebated_decision', label: 'Redebated' },
  { id: 'superseded_decision', label: 'Superseded' },
  { id: 'recurring_bug', label: 'Recurring Issues' },
  { id: 'historical_precedent', label: 'Precedents' },
];

export function EchoView({ user, projects }: EchoViewProps) {
  const [highlights, setHighlights] = useState<EchoHighlightCard[]>([]);
  const [availableProjects, setAvailableProjects] = useState<Array<{ id: string; name: string }>>(
    projects.map((p) => ({ id: p.id, name: p.name })),
  );
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [votingId, setVotingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    const query = projectFilter !== 'all' ? `?projectId=${encodeURIComponent(projectFilter)}` : '';
    apiFetch<EchoHighlightsResponse>(`/api/echoes${query}`)
      .then((res) => {
        if (cancelled) return;
        setHighlights(res.highlights);
        if (res.projects.length > 0) {
          setAvailableProjects(res.projects);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to load Echo highlights.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user.id, projectFilter]);

  const visibleCards = useMemo(() => {
    if (categoryFilter === 'all') return highlights;
    return highlights.filter((card) => card.category === categoryFilter);
  }, [highlights, categoryFilter]);

  async function handleVote(card: EchoHighlightCard, vote: 'up' | 'down') {
    if (!card.echoId) return;
    setVotingId(card.id);
    try {
      const res = await apiFetch<{
        echo: {
          thumbsUp: number;
          thumbsDown: number;
          userFeedback: Record<string, 'up' | 'down'>;
        };
      }>(`/api/echoes/${encodeURIComponent(card.echoId)}/feedback`, {
        method: 'POST',
        body: JSON.stringify({ vote }),
      });

      setHighlights((prev) =>
        prev.map((item) =>
          item.id === card.id
            ? {
                ...item,
                thumbsUp: res.echo.thumbsUp,
                thumbsDown: res.echo.thumbsDown,
                userVote: res.echo.userFeedback[user.id] ?? vote,
              }
            : item,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save feedback.');
    } finally {
      setVotingId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#162019]">Echo</h1>
          <p className="text-sm text-stone-600 mt-1">
            Forgotten decisions, superseded policies, and past lessons highlighted across your authorized projects.
          </p>
        </div>
        <p className="text-xs font-mono text-stone-500 tabular-nums whitespace-nowrap">
          {visibleCards.length} {visibleCards.length === 1 ? 'highlight' : 'highlights'} shown
        </p>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Filter forgotten decisions by type"
          className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#F5E7CE] border border-[#E5D3B3] rounded-lg"
        >
          {FILTER_OPTIONS.map((opt) => {
            const active = categoryFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setCategoryFilter(opt.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#FFFDF8] text-[#09291B] shadow-xs'
                    : 'text-stone-600 hover:text-[#162019]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="echo-project-filter" className="text-xs text-stone-600 whitespace-nowrap">
            Project
          </label>
          <select
            id="echo-project-filter"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="px-3 py-1.5 text-xs border border-[#DCC6A1] rounded-lg bg-[#FCF5E7] text-[#162019] focus:outline-none focus:ring-2 focus:ring-[#0C3320]/20 focus:border-[#0C3320]"
          >
            <option value="all">All Accessible Projects</option>
            {availableProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div role="alert" className="bg-[#FEF2F2] border border-red-200 rounded-xl p-4 text-sm text-red-900">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5" aria-busy="true">
          {[1, 2, 3, 4].map((slot) => (
            <div
              key={slot}
              className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-5 space-y-3 animate-pulse"
            >
              <div className="h-3 w-48 bg-[#F5E7CE] rounded" />
              <div className="h-5 w-3/4 bg-[#F5E7CE] rounded" />
              <div className="h-12 w-full bg-[#F5E7CE] rounded" />
            </div>
          ))}
        </div>
      ) : visibleCards.length === 0 ? (
        <div className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-10 text-center space-y-2">
          <p className="font-display text-base font-semibold text-[#162019]">
            No forgotten decisions match this filter
          </p>
          <p className="text-sm text-stone-600">
            Switch the category or project filter above to view all resurfaced decisions and precedents.
          </p>
          {(categoryFilter !== 'all' || projectFilter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setCategoryFilter('all');
                setProjectFilter('all');
              }}
              className="mt-2 px-4 py-2 text-xs font-medium text-[#0C3320] bg-[#FCF5E7] border border-[#DCC6A1] hover:bg-[#F5E7CE] rounded-lg transition-colors"
            >
              Reset Filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5" data-testid="echo-cards-grid">
          {visibleCards.map((card) => (
            <article
              key={card.id}
              className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2.5">
                {/* Quiet unboxed metadata line */}
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-stone-500">
                  <span className="font-medium text-[#0C3320]">{card.projectName}</span>
                  <span aria-hidden="true">·</span>
                  <span>{CATEGORY_LABELS[card.category]}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{card.periodLabel}</span>
                </div>

                {/* Card title */}
                <h2 className="font-display text-base font-semibold text-[#162019] leading-snug">
                  {card.title}
                </h2>

                {/* Concise highlight explanation */}
                <p className="text-sm text-stone-600 leading-relaxed">{card.summary}</p>

                {card.triggerTitle && (
                  <p className="text-xs text-stone-500">
                    <span className="font-medium text-stone-700">Resurfaced by:</span>{' '}
                    {card.triggerTitle}
                  </p>
                )}

                {card.supersededByTitle && (
                  <p className="text-xs text-stone-500">
                    <span className="font-medium text-stone-700">Replaced by:</span>{' '}
                    {card.supersededByTitle}
                  </p>
                )}
              </div>

              <div className="pt-3 border-t border-[#EFE1C9] flex items-end justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <p className="text-xs text-stone-500 truncate">
                    <span className="font-medium text-stone-700">Source:</span> {card.sourceTitle}
                  </p>
                  {card.sourceSpan && (
                    <p className="text-xs text-stone-500 line-clamp-2 italic">
                      &ldquo;{card.sourceSpan}&rdquo;
                    </p>
                  )}
                </div>

                {card.kind === 'echo' && card.echoId && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={votingId === card.id}
                      onClick={() => handleVote(card, 'up')}
                      aria-label={`Mark "${card.title}" helpful`}
                      aria-pressed={card.userVote === 'up'}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-mono tabular-nums rounded-lg border transition-colors ${
                        card.userVote === 'up'
                          ? 'bg-[#EAF4EE] border-[#9FC4AD] text-[#0C3320]'
                          : 'bg-[#FCF5E7] border-[#E5D3B3] text-stone-600 hover:bg-[#F5E7CE] hover:text-[#162019]'
                      }`}
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                      <span>{card.thumbsUp ?? 0}</span>
                    </button>
                    <button
                      type="button"
                      disabled={votingId === card.id}
                      onClick={() => handleVote(card, 'down')}
                      aria-label={`Mark "${card.title}" not relevant`}
                      aria-pressed={card.userVote === 'down'}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-mono tabular-nums rounded-lg border transition-colors ${
                        card.userVote === 'down'
                          ? 'bg-[#F5E7CE] border-[#C9AF82] text-[#162019]'
                          : 'bg-[#FCF5E7] border-[#E5D3B3] text-stone-600 hover:bg-[#F5E7CE] hover:text-[#162019]'
                      }`}
                    >
                      <ThumbsDown className="w-3.5 h-3.5" />
                      <span>{card.thumbsDown ?? 0}</span>
                    </button>
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
