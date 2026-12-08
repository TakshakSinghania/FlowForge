# Database

PostgreSQL 16 holds all durable state. The schema lives in
[`packages/db/prisma/schema.prisma`](../packages/db/prisma/schema.prisma), and there's a single migration,
[`20261208101849_init`](../packages/db/prisma/migrations/20261208101849_init/migration.sql). Hand-written SQL is
appended to that migration for the triggers and partial indexes Prisma can't express.

All timestamps are `timestamptz(3)`. The application connection pins the session time zone to UTC
(`-c TimeZone=UTC` in `packages/db/src/index.ts`). Without that pin, `@prisma/adapter-pg` read timestamps in
the server's local zone and shifted them by the UTC offset.

## Entity relationships

```mermaid
erDiagram
  users ||--o{ sessions : has
  users ||--o{ organization_members : "belongs via"
  organizations ||--o{ organization_members : has
  organizations ||--o{ projects : owns
  projects ||--o{ api_keys : has
  projects ||--o{ jobs : contains
  projects ||--o{ workflows : contains
  projects ||--o{ schedules : contains
  projects ||--o{ audit_logs : records
  schedules |o--o{ jobs : "created"
  jobs ||--o{ job_executions : "one per attempt"
  job_executions ||--o{ job_logs : emits
  workers ||--o{ job_executions : ran
  workers ||--o{ worker_heartbeats : sends
  workflows ||--o{ workflow_steps : has
  workflow_steps ||--|| jobs : "runs as"
  workflow_steps ||--o{ workflow_dependencies : "depends on"
  outbox_events }o--|| jobs : "dispatches (aggregate_id)"

  jobs {
    uuid id PK
    uuid project_id FK
    text name
    jsonb payload
    JobStatus status
    Priority priority
    int attempts
    int attempt_base
    int max_attempts
    jsonb backoff
    int timeout_ms
    text idempotency_key
    jsonb result
    jsonb error
    timestamptz available_at
    uuid lease_owner
    int lease_version
    timestamptz lease_expires_at
  }
  job_executions {
    uuid id PK
    uuid job_id FK
    int attempt
    ExecutionStatus status
    uuid worker_id FK
    timestamptz started_at
    timestamptz finished_at
    int duration_ms
    int queue_latency_ms
  }
  workflow_steps {
    uuid id PK
    uuid workflow_id FK
    text key
    uuid job_id FK
    int remaining_deps
  }
  outbox_events {
    bigint id PK
    text type
    uuid aggregate_id
    jsonb payload
    int attempts
    timestamptz delivered_at
  }
```

## Tables

| Table | Purpose |
|---|---|
| `users`, `sessions` | Accounts. Sessions store only `sha256(token)` and slide forward on use. |
| `organizations`, `organization_members` | Tenancy and roles (`OWNER`, `ADMIN`, `MEMBER`). |
| `projects` | The isolation boundary. Every job, workflow, schedule and key belongs to one. |
| `api_keys` | `prefix` for display and `key_hash` (sha256) for lookup. The secret is never stored. |
| `jobs` | One row per job: state, retry budget, lease and fencing fields, result and error. |
| `job_executions` | One row per attempt (`UNIQUE(job_id, attempt)`): worker, timing, outcome, retry reason. |
| `job_logs` | Structured log lines from handlers. Capped per attempt and redacted. Kept 14 days. |
| `workers`, `worker_heartbeats` | Registry and heartbeat time series (kept 24 h) behind fleet health and utilization. |
| `workflows`, `workflow_steps`, `workflow_dependencies` | DAG runs. `remaining_deps` is decremented when a parent completes. |
| `schedules` | Cron definitions with timezone, missed-run policy and `next_run_at`. |
| `outbox_events` | Transactional outbox. Inserted with the job and marked delivered once it's in Redis (kept 24 h after delivery). |
| `audit_logs` | Who did what: logins, keys, project changes, cancels and retries. |

## Indexes and why each exists

| Index | Serves |
|---|---|
| `jobs (project_id, created_at DESC, id DESC)` | Keyset pagination of the jobs list (the default view). |
| `jobs (project_id, status, created_at DESC)` | Status-filtered lists, counts per status, the dead letter view. |
| `jobs (project_id, name text_pattern_ops)` | Name-prefix search (`q=email.` uses `LIKE 'email.%'`). |
| `UNIQUE jobs (project_id, idempotency_key)` | Idempotent submission. Inserts use `ON CONFLICT DO NOTHING` and return the existing row. |
| `jobs (lease_expires_at) WHERE status='RUNNING'` (partial) | The lease reaper finds expired leases without scanning finished jobs. |
| `jobs (lease_owner) WHERE status='RUNNING'` (partial) | Batched lease renewal per worker, and "running now" on the worker page. |
| `jobs (available_at) WHERE status IN ('QUEUED','RETRYING')` (partial) | The reconciler re-indexes pending jobs that are missing from Redis. |
| `outbox_events (id) WHERE delivered_at IS NULL` (partial) | The dispatcher's `FOR UPDATE SKIP LOCKED` batch. The index stays tiny however many events are delivered. |
| `schedules (next_run_at) WHERE paused = false` (partial) | Due-schedule scan by the cron loop. |
| `UNIQUE job_executions (job_id, attempt)` | One execution per attempt. A stale worker can't record a duplicate. |
| `job_executions (project_id, started_at)` | Analytics time buckets (`date_bin`). |
| `job_executions (worker_id, started_at)` | Per-worker history and stats. |
| `job_logs (job_id, id)` | Logs for a job in insertion order. |
| `worker_heartbeats (worker_id, created_at)` | Utilization series. |
| `workflow_steps UNIQUE (workflow_id, key)`, `UNIQUE (job_id)` | Step lookup by key, and from job to step on completion. |
| `*_created_at` btree indexes on logs, heartbeats, sessions | Retention sweeps delete in bounded batches. |

## Triggers

* **`jobs_status_transition_guard`** (`ff_job_status_guard()`, `BEFORE UPDATE OF status`). It raises an
  exception for any status change not in the state machine
  ([`packages/shared/src/state-machine.ts`](../packages/shared/src/state-machine.ts) has the same table).
  The application already uses compare-and-set updates. The trigger is a second line of defense against a
  bug or a hand-written `UPDATE`.
* **`outbox_events_notify`** runs `pg_notify('ff_outbox', '')` on insert. The dispatcher `LISTEN`s, so
  dispatch latency is a round trip instead of a polling interval. A 2 s poll remains as a fallback.
* **`schedules_notify`** runs `pg_notify('ff_schedules', '')` on insert or update. Creating or editing a
  schedule wakes the cron loop at once.

## Concurrency patterns used

* **Claim:** a compare-and-set update, in effect `UPDATE jobs SET status='RUNNING', lease_version = lease_version + 1, ...
  WHERE id=$1 AND status IN ('QUEUED','RETRYING') AND available_at <= now()`. Only one worker can win. A losing
  claim is classified (`NOT_DISPATCHED`, `NOT_DUE`, `CONTENDED`, `NOT_CLAIMABLE`) so the worker knows whether to
  requeue the entry.
* **Fenced writes:** completion, failure and renewal add `AND lease_version = $v AND status = 'RUNNING'`.
* **Outbox and cron batches:** `SELECT ... FOR UPDATE SKIP LOCKED`. Replicas split the work and never block
  each other.
* **Workflow fan-in:** `UPDATE workflow_steps SET remaining_deps = remaining_deps - 1 ... RETURNING` runs in
  the parent's completion transaction. Exactly one parent sees the counter reach 0 and enqueues the child.

## Retention

The scheduler's retention loop runs every 10 minutes and deletes in batches of 10,000:

* delivered outbox rows older than 24 h
* heartbeats older than 24 h
* job logs older than 14 days
* offline workers older than 7 days
* expired sessions

Jobs and executions are never deleted automatically. Users archive or delete them.

## Commands

```bash
npm run db:setup     # create flowforge + flowforge_test if missing, apply pending migrations (non-destructive)
npm run db:deploy    # apply pending migrations to DATABASE_URL
npm run db:migrate   # prisma migrate dev (development only: creates new migrations)
```
