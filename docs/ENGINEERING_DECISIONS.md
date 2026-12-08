# Engineering Decisions

Each entry gives the decision, the alternatives considered, and why.

## ED-1 PostgreSQL is the source of truth; Redis is a rebuildable index

* **Decision.** Every job, execution, workflow and schedule lives in PostgreSQL. Redis holds
  only job IDs ordered for dispatch, plus pub/sub.
* **Alternative.** Redis as the primary job store, as in BullMQ-style systems.
* **Why.** Redis persistence (RDB, AOF with `everysec`) can lose acknowledged writes, and
  managed Redis tiers often turn persistence off entirely. A reconciler rebuilds Redis
  membership from PostgreSQL, so losing Redis delays jobs but never loses one. The cost is one
  extra PostgreSQL write per state change. The benchmarks measure what that costs.

## ED-2 Custom queue on Redis primitives instead of BullMQ

* **Decision.** Two ZSETs, one Lua promotion script, and `BZPOPMIN`.
* **Why.** BullMQ would bring its own state machine, retries and job storage in Redis. That
  conflicts with ED-1: two state machines would need reconciling. The core queue here is about
  150 lines, and its correctness properties (fencing, outbox, reconciliation) are explicit and
  tested.

## ED-3 Earliest-deadline-first priority (virtual deadline = enqueue time + slack)

See ARCHITECTURE §4.

* **Rejected: strict priority.** It starves low-priority work.
* **Rejected: weighted round-robin.** It's fair on average but promises no bound on any one
  job's wait.
* **Why EDF.** It is one ZSET, starvation is bounded, and the bound is simple to explain and to
  test.
* **Trade-off.** Ordering is approximate across priorities: a NORMAL job enqueued 31 s before a
  CRITICAL job still runs first. That is the intent.

## ED-4 Fencing tokens over Redis locks (Redlock)

* **Decision.** The claim is a PostgreSQL compare-and-set that increments `lease_version`.
  Every later write includes that version.
* **Why.** A Redis lock can expire while its holder is paused, and then two holders both
  believe they own the job. A fencing token checked by the store that records the result
  (PostgreSQL) makes the stale holder's writes fail, wherever its lock stands.

## ED-5 The transactional outbox holds its transaction open across the Redis push

* **Decision.** The dispatcher marks jobs `QUEUED` and outbox rows delivered in the same
  transaction it pushes to Redis in, and commits only after the push succeeds.
* **Alternative.** Commit first, then push. A crash in between would leave jobs `QUEUED` but not
  in Redis, and recovery would rest entirely on the reconciler.
* **Cost.** A worker can pop a job before the commit is visible. It sees `CREATED` and re-adds
  the job with a 1 s delay. That race is narrow (milliseconds) and is covered by a test.

## ED-6 LISTEN/NOTIFY wakes the dispatcher; polling is only a fallback

* **Why.** It avoids polling the database every few milliseconds. The 2 s fallback poll covers a
  lost NOTIFY (NOTIFY is not durable) and dispatcher restarts.
* **Implementation.** LISTEN uses `pg` directly, because Prisma doesn't support it.

## ED-7 Shared worker fleet running registered handlers

* **Decision.** Workers are platform processes that run handlers compiled into
  `apps/worker`. They serve every project.
* **Alternative.** Customers run their own workers through the SDK, as Temporal and Inngest do.
  That needs a pull API over HTTP, and long-polling, and worker authentication.
* **Why.** It keeps the security boundary simple (no untrusted code), and the orchestration
  under test is real either way. The SDK covers job submission and management, not
  customer-hosted workers. This is a documented limitation.

## ED-8 Cookie sessions for the dashboard, hashed bearer keys for machines

* **Sessions.** An opaque random token in an `HttpOnly`, `SameSite=Lax`, `Secure`-in-production
  cookie. Only its SHA-256 hash is stored, so a database leak doesn't expose live sessions.
  Logout deletes the row, which revokes the session at once; JWTs can't be revoked that way.
  Expiry is 7 days, sliding; activity refreshes it at most once an hour.
* **Passwords.** Node's built-in `crypto.scrypt` (N=16384, r=8, p=1, 16-byte salt), compared
  with `timingSafeEqual`. There is no native dependency to build.
* **API keys.** `ff_<32 random bytes base62>`, stored as SHA-256. Plain SHA-256 is enough here
  because keys are high-entropy random strings, not human passwords, and it keeps the lookup an
  O(1) indexed equality. The first 12 characters are kept for display.

## ED-9 One route set for SDK and dashboard

* **Decision.** `/api/v1/jobs` serves both. An API key implies its project; a session must send
  `X-Project-Id`, and membership is checked on each request.
* **Why.** This avoids two parallel route trees with the same logic.

## ED-10 Workflows are runs, not saved templates

* **Decision.** `POST /workflows` takes the DAG and starts a run. The UI's "Run again" clones a
  past run's definition.
* **Why.** Saved templates and versioning are product features, not orchestration. The
  orchestration itself (dependency counting, parallelism, fail-fast, cancellation, recovery) is
  complete.

## ED-11 Workflow failure is fail-fast and terminal

* **Decision.** A step that permanently fails marks the workflow `FAILED` and cancels the steps
  still pending. Recovery means re-running the workflow; individual step jobs of a failed
  workflow can't be retried by hand.
* **Why.** Partial resumption would need to recompute dependency counts and reopen cancelled
  descendants, which multiplies the valid transitions. Step-level automatic retries handle
  transient failures.

## ED-12 Database-level transition guard

* **Decision.** A `BEFORE UPDATE` trigger on `jobs` rejects status transitions missing from the
  table in `packages/shared/src/state-machine.ts`. An integration test runs every invalid pair
  against the trigger.
* **Why.** It guards against code paths, migrations and manual SQL that bypass
  `transitionJob()`. The table is duplicated in SQL, and the test keeps the two copies in step.

## ED-13 Monorepo with npm workspaces, apps run through `tsx`, built with `tsup`

* **Why npm workspaces.** pnpm isn't installed, and the rules say no unnecessary global
  installs. npm workspaces are enough.
* **Why the build.** Packages export TypeScript source. Apps are bundled for production with
  `tsup`, workspace code inlined and node_modules left external.
* **Checks.** Type checking is `tsc --noEmit` per package, plus a root `tsconfig.json` for `scripts/`,
  `tests/` and `e2e/`.
* **Bundling.** One shared `tsup.app.config.ts` inlines `@flowforge/*` source and keeps every npm package
  external (`skipNodeModulesBundle`). Bundling transitive CommonJS dependencies such as `pg` into ESM broke
  at runtime ("Dynamic require of events"). That failure was found by actually starting the built bundles.

## ED-14 Toolchain versions

* **TypeScript 6.0.** Not 7.x, because `typescript-eslint` supports TypeScript below 6.1.
* **Vite 8 and Vitest 4.** The project first pinned Vite 7. But Vitest 4 itself depends on Vite 8, so
  the web app ended up with two Vite copies, and plugin types from one didn't match the other's
  `defineConfig`. One Vite (8.4) for everything fixed it; `@vitejs/plugin-react` 5.2 works with it.
* **Prisma 7.10.1.** The latest stable; `latest` on npm points at an 8.0 release candidate.

## ED-15 Real-time events are hints; REST is the truth

* **Decision.** Socket events invalidate queries instead of patching the cache.
* **Why.** Missed or out-of-order events can't corrupt the UI, and reconnect reconciliation is
  just "invalidate everything". Events are batched every 250 ms per project, so a 10k-job burst
  produces a few messages per second instead of 30k.

## ED-16 Execution logs in PostgreSQL with retention

* **Decision.** Handler logs (`ctx.log`) are buffered per execution and inserted in one batch
  when the attempt ends. They are redacted (keys matching
  `password|secret|token|key|authorization|cookie`), capped at 200 lines and 2 KB per line, and
  kept 14 days.
* **Alternative.** A log store such as Loki is the production-grade choice. It is out of scope
  here.

## ED-17 Pin the database session to UTC

* **Problem.** With `@prisma/adapter-pg`, `timestamptz` values came back shifted by the server's local
  offset (+5:30 on the development machine). Job timestamps, backoff deadlines and analytics buckets were
  all off.
* **Decision.** Every connection is opened with `options: "-c TimeZone=UTC"`
  (`packages/db/src/index.ts`). The application only ever deals in UTC instants. Time zones matter only for
  cron evaluation, which uses the schedule's own `timezone` explicitly.

## ED-18 Rate limiting keys on client IP, never on unverified credentials

* **Context.** The limiter runs before authentication, so it applies to garbage requests too. An earlier
  version keyed buckets by the bearer token prefix. A client could rotate made-up tokens to get fresh
  buckets and bypass the IP limit.
* **Decision.** Key on `req.ip` only, and set `TRUST_PROXY` behind load balancers. A regression test sends
  a fake token after the limit is hit and expects 429.
* **Trade-off.** Legitimate high-volume clients behind one NAT share a budget. `RATE_LIMIT_PER_MINUTE` is
  configurable, and bulk endpoints exist for high volume.
