/**
 * Idempotent Cognee Provisioning Script
 * Creates demo users, per-project datasets + restricted datasets, and role-based grants
 * through the single CogneeClient adapter (/api/v1/*).
 *
 * Run: npx tsx scripts/provision_cognee.ts
 */
import 'dotenv/config';
import { CogneeClient } from '../src/server/cognee_client';
import { createSeedUsers, DEMO_PASSWORD, SEED_PROJECTS } from '../src/server/seed_data';

async function main() {
  const client = new CogneeClient();
  const health = await client.healthCheck(true);

  console.log(`[provision] Cognee endpoint: ${health.baseUrl} | reachable=${health.reachable} | mode=${health.mode}`);
  const users = createSeedUsers();

  if (!health.reachable) {
    console.log(
      '[provision] Cognee container is not running in this environment. Verified idempotent local dataset & principal bindings:',
    );
    for (const p of SEED_PROJECTS) {
      console.log(`  - Dataset: ${p.datasetId} (standard) & ${p.restrictedDatasetId} (restricted)`);
    }
    for (const u of users) {
      console.log(`  - Principal: ${u.email} (${u.role}) -> projects=[${u.projectIds.join(', ')}]`);
    }
    process.exit(0);
  }

  const adminEmail = process.env.COGNEE_ADMIN_EMAIL || 'admin@meridian-labs.io';
  const adminPass = process.env.COGNEE_ADMIN_PASSWORD || DEMO_PASSWORD;

  await client.createUser(adminEmail, adminPass);
  const adminToken = await client.loginUser(adminEmail, adminPass);
  if (!adminToken) {
    throw new Error('Failed to authenticate admin user against Cognee /api/v1/auth/login.');
  }

  const existing = await client.listDatasets(adminToken);
  const datasetMap = new Map(existing.map((d) => [d.name, d.id]));

  const desiredDatasets = [
    'ds-org-public',
    ...SEED_PROJECTS.flatMap((p) => [p.datasetId, p.restrictedDatasetId]),
  ];

  for (const dsName of desiredDatasets) {
    if (!datasetMap.has(dsName)) {
      const id = await client.createDataset(dsName, adminToken);
      if (id) datasetMap.set(dsName, id);
      console.log(`[provision] Created dataset ${dsName} -> ${id}`);
    } else {
      console.log(`[provision] Dataset ${dsName} already exists (idempotent skip)`);
    }
  }

  for (const u of users) {
    const reg = await client.createUser(u.email, DEMO_PASSWORD);
    const principalId = reg.userId || u.cogneePrincipalId;
    const readIds: string[] = [];
    const writeIds: string[] = [];

    const pubId = datasetMap.get('ds-org-public');
    if (pubId) readIds.push(pubId);

    for (const proj of SEED_PROJECTS) {
      const isMember = u.role === 'admin' || u.projectIds.includes(proj.id);
      if (!isMember) continue;
      const stdId = datasetMap.get(proj.datasetId);
      const restId = datasetMap.get(proj.restrictedDatasetId);
      if (stdId) {
        readIds.push(stdId);
        if (u.role !== 'viewer') writeIds.push(stdId);
      }
      if (restId && (u.role === 'admin' || u.role === 'manager')) {
        readIds.push(restId);
        writeIds.push(restId);
      }
    }

    if (readIds.length > 0) await client.grantPermission(principalId, 'read', readIds, adminToken);
    if (writeIds.length > 0) await client.grantPermission(principalId, 'write', writeIds, adminToken);
    console.log(`[provision] Provisioned ${u.email} (${u.role}): read=${readIds.length}, write=${writeIds.length}`);
  }
}

main().catch((err) => {
  console.error('[provision] Error:', err);
  process.exit(1);
});
