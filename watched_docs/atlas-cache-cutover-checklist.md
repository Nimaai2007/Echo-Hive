# Atlas v3.4 Billing Cache Cutover Checklist

Owner: Elena Rostova
Project: Project Atlas
Date: 2026-12-04

## Decision Summary
Before the December 12 Atlas v3.4 billing cutover, the gateway team will enforce a 300-second maximum TTL for billing-quota keys and isolate static catalog lookups into a separate Redis namespace with a 3600-second TTL.

## Operational Guardrails
- Canary traffic starts at 5% for 30 minutes before expanding to 25% and 100%.
- Roll back automatically if billing overage leakage exceeds 0.5% or gateway p99 latency crosses 120ms.
- Keep audit trails immutable across every cutover stage.
