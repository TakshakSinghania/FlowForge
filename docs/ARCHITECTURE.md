# FlowForge Architecture

FlowForge is a background job and workflow platform built from five processes that share two
stores. PostgreSQL holds the truth. Redis holds the queue and moves events between processes.
If the two ever disagree, PostgreSQL wins and Redis gets rebuilt from it.

## 1. Components

```mermaid
flowchart LR
  subgraph Clients
    WEB[Web dashboard<br/>React + Vite]
    SDK[TypeScript SDK /<br/>cURL / any HTTP client]
  end

  subgraph API["apps/api (stateless, N replicas)"]
    REST[REST /api/v1<br/>Express + Zod]
    WS[Socket.IO gateway<br/>project rooms]
  end

  subgraph CP["apps/scheduler (control plane, N replicas)"]
    DISP[Outbox dispatcher]
    CRON[Cron scheduler]
    REAP[Lease reaper]
    RECON[Queue reconciler]
    HM[Worker health monitor]
    RET[Retention sweeper]
  end

  subgraph WK["apps/worker (N processes x C concurrency)"]
    FETCH[Fetch loop]
    EXEC[Executor slots]
    HB[Heartbeat + lease renewal]
  end

  PG[(PostgreSQL<br/>source of truth)]
  RD[(Redis<br/>queue + pub/sub)]

  WEB -- cookie session --> REST
  WEB <-- websocket --> WS
  SDK -- API key --> REST
  REST -- tx: job + outbox --> PG
  REST -- NOTIFY outbox --> PG
  PG -- LISTEN outbox --> DISP
  DISP -- ZADD --> RD
  FETCH -- BZPOPMIN --> RD
  EXEC -- fenced CAS writes --> PG
  HB -- renew leases --> PG
  CRON -- tx: job + outbox --> PG
  REAP -- expire leases --> PG
  RECON -- re-add missing --> RD
  EXEC -- publish events --> RD
  CP -- publish events --> RD
  RD -- subscribe --> WS
```

| Process | Owns | Scales by |
|---|---|---|
| `apps/api` | HTTP and WebSocket, auth, validation, writing jobs and outbox rows | more replicas (no state of its own) |
| `apps/worker` | claiming jobs, running registered handlers, leases, heartbeats | more processes or more `WORKER_CONCURRENCY` |
| `apps/scheduler` | outbox dispatch, cron, lease reaping, Redis reconciliation, worker health, retention | more replicas (each loop uses `SKIP LOCKED` or unique keys) |
| `apps/web` | the dashboard UI | static hosting |
| `packages/core` | the job engine code shared by all three backend processes (state machine, queue, transitions, workflows) | (library) |

The API never runs a job. The most it does for a job is two inserts and a NOTIFY.

## 2. Request lifecycle

1. Every request gets a request ID: the incoming `x-request-id` header or a new UUID. The
   response echoes it and every log line for the request carries it.
2. `helmet`, CORS allow-list, a 256 KB body limit, and a Redis fixed-window rate limiter
   (keyed by API key or IP).
3. Authentication: `Authorization: Bearer ff_...` resolves to an API key, which belongs to one
   project. Otherwise the `ff_session` cookie resolves to a user, and the `X-Project-Id` header
   names the project; membership is checked on every request.
4. A Zod schema validates params, query and body. A failure returns
   `422 { error: { code: "VALIDATION_FAILED", details } }`.
5. A controller calls a service function in `packages/core` or `apps/api/src/services`. Every
   query is scoped by `projectId`, so a request for another project's resource returns 404,
   the same as one that doesn't exist.
6. Responses use one shape: `{ data, meta? }` on success,
   `{ error: { code, message, details?, requestId } }` on failure.

## 3. Job lifecycle

```mermaid
stateDiagram-v2
  [*] --> CREATED: persisted (+ outbox row, or waiting on workflow deps)
  CREATED --> QUEUED: dispatcher pushed to Redis
  CREATED --> CANCELLED: cancel / workflow failed
  QUEUED --> RUNNING: worker claim (CAS, lease, fencing token++)
  QUEUED --> CANCELLED: cancel
  RUNNING --> COMPLETED: handler ok (fenced)
  RUNNING --> RETRYING: retryable error / timeout / lease expired, attempts left
  RUNNING --> DEAD_LETTERED: retries exhausted
  RUNNING --> FAILED: non-retryable error
  RUNNING --> CANCELLED: cancel (worker aborted via pub/sub + lease check)
  RETRYING --> RUNNING: backoff elapsed, worker claim
  RETRYING --> CANCELLED: cancel
  FAILED --> QUEUED: manual retry
  DEAD_LETTERED --> QUEUED: manual retry
  CANCELLED --> QUEUED: manual retry
  COMPLETED --> [*]
```

The transition table lives in `packages/shared/src/state-machine.ts`. Every status write goes
through `transitionJob()` in `packages/core`, which runs it as a compare-and-set
(`UPDATE ... WHERE id = $1 AND status = ANY($allowedFrom)`). A PostgreSQL trigger
(`jobs_status_transition_guard`) rejects any other transition, so a stray `UPDATE` from a new
code path or a psql session fails too.

**FAILED vs DEAD_LETTERED.** Both are permanent failures, and both appear in the dead-letter
view. `FAILED` means the handler said retrying won't help (`NonRetryableError`, invalid
payload). `DEAD_LETTERED` means the job used up its retry budget on errors that might have been
transient. Either can be retried by hand, which gives the job a fresh retry budget.

## 4. Queue architecture

Redis keys (prefix `ff:`, configurable):

| Key | Type | Purpose |
|---|---|---|
| `ff:q:ready` | ZSET jobId → virtual deadline (ms) | jobs eligible now |
| `ff:q:delayed` | ZSET `slackMs\|jobId` → runAt (ms) | delayed, scheduled and backoff jobs |
| `ff:events` | pub/sub channel | job and worker events → API → Socket.IO |
| `ff:cancel` | pub/sub channel | tells the owning worker to abort a running job |
| `ff:rl:*` | string counters with TTL | rate limiting |

### Priority and fairness: virtual deadlines

Each job's score in `ff:q:ready` is `enqueueTimeMs + slack(priority)`, and workers pop the
lowest score first:

| Priority | Slack |
|---|---|
| CRITICAL | 0 s |
| HIGH | 5 s |
| NORMAL | 30 s |
| LOW | 120 s |

This is earliest-deadline-first ordering:

* **Priority changes the order.** A CRITICAL job runs ahead of every NORMAL job enqueued up to
  30 s before it.
* **Starvation is impossible.** A LOW job enqueued at time `t` has deadline `t + 120 s`, so it
  runs before any CRITICAL job enqueued after `t + 120 s`. The extra wait from priority is at
  most the slack difference, however much higher-priority work keeps arriving.
* **Popping is O(log n).** It's one `BZPOPMIN`, and an idle worker blocks on it instead of
  polling.

Strict priority (four lists, always drain the higher one) would starve LOW. Weighted round-robin
across four lists would need a Lua script, and it still can't promise an upper bound on any one
job's wait. The slack values are in `packages/shared/src/priority.ts`, and unit tests check both
the ordering and the starvation bound.

### Delayed jobs and retries

Delayed, scheduled and backoff jobs wait in `ff:q:delayed`, scored by `runAt`. Before each pop,
a worker runs one Lua script that moves up to 100 due members to `ff:q:ready`, giving each the
score `runAt + slack`. Because the move happens inside one Lua call, many workers can run
promotion at the same time without promoting a job twice. The worker's block timeout is
`min(1 s, next due time)`, so a delayed job starts within about 1 s of its due time.

The outbox dispatcher runs the same promotion on every loop and sleeps only until the next
due member. New delayed jobs and retries wake it through the outbox NOTIFY, so short backoffs
(hundreds of milliseconds) are honoured precisely instead of being rounded up to a worker's
1 s block timeout. The integration tests check retry gaps against the configured backoff.

## 5. Durable dispatch: the transactional outbox

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  participant P as PostgreSQL
  participant D as Dispatcher
  participant R as Redis
  participant W as Worker
  C->>A: POST /jobs
  A->>P: BEGIN; INSERT job(CREATED); INSERT outbox(job.enqueue); COMMIT
  A->>P: NOTIFY ff_outbox
  A-->>C: 201 {id, status: CREATED}
  P-->>D: notification (fallback: poll every 2s)
  D->>P: BEGIN; SELECT outbox ... FOR UPDATE SKIP LOCKED LIMIT 200
  D->>P: UPDATE jobs SET status=QUEUED WHERE id IN (...) AND status=CREATED
  D->>R: pipeline ZADD NX ready/delayed
  D->>P: UPDATE outbox SET delivered_at=now(); COMMIT
  W->>R: BZPOPMIN ff:q:ready
  W->>P: claim CAS (status QUEUED → RUNNING, lease_version+1)
```

What happens when each step fails:

| Crash point | Result | Recovery |
|---|---|---|
| API dies before COMMIT | nothing was written; the client gets an error and retries (an idempotency key makes the retry safe) | none needed |
| API dies after COMMIT, before NOTIFY | outbox row is pending | dispatcher's 2 s fallback poll |
| Dispatcher dies before Redis push | transaction rolls back | another dispatcher picks the row up |
| Redis push succeeds, COMMIT fails | job is in Redis, still `CREATED` in PG, outbox row still pending | a worker that pops it sees `CREATED` and re-adds it with a 1 s delay; the outbox row is dispatched again, and `ZADD NX` makes the second push a no-op |
| Worker pops, then crashes before claiming | job is `QUEUED` in PG but gone from Redis | the reconciler re-adds it |
| Redis loses all data | jobs are `QUEUED` or `RETRYING` in PG with no Redis entry | the reconciler checks membership in batches every 15 s and re-adds what's missing |

Delivery is **at-least-once**, so duplicate queue entries are normal, and the PostgreSQL claim
is what makes them harmless. A worker runs a job only if its compare-and-set
`QUEUED|RETRYING → RUNNING` updates one row. A duplicate entry claims nothing and is dropped.

## 6. Worker architecture

```mermaid
sequenceDiagram
  participant W as Worker
  participant R as Redis
  participant P as PostgreSQL
  loop fetch loop (only while a slot is free)
    W->>R: EVAL promote_due
    W->>R: BZPOPMIN ff:q:ready timeout
    W->>P: BEGIN; UPDATE job SET RUNNING, attempts+1, lease_version+1,<br/>lease_owner, lease_expires_at WHERE status IN (QUEUED,RETRYING) AND available_at<=now()<br/>INSERT job_execution; COMMIT
  end
  par every LEASE_MS/3
    W->>P: UPDATE jobs SET lease_expires_at=now()+lease WHERE (id,lease_version) IN (...) AND status=RUNNING
    Note over W: a job missing from the result was cancelled or lost → abort its AbortSignal
  and every 5s
    W->>P: UPDATE workers SET last_heartbeat_at, status, active; INSERT worker_heartbeat
  end
  W->>W: run handler(payload, ctx{signal, log, attempt, parents})<br/>under timeout
  W->>P: BEGIN; fenced UPDATE job (WHERE lease_version=v AND status=RUNNING)<br/>UPDATE execution; insert logs; advance workflow; COMMIT
  W->>R: PUBLISH ff:events
```

### Ownership and fencing

* **Lease.** `lease_owner`, `lease_expires_at` (default 30 s), renewed in one batched `UPDATE`
  every 10 s.
* **Fencing token.** `lease_version`, incremented on every claim. Every later write by the
  worker (renew, complete, fail) includes `AND lease_version = $v AND status = 'RUNNING'`.
  Suppose a worker stalls (GC pause, network partition), its lease expires, and another worker
  claims the job. The stalled worker's writes then match zero rows and are discarded, and it
  aborts the handler.
* **No double execution inside the lease.** Only one claim can win the compare-and-set for a
  given `lease_version`.

### What is guaranteed, and what isn't

* Guaranteed: at most one worker holds a valid lease on a job at a time, and only the lease
  holder's result is recorded.
* Not guaranteed: exactly-once side effects. A worker can finish an external side effect (send
  an email), then die before committing. The lease expires, and the job runs again. Handlers
  get `ctx.idempotencyKey` (`jobId`) and `ctx.attempt` so they can deduplicate downstream
  (for example, an idempotency key on the email provider's API). FlowForge does not claim
  exactly-once execution.
* A zombie handler (one whose lease was lost) keeps running until it notices
  `ctx.signal.aborted`. JavaScript can't kill an async function from outside; the zombie's
  result is fenced off, but its side effects still happen.

### Timeouts, cancellation, shutdown

* **Timeout.** Each attempt runs under `timeoutMs`. When it fires, the `AbortSignal` is set and
  the attempt fails with a retryable `TIMEOUT`.
* **Cancel.** The API moves the job to `CANCELLED` with a compare-and-set, removes it from
  Redis with `ZREM`, and publishes on `ff:cancel`. The owning worker aborts the handler at
  once; if the message is lost, the next lease renewal finds the job and aborts it. Any result
  the handler later returns is fenced off.
* **Graceful shutdown (SIGTERM/SIGINT).** The worker stops fetching and waits up to
  `SHUTDOWN_GRACE_MS` for running jobs. Jobs still running after that are released to
  `RETRYING` without counting the attempt as a failure, so another worker picks them up at
  once. The worker then marks itself `OFFLINE` and exits. A crash (SIGKILL) skips all of this;
  the reaper recovers the jobs once their leases expire.

## 7. Failure recovery (control plane loops)

| Loop | Interval | Mechanism |
|---|---|---|
| Outbox dispatcher | `LISTEN ff_outbox`, plus a poll every 2 s | `FOR UPDATE SKIP LOCKED` batches of 200 |
| Lease reaper | 5 s | `SELECT ... WHERE status='RUNNING' AND lease_expires_at < now() FOR UPDATE SKIP LOCKED`; each job goes through the normal failure path (`LOST` execution, then retry or dead-letter) |
| Reconciler | 15 s | `QUEUED`/`RETRYING` jobs untouched for 15 s; pipelined `ZSCORE` against Redis; re-add the missing |
| Worker health | 5 s | heartbeat late by more than 15 s → `UNHEALTHY`; by more than 45 s → `OFFLINE` |
| Cron | sleeps until the next due schedule (at most 5 s; woken by `NOTIFY ff_schedules`) | see §8 |
| Retention | 10 min | deletes delivered outbox rows older than 1 day, heartbeats older than 24 h, job logs older than 14 days, offline workers older than 7 days |

All loops are safe to run on several scheduler replicas at once.

## 8. Scheduling

* **One-time or delayed jobs.** Set `runAt` on the job. It goes to `ff:q:delayed`, and claims
  check `available_at <= now()` in PostgreSQL as well.
* **Recurring schedules.** A schedule has a cron expression, an IANA timezone (handled by
  `cron-parser`), `paused`, `next_run_at`, and `missed_policy`.
* **Tick.** In one transaction: lock due schedules with `FOR UPDATE SKIP LOCKED`; insert the
  job with idempotency key `sched:<scheduleId>:<slotISO>` and its outbox row; set
  `next_run_at` to the next slot after now.
* **No duplicates.** `SKIP LOCKED` keeps two schedulers from processing the same schedule. The
  unique `(project_id, idempotency_key)` index makes a duplicate job impossible even if locking
  were bypassed: the second insert fails and its transaction rolls back.
* **Downtime.** Slots missed while the scheduler was down follow `missed_policy`:
  * `RUN_ONCE` (default): run once for the latest missed slot, then resume normal timing.
  * `SKIP`: run nothing for the missed slots; jump to the next future slot.

  Missed slots are never replayed one by one. A schedule that fires every minute and was down
  for a day would otherwise flood the queue with 1,440 jobs.

## 9. Workflow execution

A workflow is a DAG of steps, and each step owns exactly one job.

* **Create (one transaction).** Validate the DAG with Kahn's algorithm (rejects unknown deps,
  self-deps and cycles). Insert the workflow, its steps, its dependency edges, and one job per
  step, all `CREATED`. Each step gets `remaining_deps` equal to its number of parents. Only
  root steps get outbox rows.
* **Advance (inside the fenced completion transaction of a step's job).** For each child of the
  step: `UPDATE workflow_steps SET remaining_deps = remaining_deps - 1 ... RETURNING
  remaining_deps`. A child that reaches 0 gets an outbox row. The row lock on the child makes
  two parents completing at once decrement correctly, and only the decrement that reaches 0
  enqueues the child. A child can't be enqueued early because no outbox row exists until its
  count hits 0. Increment `completed_steps`; when it equals `total_steps`, the workflow is
  `COMPLETED`.
* **Parallelism.** Independent steps reach 0 at the same time and run on different workers at
  once.
* **Data passing.** A step's handler receives its parents' results in `ctx.parents[stepKey]`.
* **Failure (fail-fast).** When a step's job reaches `FAILED` or `DEAD_LETTERED`, the same
  transaction marks the workflow `FAILED` and cancels every non-terminal step job. Step-level
  retries happen first, through the job's own retry policy.
* **Cancel.** The workflow becomes `CANCELLED` and every non-terminal job is cancelled.
* **Recovery.** All workflow state lives in PostgreSQL and changes only inside job
  transactions, so a crash anywhere can't leave the workflow out of step with its jobs. The
  outbox and reconciler handle getting jobs into Redis.

## 10. Real-time delivery

1. Workers and the scheduler `PUBLISH` small events (`{type, projectId, jobId, status, ...}`)
   to `ff:events`.
2. Each API replica subscribes and forwards events to Socket.IO room `project:<id>`.
   Events are batched per room every 250 ms and sent as one `events` message.
3. A socket joins a room only after the server checks the session cookie and project
   membership, so no event crosses projects. Payloads carry IDs and status, never job payloads
   or results.
4. **Reconciliation.** The client treats events as hints and REST as the source of truth. On
   each event batch it invalidates the matching TanStack Query keys (debounced). On reconnect
   it invalidates everything for the project and refetches, which recovers any events missed
   while disconnected.

## 11. Database design (summary)

See [DATABASE.md](DATABASE.md) for the full ER diagram and the reason behind each index.
Key points:

* UUID primary keys generated in the app, so bulk inserts know their IDs before the insert.
* Every tenant-owned row carries `project_id` with `ON DELETE CASCADE`.
* Pagination is keyset-based on `(created_at DESC, id DESC)`.
* Partial indexes for hot subsets: running jobs by lease expiry, undelivered outbox rows,
  active schedules by `next_run_at`.

## 12. Security boundary of worker execution

Workers run only handlers compiled into `apps/worker/src/handlers` and listed in the shared job
catalog. A job's `name` picks a handler and its `payload` is validated against that handler's
Zod schema, both at the API and again at the worker. No user-supplied code is ever evaluated.
See [SECURITY.md](SECURITY.md).
