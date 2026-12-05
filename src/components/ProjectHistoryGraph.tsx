import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  GitBranch,
  Link2,
  Lock,
  Radar,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import type { ProjectHistoryEdge, ProjectHistoryNode } from '../shared/types';
import { formatShortNodeLabel } from '../shared/history_filters';
import { formatShortDate } from '../lib/api';

interface ProjectHistoryGraphProps {
  nodes: ProjectHistoryNode[];
  edges: ProjectHistoryEdge[];
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
  onEchoFeedback: (echoId: string, vote: 'up' | 'down') => void;
  votingEchoId: string | null;
}

const ROW_HEIGHT = 86;
const TOP_PAD = 28;
const BOTTOM_PAD = 28;
const SVG_WIDTH = 440;
const POPUP_WIDTH = 320;
const LANE_X: Record<0 | 1 | 2, number> = {
  0: 165,
  1: 220,
  2: 275,
};

function nodeCenterY(index: number): number {
  return TOP_PAD + index * ROW_HEIGHT + ROW_HEIGHT / 2;
}

export function ProjectHistoryGraph({
  nodes,
  edges,
  selectedNodeId,
  onSelectNode,
  onEchoFeedback,
  votingEchoId,
}: ProjectHistoryGraphProps) {
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setHoveredNodeId(null);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  function cancelCloseHover() {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }

  function openHover(nodeId: string) {
    cancelCloseHover();
    setHoveredNodeId(nodeId);
  }

  function scheduleCloseHover() {
    cancelCloseHover();
    closeTimerRef.current = window.setTimeout(() => {
      setHoveredNodeId(null);
      closeTimerRef.current = null;
    }, 140);
  }

  if (nodes.length === 0) {
    return (
      <div className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-10 text-center space-y-2">
        <p className="text-sm font-medium text-[#162019]">No history nodes match the current filters.</p>
        <p className="text-xs text-stone-500">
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

  const totalHeight = TOP_PAD + nodes.length * ROW_HEIGHT + BOTTOM_PAD;

  // Determine first and last Lane 0 node indices for Initial -> HEAD markers
  const trunkIndices = nodes
    .map((n, idx) => (n.lane === 0 ? idx : -1))
    .filter((idx) => idx >= 0);
  const firstTrunkIdx = trunkIndices.length > 0 ? trunkIndices[0] : -1;
  const lastTrunkIdx = trunkIndices.length > 0 ? trunkIndices[trunkIndices.length - 1] : -1;

  const hoveredNode = hoveredNodeId ? nodeById.get(hoveredNodeId) ?? null : null;
  const hoveredIdx = hoveredNode ? indexById.get(hoveredNode.id) ?? -1 : -1;

  // Compute floating pop-up card coordinates relative to the centered SVG stage
  let popupStyle: React.CSSProperties | undefined;
  if (hoveredNode && hoveredIdx >= 0) {
    const cx = LANE_X[hoveredNode.lane];
    const cy = nodeCenterY(hoveredIdx);

    if (hoveredNode.lane === 0) {
      // Main lane: short label is on the left, so pop-up opens cleanly to the right
      const nearBottom = cy > totalHeight - 190;
      popupStyle = nearBottom
        ? {
            left: cx + 22,
            bottom: 12,
            width: POPUP_WIDTH,
          }
        : {
            left: cx + 22,
            top: Math.max(8, cy - 60),
            width: POPUP_WIDTH,
          };
    } else if (hoveredNode.lane === 2) {
      // Echo lane: short label is on the right, so pop-up opens cleanly to the left
      const nearBottom = cy > totalHeight - 190;
      popupStyle = nearBottom
        ? {
            left: cx - 22 - POPUP_WIDTH,
            bottom: 12,
            width: POPUP_WIDTH,
          }
        : {
            left: cx - 22 - POPUP_WIDTH,
            top: Math.max(8, cy - 60),
            width: POPUP_WIDTH,
          };
    } else {
      // Center conflict lane: open centered below (or above if near the bottom) so it never clips horizontally or vertically
      const openAbove = cy > totalHeight - 230 && nodes.length > 1;
      popupStyle = openAbove
        ? {
            left: cx - POPUP_WIDTH / 2,
            bottom: totalHeight - (cy - 22),
            width: POPUP_WIDTH,
          }
        : {
            left: cx - POPUP_WIDTH / 2,
            top: cy + 22,
            width: POPUP_WIDTH,
          };
    }
  }

  return (
    <div
      data-testid="project-history-graph"
      className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl overflow-visible"
    >
      {/* Lane Legend Header */}
      <div className="px-5 py-3 border-b border-[#E5D3B3] bg-[#FCF3E3]/70 rounded-t-xl flex flex-wrap items-center justify-between gap-3 text-xs text-stone-600">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          <span className="font-semibold text-[#162019]">Initial (Oldest) → HEAD (Newest)</span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-0.5 bg-[#0C3320]" aria-hidden="true" />
            <span>Main Lane</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-0.5 bg-[#B91C1C]" aria-hidden="true" />
            <span>Open Conflict</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-0.5 bg-[#15803D]" aria-hidden="true" />
            <span>Resolved & Merged</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 border-t-2 border-dashed border-[#B45309]" aria-hidden="true" />
            <span>Echo Branch</span>
          </span>
        </div>
        <span className="font-mono text-[11px] text-stone-500 tabular-nums">
          {nodes.length} node{nodes.length === 1 ? '' : 's'} · {edges.length} edge{edges.length === 1 ? '' : 's'} · Hover node for details
        </span>
      </div>

      {/* Centered SVG Git-Graph Stage + Hover Pop-up Card */}
      <div className="relative flex justify-center py-4 px-4 overflow-visible rounded-b-xl bg-[#FCF5E7]/55">
        <div
          className="relative mx-auto overflow-visible"
          style={{ width: SVG_WIDTH, height: totalHeight }}
        >
          {/* Centered Git-Graph SVG */}
          <svg
            width={SVG_WIDTH}
            height={totalHeight}
            viewBox={`0 0 ${SVG_WIDTH} ${totalHeight}`}
            aria-hidden="true"
            className="block mx-auto select-none overflow-visible"
          >
            {/* Faint vertical lane guides */}
            <line x1={LANE_X[0]} y1={16} x2={LANE_X[0]} y2={totalHeight - 16} stroke="#DFCCA9" strokeWidth={1} />
            <line x1={LANE_X[1]} y1={16} x2={LANE_X[1]} y2={totalHeight - 16} stroke="#ECE0C9" strokeWidth={1} />
            <line x1={LANE_X[2]} y1={16} x2={LANE_X[2]} y2={totalHeight - 16} stroke="#ECE0C9" strokeWidth={1} />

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
                    stroke="#0C3320"
                    strokeOpacity={0.35}
                    strokeWidth={2.5}
                  />
                );
              }

              if (edge.type === 'supersedes') {
                // Subtle arc on the left side of Lane 0 linking superseded decision -> replacement
                const ctrlX = x1 - 18;
                const midY = (y1 + y2) / 2;
                return (
                  <path
                    key={edge.id}
                    d={`M ${x1} ${y1} Q ${ctrlX} ${midY} ${x2} ${y2}`}
                    fill="none"
                    stroke="#78716C"
                    strokeWidth={1.75}
                    strokeDasharray="4 3"
                  />
                );
              }

              if (edge.type === 'conflict_fork') {
                const stroke =
                  edge.status === 'resolved'
                    ? '#15803D'
                    : edge.status === 'locked'
                      ? '#D97706'
                      : '#B91C1C';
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
                    stroke="#15803D"
                    strokeWidth={2.25}
                  />
                );
              }

              if (edge.type === 'echo_branch') {
                const midY = y1 + (y2 - y1) * 0.45;
                return (
                  <path
                    key={edge.id}
                    d={`M ${x1} ${y1} C ${x1 + 38} ${midY}, ${x2} ${midY}, ${x2} ${y2}`}
                    fill="none"
                    stroke="#B45309"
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
                    stroke="#0F766E"
                    strokeWidth={1.5}
                    strokeDasharray="2 3"
                  />
                );
              }

              return null;
            })}

            {/* Node Circles + Small 2-3 Word Labels */}
            {nodes.map((node, idx) => {
              const cx = LANE_X[node.lane];
              const cy = nodeCenterY(idx);
              const selected = node.id === selectedNodeId;
              const hovered = node.id === hoveredNodeId;
              const shortLabel = formatShortNodeLabel(node.title, node.locked);

              let fill = '#0C3320';
              let stroke = '#082416';
              let r = 7;

              if (node.kind === 'memory') {
                if (node.status === 'superseded') {
                  fill = '#FFFDF8';
                  stroke = '#A8A29E';
                } else if (node.unitType === 'deadline') {
                  fill = '#D97706';
                  stroke = '#B45309';
                } else if (node.unitType === 'solution') {
                  fill = '#15803D';
                  stroke = '#166534';
                } else if (node.unitType === 'problem') {
                  fill = '#B91C1C';
                  stroke = '#991B1B';
                }
              } else if (node.kind === 'conflict') {
                if (node.status === 'resolved_conflict') {
                  fill = '#15803D';
                  stroke = '#166534';
                } else {
                  fill = '#B91C1C';
                  stroke = '#991B1B';
                }
                r = 7.5;
              } else if (node.kind === 'locked_conflict') {
                fill = '#FEF3C7';
                stroke = '#B45309';
                r = 7.5;
              } else if (node.kind === 'echo') {
                fill = '#B45309';
                stroke = '#92400E';
                r = 7;
              }

              const activeRadius = hovered ? r + 1.5 : r;
              const labelOnLeft = node.lane === 0;
              const labelX = labelOnLeft ? cx - 18 : cx + 18;
              const labelAnchor = labelOnLeft ? 'end' : 'start';
              const labelFill = hovered || selected ? '#162019' : '#78716C';
              const needsHalo = node.lane === 1;

              return (
                <g key={node.id}>
                  {(selected || hovered) && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={activeRadius + 5}
                      fill="none"
                      stroke={hovered ? stroke : '#0C3320'}
                      strokeWidth={2}
                      opacity={hovered ? 0.35 : 0.45}
                    />
                  )}
                  <circle
                    cx={cx}
                    cy={cy}
                    r={activeRadius}
                    fill={fill}
                    stroke={stroke}
                    strokeWidth={2.25}
                  />
                  {/* Small 2-3 word decision summary near the circle node */}
                  <text
                    x={labelX}
                    y={cy}
                    textAnchor={labelAnchor}
                    dominantBaseline="central"
                    fill={labelFill}
                    opacity={node.status === 'superseded' && !hovered && !selected ? 0.72 : 1}
                    fontSize="11.5"
                    fontWeight={hovered || selected ? '600' : '500'}
                    textDecoration={node.status === 'superseded' ? 'line-through' : undefined}
                    paintOrder={needsHalo ? 'stroke' : undefined}
                    stroke={needsHalo ? '#FCF5E7' : undefined}
                    strokeWidth={needsHalo ? 3 : undefined}
                    strokeLinejoin={needsHalo ? 'round' : undefined}
                  >
                    {shortLabel}
                  </text>
                  {idx === firstTrunkIdx && (
                    <text
                      x={cx}
                      y={cy - 18}
                      textAnchor="middle"
                      fill="#78716C"
                      fontSize="9"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      INIT
                    </text>
                  )}
                  {idx === lastTrunkIdx && (
                    <text
                      x={cx}
                      y={cy + 22}
                      textAnchor="middle"
                      fill="#0C3320"
                      fontSize="9"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      HEAD
                    </text>
                  )}
                </g>
              );
            })}
          </svg>

          {/* Accessible Hit-Target Buttons Aligned Over Each Node Circle & Short Label */}
          {nodes.map((node, idx) => {
            const cx = LANE_X[node.lane];
            const cy = nodeCenterY(idx);
            const selected = node.id === selectedNodeId;
            const labelOnLeft = node.lane === 0;
            const hitLeft = labelOnLeft ? Math.max(0, cx - 160) : cx - 18;
            const hitWidth = labelOnLeft ? cx + 18 - hitLeft : Math.min(176, SVG_WIDTH - hitLeft);

            return (
              <button
                key={node.id}
                type="button"
                data-testid={`history-node-trigger-${node.id}`}
                aria-pressed={selected}
                aria-label={`Inspect ${node.kind === 'locked_conflict' ? 'locked conflict' : node.title}`}
                onMouseEnter={() => openHover(node.id)}
                onMouseLeave={scheduleCloseHover}
                onFocus={() => openHover(node.id)}
                onBlur={scheduleCloseHover}
                onClick={() => onSelectNode(node.id)}
                style={{
                  left: hitLeft,
                  top: cy - 22,
                  width: hitWidth,
                  height: 44,
                }}
                className="absolute z-10 rounded-full bg-transparent cursor-pointer focus-visible:outline-2 focus-visible:outline-[#0C3320] focus-visible:outline-offset-1"
              />
            );
          })}

          {/* Hover Pop-Up Card Showing Full Node Details */}
          {hoveredNode && popupStyle && (() => {
            const node = hoveredNode;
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
                data-testid="history-node-popup"
                role="region"
                aria-label={`Details for ${isLocked ? 'locked conflict' : node.title}`}
                style={popupStyle}
                onMouseEnter={cancelCloseHover}
                onMouseLeave={scheduleCloseHover}
                className={`absolute z-30 rounded-xl border p-4 shadow-xl shadow-[#162019]/12 transition-opacity ${
                  selected
                    ? 'bg-[#EAF4EE]/98 border-[#9FC4AD]'
                    : isSuperseded
                      ? 'bg-[#FCF5E7]/98 border-[#E5D3B3]'
                      : 'bg-[#FFFDF8] border-[#DCC6A1]'
                }`}
              >
                {/* Top metadata line */}
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-mono">
                  <span className="text-stone-500 tabular-nums shrink-0">{formatShortDate(node.date)}</span>
                  <span className="text-stone-300 shrink-0" aria-hidden="true">·</span>

                  {node.kind === 'memory' && (
                    <>
                      <span
                        className={`font-semibold capitalize shrink-0 ${
                          isSuperseded
                            ? 'text-stone-600'
                            : node.unitType === 'problem'
                              ? 'text-[#B91C1C]'
                              : node.unitType === 'solution'
                                ? 'text-[#15803D]'
                                : node.unitType === 'deadline'
                                  ? 'text-amber-700'
                                  : 'text-[#0C3320]'
                        }`}
                      >
                        {node.unitType?.replace('_', ' ') || 'decision'}
                      </span>
                      <span className="text-stone-400 shrink-0" aria-hidden="true">·</span>
                      <span className={`shrink-0 font-medium ${isSuperseded ? 'text-stone-600' : 'text-[#15803D]'}`}>
                        {isSuperseded ? 'Superseded' : 'Active'}
                      </span>
                    </>
                  )}

                  {isConflict && (
                    <span
                      className={`inline-flex items-center gap-1 font-semibold shrink-0 ${
                        node.status === 'resolved_conflict' ? 'text-[#15803D]' : 'text-[#B91C1C]'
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
                    <span className="inline-flex items-center gap-1 font-semibold text-amber-800 shrink-0">
                      <Lock className="w-3 h-3 shrink-0" /> Locked Conflict
                    </span>
                  )}

                  {isEcho && (
                    <span className="inline-flex items-center gap-1 font-semibold text-amber-800 min-w-0 max-w-full">
                      <Radar className="w-3 h-3 shrink-0" />
                      <span className="truncate">
                        Echo · {node.echoMatchedProjectName} ({node.echoMatchedPeriod})
                      </span>
                    </span>
                  )}

                  {!isLocked && (
                    <>
                      <span className="text-stone-400 shrink-0" aria-hidden="true">·</span>
                      <span className="text-stone-600 truncate max-w-[140px]">{node.topic}</span>
                    </>
                  )}

                  {hasTopicLink && (
                    <>
                      <span className="text-stone-400 shrink-0" aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 text-[#0F766E] shrink-0">
                        <Link2 className="w-3 h-3 shrink-0" /> Linked
                      </span>
                    </>
                  )}
                </div>

                {/* Primary Title */}
                <p
                  className={`mt-1.5 text-sm font-semibold leading-snug ${
                    isSuperseded
                      ? 'text-stone-600 line-through'
                      : isLocked
                        ? 'text-amber-900'
                        : 'text-[#162019]'
                  }`}
                >
                  {node.title}
                </p>

                {/* Summary / Why this matters */}
                <p className={`mt-1.5 text-xs leading-relaxed line-clamp-3 ${isSuperseded ? 'text-stone-600' : 'text-stone-600'}`}>
                  {isEcho ? node.echoWhyThisMatters : node.summary}
                </p>

                {/* Metadata Footer */}
                <div className="mt-2.5 flex flex-col gap-1 text-[11px] text-stone-500">
                  {node.owner && !isLocked && <span>Owner: {node.owner}</span>}
                  {isSuperseded && supersededTarget && (
                    <span className="inline-flex items-center gap-1 text-stone-500 font-medium">
                      <GitBranch className="w-3 h-3 shrink-0" />
                      <span className="truncate">Replaced by: {supersededTarget.title}</span>
                    </span>
                  )}
                  {isEcho && node.echoMatchedDocTitle && (
                    <span className="font-mono text-amber-800 truncate">
                      Source: {node.echoMatchedDocTitle}
                    </span>
                  )}
                </div>

                {/* Pop-up Footer Actions: Open Drawer + Inline Echo Thumbs */}
                <div className="mt-3 pt-2.5 border-t border-[#EFE1C9] flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectNode(node.id)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#0C3320] hover:text-[#082416] hover:underline"
                  >
                    <span>Open full details</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>

                  {isEcho && node.echoId && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={votingEchoId === node.echoId}
                        onClick={(e) => {
                          e.stopPropagation();
                          onEchoFeedback(node.echoId!, 'up');
                        }}
                        aria-label={`Thumbs up echo: ${node.title}`}
                        className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-mono tabular-nums rounded-md border transition-colors ${
                          node.echoUserVote === 'up'
                            ? 'bg-[#EAF4EE] border-[#9FC4AD] text-[#0C3320]'
                            : 'bg-[#FCF5E7] border-[#E5D3B3] text-stone-600 hover:bg-[#F5E7CE]'
                        }`}
                      >
                        <ThumbsUp className="w-3 h-3" />
                        <span>{node.echoThumbsUp ?? 0}</span>
                      </button>
                      <button
                        type="button"
                        disabled={votingEchoId === node.echoId}
                        onClick={(e) => {
                          e.stopPropagation();
                          onEchoFeedback(node.echoId!, 'down');
                        }}
                        aria-label={`Thumbs down echo: ${node.title}`}
                        className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-mono tabular-nums rounded-md border transition-colors ${
                          node.echoUserVote === 'down'
                            ? 'bg-red-50 border-red-300 text-red-900'
                            : 'bg-[#FCF5E7] border-[#E5D3B3] text-stone-600 hover:bg-[#F5E7CE]'
                        }`}
                      >
                        <ThumbsDown className="w-3 h-3" />
                        <span>{node.echoThumbsDown ?? 0}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      </div>
    </div>
  );
}
