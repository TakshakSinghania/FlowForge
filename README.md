# FlowForge

FlowForge is a distributed job processing platform written in TypeScript. Services submit background jobs and
DAG workflows over an HTTP API or a typed SDK. A fleet of workers runs them with leases, retries and
dead-lettering, and a realtime dashboard shows queues, workers and every job's lifecycle. PostgreSQL is the
source of truth, and Redis is a fast dispatch index that can be rebuilt from it.

![Overview dashboard](docs/screenshots/dashboard.png)

## Capabilities

- **Jobs.** Four priorities (critical, high, normal, low), scheduled earliest-deadline-first so low priority
  can't starve. Delay, timeouts, idempotency keys, bulk submit (up to 1,000), cancel, retry, archive and delete.
- **Retries and dead letters.** Fixed, linear or exponential backoff. A `NonRetryableError` fails a job at once.
  Jobs that run out of attempts land in the dead-letter queue, grouped by name and error code, with bulk retry.
- **Safe workers.** Jobs are claimed by compare-and-set and carry a lease with a fencing token. Heartbeats
  extend the lease; a reaper recovers jobs from crashed workers; a reconciler rebuilds Redis from Postgres.
  On SIGTERM, workers stop claiming and release what they can't finish without charging an attempt.
- **Transactional outbox.** A job and its event commit in one transaction; a dispatcher moves them to Redis
  using LISTEN/NOTIFY.
- **Workflows.** DAGs with parallel steps, fail-fast, cancel and rerun, plus a visual builder that rejects cycles.
- **Cron schedules.** Time-zone aware with a preview of the next runs. Ticks use `SKIP LOCKED`, so several
  schedulers never fire a schedule twice.
- **Monitoring.** A health summary, throughput and latency charts, a queue pipeline (delayed → ready → running →
  finished) with per-job-type failure rates, and live worker slots. All updates arrive over Socket.IO.
- **Multi-tenancy and security.** Organizations and projects, session cookies for the dashboard, hashed
  `ff_live_` API keys for services, an audit log, per-IP rate limiting, and origin checks on cookie-authenticated
  requests and sockets.
- **Developer tools.** A typed SDK (`packages/sdk`), an OpenAPI 3.1 spec at `/openapi.json`, an in-app API
  reference, and a runnable [integration example](examples/integration).

| | |
|---|---|
| ![Queues](docs/screenshots/queues.png) | ![Workers](docs/screenshots/workers.png) |
| ![Jobs](docs/screenshots/jobs.png) | ![Job detail](docs/screenshots/job-detail.png) |
| ![Workflow](docs/screenshots/workflow.png) | ![Workflow builder](docs/screenshots/workflow-builder.png) |
| ![Schedules](docs/screenshots/schedules.png) | ![Dead letter](docs/screenshots/dead-letter.png) |

The screenshots are of a local stack running real traffic from `scripts/screenshots.ts`; the machine's hostname
is masked in them.

## Architecture

```
            SDK / HTTP                         Socket.IO (per-project rooms)
 services ─────────────►  API (Express)  ─────────────────────────────►  web dashboard (React)
                             │  ▲
          job + outbox row   │  │ events
                             ▼  │
                         PostgreSQL  ◄──── LISTEN/NOTIFY ────  scheduler
                       (source of truth)                     outbox dispatch, cron, delayed
                             ▲                                promotion, lease reaper, reconciler
           claim (CAS +      │                                        │
           fencing token)    │                                        ▼
                          workers  ◄──────── ready ZSET ─────────  Redis
                     (N × concurrency)      (EDF order)        (rebuildable index)
```

More in [ARCHITECTURE.md](docs/ARCHITECTURE.md) and [ENGINEERING_DECISIONS.md](docs/ENGINEERING_DECISIONS.md).

## Stack

| Layer | Choice |
|---|---|
| Runtime | Node 22.12+ (tested on 26.14), TypeScript, npm workspaces |
| API | Express 5, zod validation, Socket.IO, pino logs, OpenAPI 3.1 |
| Data | PostgreSQL 16 via Prisma 7; Redis 7+ via ioredis |
| Web | React 19, Vite 8, Tailwind CSS 4, TanStack Query, Zustand, Recharts |
| Tests | Vitest (unit, integration against real Postgres and Redis, React Testing Library), Playwright |

```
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

## Install

You need Node 22.12 or newer, PostgreSQL 16 and Redis 7 or newer running locally. Docker isn't required. On
macOS with Homebrew:

```bash
brew services start postgresql@16 redis
```

```bash
npm install
```

`npm install` also generates the Prisma client and builds the SDK.

## Environment

```bash
cp .env.example .env
```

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

## Database setup

```bash
npm run db:setup
```

This creates the dev and test databases if they're missing and applies migrations with
`prisma migrate deploy`. It never drops anything. Schema notes are in [DATABASE.md](docs/DATABASE.md).

## Running

```bash
npm run dev
```

This starts the API (:4000), a worker, the scheduler and the web app (:5173) with prefixed logs. Open
http://localhost:5173 and register.

For demo data and live traffic, run the seed in a second terminal. It goes through the HTTP API and prints a new
API key once:

```bash
npm run seed
```

```bash
FLOWFORGE_API_KEY=<key from seed> npm run demo:load -- --rate 20 --duration 60
```

To run more workers, start more worker processes (`npm run dev -w @flowforge/worker`).

## Testing

| Command | What it runs |
|---|---|
| `npm test` | All Vitest projects: unit, integration (real Postgres and Redis, test database), web |
| `npm run test:e2e` | Playwright against the running dev stack, using system Chrome |
| `npm run typecheck` / `npm run lint` | TypeScript and ESLint over every workspace, scripts and tests |
| `npm run build` | tsup bundles for the API, worker and scheduler; Vite build for the web app |
| `npm run bench` | Throughput and latency benchmark on a separate `flowforge_bench` database |

The E2E test registers a throwaway `@flowforge.test` account and walks a job through creation, processing,
live status updates, completion, failure, retry and cancellation, then checks the queue and worker pages. It
deletes the account and everything it created when it finishes. Details are in [TESTING.md](docs/TESTING.md).

## Integration example

[`examples/integration`](examples/integration) uses the SDK to queue a welcome email, run synchronous jobs, build
a five-step workflow, preview a cron schedule, retry a flaky job and show validation errors. Create an API key
in Settings, then:

```bash
FLOWFORGE_API_KEY=<your key> npm start -w flowforge-example-integration
```

## Deployment

FlowForge has **not** been deployed from this repository. [`render.yaml`](render.yaml) (API, worker, scheduler,
Postgres, Redis) and [`apps/web/vercel.json`](apps/web/vercel.json) are templates written against the build and
start commands verified locally. [DEPLOYMENT.md](docs/DEPLOYMENT.md) lists the environment, the steps, and what
remains unverified on the real platforms.

## Status

| Check | Result (2026-12-08, this machine) |
|---|---|
| Vitest | 127 tests in 18 files passed: 38 unit, 72 integration, 17 web |
| Playwright | Full job lifecycle passed 3 times in a row (`--repeat-each 3`); no test accounts left behind |
| Typecheck, lint, build | Clean. Web bundle 399 kB JS (125 kB gzip) |
| Integration example | Ran to completion against the local stack |
| Responsive | No horizontal overflow on any page at 1440, 1280, 1024, 768, 390 and 375 px |
| Benchmark | 2,328 jobs/s with no-op jobs on 4 workers; 719 jobs/s with 20 ms jobs. 0 duplicates and 0 lost jobs. See [BENCHMARKS](docs/BENCHMARKS.md) |
| Deployment | **Not deployed.** See [DEPLOYMENT](docs/DEPLOYMENT.md) |

## Limitations

- No email verification, password reset, MFA or organization invitations. Each user gets one organization.
- Rate limiting is a fixed window per IP in Redis, so bursts at a window edge are possible.
- Throughput is bounded by Postgres: every job takes several writes, by design.
- Retries have no jitter.
- The E2E test runs against the dev stack and database, not an isolated one (it cleans up its own account).
- No automated retention cleanup for old logs, executions or finished jobs.
- Only Chrome was used for E2E and manual checks.

The full list is in [FINAL_AUDIT.md](docs/FINAL_AUDIT.md).

## Docs

[Architecture](docs/ARCHITECTURE.md) · [Engineering decisions](docs/ENGINEERING_DECISIONS.md) ·
[Database](docs/DATABASE.md) · [Security](docs/SECURITY.md) · [Testing](docs/TESTING.md) ·
[Benchmarks](docs/BENCHMARKS.md) · [Deployment](docs/DEPLOYMENT.md) ·
[Implementation plan](docs/IMPLEMENTATION_PLAN.md) · [Final audit](docs/FINAL_AUDIT.md)
