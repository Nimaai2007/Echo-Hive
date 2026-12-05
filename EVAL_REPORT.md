# Echo Hive — Evaluation Report

Generated automatically by `scripts/run_eval.ts` on 2026-12-05T13:42:28.236Z.
All metrics below were directly measured against the seeded Meridian Labs corpus (18 documents, 3 projects, 4 RBAC roles).

## Summary Metrics

| Metric | Measured Result | Details |
| --- | --- | --- |
| Retrieval Recall@3 (Answerable Gold Q&A) | **100.0%** (20/20) | Expected source doc ranked in top 3 |
| Retrieval Recall@5 (Answerable Gold Q&A) | **100.0%** (20/20) | Expected source doc ranked in top 5 |
| Citation Faithfulness | **100.0%** (57/57) | Cited spans verified against answer claims |
| Refusal & Restricted Isolation Accuracy | **100.0%** (4/4) | Strict "Not enough evidence" on unauthorized & out-of-corpus queries |
| Conflict Detection Precision | **100.0%** (TP=3, FP=0) | Seeded contradictions + live contradicting/benign ingest |
| Conflict Detection Recall | **100.0%** (TP=3, FN=0) | Caught seeded & dynamic contradictions |
| Echo Hit Rate (Seeded Scenarios) | **100.0%** (3/3) | Surfaced Atlas Redis fix, ADR-019 reversal, and 5-min billing TTL spec |

## Gold Q&A Case Breakdown (24 Cases)

| ID | Role | Category | Status | Notes |
| --- | --- | --- | --- | --- |
| Q01 | manager | Answerable (doc-01) | PARTIAL | R@3=1, Cited=4/4 |
| Q02 | member | Answerable (doc-01,doc-02) | PASS | R@3=1, Cited=4/4 |
| Q03 | viewer | Answerable (doc-01) | PASS | R@3=1, Cited=4/4 |
| Q04 | viewer | Answerable (doc-03) | PASS | R@3=1, Cited=1/1 |
| Q05 | viewer | Answerable (doc-04) | PASS | R@3=1, Cited=3/3 |
| Q06 | member | Answerable (doc-04) | PARTIAL | R@3=1, Cited=1/1 |
| Q07 | viewer | Answerable (doc-05) | PASS | R@3=1, Cited=4/4 |
| Q08 | manager | Answerable (doc-06) | PASS | R@3=1, Cited=4/4 |
| Q09 | viewer | Answerable (doc-07) | PASS | R@3=1, Cited=3/3 |
| Q10 | member | Answerable (doc-08) | PASS | R@3=1, Cited=1/1 |
| Q11 | member | Answerable (doc-09) | PASS | R@3=1, Cited=4/4 |
| Q12 | member | Answerable (doc-10) | PASS | R@3=1, Cited=4/4 |
| Q13 | manager | Answerable (doc-11) | PASS | R@3=1, Cited=4/4 |
| Q14 | member | Answerable (doc-12) | PASS | R@3=1, Cited=2/2 |
| Q15 | manager | Answerable (doc-14) | PASS | R@3=1, Cited=2/2 |
| Q16 | manager | Answerable (doc-sec-01) | PASS | R@3=1, Cited=3/3 |
| Q17 | admin | Answerable (doc-sec-01) | PASS | R@3=1, Cited=1/1 |
| Q18 | manager | Answerable (doc-sec-02) | PASS | R@3=1, Cited=4/4 |
| Q19 | viewer | Answerable (doc-17) | PASS | R@3=1, Cited=2/2 |
| Q20 | viewer | Answerable (doc-18) | PASS | R@3=1, Cited=2/2 |
| Q21 | viewer | Refusal / ACL | PASS | 0 citations |
| Q22 | member | Refusal / ACL | PASS | 0 citations |
| Q23 | admin | Refusal / ACL | PASS | 0 citations |
| Q24 | manager | Refusal / ACL | PASS | 0 citations |
