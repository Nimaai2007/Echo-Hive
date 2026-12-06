import React, { useEffect, useMemo, useState } from 'react';
import type {
  MemoryUnit,
  Project,
  ProjectHistoryNode,
  SourceDocument,
} from '../shared/types';
import {
  buildProjectDocumentTree,
  type FlowArcNode,
} from '../shared/document_graph';
import { DocumentDetailsModal } from './DocumentDetailsModal';
import { FlowArcNesting } from './FlowArcNesting';

interface ProjectHistoryGraphProps {
  project: Project;
  documents: SourceDocument[];
  memoryUnits: MemoryUnit[];
  historyNodes: ProjectHistoryNode[];
  requestedDocId?: string | null;
  onClearRequestedDoc?: () => void;
}

export function ProjectHistoryGraph({
  project,
  documents,
  memoryUnits,
  historyNodes,
  requestedDocId = null,
  onClearRequestedDoc,
}: ProjectHistoryGraphProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [zoom, setZoom] = useState(1);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const [modalNodeId, setModalNodeId] = useState<string | null>(null);

  // Reset search, focus, and modal when project changes
  useEffect(() => {
    setSearchQuery('');
    setSelectedNodeId(null);
    setFocusedNodeId(null);
    setModalNodeId(null);
    setZoom(1);
  }, [project.id]);

  // Build recursive backtracking chronological document tree
  const tree = useMemo(
    () =>
      buildProjectDocumentTree({
        project,
        documents,
        memoryUnits,
        historyNodes,
      }),
    [project, documents, memoryUnits, historyNodes],
  );

  // Allow external triggers (e.g. clicking a decision in the Head card) to open a document in the modal
  useEffect(() => {
    if (!requestedDocId) return;
    if (tree.nodes.some((n) => n.id === requestedDocId)) {
      setSelectedNodeId(requestedDocId);
      setFocusedNodeId(requestedDocId);
      setModalNodeId(requestedDocId);
    }
    onClearRequestedDoc?.();
  }, [requestedDocId, tree.nodes, onClearRequestedDoc]);

  // Compute highlightedNodeIds for document search (dims non-matches)
  const highlightedNodeIds = useMemo<Set<string> | null>(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return null;
    const matches = new Set<string>();
    for (const node of tree.nodes) {
      if (node.isRoot) continue;
      const haystack = [
        node.title,
        node.topic,
        node.author,
        node.owner,
        node.sourceLabel,
        node.aclLevel,
        node.uri,
        node.decisionSummary,
        node.content,
      ]
        .join(' ')
        .toLowerCase();
      if (haystack.includes(q)) {
        matches.add(node.id);
      }
    }
    return matches;
  }, [searchQuery, tree.nodes]);

  // Chronological candidate list for "Focus next node →"
  const focusCandidates = useMemo<FlowArcNode[]>(() => {
    const docNodes = tree.nodes.filter((n) => !n.isRoot);
    if (highlightedNodeIds && highlightedNodeIds.size > 0) {
      return docNodes.filter((n) => highlightedNodeIds.has(n.id));
    }
    return docNodes;
  }, [tree.nodes, highlightedNodeIds]);

  function handleFocusNextNode() {
    if (focusCandidates.length === 0) return;
    const currentIdx = focusedNodeId
      ? focusCandidates.findIndex((n) => n.id === focusedNodeId)
      : -1;
    const nextNode = focusCandidates[(currentIdx + 1) % focusCandidates.length];
    setFocusedNodeId(nextNode.id);
    setSelectedNodeId(nextNode.id);
    setFocusTick((t) => t + 1);
  }

  function handleResetView() {
    setZoom(1);
    setFocusedNodeId(null);
  }

  function handleOpenFullDetails(nodeId: string) {
    setSelectedNodeId(nodeId);
    setFocusedNodeId(nodeId);
    setModalNodeId(nodeId);
  }

  const modalNode = modalNodeId
    ? tree.nodes.find((n) => n.id === modalNodeId) ?? null
    : null;

  if (tree.nodes.length <= 1) {
    return (
      <div
        data-testid="project-history-graph"
        className="bg-[#FFFDF8] border border-[#E5D3B3] shadow-[0_2px_16px_rgba(186,142,66,0.08)] rounded-xl p-10 text-center space-y-2"
      >
        <p className="text-sm font-medium text-[#162019]">
          No accessible documents indexed for {project.name}.
        </p>
        <p className="text-xs text-stone-500">
          Ingest project documents on the Sources page to build the chronological lineage graph.
        </p>
      </div>
    );
  }

  return (
    <>
      <FlowArcNesting
        nodes={tree.nodes}
        edges={tree.edges}
        historyNodes={historyNodes}
        width={tree.width}
        height={tree.height}
        branchCount={tree.branchCount}
        connectionStyle="curved"
        verticalEdges={true}
        draggableNodes={false}
        highlightedNodeIds={highlightedNodeIds}
        selectedNodeId={selectedNodeId}
        focusedNodeId={focusedNodeId}
        focusTick={focusTick}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onSelectNode={(nodeId) => {
          setSelectedNodeId(nodeId);
          setFocusedNodeId(nodeId);
        }}
        onFocusNextNode={handleFocusNextNode}
        onOpenFullDetails={handleOpenFullDetails}
        isFullScreen={isFullScreen}
        onToggleFullScreen={() => setIsFullScreen((fs) => !fs)}
        zoom={zoom}
        onZoomChange={setZoom}
        onResetView={handleResetView}
        projectTitle={project.name}
      />

      {modalNode && (
        <DocumentDetailsModal
          node={modalNode}
          allNodes={tree.nodes}
          onClose={() => setModalNodeId(null)}
          onSelectNode={(nodeId) => {
            setSelectedNodeId(nodeId);
            setFocusedNodeId(nodeId);
            setModalNodeId(nodeId);
          }}
        />
      )}
    </>
  );
}
