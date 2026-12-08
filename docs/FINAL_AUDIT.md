# Final audit

Written on 2026-12-08. This is an honest account of what is built, what was verified and how, and what is limited or missing. "Verified" means it was run on this machine (Apple M5, Node 26.14, PostgreSQL 16.15, Redis 8.10), not assumed.

## Verified

| Area | How it was verified |
|---|---|
| Auth, organizations, projects, API keys, audit log | Integration tests (Supertest against real Postgres and Redis), including cross-project access denial; manual browser pass |
| Job lifecycle, outbox, dispatcher, claim, completion | Integration tests across separate processes; Playwright E2E |
| Priorities, retries and backoff, idempotency, cancel, timeout, DLQ | Unit tests and integration tests |
| Leases, fencing, reaper, reconciler | Concurrency tests: competing claims, stale-lease completions rejected, crashed-worker recovery, Redis rebuilt after a flush |
| Graceful shutdown | Integration test (in-flight jobs released without charging an attempt); built worker sent SIGTERM and logged "worker stopped" |
| Realtime | Socket integration tests: events reach their own project only; cookie auth from a foreign origin is rejected; web test for invalidate-on-event and refetch-on-reconnect |
| Delayed jobs, cron, workflows | Scheduler duplicate test (no double fire when several schedulers run), DAG ordering, fail-fast and cancel tests; manual pass with the builder |
| SDK, OpenAPI, example | SDK integration test against a live API (`tests/sdk.int.test.ts`); the Docs page renders the live spec; `examples/integration` re-run against the local stack with a fresh account and key: exit 0, workflow completed (5 steps), flaky job completed on attempt 3, invalid payload rejected with `INVALID_PAYLOAD` |
| Dashboard | 17 RTL tests; manual pass of every page (registration through DLQ retry); 10 screenshots in `docs/screenshots`, taken from real traffic |
| Responsive layout | Every app page loaded headless at 1440, 1280, 1024, 768, 390 and 375 px with `document.scrollWidth` compared to the viewport: no horizontal overflow |
| Accessibility | Keyboard pass (skip link, project switcher, menus, dialogs, mobile drawer: open, operate, close with Escape); labelled landmarks and regions; contrast of every text token computed at 4.5:1 or better in both themes |
| Quality gates | `npm run typecheck` and `npm run lint` are clean; `npm run build` succeeds and the built API, worker and scheduler start (`/readyz` ok) |
| Full suite | 127 Vitest tests in 18 files passed (38 unit, 72 integration, 17 web); E2E (lifecycle, failure, retry, cancellation, queues, workers) passed 3 times in a row, and the count of test accounts was unchanged afterwards |
| Security spot checks | 700 requests with distinct fake bearer tokens from one IP: 478 × 401 then 222 × 429 (no bypass). Built web bundle contains no database or Redis URLs or `ff_live_` keys. Dev logs contain no keys or passwords. Unauthenticated `GET /jobs` → 401; invalid registration → `VALIDATION_FAILED` with field details |
| Performance | [BENCHMARKS.md](BENCHMARKS.md): 45,300 jobs across all runs, 0 duplicate executions and 0 unfinished jobs |

## Not done or not verified

- **Deployment.** Nothing is deployed. `render.yaml` and `apps/web/vercel.json` were reviewed but never used against a real host. The review found that the API reads `API_PORT`, not `PORT`, so `render.yaml` now sets `API_PORT=10000`. Cross-site cookies between `vercel.app` and `onrender.com` will be blocked by browsers that block third-party cookies; see [DEPLOYMENT.md](DEPLOYMENT.md#not-verified-on-render-or-vercel).
- **Account features.** There's no email verification, password reset, MFA, organization invitations or member management. Each user owns one organization.
- **Rate limiting.** It uses a fixed window per IP in Redis, which allows a burst at the window edge. A token bucket or sliding window would be needed for strict limits.
- **Throughput.** It's bounded by Postgres: each job takes several writes (job row, outbox row, execution row and transitions). About 720 jobs/s with 20 ms jobs on 4 workers × 32 slots is the measured ceiling on one machine. Partitioning or batching completions would be the next step.
- **Retry backoff** has no jitter, so many jobs failing together retry together.
- **E2E isolation.** The Playwright test uses the dev database and stack, not a separate one. It creates a fresh account each run and deletes it afterwards. Accounts left by runs before that cleanup existed are still in the local dev database.
- **Retention.** Retention for logs, executions and finished jobs is documented in [DATABASE.md](DATABASE.md), but there is no automated cleanup job.
- **Load from many clients.** The benchmarks use one submitter process. Many concurrent API clients, and Socket.IO with many dashboards open, were not load-tested.
- **Browser coverage.** Only Chrome was used for the manual pass and E2E. Mobile widths were checked in headless Chrome, not on real devices. No screen-reader pass was done.

## UI redesign (release pass)

The dashboard was redesigned as a developer infrastructure tool without changing any API contract:

* **Design system.** Ink, warm off-white and slate neutrals; one cobalt accent; status colours with fixed
  meanings (emerald done, amber waiting, cobalt running, violet scheduled or retrying, red failed). Tabular
  numerals throughout; monospace only for IDs, job names and JSON. Light and dark themes.
* **Pages.** A new app shell (grouped navigation, project switcher, user menu, mobile drawer, skip link); an
  overview with a system health summary; a new Queues page (dispatch pipeline and per-job-type failure
  rates); a jobs list with status counts and mobile-friendly columns; a job detail with a lifecycle strip,
  error panel and highlighted JSON; a workers page with fleet totals and slot meters.
* **Forms and dialogs.** Browser `confirm()` replaced everywhere by an in-app confirm dialog. The New job
  dialog validates limits before submitting, matching the server's schema.
* **Motion.** Short entrance and status animations; charts animate only on first draw; everything is off
  under `prefers-reduced-motion`.

## Issues found and fixed during the release pass

| Issue | Fix |
|---|---|
| Login, register and logout accepted cross-site posts (login and logout CSRF): the origin check ran only on authenticated routes | Origin check on the whole auth router; integration test for all three; verified live (foreign origin 403, same origin 204) |
| The E2E test and screenshot script left a test account behind every run | Shared cleanup that deletes the `@flowforge.test` account and everything it owns |
| Input width classes conflicted (`w-full` and a caller's width both applied) | Inputs take full width only when the caller sets none |
| Job detail overflowed horizontally at 390 and 375 px | Card header actions wrap |
| Web `.ts` tests were not collected | Vitest include widened to `.ts` and `.tsx` |
| `render.yaml` would have had the API listening on 4000 while Render routes to 10000 | `API_PORT=10000` in the blueprint |

## Issues found and fixed during the final pass

| Issue | Fix |
|---|---|
| Rate-limit bypass: the limiter keyed on the bearer-token prefix, so a client could send a new fake token each time | Key by IP only; test asserts a fake token still gets 429 |
| The WebSocket accepted cookie auth from any origin (cross-site socket hijacking) | Reject cookie auth when Origin isn't in `WEB_ORIGINS`; test added |
| `npm run build` was broken: tsup 9 dropped `--noExternal`, and bundling `pg` crashed at start | Shared `tsup.app.config.ts` with `skipNodeModulesBundle`; built apps verified to start |
| A fresh clone failed tests and the web typecheck because the SDK's `dist` was missing | `postinstall` builds the SDK |
| Two Vite versions broke the `vite.config` types | Unified on Vite 8 |
| The workflow graph chunk pulled in zod (99 KB) | Deep import of the DAG module |
| Invalid HTML: `<button>` inside `<a>`, and nested `<a>` | `buttonClass` on links; header container changed to a div |
| Dialogs focused the close button instead of the first field | Focus the first input after `showModal` |
| Root tsconfig didn't cover scripts and tests; 4 unsafe casts were hiding there | Root typecheck added; casts fixed |
| Docs claimed things that weren't true (jitter, outbox columns, poll interval, audit fields, test counts) | Corrected against the code |

## Spec phases

| Phase | Status |
|---|---|
| 0–9 | Done and verified as above |
| 10 | Benchmarks measured; production config written; deployment **not** verified |
| 11 | This document |
| Release | UI redesign, regression and security re-checks as above; deployment still **not** verified |
