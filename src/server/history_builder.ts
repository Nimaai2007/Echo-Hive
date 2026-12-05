import type {
  ConflictRecord,
  EchoRecord,
  GraphEntity,
  GraphRelation,
  MemoryUnit,
  Project,
  ProjectHistoryEdge,
  ProjectHistoryHead,
  ProjectHistoryNode,
  ProjectHistoryRelatedEntity,
  ProjectHistoryResponse,
  SourceDocument,
  User,
} from '../shared/types';
import { tokenize } from './cognee_client';
import { canUserAccessResource, canUserResolveConflicts } from './security';

interface BuildHistoryInput {
  user: User;
  project: Project;
  allProjects: Project[];
  documents: SourceDocument[];
  memoryUnits: MemoryUnit[];
  conflicts: ConflictRecord[];
  echoes: EchoRecord[];
  entities: GraphEntity[];
  relations: GraphRelation[];
}

function safeTimestamp(iso: string): number {
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? 0 : t;
}

function tokenOverlap(a: string, b: string): number {
  const setA = new Set(tokenize(a));
  if (setA.size === 0) return 0;
  let hits = 0;
  for (const tok of tokenize(b)) {
    if (setA.has(tok)) hits++;
  }
  return hits;
}

export function buildProjectHistory(input: BuildHistoryInput): ProjectHistoryResponse {
  const {
    user,
    project,
    allProjects,
    documents,
    memoryUnits,
    conflicts,
    echoes,
    entities,
    relations,
  } = input;

  const projectNameById = new Map(allProjects.map((p) => [p.id, p.name]));

  // 1. Strict ACL filtering BEFORE any view model assembly
  const accessibleDocs = documents.filter((d) => canUserAccessResource(user, d));
  const accessibleDocIds = new Set(accessibleDocs.map((d) => d.id));
  const accessibleDocMap = new Map(accessibleDocs.map((d) => [d.id, d]));

  const projectDocs = accessibleDocs.filter((d) => d.projectId === project.id);

  const projectUnits = memoryUnits
    .filter(
      (u) =>
        u.projectId === project.id &&
        canUserAccessResource(user, u) &&
        accessibleDocIds.has(u.sourceDocId),
    )
    .sort((a, b) => safeTimestamp(a.validFrom) - safeTimestamp(b.validFrom));

  // ACL-filtered internal entities & relations (used ONLY for drawer "related entities")
  const accessibleEntities = entities
    .filter((e) => canUserAccessResource(user, e))
    .map((e) => ({
      ...e,
      sourceDocIds: e.sourceDocIds.filter((id) => accessibleDocIds.has(id)),
    }))
    .filter((e) => e.sourceDocIds.length > 0 || e.type === 'person' || e.projectId === project.id);

  const accessibleEntityMap = new Map(accessibleEntities.map((e) => [e.id, e]));

  const accessibleRelations = relations.filter(
    (r) =>
      canUserAccessResource(user, r) &&
      accessibleDocIds.has(r.sourceDocId) &&
      accessibleEntityMap.has(r.sourceEntityId) &&
      accessibleEntityMap.has(r.targetEntityId),
  );

  function getRelatedEntitiesForDoc(docId: string, ownerName?: string): ProjectHistoryRelatedEntity[] {
    if (!accessibleDocIds.has(docId)) return [];
    const results: ProjectHistoryRelatedEntity[] = [];
    const seen = new Set<string>();

    const addEntity = (ent: GraphEntity, relationLabel: string) => {
      if (seen.has(ent.id)) return;
      seen.add(ent.id);
      results.push({
        id: ent.id,
        name: ent.name,
        type: ent.type,
        relation: relationLabel,
        description: ent.description,
      });
    };

    // Direct entities citing this accessible document
    const directEntities = accessibleEntities.filter((e) => e.sourceDocIds.includes(docId));
    for (const ent of directEntities) {
      addEntity(ent, ent.type === 'person' ? 'INVOLVED_IN' : 'REFERENCED_IN');
    }

    // 1-hop related entities via ACL-filtered relations
    const directIds = new Set(directEntities.map((e) => e.id));
    for (const rel of accessibleRelations) {
      if (rel.sourceDocId === docId || directIds.has(rel.sourceEntityId) || directIds.has(rel.targetEntityId)) {
        const src = accessibleEntityMap.get(rel.sourceEntityId);
        const tgt = accessibleEntityMap.get(rel.targetEntityId);
        if (src && !seen.has(src.id) && (rel.sourceDocId === docId || directIds.has(rel.targetEntityId))) {
          addEntity(src, rel.relation);
        }
        if (tgt && !seen.has(tgt.id) && (rel.sourceDocId === docId || directIds.has(rel.sourceEntityId))) {
          addEntity(tgt, rel.relation);
        }
      }
    }

    // Ensure owner person appears if present in accessible people
    if (ownerName) {
      const person = accessibleEntities.find(
        (e) => e.type === 'person' && e.name.toLowerCase() === ownerName.toLowerCase(),
      );
      if (person) addEntity(person, 'OWNER');
    }

    // Include source file/meeting artifact from accessible doc metadata
    const doc = accessibleDocMap.get(docId);
    if (doc) {
      const isMeeting = doc.source === 'google_calendar' || /meeting|sync|review|calendar/i.test(doc.title);
      const docEntId = `artifact-${doc.id}`;
      if (!seen.has(docEntId)) {
        seen.add(docEntId);
        results.push({
          id: docEntId,
          name: doc.title,
          type: isMeeting ? 'meeting' : 'file',
          relation: isMeeting ? 'DISCUSSED_IN' : 'SOURCED_FROM',
          description: doc.uri,
        });
      }
    }

    return results.slice(0, 8);
  }

  // 2. Analyze project conflicts and separate accessible vs locked conflicts
  const projectConflicts = conflicts
    .filter((c) => c.projectId === project.id)
    .sort((a, b) => safeTimestamp(a.createdAt) - safeTimestamp(b.createdAt));

  interface PreparedConflict {
    conflict: ConflictRecord;
    locked: boolean;
    anchorUnitId: string;
    competingUnit?: MemoryUnit;
  }

  const preparedConflicts: PreparedConflict[] = [];
  const competingUnitIds = new Set<string>();

  for (const conf of projectConflicts) {
    const canOpenConf =
      canUserAccessResource(user, conf) &&
      accessibleDocIds.has(conf.sourceDocAId) &&
      accessibleDocIds.has(conf.sourceDocBId);

    if (canOpenConf) {
      const unitA = projectUnits.find((u) => u.id === conf.unitAId);
      const unitB = projectUnits.find((u) => u.id === conf.unitBId);
      if (unitA && unitB) {
        // Order chronologically so the earlier node stays on Lane 0 and the contradicting node forks onto Lane 1
        const aTime = safeTimestamp(unitA.validFrom);
        const bTime = safeTimestamp(unitB.validFrom);
        const base = aTime <= bTime ? unitA : unitB;
        const competing = aTime <= bTime ? unitB : unitA;
        preparedConflicts.push({
          conflict: conf,
          locked: false,
          anchorUnitId: base.id,
          competingUnit: competing,
        });
        // Only move competing unit off Lane 0 if no other unit relies on it as a supersedes target
        const isSupersedeTarget = projectUnits.some(
          (u) => u.supersededBy === competing.id && u.id !== base.id,
        );
        if (!isSupersedeTarget) {
          competingUnitIds.add(competing.id);
        }
      }
    } else {
      // Check if user can see the base side of this conflict in this accessible project.
      // If so, emit a strictly masked locked_conflict node ("A conflict exists, request access") with zero leakage.
      const visibleBase =
        projectUnits.find((u) => u.id === conf.unitAId) ||
        projectUnits.find((u) => u.id === conf.unitBId);
      if (visibleBase) {
        preparedConflicts.push({
          conflict: conf,
          locked: true,
          anchorUnitId: visibleBase.id,
        });
      }
    }
  }

  // 3. Build Lane 0 (Main Trunk) nodes oldest -> newest
  const trunkUnits = projectUnits.filter((u) => !competingUnitIds.has(u.id));
  const supersededByReverse = new Map<string, string>();
  for (const u of projectUnits) {
    if (u.supersededBy) {
      supersededByReverse.set(u.supersededBy, u.id);
    }
  }

  const trunkNodes: ProjectHistoryNode[] = trunkUnits.map((u) => ({
    id: u.id,
    kind: 'memory',
    lane: 0,
    date: u.validFrom,
    topic: u.topic,
    title: u.title,
    summary: u.summary,
    owner: u.owner,
    unitType: u.type,
    status: u.validTo ? 'superseded' : 'active',
    rationale: u.rationale,
    alternatives: u.alternatives,
    dueDate: u.dueDate,
    sourceDocId: u.sourceDocId,
    sourceTitle: u.sourceTitle,
    sourceUri: u.sourceUri,
    sourceSpan: u.sourceSpan,
    supersededById: u.supersededBy,
    supersedesId: supersededByReverse.get(u.id) || null,
    extendsId: u.extendsId || null,
    relatedEntities: getRelatedEntitiesForDoc(u.sourceDocId, u.owner),
    attachedConflictIds: [],
    attachedEchoIds: [],
  }));

  const trunkNodeMap = new Map(trunkNodes.map((n) => [n.id, n]));

  // 4. Build Lane 1 (Conflict Branch) nodes
  const conflictNodes: ProjectHistoryNode[] = [];
  for (const pc of preparedConflicts) {
    const nodeId = `conflict-${pc.conflict.id}`;
    const anchor = trunkNodeMap.get(pc.anchorUnitId);
    if (anchor) {
      anchor.attachedConflictIds.push(nodeId);
    }

    if (pc.locked) {
      // Strictly masked locked conflict node — zero restricted title, topic, content, or evidence
      conflictNodes.push({
        id: nodeId,
        kind: 'locked_conflict',
        lane: 1,
        date: pc.conflict.createdAt,
        topic: 'Restricted Conflict',
        title: 'A conflict exists, request access',
        summary: 'A conflict exists involving a restricted source — request access from a Manager or Admin.',
        status: 'locked_conflict',
        conflictId: pc.conflict.id,
        locked: true,
        conflictAnchorNodeId: pc.anchorUnitId,
        relatedEntities: [],
        attachedConflictIds: [],
        attachedEchoIds: [],
      });
    } else {
      const comp = pc.competingUnit!;
      conflictNodes.push({
        id: nodeId,
        kind: 'conflict',
        lane: 1,
        date: comp.validFrom || pc.conflict.createdAt,
        topic: pc.conflict.topic,
        title: comp.title,
        summary: pc.conflict.summary,
        owner: comp.owner,
        unitType: comp.type,
        status: pc.conflict.status === 'resolved' ? 'resolved_conflict' : 'open_conflict',
        rationale: comp.rationale,
        alternatives: comp.alternatives,
        sourceDocId: comp.sourceDocId,
        sourceTitle: comp.sourceTitle,
        sourceUri: comp.sourceUri,
        sourceSpan: comp.sourceSpan,
        conflictId: pc.conflict.id,
        locked: false,
        conflictAnchorNodeId: pc.anchorUnitId,
        conflictBaseUnitId: pc.conflict.unitAId,
        conflictCompetingUnitId: pc.conflict.unitBId,
        conflictCompetingUnit: {
          id: comp.id,
          title: comp.title,
          summary: comp.summary,
          owner: comp.owner,
          sourceTitle: comp.sourceTitle,
          sourceUri: comp.sourceUri,
          sourceSpan: comp.sourceSpan,
          date: comp.validFrom,
        },
        conflictReason: pc.conflict.reason,
        conflictEvidenceA: pc.conflict.evidenceA,
        conflictEvidenceB: pc.conflict.evidenceB,
        resolutionNote: pc.conflict.resolutionNote,
        resolvedBy: pc.conflict.resolvedBy,
        resolvedAt: pc.conflict.resolvedAt,
        relatedEntities: getRelatedEntitiesForDoc(comp.sourceDocId, comp.owner),
        attachedConflictIds: [],
        attachedEchoIds: [],
      });
    }
  }

  // 5. Build Lane 2 (Echo Branch) nodes — strictly ACL-filtered & scoped to triggerProjectId
  const accessibleProjectEchoes = echoes
    .filter((e) => e.triggerProjectId === project.id)
    .filter((e) => {
      if (!canUserAccessResource(user, e)) return false;
      const matchedDoc = accessibleDocMap.get(e.matchedDocId);
      return Boolean(matchedDoc);
    })
    .sort((a, b) => safeTimestamp(a.createdAt) - safeTimestamp(b.createdAt));

  const echoNodes: ProjectHistoryNode[] = [];
  for (const echo of accessibleProjectEchoes) {
    const matchedUnit = memoryUnits.find(
      (u) => u.id === echo.matchedUnitId && canUserAccessResource(user, u),
    );
    const echoTopic = matchedUnit?.topic || 'Historical Precedent';

    // Find the best anchor node on Lane 0 in this project
    let bestAnchor: ProjectHistoryNode | undefined;
    let bestScore = -1;
    for (const tn of trunkNodes) {
      const score =
        tokenOverlap(`${echo.triggerTitle} ${echo.whyThisMatters}`, `${tn.title} ${tn.summary} ${tn.topic}`) +
        (tn.topic.toLowerCase() === echoTopic.toLowerCase() ? 3 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestAnchor = tn;
      }
    }
    if (!bestAnchor && trunkNodes.length > 0) {
      bestAnchor = trunkNodes[trunkNodes.length - 1];
    }

    const nodeId = `echo-${echo.id}`;
    if (bestAnchor) {
      bestAnchor.attachedEchoIds.push(nodeId);
    }

    echoNodes.push({
      id: nodeId,
      kind: 'echo',
      lane: 2,
      date: echo.createdAt,
      topic: echoTopic,
      title: echo.triggerTitle,
      summary: echo.whyThisMatters,
      status: 'echo',
      sourceDocId: echo.matchedDocId,
      sourceTitle: echo.matchedDocTitle,
      sourceUri: echo.matchedDocUri,
      sourceSpan: echo.sourceSpan,
      echoId: echo.id,
      echoAnchorNodeId: bestAnchor?.id,
      echoCategory: echo.category,
      echoTriggerType: echo.triggerType,
      echoWhyThisMatters: echo.whyThisMatters,
      echoMatchedProjectId: echo.matchedProjectId,
      echoMatchedProjectName: projectNameById.get(echo.matchedProjectId) || echo.matchedProjectId,
      echoMatchedPeriod: echo.matchedPeriod,
      echoMatchedDocId: echo.matchedDocId,
      echoMatchedDocTitle: echo.matchedDocTitle,
      echoMatchedDocUri: echo.matchedDocUri,
      echoRelevanceScore: echo.relevanceScore,
      echoThumbsUp: echo.thumbsUp,
      echoThumbsDown: echo.thumbsDown,
      echoUserVote: echo.userFeedback[user.id] || null,
      relatedEntities: getRelatedEntitiesForDoc(echo.matchedDocId),
      attachedConflictIds: [],
      attachedEchoIds: [],
    });
  }

  // 6. Assemble chronological node sequence (Initial -> Head) keeping branches adjacent to their anchor/date
  const allNodes: ProjectHistoryNode[] = [...trunkNodes, ...conflictNodes, ...echoNodes].sort((a, b) => {
    const dt = safeTimestamp(a.date) - safeTimestamp(b.date);
    if (dt !== 0) return dt;
    return a.lane - b.lane;
  });

  // 7. Build edges
  const edges: ProjectHistoryEdge[] = [];

  // 7a. Main trunk edges (oldest -> newest)
  for (let i = 0; i < trunkNodes.length - 1; i++) {
    edges.push({
      id: `edge-trunk-${trunkNodes[i].id}-${trunkNodes[i + 1].id}`,
      fromNodeId: trunkNodes[i].id,
      toNodeId: trunkNodes[i + 1].id,
      type: 'trunk',
    });
  }

  // 7b. Supersedes edges linking dimmed decisions to their replacement
  const nodeIdSet = new Set(allNodes.map((n) => n.id));
  for (const tn of trunkNodes) {
    if (tn.supersededById && nodeIdSet.has(tn.supersededById)) {
      edges.push({
        id: `edge-sup-${tn.id}-${tn.supersededById}`,
        fromNodeId: tn.id,
        toNodeId: tn.supersededById,
        type: 'supersedes',
        label: 'Superseded by',
      });
    }
  }

  // 7c. Conflict fork & merge edges
  for (const cn of conflictNodes) {
    if (cn.conflictAnchorNodeId && nodeIdSet.has(cn.conflictAnchorNodeId)) {
      edges.push({
        id: `edge-cfork-${cn.conflictAnchorNodeId}-${cn.id}`,
        fromNodeId: cn.conflictAnchorNodeId,
        toNodeId: cn.id,
        type: 'conflict_fork',
        label: cn.locked ? 'Locked conflict' : cn.status === 'resolved_conflict' ? 'Resolved conflict' : 'Contradicts',
        status: cn.locked ? 'locked' : cn.status === 'resolved_conflict' ? 'resolved' : 'open',
      });

      if (cn.status === 'resolved_conflict' && !cn.locked) {
        // Merge back into the next trunk node after this conflict (or anchor if latest)
        const cnTime = safeTimestamp(cn.date);
        const mergeTarget =
          trunkNodes.find((tn) => safeTimestamp(tn.date) > cnTime) ||
          trunkNodes[trunkNodes.length - 1] ||
          trunkNodeMap.get(cn.conflictAnchorNodeId);
        if (mergeTarget) {
          edges.push({
            id: `edge-cmerge-${cn.id}-${mergeTarget.id}`,
            fromNodeId: cn.id,
            toNodeId: mergeTarget.id,
            type: 'conflict_merge',
            label: cn.resolvedBy ? `Merged by ${cn.resolvedBy}` : 'Resolved & merged',
            status: 'resolved',
          });
        }
      }
    }
  }

  // 7d. Echo branch edges (dashed) + cross-link between Echo and Conflict on same topic
  for (const en of echoNodes) {
    if (en.echoAnchorNodeId && nodeIdSet.has(en.echoAnchorNodeId)) {
      edges.push({
        id: `edge-echo-${en.echoAnchorNodeId}-${en.id}`,
        fromNodeId: en.echoAnchorNodeId,
        toNodeId: en.id,
        type: 'echo_branch',
        label: `Echo from ${en.echoMatchedProjectName}`,
        status: 'dashed',
      });
    }

    // Link Echo and Conflict branches when they involve the same topic (never link locked conflicts)
    for (const cn of conflictNodes) {
      if (cn.locked) continue;
      const sameTopic =
        en.topic.toLowerCase() === cn.topic.toLowerCase() ||
        tokenOverlap(`${en.topic} ${en.summary}`, `${cn.topic} ${cn.summary}`) >= 3;
      if (sameTopic) {
        en.attachedConflictIds.push(cn.id);
        cn.attachedEchoIds.push(en.id);
        edges.push({
          id: `edge-topic-${en.id}-${cn.id}`,
          fromNodeId: en.id,
          toNodeId: cn.id,
          type: 'topic_link',
          label: `Linked topic: ${cn.topic}`,
          status: 'dashed',
        });
      }
    }
  }

  // 8. Build Head Card (Status & Warnings — strictly ACL-filtered, zero restricted leakage)
  const accessibleOpenConflicts = projectConflicts.filter(
    (c) =>
      c.status === 'open' &&
      canUserAccessResource(user, c) &&
      accessibleDocIds.has(c.sourceDocAId) &&
      accessibleDocIds.has(c.sourceDocBId),
  );

  const recentCommits = projectDocs
    .filter((d) => d.source === 'github' && /commit|pr #/i.test(d.title))
    .map((d) => ({
      hash: d.title.match(/[0-9a-f]{7}|PR #\d+/i)?.[0] || d.versionHash.slice(0, 7),
      author: d.author.replace(/<[^>]+>/g, '').trim(),
      message: d.title,
      timestamp: d.timestamp,
      docId: d.id,
    }));

  const openIssues = projectDocs
    .filter((d) => /issue #/i.test(d.title))
    .map((d) => ({
      id: d.title.match(/#\d+/)?.[0] || d.id,
      title: d.title,
      severity: /high|etimedout|crit/i.test(d.content) ? 'High' : 'Medium',
      owner: d.author.replace(/<[^>]+>/g, '').trim(),
      docId: d.id,
    }));

  const deadlines = projectUnits.filter((u) => u.type === 'deadline' || Boolean(u.dueDate));
  const recentDecisions = [...projectUnits]
    .filter((u) => u.type === 'decision')
    .sort((a, b) => safeTimestamp(b.validFrom) - safeTimestamp(a.validFrom));

  const warnings: ProjectHistoryHead['warnings'] = [];
  for (const dl of deadlines) {
    warnings.push({
      id: `warn-dl-${dl.id}`,
      type: 'deadline_risk',
      severity: 'high',
      title: dl.title,
      detail: dl.summary,
      sourceDocId: dl.sourceDocId,
    });
  }
  for (const c of accessibleOpenConflicts) {
    warnings.push({
      id: `warn-conf-${c.id}`,
      type: 'conflicting_decision',
      severity: 'high',
      title: c.topic,
      detail: c.summary,
      sourceDocId: c.sourceDocBId,
    });
  }
  const seenRecurringTitles = new Set<string>();
  for (const e of accessibleProjectEchoes.filter((x) => x.category === 'recurring_bug')) {
    const key = e.triggerTitle.toLowerCase();
    if (seenRecurringTitles.has(key)) continue;
    seenRecurringTitles.add(key);
    warnings.push({
      id: `warn-echo-${e.id}`,
      type: 'recurring_issue',
      severity: 'medium',
      title: e.triggerTitle,
      detail: e.whyThisMatters,
      sourceDocId: e.matchedDocId,
    });
  }

  const citations = projectDocs.slice(0, 3).map((d) => ({
    docId: d.id,
    docTitle: d.title,
    uri: d.uri,
    projectId: d.projectId,
    span: d.content.slice(0, 220),
    score: 0.92,
    verified: true,
  }));

  const summaryParts: string[] = [
    `${project.name} tracks ${projectDocs.length} accessible source document${projectDocs.length === 1 ? '' : 's'} and ${recentDecisions.length} recorded decision${recentDecisions.length === 1 ? '' : 's'}.`,
  ];
  if (accessibleOpenConflicts.length > 0) {
    summaryParts.push(`Active policy conflict: ${accessibleOpenConflicts[0].summary} [1].`);
  }
  if (openIssues.length > 0) {
    summaryParts.push(`Open issue: ${openIssues[0].title} [2].`);
  }
  if (deadlines.length > 0) {
    summaryParts.push(`Next deadline: ${deadlines[0].title} (${deadlines[0].dueDate || 'scheduled'}) [3].`);
  }

  const head: ProjectHistoryHead = {
    projectId: project.id,
    projectName: project.name,
    projectCode: project.code,
    projectDescription: project.description,
    summary: summaryParts.join(' '),
    citations,
    recentCommits,
    openIssues,
    deadlines,
    recentDecisions,
    warnings,
  };

  const topics = Array.from(
    new Set(
      allNodes
        .filter((n) => !n.locked && n.topic)
        .map((n) => n.topic),
    ),
  ).sort();

  const sortedProjectDocs = [...projectDocs].sort(
    (a, b) => safeTimestamp(a.timestamp) - safeTimestamp(b.timestamp),
  );

  return {
    project,
    canResolve: canUserResolveConflicts(user),
    topics,
    nodes: allNodes,
    edges,
    head,
    documents: sortedProjectDocs,
    memoryUnits: projectUnits,
  };
}
