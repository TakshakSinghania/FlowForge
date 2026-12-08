# Implementation Plan

## Environment (verified 2026-12-08)

| Tool | Version | Notes |
|---|---|---|
| macOS | 27.2.1, Apple M5, 10 cores, 16 GB | |
| Node.js | 26.14.0 | npm 11.21.3; no pnpm or yarn |
| PostgreSQL | 16.15 (Homebrew `postgresql@16`) | running as a brew service; peer auth as the current user |
| Redis | 8.10.2 (Homebrew) | running as a brew service on port 6379 |

FlowForge creates its own databases (`flowforge`, `flowforge_test`) and uses its own Redis
logical databases: 2 for dev and 3 for test, under the key prefix `ff:`. It touches no other
existing database or Redis keyspace.

## Required local dependencies

```bash
brew install node postgresql@16 redis
brew services start postgresql@16
brew services start redis
npm install                     # workspace dependencies only, no global installs
npx playwright install chromium # E2E tests only
```

## Repository layout

```
apps/api          Express REST + Socket.IO gateway
apps/worker       worker process + registered demo handlers
apps/scheduler    control plane: outbox dispatcher, cron, reaper, reconciler, health, retention
apps/web          React dashboard + landing page
packages/shared   Zod schemas, state machine, priority, retry math, DAG validation, job catalog
packages/db       Prisma schema, migrations, client
packages/core     job engine shared by backend processes (queue, transitions, outbox, workflows, events)
packages/sdk      TypeScript SDK (fetch based, zero runtime deps)
examples/         integration example using the SDK
scripts/          seed, demo workload, benchmark
tests/            cross-process concurrency tests + Playwright E2E
docs/             architecture & decision records
```

## Phases and exit criteria

| Phase | Scope | Exit criteria (verified, not assumed) |
|---|---|---|
| 0 | Architecture docs | ARCHITECTURE, ENGINEERING_DECISIONS, DATABASE, this plan |
| 1 | Workspaces, tsconfig, Prisma schema and migration, transition trigger, env validation, logging, `/healthz` and `/readyz` | migration applies to a fresh DB; the API answers health checks; typecheck passes |
| 2 | Register, login, logout, me, sessions, orgs, projects, API keys, audit log | Supertest integration tests pass, cross-project access included |
| 3 | Job create and bulk, outbox, dispatcher, Redis queue, claim, worker execution, completion | a submitted job reaches `COMPLETED` through separate processes in an integration test |
| 4 | Priorities, retries and backoff, idempotency, cancel, timeout, DLQ, heartbeats, reaper, reconciler, graceful shutdown | unit and concurrency tests for each feature |
| 5 | Redis → Socket.IO bridge, rooms, batching, reconnect reconciliation | socket integration test: events reach their own project only |
| 6 | Delayed jobs, cron schedules, workflows (DAG, parallel steps, fail-fast, cancel) | scheduler duplicate test, workflow ordering tests |
| 7 | SDK, OpenAPI spec, example project | the example runs against the live API |
| 8 | Dashboard: every page wired to real APIs | RTL tests, manual pass in the browser |
| 9 | Full test suite, lint, typecheck, build | all green, results recorded in TESTING.md |
| 10 | Benchmarks, production config, deployment docs | BENCHMARKS.md holds measured numbers |
| 11 | Final audit | FINAL_AUDIT.md |

## Major engineering risks

| Risk | Mitigation |
|---|---|
| Double execution across workers | PostgreSQL compare-and-set claim plus `lease_version` fencing on every write; concurrency test with 8 workers racing over 500 jobs |
| Job lost between PostgreSQL and Redis | transactional outbox plus reconciler; test with a forced `FLUSHDB` |
| Zombie worker writes after its lease expired | fenced writes; test that a stale lease token's completion is rejected |
| Duplicate cron jobs with several schedulers | `SKIP LOCKED` plus a unique idempotency key; test with 3 concurrent ticks |
| Premature workflow step | dependency counter decremented under a row lock inside the completion transaction; test with a diamond DAG and parallel completions |
| Event floods to the browser | per-room batching every 250 ms; the client invalidates queries instead of patching state |
| Unbounded table growth | retention sweeper; indexes sized for the hot paths |
| Prisma interactive transactions plus raw `SKIP LOCKED` | raw SQL with tagged templates only, never string concatenation |
| Flaky timing-based tests | poll real database state with deadlines instead of fixed sleeps |

## Testing strategy

* **Unit.** Vitest, pure functions in `packages/shared` and `packages/core`.
* **Integration.** Supertest against the real Express app, with the real `flowforge_test`
  database and Redis db 3. Tables are truncated between files (test DB only).
* **Concurrency.** Several worker engines in one test process with separate connections. The
  crash test spawns a real child worker process and kills it with SIGKILL.
* **Frontend.** React Testing Library with a mocked fetch layer, for components only.
* **End-to-end.** Playwright against real API, worker, scheduler and web processes.
