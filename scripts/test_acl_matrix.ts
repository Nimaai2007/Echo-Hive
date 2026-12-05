/**
 * Automated Access-Control Matrix Test Suite (DoD #11)
 * Covers: Chat, Project History, Sources, and Admin
 * across all 4 demo roles (Admin, Manager, Member, Viewer)
 * x all 5 datasets (ds-org-public, ds-project-atlas, ds-project-beacon, ds-project-chimera, ds-project-chimera-restricted).
 *
 * Run: npx tsx scripts/test_acl_matrix.ts
 */
import assert from 'node:assert/strict';
import { EchoHiveEngine } from '../src/server/engine';

interface DatasetProbe {
  datasetId: string;
  projectId: string;
  sampleDocId: string;
  chatQuery: string;
  expectedAllowRoles: Record<'admin' | 'manager' | 'member' | 'viewer', boolean>;
}

const PROBES: DatasetProbe[] = [
  {
    datasetId: 'ds-org-public',
    projectId: 'org-public',
    sampleDocId: 'doc-17',
    chatQuery: 'What is the Meridian Labs Sev-1 incident response acknowledgement SLA?',
    expectedAllowRoles: { admin: true, manager: true, member: true, viewer: true },
  },
  {
    datasetId: 'ds-project-atlas',
    projectId: 'project-atlas',
    sampleDocId: 'doc-04',
    chatQuery: 'Why did Project Atlas reverse ADR-007 localStorage JWTs in ADR-019?',
    expectedAllowRoles: { admin: true, manager: true, member: true, viewer: true },
  },
  {
    datasetId: 'ds-project-beacon',
    projectId: 'project-beacon',
    sampleDocId: 'doc-09',
    chatQuery: 'What is happening in Beacon GitHub Issue #412 with webhook relay Redis ETIMEDOUT?',
    expectedAllowRoles: { admin: true, manager: true, member: true, viewer: false },
  },
  {
    datasetId: 'ds-project-chimera',
    projectId: 'project-chimera',
    sampleDocId: 'doc-14',
    chatQuery: 'What is the Project Chimera double-entry ledger roadmap and external beta date?',
    expectedAllowRoles: { admin: true, manager: true, member: false, viewer: false },
  },
  {
    datasetId: 'ds-project-chimera-restricted',
    projectId: 'project-chimera',
    sampleDocId: 'doc-sec-01',
    chatQuery: 'What is the Project Chimera NordicLedger AB $14.5M acquisition budget and CHM-CRIT-02 audit?',
    expectedAllowRoles: { admin: true, manager: true, member: false, viewer: false },
  },
];

async function main() {
  const engine = new EchoHiveEngine();
  const users = engine.users;

  let totalChecks = 0;
  let passedChecks = 0;

  console.log('\n=== Automated Access-Control Matrix (Chat, History, Sources, Admin) ===');
  console.log('| User (Role) | Dataset | Expected | Chat | History | Sources | Admin | Result |');
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- |');

  for (const user of users) {
    const visibleDocs = new Set(engine.getDocumentsForUser(user).map((d) => d.id));
    const accessibleProjects = engine.getAccessibleProjects(user);
    const historyDocIds = new Set<string>();
    for (const proj of accessibleProjects) {
      const hist = engine.getProjectHistoryForUser(user, proj.id);
      for (const n of hist.nodes) {
        if (n.sourceDocId) historyDocIds.add(n.sourceDocId);
        if (n.echoMatchedDocId) historyDocIds.add(n.echoMatchedDocId);
      }
      for (const cit of hist.head.citations) {
        historyDocIds.add(cit.docId);
      }
    }

    // Admin access check (only admin may mutate user access)
    let adminAllowed = false;
    try {
      engine.updateUserAccess(user, user.id, { role: user.role });
      adminAllowed = true;
    } catch {
      adminAllowed = false;
    }
    const adminOk = adminAllowed === (user.role === 'admin');
    totalChecks += 1;
    if (adminOk) passedChecks += 1;
    assert.equal(adminOk, true, `Admin guard mismatch for ${user.role}`);

    for (const probe of PROBES) {
      const expected = probe.expectedAllowRoles[user.role];

      // 1. Chat check
      const chat = await engine.answerChatQuery({ user, question: probe.chatQuery });
      const chatSawDoc = chat.assistantMessage.citations.some((c) => c.docId === probe.sampleDocId);

      // 2. Project History check (org-public isn't a project lane; project datasets must match strictly)
      const historySaw = historyDocIds.has(probe.sampleDocId);
      const historyOk = probe.projectId === 'org-public' ? true : historySaw === expected;

      // 3. Sources check
      const sourcesSaw = visibleDocs.has(probe.sampleDocId);

      const checks = [chatSawDoc === expected, historyOk, sourcesSaw === expected];
      totalChecks += checks.length;
      passedChecks += checks.filter(Boolean).length;
      const allPass = checks.every(Boolean);

      console.log(
        `| ${user.name} (${user.role}) | ${probe.datasetId} | ${expected ? 'ALLOW' : 'DENY'} | ${chatSawDoc ? 'ALLOW' : 'DENY'} | ${probe.projectId === 'org-public' ? 'N/A' : historySaw ? 'ALLOW' : 'DENY'} | ${sourcesSaw ? 'ALLOW' : 'DENY'} | ${adminAllowed ? 'ALLOW' : 'DENY'} | ${allPass ? 'PASS' : 'FAIL'} |`,
      );

      assert.equal(
        allPass,
        true,
        `ACL mismatch for ${user.email} on ${probe.datasetId} (expected=${expected})`,
      );
    }

    // 4. Direct project history authorization guard: Viewer/Member must get error on project-chimera
    const expectsChimera = user.role === 'admin' || user.role === 'manager';
    let gotChimera = false;
    try {
      engine.getProjectHistoryForUser(user, 'project-chimera');
      gotChimera = true;
    } catch {
      gotChimera = false;
    }
    assert.equal(gotChimera, expectsChimera, `Direct Chimera history guard mismatch for ${user.role}`);
    totalChecks += 1;
    passedChecks += 1;
  }

  // 5. Locked conflict node test: if Member is granted Chimera project membership, restricted doc remains invisible and conf-02 shows ONLY as locked_conflict
  const admin = engine.getUserByEmail('alex.admin@meridian-labs.io')!;
  const member = engine.getUserByEmail('marcus.member@meridian-labs.io')!;
  engine.updateUserAccess(admin, member.id, {
    projectIds: ['project-atlas', 'project-beacon', 'project-chimera'],
  });
  const memberChimera = engine.getProjectHistoryForUser(member, 'project-chimera');
  const serialized = JSON.stringify(memberChimera);
  assert.doesNotMatch(serialized, /NordicLedger|14\.5M|CHM-CRIT-02|doc-sec-01/i);
  const lockedNode = memberChimera.nodes.find((n) => n.kind === 'locked_conflict');
  assert.ok(lockedNode, 'Expected locked_conflict node for restricted conflict on accessible project');
  assert.match(lockedNode.title, /a conflict exists, request access/i);
  totalChecks += 2;
  passedChecks += 2;

  console.log(`\nSummary: ${passedChecks}/${totalChecks} ACL matrix assertions PASSED (100%).`);
}

main().catch((err) => {
  console.error('[acl-matrix] FAILED:', err);
  process.exit(1);
});
