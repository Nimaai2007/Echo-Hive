import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  Link2,
  Lock,
  Radar,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import type { ProjectHistoryEdge, ProjectHistoryNode } from '../shared/types';
import { formatShortDate } from '../lib/api';

interface ProjectHistoryGraphProps {
  nodes: ProjectHistoryNode[];
  edges: ProjectHistoryEdge[];
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
  onEchoFeedback: (echoId: string, vote: 'up' | 'down') => void;
  votingEchoId: string | null;
}

const ROW_HEIGHT = 140;
const RAIL_WIDTH = 132;
const LANE_X: Record<0 | 1 | 2, number> = {
  0: 28,
  1: 68,
  2: 108,
};

function nodeCenterY(index: number): number {
  return index * ROW_HEIGHT + ROW_HEIGHT / 2;
}

export function ProjectHistoryGraph({
  nodes,
  edges,
  selectedNodeId,
  onSelectNode,
  onEchoFeedback,
  votingEchoId,
}: ProjectHistoryGraphProps) {
  if (nodes.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
        <p className="text-sm font-medium text-slate-800">No history nodes match the current filters.</p>
        <p className="text-xs text-slate-500">
          Clear one or more filters above, or ingest new documents on the Sources page.
        </p>
      </div>
    );
  }

  const indexById = new Map<string, number>();
  const nodeById = new Map<string, ProjectHistoryNode>();
  nodes.forEach((n, i) => {
    indexById.set(n.id, i);
    nodeById.set(n.id, n);
  });

  const totalHeight = nodes.length * ROW_HEIGHT;

  // Determine first and last Lane 0 node indices for Initial -> HEAD markers
  const trunkIndices = nodes
    .map((n, idx) => (n.lane === 0 ? idx : -1))
    .filter((idx) => idx >= 0);
  const firstTrunkIdx = trunkIndices.length > 0 ? trunkIndices[0] : -1;
  const lastTrunkIdx = trunkIndices.length > 0 ? trunkIndices[trunkIndices.length - 1] : -1;

  return (
    <div
      data-testid="project-history-graph"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Lane Legend Header */}
      <div className="px-5 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          <span className="font-semibold text-slate-800">Initial (Oldest) → HEAD (Newest)</span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-0.5 bg-blue-700" aria-hidden="true" />
            <span>Main Lane</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-0.5 bg-red-600" aria-hidden="true" />
            <span>Open Conflict</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-0.5 bg-emerald-600" aria-hidden="true" />
            <span>Resolved & Merged</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 border-t-2 border-dashed border-violet-600" aria-hidden="true" />
            <span>Echo Branch</span>
          </span>
        </div>
        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
          {nodes.length} node{nodes.length === 1 ? '' : 's'} · {edges.length} edge{edges.length === 1 ? '' : 's'}
        </span>
      </div>

      {/* Synchronized SVG Lane Rail + Accessible Row Cards */}
      <div className="relative flex" style={{ minHeight: totalHeight }}>
        {/* Left SVG Git-Graph Rail */}
        <svg
          width={RAIL_WIDTH}
          height={totalHeight}
          viewBox={`0 0 ${RAIL_WIDTH} ${totalHeight}`}
          aria-hidden="true"
          className="shrink-0 select-none bg-slate-50/35 border-r border-slate-100"
        >
          {/* Faint vertical lane guides */}
          <line x1={LANE_X[0]} y1={16} x2={LANE_X[0]} y2={totalHeight - 16} stroke="#E2E8F0" strokeWidth={1} />
          <line x1={LANE_X[1]} y1={16} x2={LANE_X[1]} y2={totalHeight - 16} stroke="#F1F5F9" strokeWidth={1} />
          <line x1={LANE_X[2]} y1={16} x2={LANE_X[2]} y2={totalHeight - 16} stroke="#F1F5F9" strokeWidth={1} />

          {/* Edges */}
          {edges.map((edge) => {
            const fromIdx = indexById.get(edge.fromNodeId);
            const toIdx = indexById.get(edge.toNodeId);
            if (fromIdx === undefined || toIdx === undefined) return null;
            const fromNode = nodeById.get(edge.fromNodeId)!;
            const toNode = nodeById.get(edge.toNodeId)!;

            const x1 = LANE_X[fromNode.lane];
            const y1 = nodeCenterY(fromIdx);
            const x2 = LANE_X[toNode.lane];
            const y2 = nodeCenterY(toIdx);

            if (edge.type === 'trunk') {
              return (
                <line
                  key={edge.id}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="#94A3B8"
                  strokeWidth={2.5}
                />
              );
            }

            if (edge.type === 'supersedes') {
              // Subtle arc on the left side of Lane 0 linking superseded decision -> replacement
              const ctrlX = Math.max(6, x1 - 20);
              const midY = (y1 + y2) / 2;
              return (
                <path
                  key={edge.id}
                  d={`M ${x1} ${y1} Q ${ctrlX} ${midY} ${x2} ${y2}`}
                  fill="none"
                  stroke="#64748B"
                  strokeWidth={1.75}
                  strokeDasharray="4 3"
                />
              );
            }

            if (edge.type === 'conflict_fork') {
              const stroke =
                edge.status === 'resolved'
                  ? '#16A34A'
                  : edge.status === 'locked'
                    ? '#D97706'
                    : '#DC2626';
              const midY = y1 + (y2 - y1) * 0.5;
              return (
                <path
                  key={edge.id}
                  d={`M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={2.25}
                  strokeDasharray={edge.status === 'locked' ? '4 3' : undefined}
                />
              );
            }

            if (edge.type === 'conflict_merge') {
              const midY = y1 + (y2 - y1) * 0.5;
              return (
                <path
                  key={edge.id}
                  d={`M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`}
                  fill="none"
                  stroke="#16A34A"
                  strokeWidth={2.25}
                />
              );
            }

            if (edge.type === 'echo_branch') {
              const midY = y1 + (y2 - y1) * 0.45;
              return (
                <path
                  key={edge.id}
                  d={`M ${x1} ${y1} C ${x1 + 36} ${midY}, ${x2} ${midY}, ${x2} ${y2}`}
                  fill="none"
                  stroke="#7C3AED"
                  strokeWidth={2}
                  strokeDasharray="5 4"
                />
              );
            }

            if (edge.type === 'topic_link') {
              const midX = (x1 + x2) / 2 + 12;
              const midY = (y1 + y2) / 2;
              return (
                <path
                  key={edge.id}
                  d={`M ${x1} ${y1} Q ${midX} ${midY} ${x2} ${y2}`}
                  fill="none"
                  stroke="#9333EA"
                  strokeWidth={1.5}
                  strokeDasharray="2 3"
                />
              );
            }

            return null;
          })}

          {/* Node Circles */}
          {nodes.map((node, idx) => {
            const cx = LANE_X[node.lane];
            const cy = nodeCenterY(idx);
            const selected = node.id === selectedNodeId;

            let fill = '#1D4ED8';
            let stroke = '#1D4ED8';
            let r = 6.5;

            if (node.kind === 'memory') {
              if (node.status === 'superseded') {
                fill = '#FFFFFF';
                stroke = '#94A3B8';
              } else if (node.unitType === 'deadline') {
                fill = '#D97706';
                stroke = '#B45309';
              } else if (node.unitType === 'solution') {
                fill = '#16A34A';
                stroke = '#15803D';
              } else if (node.unitType === 'problem') {
                fill = '#E11D48';
                stroke = '#BE123C';
              }
            } else if (node.kind === 'conflict') {
              if (node.status === 'resolved_conflict') {
                fill = '#16A34A';
                stroke = '#15803D';
              } else {
                fill = '#DC2626';
                stroke = '#B91C1C';
              }
              r = 7;
            } else if (node.kind === 'locked_conflict') {
              fill = '#FEF3C7';
              stroke = '#D97706';
              r = 7;
            } else if (node.kind === 'echo') {
              fill = '#7C3AED';
              stroke = '#6D28D9';
              r = 6.5;
            }

            return (
              <g key={node.id}>
                {selected && (
                  <circle cx={cx} cy={cy} r={r + 5} fill="none" stroke="#2563EB" strokeWidth={2} opacity={0.45} />
                )}
                <circle cx={cx} cy={cy} r={r} fill={fill} stroke={stroke} strokeWidth={2.25} />
                {idx === firstTrunkIdx && (
                  <text x={cx} y={cy - 14} textAnchor="middle" fill="#64748B" fontSize="9" fontFamily="monospace">
                    INIT
                  </text>
                )}
                {idx === lastTrunkIdx && (
                  <text x={cx} y={cy + 22} textAnchor="middle" fill="#1D4ED8" fontSize="9" fontWeight="700" fontFamily="monospace">
                    HEAD
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        {/* Right Interactive Node Rows (exact ROW_HEIGHT alignment) */}
        <div className="flex-1 min-w-0 divide-y divide-slate-100">
          {nodes.map((node) => {
            const selected = node.id === selectedNodeId;
            const isSuperseded = node.status === 'superseded';
            const isConflict = node.kind === 'conflict';
            const isLocked = node.kind === 'locked_conflict';
            const isEcho = node.kind === 'echo';
            const supersededTarget = node.supersededById ? nodeById.get(node.supersededById) : undefined;
            const hasTopicLink =
              (isEcho && node.attachedConflictIds.length > 0) ||
              (isConflict && node.attachedEchoIds.length > 0);

            return (
              <div
                key={node.id}
                style={{ height: ROW_HEIGHT }}
                className={`px-5 py-3 flex items-center justify-between gap-4 transition-colors ${
                  selected
                    ? 'bg-blue-50/75'
                    : isSuperseded
                      ? 'bg-slate-50/40 hover:bg-slate-50'
                      : 'bg-white hover:bg-slate-50/70'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectNode(node.id)}
                  aria-pressed={selected}
                  aria-label={`Inspect ${node.kind === 'locked_conflict' ? 'locked conflict' : node.title}`}
                  className="flex-1 min-w-0 text-left h-full flex flex-col justify-center overflow-hidden focus-visible:outline-2 focus-visible:outline-blue-600 rounded"
                >
                  {/* Top metadata line — single-line clean unboxed typography */}
                  <div className="flex items-center gap-x-1.5 text-[11px] font-mono overflow-hidden whitespace-nowrap">
                    <span className="text-slate-500 tabular-nums shrink-0">{formatShortDate(node.date)}</span>
                    <span className="text-slate-300 shrink-0" aria-hidden="true">·</span>

                    {node.kind === 'memory' && (
                      <>
                        <span
                          className={`font-semibold capitalize shrink-0 ${
                            isSuperseded
                              ? 'text-slate-400'
                              : node.unitType === 'problem'
                                ? 'text-rose-700'
                                : node.unitType === 'solution'
                                  ? 'text-emerald-700'
                                  : node.unitType === 'deadline'
                                    ? 'text-amber-700'
                                    : 'text-blue-700'
                          }`}
                        >
                          {node.unitType?.replace('_', ' ') || 'decision'}
                        </span>
                        <span className="text-slate-300 shrink-0" aria-hidden="true">·</span>
                        <span className={`shrink-0 font-medium ${isSuperseded ? 'text-slate-400' : 'text-emerald-700'}`}>
                          {isSuperseded ? 'Superseded' : 'Active'}
                        </span>
                      </>
                    )}

                    {isConflict && (
                      <span
                        className={`inline-flex items-center gap-1 font-semibold shrink-0 ${
                          node.status === 'resolved_conflict' ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {node.status === 'resolved_conflict' ? (
                          <>
                            <CheckCircle2 className="w-3 h-3 shrink-0" /> Resolved · Merged
                            {node.resolvedBy ? ` by ${node.resolvedBy}` : ''}
                          </>
                        ) : (
                          <>
                            <AlertTriangle className="w-3 h-3 shrink-0" /> Open Conflict
                          </>
                        )}
                      </span>
                    )}

                    {isLocked && (
                      <span className="inline-flex items-center gap-1 font-semibold text-amber-700 shrink-0">
                        <Lock className="w-3 h-3 shrink-0" /> Locked Conflict
                      </span>
                    )}

                    {isEcho && (
                      <span className="inline-flex items-center gap-1 font-semibold text-violet-700 shrink-0">
                        <Radar className="w-3 h-3 shrink-0" /> Echo · {node.echoMatchedProjectName} ({node.echoMatchedPeriod})
                      </span>
                    )}

                    {!isLocked && (
                      <>
                        <span className="text-slate-300 shrink-0" aria-hidden="true">·</span>
                        <span className="text-slate-500 truncate min-w-0">{node.topic}</span>
                      </>
                    )}

                    {hasTopicLink && (
                      <>
                        <span className="text-slate-300 shrink-0" aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 text-violet-700 shrink-0">
                          <Link2 className="w-3 h-3 shrink-0" /> Linked
                        </span>
                      </>
                    )}
                  </div>

                  {/* Primary Title */}
                  <p
                    className={`mt-1 text-sm font-semibold leading-snug truncate ${
                      isSuperseded
                        ? 'text-slate-400 line-through'
                        : isLocked
                          ? 'text-amber-900'
                          : 'text-slate-900'
                    }`}
                  >
                    {node.title}
                  </p>

                  {/* Summary / Why this matters */}
                  <p className={`mt-1 text-xs line-clamp-2 leading-snug ${isSuperseded ? 'text-slate-400' : 'text-slate-600'}`}>
                    {isEcho ? node.echoWhyThisMatters : node.summary}
                  </p>

                  {/* Footer cue for superseded / Echo source / owner */}
                  <div className="mt-1.5 flex items-center gap-x-3 text-[11px] text-slate-500 overflow-hidden whitespace-nowrap">
                    {node.owner && !isLocked && <span className="shrink-0">Owner: {node.owner}</span>}
                    {isSuperseded && supersededTarget && (
                      <span className="inline-flex items-center gap-1 text-slate-500 font-medium truncate min-w-0">
                        <GitBranch className="w-3 h-3 shrink-0" />
                        <span className="truncate">Replaced by: {supersededTarget.title}</span>
                      </span>
                    )}
                    {isEcho && node.echoMatchedDocTitle && (
                      <span className="font-mono text-violet-700 truncate min-w-0">
                        Source: {node.echoMatchedDocTitle}
                      </span>
                    )}
                  </div>
                </button>

                {/* Inline Echo Thumbs Feedback Controls */}
                {isEcho && node.echoId && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={votingEchoId === node.echoId}
                      onClick={() => onEchoFeedback(node.echoId!, 'up')}
                      aria-label={`Thumbs up echo: ${node.title}`}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-mono tabular-nums rounded-lg border transition-colors ${
                        node.echoUserVote === 'up'
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                      <span>{node.echoThumbsUp ?? 0}</span>
                    </button>
                    <button
                      type="button"
                      disabled={votingEchoId === node.echoId}
                      onClick={() => onEchoFeedback(node.echoId!, 'down')}
                      aria-label={`Thumbs down echo: ${node.title}`}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-mono tabular-nums rounded-lg border transition-colors ${
                        node.echoUserVote === 'down'
                          ? 'bg-red-50 border-red-300 text-red-800'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <ThumbsDown className="w-3.5 h-3.5" />
                      <span>{node.echoThumbsDown ?? 0}</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
