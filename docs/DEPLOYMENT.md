# Deployment

> **Status:** FlowForge has **not** been deployed from this repository. This guide and the config files it
> references ([`render.yaml`](../render.yaml), [`apps/web/vercel.json`](../apps/web/vercel.json)) are untested
> templates, written against the build and start commands verified locally (`npm run build`, then
> `node dist/main.js` for the API, worker and scheduler, with `/readyz` reporting healthy).

## What runs where

| Process | Kind | Scales | Needs |
|---|---|---|---|
| `apps/api` | HTTP + WebSocket service | Horizontally (stateless) | PostgreSQL, Redis, public HTTPS |
| `apps/worker` | Background process | Horizontally (N processes × `WORKER_CONCURRENCY`) | PostgreSQL, Redis |
| `apps/scheduler` | Background process | 1+ (replicas coordinate via `SKIP LOCKED`, so 2 is safe for HA) | PostgreSQL (incl. `LISTEN`), Redis |
| `apps/web` | Static SPA | CDN | `VITE_API_URL` at build time |
| PostgreSQL 16 | Managed database | Vertical | Direct (non-pooled) connections for `LISTEN/NOTIFY` |
| Redis 7+ | Managed key-value | Vertical | `maxmemory-policy noeviction` (the queue must never be evicted) |

The API needs WebSocket support (Socket.IO). It falls back to long-polling where WebSockets are blocked. With
more than one API replica behind a load balancer, enable sticky sessions for the polling fallback.

## Environment

| Variable | API | Worker | Scheduler | Notes |
|---|:-:|:-:|:-:|---|
| `NODE_ENV=production` | ✓ | ✓ | ✓ | Secure cookies, wildcard-origin refusal |
| `API_PORT` | ✓ | | | Default 4000. The API does not read `PORT`, so set this to the port the platform routes to (`render.yaml` sets 10000, Render's default) |
| `DATABASE_URL` | ✓ | ✓ | ✓ | Use a direct connection for the scheduler (`LISTEN`); a transaction-mode pooler breaks `LISTEN` |
| `DATABASE_POOL_MAX` | ✓ | ✓ | ✓ | Default 10; keep total connections across all processes under the DB limit |
| `REDIS_URL` | ✓ | ✓ | ✓ | `rediss://` for TLS |
| `REDIS_PREFIX` | ✓ | ✓ | ✓ | Default `ff:`; must match across processes |
| `WEB_ORIGINS` | ✓ | | | Exact dashboard origin(s), comma-separated |
| `COOKIE_SAMESITE` | ✓ | | | `none` if dashboard and API are on different sites; `lax` with a shared domain |
| `TRUST_PROXY=true` | ✓ | | | Behind Render/Railway/Fly proxies, so rate limiting sees real client IPs |
| `RATE_LIMIT_PER_MINUTE` | ✓ | | | Default 600 per IP |
| `WORKER_CONCURRENCY`, `LEASE_MS`, `HEARTBEAT_MS`, `SHUTDOWN_GRACE_MS` | | ✓ | | Defaults 8 / 30 s / 5 s / 10 s |
| `HEALTH_PORT` | | optional | optional | Exposes `GET /` health for platforms that require a port |
| `VITE_API_URL` | | | | **Web build only**: the API's public URL |

Run migrations once per release, before starting new processes: `npm run db:deploy`. It only applies
pending migrations.

## Option A: Render (API + worker + scheduler) and Vercel (web)

1. **Render.** Create a Blueprint from [`render.yaml`](../render.yaml). It defines:
   * Postgres
   * Key Value (Redis) with `noeviction`
   * the API as a web service (health check `/readyz`, migrations in its build step)
   * the worker and the scheduler as background workers
2. **Vercel.** Import the repo with root directory `apps/web`:
   * Framework: Vite
   * Build command: `npm run build`
   * Install command: `cd ../.. && npm ci`
   * Env var: `VITE_API_URL=https://<your-api>.onrender.com`

   [`vercel.json`](../apps/web/vercel.json) rewrites client-side routes to `index.html`.
3. Set the API's `WEB_ORIGINS` to the Vercel URL. Keep `COOKIE_SAMESITE=none`: `vercel.app` and
   `onrender.com` are different sites, so a `Lax` session cookie would not be sent. Alternatively, put both
   behind one custom domain (`app.example.com` and `api.example.com`) and use `lax`.

### Not verified on Render or Vercel

Checked locally only: the build and start commands, `/readyz`, graceful shutdown, `npm ci` + Prisma client
generation without `DATABASE_URL` (what the Vercel install step runs), and the origin and cookie settings
under test. Not checked against the real platforms:

* Render Blueprint parsing of `render.yaml`, plan names, and the `API_PORT=10000` routing.
* WebSocket upgrades through Render's proxy.
* Cross-site session cookies (`COOKIE_SAMESITE=none`). Browsers that block third-party cookies (Safari by
  default, Chrome with tracking protection) will not send the API cookie from a `vercel.app` page to
  `onrender.com`, so sign-in would not stick there. A shared custom domain with `lax` avoids this and is the
  recommended production setup.
* Vercel's monorepo install from `apps/web` (`cd ../.. && npm ci`).

## Option B: Railway

Create one service per process from the same repo:

| Service | Build | Start |
|---|---|---|
| api | `npm ci --include=dev && npm run build -w @flowforge/api && npm run db:deploy` | `npm start -w @flowforge/api` |
| worker | `npm ci --include=dev && npm run build -w @flowforge/worker` | `npm start -w @flowforge/worker` |
| scheduler | `npm ci --include=dev && npm run build -w @flowforge/scheduler` | `npm start -w @flowforge/scheduler` |

Add the Railway PostgreSQL and Redis plugins and reference their URLs in each service. Only the API gets a
public domain. Set the healthcheck path to `/readyz`.

## Operational notes

* **Graceful shutdown.**
  * Workers stop fetching on `SIGTERM`, give running handlers `SHUTDOWN_GRACE_MS`, then release unfinished
    jobs back to the queue without charging an attempt.
  * Set the platform's stop timeout above `SHUTDOWN_GRACE_MS`.
  * A hard kill is also safe: the lease reaper recovers the job after `LEASE_MS`, and fencing stops the
    killed worker from writing late.
* **Scaling workers.** Add processes. Throughput is ultimately bounded by PostgreSQL write capacity; see
  [BENCHMARKS.md](BENCHMARKS.md).
* **Redis data loss** doesn't lose jobs. The reconciler (every 15 s) re-indexes every QUEUED or RETRYING
  job from PostgreSQL.
* **Health.** The API serves `/healthz` (process up) and `/readyz` (PostgreSQL and Redis reachable).
  Workers and the scheduler expose the same with `HEALTH_PORT`.
* **Logs** are JSON (pino) on stdout, with request IDs. Point the platform's log drain at them.
