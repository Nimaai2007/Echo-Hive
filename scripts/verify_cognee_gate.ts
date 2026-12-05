/**
 * Build-Time Verification Gate Script (Section 3 of Spec)
 * Tests checks (a)–(e) against CogneeClient and records pass/fallback status.
 *
 * Run: npx tsx scripts/verify_cognee_gate.ts
 */
import 'dotenv/config';
import { cogneeClient } from '../src/server/cognee_client';
import { EchoHiveEngine } from '../src/server/engine';
import { llmClient } from '../src/server/llm_client';

async function main() {
  const engine = new EchoHiveEngine();
  const manager = engine.getUserByEmail('elena.manager@meridian-labs.io')!;
  const viewer = engine.getUserByEmail('priya.viewer@meridian-labs.io')!;
  const member = engine.getUserByEmail('marcus.member@meridian-labs.io')!;

  const results: Array<{ check: string; status: 'PASS' | 'FALLBACK_PASS' | 'FAIL'; detail: string }> = [];

  // (a) One dataset per project isolates data
  const atlasOnly = await cogneeClient.search({
    user: manager,
    query: 'NordicLedger acquisition budget',
    documents: engine.documents,
    datasetFilter: ['ds-project-atlas'],
  });
  const chimeraRestricted = await cogneeClient.search({
    user: manager,
    query: 'NordicLedger acquisition budget',
    documents: engine.documents,
    datasetFilter: ['ds-project-chimera-restricted'],
  });
  results.push({
    check: '(a) Dataset isolation per project',
    status: atlasOnly.hits.length === 0 && chimeraRestricted.hits.length > 0 ? 'PASS' : 'FAIL',
    detail: `ds-project-atlas hits=${atlasOnly.hits.length}, ds-project-chimera-restricted hits=${chimeraRestricted.hits.length}`,
  });

  // (b) User with no grant gets zero results; user with read gets results
  const viewerSearch = await cogneeClient.search({
    user: viewer,
    query: 'NordicLedger acquisition budget SOC2 audit',
    documents: engine.documents,
  });
  const managerSearch = await cogneeClient.search({
    user: manager,
    query: 'NordicLedger acquisition budget SOC2 audit',
    documents: engine.documents,
  });
  results.push({
    check: '(b) Zero results without grant vs results with read grant',
    status: viewerSearch.hits.length === 0 && managerSearch.hits.length > 0 ? 'PASS' : 'FAIL',
    detail: `viewer hits=${viewerSearch.hits.length} (denied=${viewerSearch.deniedCount}), manager hits=${managerSearch.hits.length}`,
  });

  // (c) Retrieval returns usable source references
  const memberSearch = await cogneeClient.search({
    user: member,
    query: 'Redis pool maxConnections semaphore backpressure',
    documents: engine.documents,
  });
  const hasSourceRefs =
    memberSearch.hits.length > 0 &&
    memberSearch.hits.every((h) => Boolean(h.docId && h.docTitle && h.uri && h.span.length > 20));
  results.push({
    check: '(c) Retrieval returns usable source references',
    status: hasSourceRefs ? 'PASS' : 'FAIL',
    detail: `hits=${memberSearch.hits.length}, topDoc=${memberSearch.hits[0]?.docId || 'none'}`,
  });

  // (d) Extraction quality on sample docs
  const sampleDoc = engine.documents.find((d) => d.id === 'doc-04')!;
  const extracted = await llmClient.extractMemoryUnits(sampleDoc.title, sampleDoc.content, sampleDoc.author);
  const extractionOk =
    extracted.length > 0 &&
    extracted[0].type === 'decision' &&
    extracted[0].topic === 'Auth Session Architecture' &&
    extracted[0].sourceSpan.length > 20;
  results.push({
    check: '(d) Extraction quality on sample ADR document',
    status: extractionOk ? 'PASS' : 'FAIL',
    detail: `extracted=${extracted.length}, type=${extracted[0]?.type}, topic="${extracted[0]?.topic}"`,
  });

  // (e) Pinned Cognee image / adapter REST reachability
  const health = await cogneeClient.healthCheck(true);
  results.push({
    check: '(e) Pinned Cognee REST service (cognee/cognee:1.6.11) or fallback behind same adapter',
    status: health.reachable ? 'PASS' : 'FALLBACK_PASS',
    detail: health.detail,
  });

  console.log('\n=== Echo Hive Build-Time Verification Gate ===');
  for (const r of results) {
    console.log(`[${r.status}] ${r.check} — ${r.detail}`);
  }
  const failed = results.filter((r) => r.status === 'FAIL');
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
