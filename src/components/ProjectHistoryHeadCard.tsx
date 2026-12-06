import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, GitCommitHorizontal } from 'lucide-react';
import type { ProjectHistoryHead } from '../shared/types';
import { formatShortDate } from '../lib/api';
import { EASE, gsap, useGSAP } from '@/src/motion/gsap';
import { getReducedMotion, useMotionEnabled } from '@/src/motion/motionOK';
import { useStrike } from '@/src/motion/hooks/useStrike';
import CountUp from './reactbits/CountUp';

interface SupersededDecisionTitleProps {
  title: string;
  superseded: boolean;
  onClick: () => void;
}

function SupersededDecisionTitle({ title, superseded, onClick }: SupersededDecisionTitleProps) {
  const titleRef = useRef<HTMLSpanElement>(null);
  useStrike(titleRef, superseded, 0.25);

  return (
    <button
      type="button"
      onClick={onClick}
      className="text-left hover:text-[#0C3320] hover:underline font-medium line-clamp-2 text-[#162019]"
    >
      <span ref={titleRef} className={superseded ? 'text-stone-400' : 'text-[#162019]'}>
        {title}
      </span>
      {superseded && <span className="sr-only"> (superseded)</span>}
    </button>
  );
}

interface ProjectHistoryHeadCardProps {
  head: ProjectHistoryHead;
  onSelectUnitNode?: (unitId: string) => void;
}

export function ProjectHistoryHeadCard({ head, onSelectUnitNode }: ProjectHistoryHeadCardProps) {
  const [showDetails, setShowDetails] = useState(true);
  const [renderDetails, setRenderDetails] = useState(true);

  const motionEnabled = useMotionEnabled();
  const warningsPillRef = useRef<HTMLSpanElement>(null);
  const detailsWrapRef = useRef<HTMLDivElement>(null);
  const chevronRef = useRef<SVGSVGElement>(null);
  const isClosingDetailsRef = useRef(false);

  // G2: Single amber pulse when active warnings > 0
  useGSAP(
    () => {
      if (head.warnings.length === 0 || getReducedMotion()) return;
      const el = warningsPillRef.current;
      if (!el) return;
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.fromTo(
          el,
          { backgroundColor: 'rgba(245, 158, 11, 0)', scale: 1 },
          {
            backgroundColor: 'rgba(245, 158, 11, 0.18)',
            scale: 1.05,
            duration: 0.45,
            yoyo: true,
            repeat: 1,
            ease: EASE.out,
            clearProps: 'backgroundColor,transform',
          },
        );
      });
      return () => mm.revert();
    },
    { dependencies: [head.projectCode, head.warnings.length] },
  );

  // G2: Expand details smoothly when opening
  useGSAP(
    () => {
      if (!showDetails || !renderDetails || getReducedMotion()) return;
      const el = detailsWrapRef.current;
      if (!el) return;
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.fromTo(
          el,
          { height: 0, opacity: 0 },
          {
            height: 'auto',
            opacity: 1,
            duration: 0.45,
            ease: EASE.out,
            clearProps: 'height,opacity',
          },
        );
      });
      return () => mm.revert();
    },
    { dependencies: [showDetails, renderDetails] },
  );

  // Rotate chevron 180deg cleanly
  useEffect(() => {
    const el = chevronRef.current;
    if (!el) return;
    if (getReducedMotion()) {
      gsap.set(el, { rotate: showDetails ? 180 : 0 });
      return;
    }
    gsap.to(el, {
      rotate: showDetails ? 180 : 0,
      duration: 0.25,
      ease: EASE.out,
    });
  }, [showDetails]);

  function handleToggleDetails() {
    if (showDetails) {
      if (getReducedMotion() || !detailsWrapRef.current) {
        setShowDetails(false);
        setRenderDetails(false);
        return;
      }
      if (isClosingDetailsRef.current) return;
      isClosingDetailsRef.current = true;
      setShowDetails(false);
      gsap.to(detailsWrapRef.current, {
        height: 0,
        opacity: 0,
        duration: 0.4,
        ease: EASE.inOut,
        onComplete: () => {
          isClosingDetailsRef.current = false;
          setRenderDetails(false);
        },
      });
    } else {
      isClosingDetailsRef.current = false;
      setRenderDetails(true);
      setShowDetails(true);
    }
  }

  return (
    <section
      aria-labelledby="head-card-title"
      className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl overflow-hidden"
    >
      {/* Top summary row */}
      <div className="p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500 font-mono">
              <span className="font-semibold text-[#0C3320]">HEAD</span>
              <span aria-hidden="true">·</span>
              <span>{head.projectCode}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {motionEnabled ? (
                  <CountUp to={head.recentDecisions.length} duration={0.8} trigger="load" />
                ) : (
                  head.recentDecisions.length
                )}{' '}
                decisions
              </span>
              <span aria-hidden="true">·</span>
              <span
                ref={warningsPillRef}
                className={`tabular-nums rounded px-1 -mx-1 ${
                  head.warnings.length > 0 ? 'text-amber-800 font-medium' : ''
                }`}
              >
                {motionEnabled ? (
                  <CountUp to={head.warnings.length} duration={0.8} trigger="load" />
                ) : (
                  head.warnings.length
                )}{' '}
                active warnings
              </span>
            </div>
            <h2 id="head-card-title" className="font-display text-xl font-bold text-[#162019] mt-1">
              {head.projectName} — Current Status
            </h2>
            <p className="text-sm text-stone-700 mt-2 leading-relaxed max-w-4xl">
              {head.summary}
            </p>
          </div>

          <button
            type="button"
            onClick={handleToggleDetails}
            aria-expanded={showDetails}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0C3320] bg-[#FCF5E7] border border-[#DCC6A1] hover:bg-[#F5E7CE] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <span>{showDetails ? 'Hide Status Details' : 'Show Status Details'}</span>
            <ChevronDown ref={chevronRef} className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Compact factual columns: Commits & Recent Decisions */}
      {renderDetails && (
        <div
          ref={detailsWrapRef}
          className="border-t border-[#E5D3B3] bg-[#FCF5E7]/45 grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[#E5D3B3] text-xs overflow-hidden"
        >
          {/* Recent Commits */}
          <div className="p-4 space-y-2">
            <div className="flex items-center gap-1.5 font-semibold text-[#162019]">
              <GitCommitHorizontal className="w-3.5 h-3.5 text-[#0C3320]" />
              <span>Recent Commits ({head.recentCommits.length})</span>
            </div>
            {head.recentCommits.length === 0 ? (
              <p className="text-stone-500">No commits indexed.</p>
            ) : (
              <ul className="space-y-2">
                {head.recentCommits.slice(0, 3).map((c) => (
                  <li key={c.docId} className="space-y-0.5">
                    <p className="text-[#162019] font-medium line-clamp-2">{c.message}</p>
                    <p className="text-stone-500 font-mono text-[11px] tabular-nums">
                      {c.hash} · {c.author} · {formatShortDate(c.timestamp)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Recent Decisions */}
          <div className="p-4 space-y-2">
            <div className="font-semibold text-[#162019]">
              Recent Decisions ({head.recentDecisions.length})
            </div>
            {head.recentDecisions.length === 0 ? (
              <p className="text-stone-500">No decisions recorded.</p>
            ) : (
              <ul className="space-y-2">
                {head.recentDecisions.slice(0, 3).map((dec) => (
                  <li key={dec.id} className="space-y-0.5">
                    <SupersededDecisionTitle
                      title={dec.title}
                      superseded={Boolean(dec.validTo)}
                      onClick={() => onSelectUnitNode?.(dec.id)}
                    />
                    <p className="text-stone-500 font-mono text-[11px] tabular-nums">
                      {dec.validTo ? 'Superseded' : 'Active'} · {formatShortDate(dec.validFrom)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
