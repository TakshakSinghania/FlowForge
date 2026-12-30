# Testing

Everything below was run on 2026-12-08 on the development machine (Apple M5, 10 cores, 16 GB, macOS 27.2,
Node 26.14, PostgreSQL 16.15, Redis 8.10). The counts are copied from the actual runs, not estimated.

## How to run

```bash
npm run db:setup          # once: creates flowforge_test and applies migrations
npm test                  # unit + integration + web (Vitest projects)
npm run test:unit         # pure logic, no services
npm run test:integration  # needs PostgreSQL + Redis running; uses flowforge_test and Redis db 3 only
npm run test:web          # React Testing Library in jsdom
npm run test:e2e          # Playwright against the running stack (starts `npm run dev` if needed)
npm run typecheck         # every workspace + scripts/tests/e2e
npm run lint
```

* **Isolation.** Integration tests refuse to run unless the database name ends in `_test`. They truncate
  only that database and delete only `fft:`-prefixed keys in Redis db 3, so development data is never
  touched.
* **Order.** Integration files run one at a time (`fileParallelism: false`) because they share the test
  database.
* **E2E browser.** The E2E test uses the locally installed Google Chrome (`channel: "chrome"`), so no
  browser download is needed.

## Automatic checks

`.github/workflows/ci.yml` runs on every pull request and on every push to `main`. One job runs lint, the
type check and the build. The other runs the unit, integration and web tests against PostgreSQL 16 and
Redis 7. The Playwright test is not part of it; run it locally.

## Latest results

| Suite | Files | Tests | Result |
|---|---|---|---|
| Unit (`*.unit.test.ts`) | 7 | 38 | all passed |
| Integration (`*.int.test.ts`) | 7 | 72 | all passed |
| Web (`apps/web/src/**/*.test.{ts,tsx}`) | 4 | 17 | all passed |
| **Vitest total** | **18** | **127** | **all passed** (about 45 s) |
| Playwright E2E | 1 | 1 | passed; also passed `--repeat-each 3` (3/3) |
| `npm run typecheck` | | | 0 errors |
| `npm run lint` | | | 0 problems |
| `npm run build` | | | API, worker and scheduler bundles plus web build succeed; built bundles start and report `/readyz` ok |

No tests are skipped, retried or marked flaky.

## What is covered

**Unit** (`packages/shared`, `packages/sdk`, `apps/api`)
* **State machine:** every allowed and forbidden transition, terminal states, and reachability.
* **Retry policy:** exponential, linear and fixed delays, the cap, the retry / dead-letter / fail
  decision, and fresh budgets after a manual retry.
* **Priority scores:** earliest-deadline-first ordering, FIFO within one priority, and anti-starvation
  (a LOW job runs before CRITICAL work that arrives more than 120 s after it).
* **DAG validation:** cycles, duplicate keys, unknown dependencies, levels.
* **Payload and schema validation:** the 64 KB byte limit, the handler catalog, and that partial schedule
  updates don't reset defaults.
* **SDK HTTP client:** retries only safe requests (on 5xx and 429), request timeout, error mapping with
  code and request ID.
* **Password hashing, API key format, and the authorization policy** (members vs admins vs owners vs API
  keys).
* **Secret redaction** at any depth.

**Integration** (real PostgreSQL + Redis, real worker and scheduler code)
* **Lifecycle** (`tests/lifecycle.int.test.ts`)
  * The full CREATED → QUEUED → RUNNING → COMPLETED path, with the execution recorded.
  * Exponential backoff timing and retry history.
  * Dead-lettering, then a manual retry with a fresh budget.
  * Non-retryable failures.
  * Timeouts.
  * Cancelling a running job: the handler is aborted and its late result is not recorded.
  * Delayed jobs, priority under backlog, and graceful shutdown releasing jobs without charging an attempt.
* **Concurrency and failure** (`tests/concurrency.int.test.ts`)
  * 6 workers × 4 slots drain 600 jobs with zero double execution.
  * Duplicate queue entries still execute once.
  * Concurrent submissions are dispatched exactly once.
  * A worker process killed with `SIGKILL` has its job recovered via lease expiry.
  * A zombie worker's late result is fenced out.
  * Concurrent reapers process an expired lease once.
  * Racing retry, cancel and complete requests always end in one consistent state.
  * A 10-parent workflow fan-in starts exactly once, a failing step cancels its unstarted siblings, and
    workflow state survives a full outage.
* **Schedules** (`tests/schedules.int.test.ts`)
  * Cron and timezone validation, and evaluation in the schedule's own zone.
  * Five concurrent schedulers create exactly one job per slot.
  * RUN_ONCE vs SKIP after downtime, and pause/resume.
  * The scheduler service fires a schedule end to end.
* **Realtime** (`tests/realtime.int.test.ts`)
  * Unauthenticated sockets are rejected, and so is a foreign Origin carrying a valid cookie.
  * Project isolation between users, and API-key sockets.
  * Burst batching and duplicate collapsing.
  * Re-subscription after a dropped connection.
* **REST API** (`apps/api/test/api.int.test.ts`, 21 tests)
  * Registration and login, plus CSRF origin rejection.
  * Project isolation (404 for foreign IDs).
  * Role checks.
  * API keys: shown once, revoked, scoped to their project.
  * Idempotency-Key replay, bulk create, cursor pagination, filters and search.
  * Bulk actions, the dead-letter summary, analytics.
  * Rate limiting, including fake-token rotation.
  * Login, register and logout posted from a foreign origin are refused (login and logout CSRF).
  * Request IDs and security headers.
* **SDK against the real API** (`tests/sdk.int.test.ts`): create/wait/logs, idempotency, bulk create with
  cursor iteration, cancel and retry, workflows, schedules, typed errors.
* **Engine** (`packages/core/test/engine.int.test.ts`)
  * The database transition guard accepts exactly the TypeScript transition table.
  * The outbox is atomic with the job, rolls back when the Redis push fails, makes duplicate delivery
    harmless, and lets concurrent dispatchers deliver each event exactly once.
  * The queue reconciler restores jobs after Redis loses its data.
  * Concurrent submissions with one idempotency key create one job, scoped per project.

**Web** (React Testing Library, mocked `fetch` and `socket.io-client`)
* **Auth:** login shows the server's error, and registration validates fields before calling the API.
* **Dashboard:** renders metrics and the system health summary from the analytics API.
* **System health** (`lib/health.test.ts`): idle, no workers, unhealthy workers, backlog, and elevated
  failure rate.
* **Jobs list:** status filter goes to the API and the URL; bulk retry sends the selected IDs.
* **Job detail:** retry on a dead-lettered job, cancel on a running job, log level filter.
* **Realtime hook:** subscribes on connect, refetches only the affected queries, shows reconnecting, and
  reconciles everything after a reconnect.
* **Workflow builder and detail:** cycle prevention, the submitted graph matches the drawn one, step
  details.

**End-to-end** (`e2e/job-lifecycle.spec.ts`, real browser and real stack)
* Register → create project → create API key → submit a job with the key over HTTP (no cookies) → the job
  page turns dead-lettered live → its error and handler logs are visible → retry from the UI → it completes
  on attempt 2 with its result shown.
* Cancellation: a 30 s job submitted with the key is cancelled from its page while running.
* The Queues page shows the dispatch pipeline and job types; the Workers page lists a live worker.
* Each run registers a fresh `@flowforge.test` account and an `afterEach` hook deletes it and everything it
  created (`e2e/cleanup.ts` refuses any other email domain), so repeated runs leave no test data.

## Manual verification

Done in the browser on 2026-12-08 against the running stack:
* Landing, registration, project creation.
* The dashboard with live metrics and charts.
* Submitting 12 jobs from the New job dialog and watching them go Retrying → Completed without a reload.
* Job detail: timeline, logs, result.
* Building a workflow by dragging an edge; cycle rejection; running it and seeing all 5 steps complete.
* Creating a schedule with live cron validation (an invalid expression shows the server's parser error).
* Creating an API key (shown once) and using it from outside the dashboard; a request without a key
  gets 401.
* Dead letter grouping and bulk retry; the workers page; the docs page with the live OpenAPI reference.

## Not covered

* **Load beyond one machine.** See [BENCHMARKS.md](BENCHMARKS.md). The benchmark measures throughput and
  correctness (duplicates, unfinished jobs) but isn't part of `npm test`.
* **Network partitions between processes and Redis or PostgreSQL** are not simulated. Process crashes
  (`SIGKILL`), stalls (zombie workers) and full outages are.
* **Cross-browser testing.** The E2E test runs in Chrome only.
* **Visual regression.** There are no screenshot comparisons.
