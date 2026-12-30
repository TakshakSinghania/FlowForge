# FlowForge - Distributed Job Processing & Workflow Platform

```text
███████╗██╗      ██████╗ ██╗    ██╗███████╗ ██████╗ ██████╗  ██████╗ ███████╗
██╔════╝██║     ██╔═══██╗██║    ██║██╔════╝██╔═══██╗██╔══██╗██╔════╝ ██╔════╝
█████╗  ██║     ██║   ██║██║ █╗ ██║█████╗  ██║   ██║██████╔╝██║  ███╗█████╗
██╔══╝  ██║     ██║   ██║██║███╗██║██╔══╝  ██║   ██║██╔══██╗██║   ██║██╔══╝
██║     ███████╗╚██████╔╝╚███╔███╔╝██║     ╚██████╔╝██║  ██║╚██████╔╝███████╗
╚═╝     ╚══════╝ ╚═════╝  ╚══╝╚══╝ ╚═╝      ╚═════╝ ╚═╝  ╚═╝ ╚═════╝ ╚══════╝
```

[![Node.js](https://img.shields.io/badge/Node.js-22.12+-5FA04E.svg?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6.svg?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB.svg?logo=react&logoColor=black)](https://react.dev/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1.svg?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Redis](https://img.shields.io/badge/Redis-7+-FF4438.svg?logo=redis&logoColor=white)](https://redis.io/)
[![Vitest](https://img.shields.io/badge/Tests-127_Passing-brightgreen.svg?logo=vitest&logoColor=white)](docs/TESTING.md)
[![Playwright](https://img.shields.io/badge/E2E-Playwright-2EAD33.svg?logo=playwright&logoColor=white)](e2e/job-lifecycle.spec.ts)

> [!IMPORTANT]
> **DISTRIBUTED JOB PROCESSING ENGINE**<br>
> **FlowForge** runs background jobs and DAG workflows across a fleet of workers. Services submit work over a
> REST API or a typed SDK; workers claim it with **leases and fencing tokens**, retry it with **backoff**, and
> move what keeps failing to a **dead-letter queue**. **PostgreSQL** is the source of truth, **Redis** is a
> rebuildable dispatch index, and a **realtime dashboard** shows queues, workers and every job's lifecycle.

<p align="center">
  <img src="docs/screenshots/dashboard.png" alt="FlowForge overview dashboard: system health headline, success rate, jobs submitted, in flight and workers online, above the latest job tickets" width="100%">
  <br>
  <sub><b>Overview.</b> System health, throughput, latency and job outcomes for one project, updated live.</sub>
</p>

---

## Table of Contents

- [Overview](#overview)
- [System Architecture](#system-architecture)
- [Tech Stack](#tech-stack)
- [Engine Core](#engine-core)
  - [1. Job Lifecycle](#1-job-lifecycle)
  - [2. Durable Dispatch (Transactional Outbox)](#2-durable-dispatch-transactional-outbox)
  - [3. Priority Scheduling (Earliest Deadline First)](#3-priority-scheduling-earliest-deadline-first)
  - [4. Leases, Fencing & Recovery](#4-leases-fencing--recovery)
  - [5. Workflows & Schedules](#5-workflows--schedules)
- [Dashboard](#dashboard)
- [Benchmarks](#benchmarks)
- [API Reference](#api-reference)
- [Local Development & Setup](#local-development--setup)
- [Automated Testing](#automated-testing)
- [Integration Example](#integration-example)
- [Deployment](#deployment)
- [Limitations](#limitations)
- [Documentation](#documentation)
- [Author](#author)

---

## Overview

Most applications push slow or unreliable work (emails, imports, image processing, reports) out of the request
path. Doing that safely is harder than putting a message on a list: a worker can crash mid-job, a slow worker
can finish a job that someone else already took over, a Redis restart can drop the queue, and a burst of
high-priority work can starve everything else. **FlowForge** is built around those failure cases:

- **No lost jobs**: a job and its dispatch event commit in one PostgreSQL transaction, and a reconciler
  rebuilds the Redis index from PostgreSQL if Redis loses data.
- **No silent double completion**: each claim carries a lease and a fencing token (`leaseVersion`). A worker
  whose lease expired can't write a result over the new owner's.
- **Fair priorities**: four priorities (critical, high, normal, low) are ordered earliest-deadline-first, so
  low-priority work can't starve.
- **Retries and dead letters**: fixed, linear or exponential backoff; `NonRetryableError` fails a job at once;
  exhausted jobs land in a dead-letter queue grouped by job name and error code, with bulk retry.
- **Workflows and cron**: DAG workflows with parallel steps and fail-fast, plus time-zone-aware cron schedules
  that never fire twice when several schedulers run.
- **Operable**: a realtime dashboard, per-job execution history and logs, an audit log, an OpenAPI 3.1 spec
  and a typed SDK.
- **Multi-tenant**: organizations and projects, session cookies for the dashboard, hashed `ff_live_` API keys
  for services, per-IP rate limiting and origin checks on cookie-authenticated requests and sockets.

---

## System Architecture

```text
+-----------------------------------------------------------------------------------+
|                                   CLIENT LAYER                                    |
|                                                                                   |
|   +-------------------------------------+   +-----------------------------------+ |
|   |  Web dashboard (React 19 + Vite)    |   |  Your services                    | |
|   |  - Overview, queues, workers        |   |  - flowforge-sdk (typed client)   | |
|   |  - Jobs, workflows, schedules, DLQ  |   |  - or plain REST + API key        | |
|   +------------------+------------------+   +-----------------+-----------------+ |
+----------------------|----------------------------------------|-------------------+
         session cookie + Socket.IO                    Bearer ff_live_... key
                       |                                        |
                       v                                        v
+-----------------------------------------------------------------------------------+
|                               API SERVER (Express 5)                              |
|                                                                                   |
|  - REST under /api/v1, OpenAPI 3.1       - zod validation on every request        |
|  - Auth: sessions + hashed API keys      - Per-IP rate limit (Redis)              |
|  - Socket.IO rooms per project           - Writes job + outbox row in one tx      |
+------------------------+------------------------------------+---------------------+
                         |                                    |
                         v                                    v
+-----------------------------------+     +-----------------------------------------+
|   POSTGRESQL (source of truth)    |     |   REDIS (rebuildable index)             |
|                                   |     |                                         |
|  - jobs, executions, logs         |     |  - ff:q:ready   ZSET, EDF score         |
|  - outbox_events (LISTEN/NOTIFY)  |     |  - ff:q:delayed ZSET, due time          |
|  - workflows, schedules, workers  |     |  - pub/sub for realtime events          |
|  - DB-level transition guard      |     |  - rate-limit counters                  |
+-----------------+-----------------+     +--------------------+--------------------+
                  ^                                            ^
                  |                                            |
+-----------------+--------------------------------------------+--------------------+
|  SCHEDULER (control plane)                 |  WORKERS (N processes x concurrency) |
|                                            |                                      |
|  - Outbox dispatcher -> Redis              |  - Pop ready ZSET, claim by CAS      |
|  - Delayed promotion, cron ticks           |  - Lease + fencing token, heartbeat  |
|  - Lease reaper, reconciler                |  - Run registered handler, retry     |
|  - Worker health, retention sweep          |  - Graceful SIGTERM release          |
+--------------------------------------------+--------------------------------------+
```

| Process | Role | Scales |
|---|---|---|
| `apps/api` | REST API, auth, Socket.IO, OpenAPI | Horizontally (stateless) |
| `apps/worker` | Claims and runs jobs with registered handlers | Horizontally (processes × `WORKER_CONCURRENCY`) |
| `apps/scheduler` | Outbox dispatch, cron, delayed promotion, reaper, reconciler | 1+ (replicas coordinate with `SKIP LOCKED`) |
| `apps/web` | React dashboard (static SPA) | CDN |

Full design notes: [ARCHITECTURE.md](docs/ARCHITECTURE.md) and [ENGINEERING_DECISIONS.md](docs/ENGINEERING_DECISIONS.md).

---

## Tech Stack

| Layer | Technology | Version | Purpose |
|---|---|---|---|
| **Runtime** | Node.js / TypeScript | 22.12+ / 6.0 | npm-workspaces monorepo; tested on Node 26.14 |
| **API** | Express / Socket.IO | 5.x / 4.x | REST routes, realtime events in per-project rooms |
| **Validation** | zod | 4.x | Request schemas, job payload catalog, OpenAPI generation |
| **Database** | PostgreSQL / Prisma | 16 / 7.x | Source of truth, migrations, LISTEN/NOTIFY, `SKIP LOCKED` |
| **Queue index** | Redis / ioredis | 7+ / 5.x | Ready and delayed sorted sets, pub/sub, rate limits |
| **Logging** | pino | 10.x | JSON logs with request IDs and secret redaction |
| **Dashboard** | React / Vite / Tailwind CSS | 19 / 8 / 4 | Single-page app with light and dark themes |
| **Client state & charts** | TanStack Query / Zustand / Recharts | 5 / 5 / 3 | Server cache, UI state, throughput and latency charts |
| **Testing** | Vitest / React Testing Library / Playwright | 4.x / – / 1.x | Unit, integration (real Postgres and Redis), web and E2E |
| **Build** | tsup / Vite | 9.x / 8.x | Bundles for the API, worker and scheduler; static web build |

```text
apps/api         REST API, Socket.IO, OpenAPI
apps/worker      claims and runs jobs (handlers in src/handlers)
apps/scheduler   outbox dispatcher, cron, delayed promotion, reaper, reconciler
apps/web         React dashboard
packages/core    engine: claim, complete, retry, workflows, queue, config
packages/db      Prisma schema and migrations
packages/shared  zod schemas, state machine, DAG validation, job catalog
packages/sdk     typed HTTP client (flowforge-sdk)
examples/        integration example using the SDK
```

---

## Engine Core

### 1. Job Lifecycle

Every status change goes through one transition table, enforced in TypeScript and again by a database-level
guard, so an invalid transition can't be written even by a buggy code path.

```text
                      +--------------------------- retry (manual) ---------------------------+
                      v                                                                      |
  CREATED ------> QUEUED ------> RUNNING ------> COMPLETED                                   |
                    |              |  ^                                                      |
                    |              |  +---- RETRYING  (backoff, attempts left)               |
                    |              |                                                         |
                    |              +-------> FAILED         (NonRetryableError) -------------+
                    |              +-------> DEAD_LETTERED  (attempts exhausted) ------------+
                    |              |                                                         |
                    +--------------+-------> CANCELLED  (also from CREATED, RETRYING) -------+
```

| Backoff strategy | Delay before retry *n* | Example (`initialDelayMs` = 2 s) |
|---|---|---|
| `exponential` (default) | `initialDelayMs × 2ⁿ⁻¹` | 2 s, 4 s, 8 s … |
| `linear` | `initialDelayMs × n` | 2 s, 4 s, 6 s … |
| `fixed` | `initialDelayMs` | 2 s, 2 s, 2 s … |

Every delay is capped at `maxDelayMs` (default 5 min).

Jobs accept 1–25 attempts (default 3), a 100 ms–1 h timeout (default 30 s), an optional idempotency key, and
an optional `runAt` or `delayMs` of up to 30 days.

### 2. Durable Dispatch (Transactional Outbox)

Writing to PostgreSQL and then pushing to Redis can lose a job if the process dies between the two. FlowForge
writes the job **and** an `outbox_events` row in one transaction. The scheduler's dispatcher wakes on
`LISTEN ff_outbox` (with a 2 s poll as a fallback), claims batches of 200 with `FOR UPDATE SKIP LOCKED`, and
pushes them to Redis. Duplicate delivery is harmless because the claim itself is a compare-and-set.

### 3. Priority Scheduling (Earliest Deadline First)

Each ready job is scored by a virtual deadline, and workers pop the lowest score first:

```text
score = enqueueTimeMs + slack(priority)
```

| Priority | Slack | Effect |
|---|---|---|
| `CRITICAL` | 0 s | Runs ahead of every NORMAL job enqueued up to 30 s earlier |
| `HIGH` | 5 s | |
| `NORMAL` | 30 s | |
| `LOW` | 120 s | Runs before any CRITICAL job enqueued more than 120 s after it, so it can't starve |

### 4. Leases, Fencing & Recovery

A worker claims a job with a compare-and-set in PostgreSQL that bumps `leaseVersion` and sets a lease expiry.
Heartbeats extend the lease. Every later write (logs, completion, failure) must present the same
`leaseVersion`, so a stalled worker that wakes up late is rejected instead of overwriting the result.

| Control-plane loop | Interval | What it does |
|---|---|---|
| Outbox dispatcher | `LISTEN` + 2 s poll | Moves committed jobs to Redis in batches of 200 |
| Lease reaper | 5 s | Sends `RUNNING` jobs with expired leases through the normal failure path (retry or dead-letter) |
| Reconciler | 15 s | Re-adds `QUEUED`/`RETRYING` jobs missing from Redis |
| Worker health | 5 s | Heartbeat late > 15 s → `UNHEALTHY`; > 45 s → `OFFLINE` |
| Cron | ≤ 5 s, woken by `NOTIFY` | Fires due schedules once, even with several schedulers |
| Retention | 10 min | Deletes old delivered outbox rows, heartbeats, job logs (14 days) and offline workers |

On `SIGTERM`, workers stop claiming, give running handlers `SHUTDOWN_GRACE_MS`, then release unfinished jobs
without charging an attempt. A hard kill is also safe: the reaper recovers the job after its lease expires.

### 5. Workflows & Schedules

- **Workflows** are DAGs of job steps with `dependsOn` edges. Independent steps run in parallel. A step that fails
  permanently (after its own retries) fails the workflow and cancels the steps still pending. Workflows can be cancelled and rerun, and the
  visual builder rejects cycles before submitting.
- **Schedules** use cron expressions with an IANA time zone and show a preview of the next runs. Ticks are
  claimed with `SKIP LOCKED`, so running more than one scheduler never fires a schedule twice.

---

## Dashboard

The dashboard is a single-page React app served separately from the API. Every number comes from the live
API, and Socket.IO events tell it which queries to refetch. It has light and dark themes, keyboard-accessible
menus and dialogs, and layouts down to 375 px. The screenshots below were captured from a local stack running
demo traffic with [`scripts/screenshots.ts`](scripts/screenshots.ts); the machine's hostname is replaced with `node-a`.

### Monitoring

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/queues.png" alt="Queues page: job tickets standing in the delayed, ready, running and finished stages, with failure rates per job type" width="100%">
      <br><sub><b>Queues.</b> The dispatch pipeline (delayed → ready → running → finished) and failure rate and run time per job type.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/workers.png" alt="Workers page: live worker count, busy slots, unhealthy count, and a worker holding the tickets it is running" width="100%">
      <br><sub><b>Workers.</b> Live workers, busy slots, heartbeats and lifetime completed and failed counts.</sub>
    </td>
  </tr>
</table>

### Jobs

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/jobs.png" alt="Jobs page: a wall of colour-coded job tickets with status filters and counts" width="100%">
      <br><sub><b>Jobs.</b> Every job as a ticket or a list row, with status filters, search, bulk retry, cancel, archive and delete.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/job-detail.png" alt="Job detail: one large ticket stamped dead-lettered with its lifecycle, then the error, payload and details" width="100%">
      <br><sub><b>Job detail.</b> Lifecycle timing, the error with its code, payload and result, and every attempt.</sub>
    </td>
  </tr>
</table>

### Workflows

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/workflow.png" alt="Workflow run shown as a DAG with step statuses" width="100%">
      <br><sub><b>Workflow run.</b> The DAG with each step's status as it executes.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/workflow-builder.png" alt="Visual workflow builder with steps and dependency edges" width="100%">
      <br><sub><b>Workflow builder.</b> Draw steps and dependencies; cycles are rejected before submit.</sub>
    </td>
  </tr>
</table>

### Operations

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/schedules.png" alt="Schedules page with cron expressions, time zones and next runs" width="100%">
      <br><sub><b>Schedules.</b> Cron schedules with time zones, next runs and pause or resume.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/dead-letter.png" alt="Dead-letter queue grouped by job name and error code" width="100%">
      <br><sub><b>Dead letter.</b> Exhausted jobs grouped by job name and error code, with bulk retry.</sub>
    </td>
  </tr>
</table>

---

## Benchmarks

Measured with [`scripts/bench.ts`](scripts/bench.ts) on one machine (Apple M5, 10 cores, 16 GB RAM, Node 26.14,
PostgreSQL 16.15 and Redis 8.10 with default settings) on a dedicated benchmark database. These show behavior
and bottlenecks, not production capacity.

| Workload | Jobs | Workers × slots | Throughput | Queue p95 | Duplicates | Unfinished |
|---|---:|---|---:|---:|---:|---:|
| No-op jobs | 10,000 | 1 × 16 | 1,034 jobs/s | 7,778 ms | 0 | 0 |
| No-op jobs | 10,000 | 2 × 16 | 1,903 jobs/s | 3,561 ms | 0 | 0 |
| No-op jobs | 10,000 | 4 × 16 | **2,328 jobs/s** | 2,454 ms | 0 | 0 |
| 20 ms I/O jobs | 5,000 | 1 × 32 | 606 jobs/s | 6,556 ms | 0 | 0 |
| 20 ms I/O jobs | 5,000 | 4 × 32 | **719 jobs/s** | 4,539 ms | 0 | 0 |

- **Correctness held under load**: all 45,300 jobs across 13 runs finished, none ran twice, none was left behind.
- **PostgreSQL is the ceiling**: each job takes several writes (claim, execution, completion, logs), so adding
  workers helps until those writes saturate a single local database.
- **Submission is cheap**: jobs plus their outbox rows were inserted at about 6,000–6,800 jobs/s in batches
  of 1,000. Queue latency in the large runs is backlog drain time, not per-job overhead.

Every run, the analysis and how to reproduce it: [BENCHMARKS.md](docs/BENCHMARKS.md).

---

## API Reference

### Base URL

```text
http://localhost:4000/api/v1
```

Services authenticate with an API key created in **Settings → API keys** (`Authorization: Bearer ff_live_…`).
Only a hash is stored, so the key is shown once. The dashboard uses a session cookie on the same routes. The
full spec is served at `GET /api/v1/openapi.json` and rendered on the dashboard's **Docs** page.

| Area | Endpoints (relative to the base URL) |
|---|---|
| **Jobs** | `POST /jobs` · `POST /jobs/bulk` (≤ 1,000) · `GET /jobs` · `GET /jobs/counts` · `GET /jobs/:id` · `GET /jobs/:id/logs` · `POST /jobs/:id/cancel` · `POST /jobs/:id/retry` · `POST /jobs/:id/archive` · `DELETE /jobs/:id` · `POST /jobs/bulk-actions` |
| **Workflows** | `POST /workflows` · `GET /workflows` · `GET /workflows/:id` · `POST /workflows/:id/cancel` · `POST /workflows/:id/rerun` |
| **Schedules** | `GET /schedules` · `POST /schedules` · `GET /schedules/preview` · `GET /schedules/delayed-jobs` · `GET`/`PATCH`/`DELETE /schedules/:id` |
| **Monitoring** | `GET /analytics/overview` · `GET /analytics/jobs` · `GET /analytics/workers` · `GET /workers` · `GET /workers/:id` · `GET /dead-letter/summary` |
| **Account & projects** | `POST /auth/register` · `POST /auth/login` · `POST /auth/logout` · `GET`/`PATCH /auth/me` · `POST /auth/password` · `GET`/`POST /projects` · `GET`/`PATCH`/`DELETE /projects/:id` · `GET`/`POST /projects/:id/keys` · `DELETE /projects/:id/keys/:keyId` · `GET /projects/:id/audit-logs` |
| **Catalog** | `GET /catalog` (registered job names, payload schemas and examples) |
| **Health** | `GET /healthz` (process up) · `GET /readyz` (PostgreSQL and Redis reachable), outside `/api/v1` |

#### Submit a job (REST)

```bash
curl -X POST http://localhost:4000/api/v1/jobs \
  -H "Authorization: Bearer $FLOWFORGE_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: welcome-email:user_42" \
  -d '{"name":"email.send","payload":{"to":"ada@example.com","subject":"Welcome to Acme","template":"welcome"},"priority":"high"}'
```

Returns `201 Created` with `{ "data": job }`. Repeating the request with the same idempotency key returns the
existing job with `200` and the header `Idempotent-Replayed: true`. An empty `Idempotency-Key` header is
treated as no key, so each request creates a new job.

#### Submit a job (SDK)

```ts
import { FlowForge } from "flowforge-sdk";

const flowforge = new FlowForge({ apiKey: process.env.FLOWFORGE_API_KEY, baseURL: "http://localhost:4000" });

const job = await flowforge.jobs.create({
  name: "email.send",
  payload: { to: "ada@example.com", subject: "Welcome to Acme", template: "welcome" },
  priority: "high",
  idempotencyKey: "welcome-email:user_42",
});
```

---

## Local Development & Setup

### Prerequisites

* **Node.js** 22.12 or newer (tested on 26.14)
* **PostgreSQL** 16 and **Redis** 7 or newer, running locally (tested on 16.15 and 8.10). Docker isn't required.

On macOS with Homebrew:

```bash
brew services start postgresql@16 redis
```

### 1. Clone the Repository

```bash
git clone https://github.com/TakshakSinghania/FlowForge.git
cd FlowForge
```

### 2. Install Dependencies

```bash
npm install
```

This also generates the Prisma client and builds the SDK.

### 3. Configure the Environment

```bash
cp .env.example .env
```

Edit `.env` and set at least `DATABASE_URL` and `REDIS_URL`.

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | — | PostgreSQL connection string |
| `REDIS_URL` | — | Redis connection string |
| `REDIS_PREFIX` | `ff:` | Key prefix; must match across processes |
| `API_PORT` | `4000` | API listen port |
| `WEB_ORIGINS` | `http://localhost:5173` | Dashboard origins allowed by CORS, cookie auth and sockets |
| `SESSION_TTL_HOURS` | `168` | Session lifetime |
| `RATE_LIMIT_PER_MINUTE` | `600` | Requests per IP per minute |
| `WORKER_CONCURRENCY` | `8` | Slots per worker process |
| `WORKER_NAME` | host-pid | Display name for a worker |
| `LEASE_MS`, `HEARTBEAT_MS`, `SHUTDOWN_GRACE_MS` | 30 s, 5 s, 10 s | Worker lease timing |
| `VITE_API_URL` | `http://localhost:4000` | API URL baked into the web build |
| `COOKIE_SAMESITE`, `TRUST_PROXY` | `lax`, `false` | Deployment settings; see [DEPLOYMENT.md](docs/DEPLOYMENT.md) |

### 4. Set Up the Databases

```bash
npm run db:setup
```

Creates the dev and test databases if they're missing and applies migrations with `prisma migrate deploy`. It
never drops anything. Schema notes: [DATABASE.md](docs/DATABASE.md).

### 5. Run the Stack

```bash
npm run dev
```

Starts the API (`:4000`), a worker, the scheduler and the web app (`:5173`) with prefixed logs. Open
http://localhost:5173 and register. To add workers, start more worker processes:

```bash
npm run dev -w @flowforge/worker
```

### 6. Load Demo Data (Optional)

In a second terminal, seed a demo project through the HTTP API. It prints a new API key once:

```bash
npm run seed
```

Then generate steady mixed traffic:

```bash
FLOWFORGE_API_KEY=<key from seed> npm run demo:load -- --rate 20 --duration 60
```

| Script | What it does |
|---|---|
| `npm run dev` | API, worker, scheduler and web app together |
| `npm run db:setup` | Create databases if missing, then apply migrations (non-destructive) |
| `npm run seed` | Demo user, project, API key, jobs, a workflow and a schedule (via the API) |
| `npm run demo:load` | Steady mixed traffic against a running stack |
| `npm run bench` | Throughput and latency benchmark on a separate `flowforge_bench` database |

---

## Automated Testing

```bash
npm test
```

```bash
npm run test:e2e
```

```bash
npm run typecheck && npm run lint && npm run build
```

GitHub Actions runs all of these on every pull request, except the end-to-end test.

| Suite | Tests | What it covers |
|---|---:|---|
| **Unit** | 38 | State machine, retry policy, EDF priority scores, DAG validation, payload limits, SDK client, password hashing, authorization policy, secret redaction |
| **Integration** | 72 | Real PostgreSQL and Redis with real worker and scheduler code: lifecycle, outbox atomicity, competing claims, stale-lease rejection, crashed-worker recovery, Redis rebuild, cron without double firing, workflows, auth and project isolation, rate limiting, origin checks, realtime rooms, SDK against a live API |
| **Web** | 17 | React Testing Library: auth forms, dashboard and system health, jobs list and detail, realtime refetch and reconnect, workflow builder |
| **E2E** | 1 | Playwright in system Chrome: register → project → API key → submit over HTTP → live dead-letter → retry → complete, plus cancellation, Queues and Workers pages |

Integration tests run against a separate `_test` database and refuse to run otherwise. The E2E test uses the dev
stack, registers a throwaway `@flowforge.test` account, and deletes it and everything it created afterwards.

| Check | Result (2026-12-08, this machine) |
|---|---|
| Vitest | 127 tests in 18 files passed |
| Playwright | Passed 3 times in a row (`--repeat-each 3`), no test accounts left behind |
| Typecheck, lint, build | Clean. Web bundle 399 kB JS (125 kB gzip) |
| Responsive | No horizontal overflow on any page at 1440, 1280, 1024, 768, 390 and 375 px |

Details: [TESTING.md](docs/TESTING.md).

---

## Integration Example

[`examples/integration`](examples/integration) shows a backend using the SDK. It queues a welcome email with
an idempotency key, bulk-submits sync jobs, retries a flaky job until it succeeds, runs a five-step image
workflow, creates a cron schedule, and shows a typed validation error. Create an API key in **Settings**, then:

```bash
FLOWFORGE_API_KEY=<your key> npm start -w flowforge-example-integration
```

---

## Deployment

> [!WARNING]
> FlowForge has **not** been deployed from this repository. The configs below are templates written against
> the build and start commands verified locally, and have not been run on Render or Vercel.

| Target | Config | Contents |
|---|---|---|
| **Render** | [`render.yaml`](render.yaml) | PostgreSQL 16, Key Value (Redis, `noeviction`), the API as a web service (health check `/readyz`, migrations in the build step), the worker and scheduler as background workers |
| **Vercel** | [`apps/web/vercel.json`](apps/web/vercel.json) | The dashboard as a static Vite build, with client-side routes rewritten to `index.html` |

Known caveats: a dashboard on `vercel.app` and an API on `onrender.com` rely on cross-site cookies, which
browsers that block third-party cookies (Safari by default) won't send. A shared custom domain with
`COOKIE_SAMESITE=lax` avoids this. WebSocket upgrades through Render's proxy are also unverified. The
environment, steps and everything still unverified are in [DEPLOYMENT.md](docs/DEPLOYMENT.md).

---

## Limitations

- No email verification, password reset, MFA or organization invitations. Each user owns one organization.
- Rate limiting is a fixed window per IP in Redis, so a burst at a window edge is possible.
- Throughput is bounded by PostgreSQL: every job takes several writes, by design.
- Retry backoff has no jitter, so many jobs failing together retry together.
- Finished jobs and execution history aren't cleaned up automatically (job logs, outbox rows and heartbeats are).
- The E2E test runs against the dev stack and database, not an isolated one (it cleans up its own account).
- Benchmarks used one submitter process; many concurrent API clients and dashboards weren't load-tested.
- Only Chrome was used for E2E and manual checks; mobile widths were checked in headless Chrome.

The full audit: [FINAL_AUDIT.md](docs/FINAL_AUDIT.md).

---

## Documentation

| Document | Contents |
|---|---|
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, job lifecycle, queue design, outbox, workers, recovery loops, workflows, realtime |
| [ENGINEERING_DECISIONS.md](docs/ENGINEERING_DECISIONS.md) | Why each major design choice was made, and what it trades off |
| [DATABASE.md](docs/DATABASE.md) | Schema, indexes and retention |
| [SECURITY.md](docs/SECURITY.md) | Auth, API keys, CSRF and origin checks, rate limiting, redaction |
| [TESTING.md](docs/TESTING.md) | Test layout, isolation and coverage |
| [BENCHMARKS.md](docs/BENCHMARKS.md) | Method, every run and analysis |
| [DEPLOYMENT.md](docs/DEPLOYMENT.md) | Environment, Render and Vercel steps, what is unverified |
| [IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md) | The original build plan |
| [FINAL_AUDIT.md](docs/FINAL_AUDIT.md) | What was verified, how, and what is limited or missing |

---

## Author

Designed and engineered by **Takshak Singhania**. No open-source license has been added to this repository yet.
