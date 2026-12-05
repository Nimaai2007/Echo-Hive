# Beacon Relay Redis Connection Pool Runbook

Owner: Marcus Chen
Project: Project Beacon
Date: 2026-12-04

## Recurring Issue Notes
During flash-sale webhook bursts, Beacon worker pools configured with maxConnections=10 stall with ETIMEDOUT errors while waiting for Redis sockets.

## Applied Mitigation
Adopt the Project Atlas PM-2026-014 Redis pool profile:
- Increase pool maxConnections from 10 to 64.
- Set idleTimeoutMs to 15000ms.
- Gate outbound dispatch workers with a 48-permit backpressure semaphore so burst queues degrade smoothly instead of timing out.
