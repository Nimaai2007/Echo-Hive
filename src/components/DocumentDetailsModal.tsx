import React, { useCallback, useEffect, useRef } from 'react';
import {
  ArrowRight,
  Calendar,
  ChevronRight,
  FileText,
  GitBranch,
  Layers,
  Shield,
  User,
  X,
} from 'lucide-react';
import type { FlowArcNode } from '../shared/document_graph';
import { formatDateTime, formatShortDate } from '../lib/api';
import { EASE, gsap, useGSAP } from '@/src/motion/gsap';
import { getReducedMotion } from '@/src/motion/motionOK';

interface DocumentDetailsModalProps {
  node: FlowArcNode;
  allNodes: FlowArcNode[];
  onClose: () => void;
  onSelectNode: (nodeId: string) => void;
}

const ACL_BADGE_CLASS: Record<FlowArcNode['aclLevel'], string> = {
  public: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  member: 'bg-amber-50 text-amber-800 border-amber-200',
  restricted: 'bg-red-50 text-red-800 border-red-200',
};

export function DocumentDetailsModal({
  node,
  allNodes,
  onClose,
  onSelectNode,
}: DocumentDetailsModalProps) {
  const nodeById = new Map(allNodes.map((n) => [n.id, n]));
  const lineageNodes = node.lineagePathIds
    .map((id) => nodeById.get(id))
    .filter((n): n is FlowArcNode => Boolean(n));
  const directChildren = node.childrenIds
    .map((id) => nodeById.get(id))
    .filter((n): n is FlowArcNode => Boolean(n));

  const backdropRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closingRef = useRef(false);

  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    if (getReducedMotion() || !backdropRef.current || !dialogRef.current) {
      onClose();
      return;
    }
    closingRef.current = true;
    const tl = gsap.timeline({
      onComplete: () => {
        closingRef.current = false;
        onClose();
      },
    });
    tl.to(
      dialogRef.current,
      {
        y: 16,
        scale: 0.97,
        opacity: 0,
        duration: 0.22,
        ease: EASE.inOut,
      },
      0,
    ).to(
      backdropRef.current,
      {
        opacity: 0,
        duration: 0.25,
        ease: EASE.out,
      },
      0,
    );
  }, [onClose]);

  useGSAP(
    () => {
      if (getReducedMotion() || !backdropRef.current || !dialogRef.current) return;
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.from(backdropRef.current, {
          opacity: 0,
          duration: 0.25,
          ease: EASE.out,
          clearProps: 'opacity',
        });
        gsap.from(dialogRef.current, {
          y: 24,
          scale: 0.97,
          opacity: 0,
          duration: 0.4,
          ease: EASE.out,
          clearProps: 'opacity,transform',
        });
        const chips = dialogRef.current?.querySelectorAll<HTMLElement>('[data-modal-chip]');
        if (chips && chips.length > 0) {
          gsap.from(chips, {
            opacity: 0,
            y: 6,
            duration: 0.28,
            stagger: 0.04,
            delay: 0.12,
            ease: EASE.out,
            clearProps: 'opacity,transform',
          });
        }
      });
      return () => mm.revert();
    },
    { dependencies: [node.id] },
  );

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        e.stopPropagation();
        requestClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [requestClose]);

  return (
    <div
      ref={backdropRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="doc-details-modal-title"
      data-testid="document-details-modal"
      className="fixed inset-0 z-50 bg-[#082416]/45 backdrop-blur-[2px] flex items-center justify-center p-4 sm:p-6"
      onClick={requestClose}
    >
      <div
        ref={dialogRef}
        className="w-full max-w-3xl max-h-[88vh] bg-[#FFFDF8] border border-[#DCC6A1] rounded-2xl shadow-[0_24px_60px_rgba(12,51,32,0.22)] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div
          className="px-6 py-4 border-b border-[#E5D3B3] flex items-start justify-between gap-4"
          style={{ backgroundColor: `${node.palette.fill}99` }}
        >
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              <span
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-semibold border"
                style={{
                  backgroundColor: node.palette.badgeBg,
                  borderColor: node.palette.border,
                  color: node.palette.text,
                }}
              >
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: node.palette.border }}
                  aria-hidden="true"
                />
                {node.isRoot
                  ? 'INIT · ROOT'
                  : `Branch ${node.branchIndex + 1} · ${node.palette.name}`}
              </span>

              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border capitalize font-medium ${ACL_BADGE_CLASS[node.aclLevel]}`}
              >
                <Shield className="w-3 h-3" />
                {node.aclLevel}
              </span>

              {!node.isRoot && node.continuationReason && (
                <span className="text-stone-600">{node.continuationReason}</span>
              )}
            </div>

            <h2
              id="doc-details-modal-title"
              className="font-display text-lg sm:text-xl font-bold text-[#162019] leading-snug"
            >
              {node.title}
            </h2>
          </div>

          <button
            type="button"
            onClick={requestClose}
            aria-label="Close document details modal"
            className="p-1.5 rounded-lg text-stone-500 hover:text-[#162019] hover:bg-[#F5E7CE] transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6 text-xs">
          {/* Full Metadata Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl bg-[#FCF5E7]/75 border border-[#E5D3B3] p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-stone-500">
                <User className="w-3.5 h-3.5 text-[#0C3320]" />
                <span>Author</span>
              </div>
              <p className="font-semibold text-[#162019] truncate" title={node.author}>
                {node.author}
              </p>
            </div>

            <div className="rounded-xl bg-[#FCF5E7]/75 border border-[#E5D3B3] p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-stone-500">
                <FileText className="w-3.5 h-3.5 text-[#0C3320]" />
                <span>Source</span>
              </div>
              <p className="font-semibold text-[#162019] truncate">{node.sourceLabel}</p>
              <p className="font-mono text-[10px] text-stone-500 truncate" title={node.uri}>
                {node.uri}
              </p>
            </div>

            <div className="rounded-xl bg-[#FCF5E7]/75 border border-[#E5D3B3] p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-stone-500">
                <Calendar className="w-3.5 h-3.5 text-[#0C3320]" />
                <span>Date</span>
              </div>
              <p className="font-semibold text-[#162019] tabular-nums">
                {formatShortDate(node.timestamp)}
              </p>
              <p className="font-mono text-[10px] text-stone-500 tabular-nums">
                {formatDateTime(node.timestamp)}
              </p>
            </div>

            <div className="rounded-xl bg-[#FCF5E7]/75 border border-[#E5D3B3] p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-stone-500">
                <GitBranch className="w-3.5 h-3.5 text-[#0C3320]" />
                <span>Downstream Children</span>
              </div>
              <p className="font-semibold text-[#162019] tabular-nums">
                {node.downstreamCount} downstream
              </p>
              <p className="font-mono text-[10px] text-stone-500 tabular-nums">
                {node.directChildrenCount} direct child{node.directChildrenCount === 1 ? '' : 'ren'}
              </p>
            </div>
          </div>

          {/* Clickable Lineage Path from Root to Selected Node */}
          <section aria-label="Lineage Path" className="space-y-2.5">
            <div className="flex items-center gap-1.5 font-semibold text-sm text-[#162019]">
              <Layers className="w-4 h-4 text-[#0C3320]" />
              <span>Lineage Path ({lineageNodes.length} steps from Root)</span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 p-3 rounded-xl bg-[#FCF5E7]/60 border border-[#E5D3B3]">
              {lineageNodes.map((step, idx) => {
                const isCurrent = step.id === node.id;
                return (
                  <React.Fragment key={step.id}>
                    {idx > 0 && (
                      <ChevronRight
                        className="w-3.5 h-3.5 text-stone-400 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <button
                      type="button"
                      data-modal-chip
                      onClick={() => onSelectNode(step.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-left transition-all max-w-[240px] ${
                        isCurrent ? 'font-semibold shadow-xs' : 'hover:brightness-95'
                      }`}
                      style={{
                        backgroundColor: isCurrent ? step.palette.fill : '#FFFDF8',
                        borderColor: isCurrent ? step.palette.border : '#E5D3B3',
                        color: isCurrent ? step.palette.text : '#162019',
                      }}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: step.palette.border }}
                        aria-hidden="true"
                      />
                      <span className="truncate">
                        {step.isRoot ? 'INIT · ROOT' : step.title}
                      </span>
                    </button>
                  </React.Fragment>
                );
              })}
            </div>

            {directChildren.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-[11px] text-stone-500 font-medium mr-1">
                  Direct children:
                </span>
                {directChildren.map((child) => (
                  <button
                    key={child.id}
                    type="button"
                    data-modal-chip
                    onClick={() => onSelectNode(child.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E5D3B3] bg-[#FFFDF8] hover:bg-[#FCF5E7] text-[#0C3320] font-medium transition-colors max-w-[240px]"
                  >
                    <span className="truncate">{child.title}</span>
                    <ArrowRight className="w-3 h-3 shrink-0" />
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Decision Summary */}
          <section aria-label="Decision Summary" className="space-y-2.5">
            <h3 className="font-display text-sm font-semibold text-[#162019]">
              Decision Summary
            </h3>
            <div className="rounded-xl bg-[#EAF4EE]/55 border border-[#BFD9C9] p-4 space-y-3">
              <p className="text-sm text-[#162019] leading-relaxed">{node.decisionSummary}</p>

              {node.memoryUnits.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-[#CBE0D2]">
                  {node.memoryUnits.map((u) => (
                    <div key={u.id} className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                        <span className="font-semibold capitalize text-[#0C3320]">
                          {u.type.replace('_', ' ')}
                        </span>
                        <span aria-hidden="true" className="text-stone-400">
                          ·
                        </span>
                        <span className={u.validTo ? 'text-stone-500' : 'text-emerald-800 font-medium'}>
                          {u.validTo ? 'Superseded' : 'Active'}
                        </span>
                        <span aria-hidden="true" className="text-stone-400">
                          ·
                        </span>
                        <span className="text-stone-600">{u.topic}</span>
                      </div>
                      {u.rationale && (
                        <p className="text-stone-700 leading-relaxed">
                          <span className="font-semibold text-[#162019]">Rationale: </span>
                          {u.rationale}
                        </p>
                      )}
                      {u.alternatives && u.alternatives.length > 0 && (
                        <p className="text-stone-600">
                          <span className="font-semibold text-[#162019]">
                            Alternatives considered:{' '}
                          </span>
                          {u.alternatives.join(', ')}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Full Document Content */}
          <section aria-label="Full Document Content" className="space-y-2">
            <h3 className="font-display text-sm font-semibold text-[#162019]">
              Full Document Content
            </h3>
            <div className="rounded-xl bg-[#FCF5E7] border border-[#E5D3B3] p-4 text-xs sm:text-[13px] text-[#162019] leading-relaxed whitespace-pre-wrap font-sans max-h-72 overflow-y-auto">
              {node.content}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
