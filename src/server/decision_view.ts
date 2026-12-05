import type {
  ConflictRecord,
  DecisionComparisonItem,
  DecisionSnapshot,
  MemoryUnit,
  Project,
  ProjectDecisionsResponse,
  SourceDocument,
  User,
} from '../shared/types';
import { canUserAccessResource } from './security';

interface BuildProjectDecisionsInput {
  user: User;
  project: Project;
  documents: SourceDocument[];
  memoryUnits: MemoryUnit[];
  conflicts: ConflictRecord[];
}

/**
 * Builds the ACL-filtered decision diff view model for a single project.
 * Enforces RBAC/dataset access strictly before assembling snapshots or diffs.
 */
export function buildProjectDecisions(
  input: BuildProjectDecisionsInput,
): ProjectDecisionsResponse {
  const { user, project, documents, memoryUnits, conflicts } = input;

  const docById = new Map(documents.map((d) => [d.id, d]));
  const canOpenDoc = (docId: string): boolean => {
    const doc = docById.get(docId);
    return !doc || canUserAccessResource(user, doc);
  };

  // All accessible decision units inside this project
  const accessibleUnits = memoryUnits
    .filter(
      (u) =>
        u.projectId === project.id &&
        u.type === 'decision' &&
        canUserAccessResource(user, u) &&
        canOpenDoc(u.sourceDocId),
    )
    .sort((a, b) => new Date(a.validFrom).getTime() - new Date(b.validFrom).getTime());

  const projectConflicts = conflicts.filter((c) => c.projectId === project.id);

  // Determine which accessible units are currently part of an open accessible conflict
  const openConflictUnitIds = new Set<string>();
  for (const conf of projectConflicts) {
    if (conf.status !== 'open') continue;
    const accessible =
      canUserAccessResource(user, conf) &&
      canOpenDoc(conf.sourceDocAId) &&
      canOpenDoc(conf.sourceDocBId);
    if (accessible) {
      openConflictUnitIds.add(conf.unitAId);
      openConflictUnitIds.add(conf.unitBId);
    }
  }

  const toSnapshot = (u: MemoryUnit): DecisionSnapshot => ({
    id: u.id,
    topic: u.topic,
    title: u.title,
    summary: u.summary,
    rationale: u.rationale,
    alternatives: u.alternatives ? [...u.alternatives] : [],
    owner: u.owner || 'Engineering Team',
    date: u.validFrom,
    dueDate: u.dueDate,
    status:
      u.validTo !== null || u.supersededBy !== null
        ? 'superseded'
        : openConflictUnitIds.has(u.id)
          ? 'conflicting'
          : 'active',
    sourceDocId: u.sourceDocId,
    sourceTitle: u.sourceTitle,
    sourceUri: u.sourceUri,
    sourceSpan: u.sourceSpan,
    aclLevel: u.aclLevel,
    supersededById: u.supersededBy,
    extendsId: u.extendsId ?? null,
  });

  const decisions: DecisionSnapshot[] = accessibleUnits.map(toSnapshot);
  const snapById = new Map(decisions.map((d) => [d.id, d]));

  const comparisons: DecisionComparisonItem[] = [];
  const coveredPairs = new Set<string>();
  const coveredAsNew = new Set<string>();
  const coveredAsPrev = new Set<string>();

  // 1. Conflicting decisions (including strict masking when a restricted source is involved)
  const unitByIdAll = new Map(memoryUnits.map((u) => [u.id, u]));
  for (const conf of projectConflicts) {
    const rawA = unitByIdAll.get(conf.unitAId);
    const rawB = unitByIdAll.get(conf.unitBId);
    const involvesDecision = rawA?.type === 'decision' || rawB?.type === 'decision';
    if (!involvesDecision) continue;

    const canOpenAll =
      canUserAccessResource(user, conf) &&
      canOpenDoc(conf.sourceDocAId) &&
      canOpenDoc(conf.sourceDocBId) &&
      Boolean(snapById.get(conf.unitAId)) &&
      Boolean(snapById.get(conf.unitBId));

    if (!canOpenAll) {
      comparisons.push({
        id: `diff-locked-${conf.id}`,
        changeType: 'conflicting',
        topic: 'Restricted Conflict',
        reason:
          'A conflict exists involving a restricted source — request access from a Manager or Admin.',
        date: conf.createdAt,
        previousDecision: null,
        newDecision: null,
        conflictId: conf.id,
        conflictStatus: conf.status,
        locked: true,
      });
      continue;
    }

    const snapA = snapById.get(conf.unitAId)!;
    const snapB = snapById.get(conf.unitBId)!;
    // Order chronologically so previousDecision is the older one
    const [prevSnap, nextSnap] =
      new Date(snapA.date).getTime() <= new Date(snapB.date).getTime()
        ? [snapA, snapB]
        : [snapB, snapA];

    coveredPairs.add(`${prevSnap.id}->${nextSnap.id}`);
    coveredAsPrev.add(prevSnap.id);
    coveredAsNew.add(nextSnap.id);

    comparisons.push({
      id: `diff-conf-${conf.id}`,
      changeType: 'conflicting',
      topic: conf.topic,
      reason: conf.reason,
      date: nextSnap.date || conf.createdAt,
      previousDecision: prevSnap,
      newDecision: nextSnap,
      conflictId: conf.id,
      conflictStatus: conf.status,
      resolutionNote: conf.resolutionNote,
      resolvedBy: conf.resolvedBy,
      resolvedAt: conf.resolvedAt,
    });
  }

  // 2. Superseded decisions (previous -> replacement)
  for (const prevSnap of decisions) {
    if (!prevSnap.supersededById) continue;
    const nextSnap = snapById.get(prevSnap.supersededById);
    if (!nextSnap) continue;
    const pairKey = `${prevSnap.id}->${nextSnap.id}`;
    if (coveredPairs.has(pairKey)) continue;

    coveredPairs.add(pairKey);
    coveredAsPrev.add(prevSnap.id);
    coveredAsNew.add(nextSnap.id);

    comparisons.push({
      id: `diff-sup-${prevSnap.id}-${nextSnap.id}`,
      changeType: 'superseded',
      topic: nextSnap.topic,
      reason: `Replaced "${prevSnap.title}" with updated decision "${nextSnap.title}".`,
      date: nextSnap.date,
      previousDecision: prevSnap,
      newDecision: nextSnap,
    });
  }

  // 3. Extended decisions (previous -> extension)
  for (const nextSnap of decisions) {
    if (!nextSnap.extendsId) continue;
    const prevSnap = snapById.get(nextSnap.extendsId);
    if (!prevSnap) continue;
    const pairKey = `${prevSnap.id}->${nextSnap.id}`;
    if (coveredPairs.has(pairKey)) continue;

    coveredPairs.add(pairKey);
    coveredAsPrev.add(prevSnap.id);
    coveredAsNew.add(nextSnap.id);

    comparisons.push({
      id: `diff-ext-${prevSnap.id}-${nextSnap.id}`,
      changeType: 'extended',
      topic: nextSnap.topic,
      reason: `Extended prior decision "${prevSnap.title}" with additional guidance.`,
      date: nextSnap.date,
      previousDecision: prevSnap,
      newDecision: nextSnap,
    });
  }

  // 4. Newly added / initial baseline decisions not already shown as a successor or predecessor
  for (const snap of decisions) {
    if (coveredAsNew.has(snap.id) || coveredAsPrev.has(snap.id)) continue;
    comparisons.push({
      id: `diff-new-${snap.id}`,
      changeType: 'new',
      topic: snap.topic,
      reason: `Initial decision recorded for "${snap.topic}" with no prior predecessor.`,
      date: snap.date,
      previousDecision: null,
      newDecision: snap,
    });
  }

  // Sort newest-first so newly ingested decisions & active evolutions surface immediately
  comparisons.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const counts = {
    totalDecisions: decisions.length,
    superseded: comparisons.filter((c) => c.changeType === 'superseded').length,
    conflicting: comparisons.filter((c) => c.changeType === 'conflicting').length,
    extended: comparisons.filter((c) => c.changeType === 'extended').length,
    newlyAdded: comparisons.filter((c) => c.changeType === 'new').length,
  };

  return {
    project,
    decisions,
    comparisons,
    counts,
  };
}
