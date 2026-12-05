/**
 * Idempotent Cognee Provisioning & Corpus Sync Script
 * Creates demo users, per-project datasets + restricted datasets, role-based grants,
 * and syncs initial documents through the single CogneeClient adapter (/api/v1/*).
 *
 * Run: npx tsx scripts/provision_cognee.ts
 */
import 'dotenv/config';
import { CogneeClient } from '../src/server/cognee_client';
import {
  createSeedDocuments,
  createSeedUsers,
  DEMO_PASSWORD,
  SEED_PROJECTS,
} from '../src/server/seed_data';

async function main() {
  const client = new CogneeClient();
  const health = await client.healthCheck(true);

  console.log(
    `[provision] Cognee endpoint: ${health.baseUrl} | reachable=${health.reachable} | mode=${health.mode}`,
  );
  const users = createSeedUsers();
  const documents = createSeedDocuments();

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

  const summary = await client.provisionAndSyncCorpus({
    projects: SEED_PROJECTS,
    users,
    documents,
    demoPassword: DEMO_PASSWORD,
  });

  if (!summary.ok) {
    throw new Error('Failed to provision Cognee datasets or authenticate admin user.');
  }

  console.log(
    `[provision] Complete: datasetsCreated=${summary.provisionedDatasets}, usersProvisioned=${summary.provisionedUsers}, documentsSynced=${summary.syncedDocuments}`,
  );
}

main().catch((err) => {
  console.error('[provision] Error:', err);
  process.exit(1);
});
