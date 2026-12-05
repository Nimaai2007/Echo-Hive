import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Calendar,
  FileCode2,
  FileText,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  Lock,
  Mail,
  Maximize2,
  Mic,
  Minimize2,
  RotateCcw,
  Search,
  Shield,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from 'lucide-react';
import type { FlowArcEdge, FlowArcNode } from '../shared/document_graph';
import { formatShortGraphDate } from '../shared/document_graph';

export interface FlowArcNestingProps {
  nodes: FlowArcNode[];
  edges: FlowArcEdge[];
  width: number;
  height: number;
  branchCount: number;
  connectionStyle?: 'curved' | 'straight';
  verticalEdges?: boolean;
  draggableNodes?: boolean;
  highlightedNodeIds?: Set<string> | null;
  selectedNodeId?: string | null;
  focusedNodeId?: string | null;
  focusTick?: number;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onSelectNode: (nodeId: string) => void;
  onFocusNextNode: () => void;
  onOpenFullDetails: (nodeId: string) => void;
  isFullScreen: boolean;
  onToggleFullScreen: () => void;
  zoom: number;
  onZoomChange: (nextZoom: number) => void;
  onResetView: () => void;
  projectTitle: string;
}

const HOVER_POPUP_WIDTH = 320;
const MIN_ZOOM = 0.55;
const MAX_ZOOM = 1.85;
const ZOOM_STEP = 0.15;

const ACL_BADGE_STYLES: Record<FlowArcNode['aclLevel'], string> = {
  public: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  member: 'bg-amber-50 text-amber-800 border-amber-200',
  restricted: 'bg-red-50 text-red-800 border-red-200',
};

function wrapTitleLines(title: string, maxChars = 26, maxLines = 2): string[] {
  const words = title.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return ['Untitled'];

  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;

    if (candidate.length <= maxChars) {
      current = candidate;
    } else if (!current) {
      // Single long token
      if (lines.length === maxLines - 1) {
        lines.push(`${word.slice(0, maxChars - 1)}…`);
        return lines;
      }
      lines.push(word.slice(0, maxChars));
      current = word.slice(maxChars);
    } else {
      lines.push(current);
      if (lines.length >= maxLines) {
        const last = lines[maxLines - 1];
        lines[maxLines - 1] =
          last.length >= maxChars ? `${last.slice(0, maxChars - 1)}…` : `${last}…`;
        return lines;
      }
      current = word;
    }
  }

  if (current) {
    if (lines.length >= maxLines) {
      const last = lines[maxLines - 1];
      lines[maxLines - 1] =
        last.length >= maxChars ? `${last.slice(0, maxChars - 1)}…` : `${last}…`;
    } else {
      lines.push(current.length > maxChars ? `${current.slice(0, maxChars - 1)}…` : current);
    }
  }

  return lines.slice(0, maxLines);
}

function getNodeIcon(node: FlowArcNode): LucideIcon {
  if (node.isRoot) return GitBranch;
  if (node.aclLevel === 'restricted') return Lock;
  switch (node.source) {
    case 'github':
      return /commit|pr #/i.test(node.title) ? GitCommitHorizontal : FileCode2;
    case 'google_calendar':
      return Calendar;
    case 'email_mbox':
      return Mail;
    case 'local_folder':
      return FolderOpen;
    case 'manual_upload':
      return Upload;
    case 'audio_transcript':
      return Mic;
    default:
      return FileText;
  }
}

export function FlowArcNesting({
  nodes,
  edges,
  width,
  height,
  branchCount,
  connectionStyle = 'curved',
  verticalEdges = true,
  draggableNodes = false,
  highlightedNodeIds = null,
  selectedNodeId = null,
  focusedNodeId = null,
  focusTick = 0,
  searchQuery,
  onSearchChange,
  onSelectNode,
  onFocusNextNode,
  onOpenFullDetails,
  isFullScreen,
  onToggleFullScreen,
  zoom,
  onZoomChange,
  onResetView,
  projectTitle,
}: FlowArcNestingProps) {
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const panStateRef = useRef<{
    startX: number;
    startY: number;
    startScrollLeft: number;
    startScrollTop: number;
    didMove: boolean;
  } | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  const nodeById = new Map(nodes.map((n) => [n.id, n]));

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
    }, 150);
  }

  useEffect(() => {
    return () => cancelCloseHover();
  }, []);

  // Escape key closes hover or exits full screen
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setHoveredNodeId(null);
        if (isFullScreen) {
          onToggleFullScreen();
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFullScreen, onToggleFullScreen]);

  // Smoothly scroll focused node into view when stepping through with "Focus next node →"
  useEffect(() => {
    if (!focusedNodeId || !scrollContainerRef.current) return;
    const node = nodeById.get(focusedNodeId);
    if (!node) return;
    const container = scrollContainerRef.current;
    const targetLeft = Math.max(0, node.x * zoom - container.clientWidth / 2);
    const targetTop = Math.max(0, node.y * zoom - container.clientHeight / 2);
    container.scrollTo({
      left: targetLeft,
      top: targetTop,
      behavior: 'smooth',
    });
  }, [focusedNodeId, focusTick, zoom]);

  function handleCanvasMouseDown(e: React.MouseEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('[data-flow-node="true"]') || target.closest('[data-hover-card="true"]')) {
      return;
    }
    const container = scrollContainerRef.current;
    if (!container) return;
    const canScroll =
      zoom > 1 ||
      container.scrollWidth > container.clientWidth ||
      container.scrollHeight > container.clientHeight;
    if (!canScroll) return;

    panStateRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startScrollLeft: container.scrollLeft,
      startScrollTop: container.scrollTop,
      didMove: false,
    };
    setIsPanning(true);
  }

  function handleCanvasMouseMove(e: React.MouseEvent<HTMLDivElement>) {
    const pan = panStateRef.current;
    const container = scrollContainerRef.current;
    if (!pan || !container) return;
    const dx = e.clientX - pan.startX;
    const dy = e.clientY - pan.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      pan.didMove = true;
    }
    container.scrollLeft = pan.startScrollLeft - dx;
    container.scrollTop = pan.startScrollTop - dy;
  }

  function handleCanvasMouseUp() {
    panStateRef.current = null;
    setIsPanning(false);
  }

  const scaledWidth = Math.round(width * zoom);
  const scaledHeight = Math.round(height * zoom);
  const hoveredNode = hoveredNodeId ? nodeById.get(hoveredNodeId) ?? null : null;

  // Compute floating hover summary card coordinates inside scaled stage
  let popupStyle: React.CSSProperties | undefined;
  if (hoveredNode) {
    const nx = hoveredNode.x * zoom;
    const ny = hoveredNode.y * zoom;
    const nw = hoveredNode.width * zoom;
    const nh = hoveredNode.height * zoom;
    const gap = 14;

    const canPlaceRight = nx + nw / 2 + gap + HOVER_POPUP_WIDTH <= scaledWidth - 12;
    const canPlaceLeft = nx - nw / 2 - gap - HOVER_POPUP_WIDTH >= 12;
    const preferLeft = nx > scaledWidth * 0.56;

    let left: number;
    if (preferLeft && canPlaceLeft) {
      left = nx - nw / 2 - gap - HOVER_POPUP_WIDTH;
    } else if (canPlaceRight) {
      left = nx + nw / 2 + gap;
    } else if (canPlaceLeft) {
      left = nx - nw / 2 - gap - HOVER_POPUP_WIDTH;
    } else {
      left = Math.max(12, Math.min(scaledWidth - HOVER_POPUP_WIDTH - 12, nx - HOVER_POPUP_WIDTH / 2));
    }

    const nearBottom = ny > scaledHeight - 230;
    const top = nearBottom
      ? Math.max(12, ny - nh / 2 - 190)
      : Math.max(12, Math.min(scaledHeight - 220, ny - 52));

    popupStyle = {
      left,
      top,
      width: HOVER_POPUP_WIDTH,
    };
  }

  const isSearchActive = highlightedNodeIds !== null;
  const matchCount = highlightedNodeIds ? highlightedNodeIds.size : nodes.length - 1;

  return (
    <div
      data-testid="project-history-graph"
      className={
        isFullScreen
          ? 'fixed inset-0 z-40 bg-[#FFFDF8] flex flex-col'
          : 'bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl overflow-hidden flex flex-col'
      }
    >
      {/* Graph Header: Project Title, Document Search, Zoom Toolbar, Full Screen Toggle */}
      <div className="px-4 sm:px-5 py-3 border-b border-[#E5D3B3] bg-[#FCF3E3]/75 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-display font-semibold text-[#162019] truncate">
                {projectTitle} · Document Lineage
              </span>
              <span className="font-mono text-[11px] text-stone-500 tabular-nums whitespace-nowrap">
                {nodes.length - 1} docs · {branchCount} branch{branchCount === 1 ? '' : 'es'}
              </span>
            </div>
          </div>

          {/* Document Search Input (dims non-matches via highlightedNodeIds) */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="flowarc-doc-search" className="sr-only">
              Search documents in graph
            </label>
            <input
              id="flowarc-doc-search"
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search documents, ADRs, topics..."
              className="pl-8 pr-7 py-1.5 text-xs bg-[#FFFDF8] border border-[#DCC6A1] rounded-lg text-[#162019] placeholder:text-stone-400 w-56 sm:w-64 focus:outline-none focus:ring-2 focus:ring-[#0C3320]/20 focus:border-[#0C3320]"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear document search"
                onClick={() => onSearchChange('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400 hover:text-[#162019]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {isSearchActive && (
            <span className="text-[11px] font-mono text-[#0C3320] tabular-nums whitespace-nowrap">
              {matchCount} match{matchCount === 1 ? '' : 'es'}
            </span>
          )}
        </div>

        {/* Zoom Toolbar + Focus Next Node + Full Screen */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            role="group"
            aria-label="Graph zoom and focus controls"
            className="inline-flex items-center border border-[#DCC6A1] rounded-lg bg-[#FFFDF8] overflow-hidden text-xs"
          >
            <button
              type="button"
              aria-label="Zoom out"
              disabled={zoom <= MIN_ZOOM}
              onClick={() =>
                onZoomChange(Math.max(MIN_ZOOM, Number((zoom - ZOOM_STEP).toFixed(2))))
              }
              className="px-2.5 py-1.5 text-[#0C3320] hover:bg-[#FCF5E7] disabled:opacity-40 transition-colors inline-flex items-center gap-1"
            >
              <ZoomOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline font-mono">-</span>
            </button>

            <button
              type="button"
              aria-label="Reset zoom and view"
              onClick={() => {
                onResetView();
                if (scrollContainerRef.current) {
                  scrollContainerRef.current.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
                }
              }}
              className="px-2.5 py-1.5 text-[#162019] hover:bg-[#FCF5E7] border-l border-[#DCC6A1] transition-colors font-mono text-[11px] tabular-nums inline-flex items-center gap-1"
            >
              <span>{Math.round(zoom * 100)}%</span>
              <RotateCcw className="w-3 h-3 text-stone-500" />
            </button>

            <button
              type="button"
              aria-label="Zoom in"
              disabled={zoom >= MAX_ZOOM}
              onClick={() =>
                onZoomChange(Math.min(MAX_ZOOM, Number((zoom + ZOOM_STEP).toFixed(2))))
              }
              className="px-2.5 py-1.5 text-[#0C3320] hover:bg-[#FCF5E7] disabled:opacity-40 border-l border-[#DCC6A1] transition-colors inline-flex items-center gap-1"
            >
              <ZoomIn className="w-3.5 h-3.5" />
              <span className="hidden sm:inline font-mono">+</span>
            </button>

            <button
              type="button"
              onClick={onFocusNextNode}
              disabled={nodes.length <= 1}
              className="px-3 py-1.5 text-[#0C3320] hover:bg-[#FCF5E7] disabled:opacity-40 border-l border-[#DCC6A1] transition-colors font-medium inline-flex items-center gap-1 whitespace-nowrap"
            >
              <span>Focus next node</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleFullScreen}
            aria-pressed={isFullScreen}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0C3320] bg-[#FFFDF8] border border-[#DCC6A1] hover:bg-[#F5E7CE] rounded-lg transition-colors whitespace-nowrap"
          >
            {isFullScreen ? (
              <>
                <Minimize2 className="w-3.5 h-3.5" />
                <span>Exit Full Screen</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Full Screen</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Scrollable & Zoomable Graph Stage */}
      <div
        ref={scrollContainerRef}
        onMouseDown={handleCanvasMouseDown}
        onMouseMove={handleCanvasMouseMove}
        onMouseUp={handleCanvasMouseUp}
        onMouseLeave={handleCanvasMouseUp}
        style={{
          height: isFullScreen ? 'calc(100vh - 108px)' : undefined,
          maxHeight: isFullScreen ? 'calc(100vh - 108px)' : '78vh',
          overflowY: 'auto',
          overflowX: 'auto',
        }}
        className={`relative w-full bg-[#FCF5E7]/65 p-4 sm:p-6 ${
          isPanning ? 'cursor-grabbing' : zoom > 1 ? 'cursor-grab' : ''
        }`}
      >
        {/* Centered Scaled Stage */}
        <div
          className="relative mx-auto"
          style={{
            width: scaledWidth,
            height: scaledHeight,
          }}
        >
          <svg
            width={scaledWidth}
            height={scaledHeight}
            viewBox={`0 0 ${width} ${height}`}
            aria-label={`${projectTitle} chronological document lineage graph`}
            className="block select-none overflow-visible"
          >
            <defs>
              <pattern id="flowarc-dot-grid" width="24" height="24" patternUnits="userSpaceOnUse">
                <circle cx="1.5" cy="1.5" r="1" fill="#E3D2B4" />
              </pattern>
            </defs>

            <rect width={width} height={height} rx={16} fill="url(#flowarc-dot-grid)" opacity={0.7} />

            {/* Parent -> Child Curved Vertical Bézier Edges + Day Delta Badges */}
            {edges.map((edge) => {
              const parent = nodeById.get(edge.fromId);
              const child = nodeById.get(edge.toId);
              if (!parent || !child) return null;

              const startX = parent.x;
              const startY = parent.y + parent.height / 2;
              const endX = child.x;
              const endY = child.y - child.height / 2;

              const dy = Math.max(20, endY - startY);
              const ctrl = Math.max(30, dy * 0.48);

              const pathD =
                connectionStyle === 'curved' && verticalEdges
                  ? `M ${startX} ${startY} C ${startX} ${startY + ctrl}, ${endX} ${endY - ctrl}, ${endX} ${endY}`
                  : `M ${startX} ${startY} L ${endX} ${endY}`;

              const isEdgeMatched =
                !isSearchActive || highlightedNodeIds!.has(child.id);
              const isEdgeHovered =
                hoveredNodeId === child.id ||
                selectedNodeId === child.id ||
                focusedNodeId === child.id;

              const midX = (startX + endX) / 2;
              const midY = (startY + endY) / 2;
              const pillWidth = edge.dayDeltaLabel.length * 6.5 + 14;

              return (
                <g
                  key={edge.id}
                  style={{
                    opacity: isEdgeMatched ? 1 : 0.16,
                    transition: 'opacity 180ms ease',
                  }}
                >
                  <path
                    d={pathD}
                    fill="none"
                    stroke={edge.color}
                    strokeWidth={isEdgeHovered ? 2.75 : 2.1}
                    strokeOpacity={isEdgeHovered ? 0.95 : 0.78}
                    strokeLinecap="round"
                  />
                  {/* Terminal arrow/dot entering child top */}
                  <polygon
                    points={`${endX},${endY} ${endX - 4.5},${endY - 7} ${endX + 4.5},${endY - 7}`}
                    fill={edge.color}
                    opacity={0.9}
                  />
                  {/* Day delta pill */}
                  <g transform={`translate(${midX}, ${midY})`}>
                    <rect
                      x={-pillWidth / 2}
                      y={-9.5}
                      width={pillWidth}
                      height={19}
                      rx={9.5}
                      fill="#FFFDF8"
                      stroke={edge.color}
                      strokeWidth={1.1}
                      strokeOpacity={0.55}
                    />
                    <text
                      x={0}
                      y={0.5}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize="10"
                      fontWeight={600}
                      fontFamily="JetBrains Mono, ui-monospace, monospace"
                      fill={child.palette.text}
                    >
                      {edge.dayDeltaLabel}
                    </text>
                  </g>
                </g>
              );
            })}

            {/* Oval / Pill-Shaped Document & Root Nodes (Non-draggable) */}
            {nodes.map((node) => {
              const Icon = getNodeIcon(node);
              const isSelected = node.id === selectedNodeId;
              const isFocused = node.id === focusedNodeId;
              const isHovered = node.id === hoveredNodeId;
              const isHighlighted =
                !isSearchActive ||
                highlightedNodeIds!.has(node.id) ||
                (node.isRoot && highlightedNodeIds!.size > 0);
              const nodeOpacity = isSearchActive
                ? highlightedNodeIds!.has(node.id)
                  ? 1
                  : node.isRoot
                    ? 0.55
                    : 0.22
                : 1;

              const left = node.x - node.width / 2;
              const top = node.y - node.height / 2;
              const titleLines = wrapTitleLines(node.title, node.isRoot ? 22 : 25, 2);
              const hasGlow = isSelected || isFocused || isHovered || (isSearchActive && isHighlighted && !node.isRoot);

              return (
                <g
                  key={node.id}
                  data-flow-node="true"
                  data-testid={`history-node-trigger-${node.id}`}
                  role="button"
                  tabIndex={0}
                  aria-label={
                    node.isRoot
                      ? `${node.title} — INIT · ROOT`
                      : `${node.title} (${node.dateSubtitle})`
                  }
                  aria-pressed={isSelected}
                  onMouseEnter={() => openHover(node.id)}
                  onMouseLeave={scheduleCloseHover}
                  onFocus={() => openHover(node.id)}
                  onBlur={scheduleCloseHover}
                  onClick={() => {
                    if (panStateRef.current?.didMove) return;
                    setHoveredNodeId(null);
                    onSelectNode(node.id);
                    onOpenFullDetails(node.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setHoveredNodeId(null);
                      onSelectNode(node.id);
                      onOpenFullDetails(node.id);
                    }
                  }}
                  style={{
                    opacity: nodeOpacity,
                    cursor: draggableNodes ? 'grab' : 'pointer',
                    transition: 'opacity 180ms ease',
                  }}
                  className="focus:outline-none"
                >
                  {/* Selection / Hover Glow Ring */}
                  {hasGlow && (
                    <rect
                      x={left - 5}
                      y={top - 5}
                      width={node.width + 10}
                      height={node.height + 10}
                      rx={node.rx + 5}
                      ry={node.rx + 5}
                      fill="none"
                      stroke={node.palette.border}
                      strokeWidth={isSelected || isFocused ? 2.8 : 2}
                      strokeOpacity={isSelected || isFocused ? 0.55 : 0.35}
                    />
                  )}

                  {/* Oval / Pill Card */}
                  <rect
                    x={left}
                    y={top}
                    width={node.width}
                    height={node.height}
                    rx={node.rx}
                    ry={node.rx}
                    fill={node.palette.fill}
                    stroke={node.palette.border}
                    strokeWidth={isSelected || isFocused || isHovered ? 2.25 : 1.65}
                  />

                  {/* Centered Icon */}
                  <Icon
                    x={node.x - 8}
                    y={node.y - node.height / 2 + 11}
                    width={16}
                    height={16}
                    color={node.palette.accent}
                  />

                  {/* Wrapped Title */}
                  {titleLines.length === 1 ? (
                    <text
                      x={node.x}
                      y={node.y + 1}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={node.isRoot ? '13' : '11.5'}
                      fontWeight={700}
                      fontFamily="DM Sans, ui-sans-serif, system-ui, sans-serif"
                      fill="#162019"
                      className="pointer-events-none"
                    >
                      {titleLines[0]}
                    </text>
                  ) : (
                    <>
                      <text
                        x={node.x}
                        y={node.y - 5}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize="11.5"
                        fontWeight={600}
                        fontFamily="DM Sans, ui-sans-serif, system-ui, sans-serif"
                        fill="#162019"
                        className="pointer-events-none"
                      >
                        {titleLines[0]}
                      </text>
                      <text
                        x={node.x}
                        y={node.y + 10}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize="11.5"
                        fontWeight={600}
                        fontFamily="DM Sans, ui-sans-serif, system-ui, sans-serif"
                        fill="#162019"
                        className="pointer-events-none"
                      >
                        {titleLines[1]}
                      </text>
                    </>
                  )}

                  {/* Date / INIT · ROOT Subtitle */}
                  <text
                    x={node.x}
                    y={node.y + node.height / 2 - 14}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize="10"
                    fontWeight={node.isRoot ? 700 : 500}
                    fontFamily="JetBrains Mono, ui-monospace, monospace"
                    fill={node.palette.text}
                    opacity={0.88}
                    className="pointer-events-none"
                  >
                    {node.dateSubtitle}
                  </text>
                </g>
              );
            })}
          </svg>

          {/* Hover-Only Floating Details Card */}
          {hoveredNode && popupStyle && (
            <div
              data-hover-card="true"
              data-testid="history-node-popup"
              role="region"
              aria-label={`Hover summary for ${hoveredNode.title}`}
              style={popupStyle}
              onMouseEnter={cancelCloseHover}
              onMouseLeave={scheduleCloseHover}
              className="pointer-events-auto absolute z-30 rounded-xl border border-[#DCC6A1] bg-[#FFFDF8] p-4 shadow-xl shadow-[#162019]/15"
            >
              {/* Date, Source, ACL Level */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                <div className="flex flex-wrap items-center gap-1.5 text-stone-500">
                  <span className="tabular-nums">
                    {hoveredNode.isRoot
                      ? 'INIT · ROOT'
                      : formatShortGraphDate(hoveredNode.timestamp)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-stone-700">{hoveredNode.sourceLabel}</span>
                </div>

                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border capitalize text-[10px] font-medium ${ACL_BADGE_STYLES[hoveredNode.aclLevel]}`}
                >
                  <Shield className="w-2.5 h-2.5" />
                  {hoveredNode.aclLevel}
                </span>
              </div>

              {/* Title */}
              <h3 className="mt-2 text-sm font-semibold text-[#162019] leading-snug">
                {hoveredNode.title}
              </h3>

              {/* Brief Decision Summary */}
              <p className="mt-1.5 text-xs text-stone-600 leading-relaxed line-clamp-3">
                {hoveredNode.decisionSummary}
              </p>

              {/* Owner */}
              <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-stone-500">
                <span className="truncate">
                  Owner: <span className="font-medium text-stone-700">{hoveredNode.owner}</span>
                </span>
                {hoveredNode.downstreamCount > 0 && (
                  <span className="font-mono tabular-nums shrink-0">
                    {hoveredNode.downstreamCount} downstream
                  </span>
                )}
              </div>

              {/* Action Footer */}
              <div className="mt-3 pt-2.5 border-t border-[#EFE1C9] flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setHoveredNodeId(null);
                    onSelectNode(hoveredNode.id);
                    onOpenFullDetails(hoveredNode.id);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#0C3320] hover:text-[#082416] hover:underline"
                >
                  <span>Open full details</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Subtle Footer Legend */}
      {!isFullScreen && (
        <div className="px-5 py-2.5 border-t border-[#EFE1C9] bg-[#FFFDF8] flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-500 shrink-0">
          <span>
            Chronological downward lineage · hover a pill node for summary, click to open full details
          </span>
          <span className="font-mono">
            {zoom > 1 ? 'Drag canvas to pan' : 'Scroll vertically to inspect timeline'}
          </span>
        </div>
      )}
    </div>
  );
}
