# Security

This document covers what FlowForge protects, how it does it, and the gaps that are known and accepted.

## Trust boundaries

| Actor | Authenticates with | Can do |
|---|---|---|
| Dashboard user | `ff_session` cookie (HttpOnly) plus `X-Project-Id` header | Whatever their role in the project's organization allows |
| Machine client (SDK, cURL) | `Authorization: Bearer ff_live_…` API key | Read the key's project, plus submit and manage its jobs, workflows and schedules |
| Worker / scheduler | Direct database and Redis credentials | Run registered handlers; not reachable from the internet |

## Authentication

* **Passwords** are hashed with scrypt (N=16384, r=8, p=1, 16-byte random salt) and compared with
  `timingSafeEqual`. When the email is unknown, login still verifies against a dummy hash, so response
  time doesn't reveal which emails are registered. The minimum length is 10 characters.
* **Sessions** use a 32-byte random token. Only `sha256(token)` is stored, so a database leak doesn't hand
  out live sessions.
  * The cookie is `HttpOnly`, `SameSite=Lax` by default, `Secure` in production, and `Path=/`.
  * The default TTL is 7 days (`SESSION_TTL_HOURS`). The expiry slides forward at most once an hour, when
    the session is used.
  * Logout deletes the session row.
  * Changing the password revokes every other session of that user.
* **API keys** are `ff_live_` followed by 24 random bytes (base64url). The server stores the 12-character
  display prefix and a sha256 hash, and shows the full secret once, at creation. Revoked keys are
  rejected immediately. `last_used_at` is updated at most once a minute.

## Authorization

Every rule lives in one function, [`apps/api/src/auth/policy.ts`](../apps/api/src/auth/policy.ts):

| Action | OWNER | ADMIN | MEMBER | API key |
|---|---|---|---|---|
| Read project data, submit or cancel/retry jobs, workflows, schedules | ✓ | ✓ | ✓ | ✓ (own project only) |
| Rename project, manage API keys | ✓ | ✓ | – | – |
| Delete project | ✓ | – | – | – |

* **Project scoping.** `requireProject` resolves the project from the API key, or from `X-Project-Id` plus
  the user's membership. Every query then filters by that `project_id`.
* **No existence leaks.** A project the caller can't access returns 404, not 403. The same goes for a job,
  workflow or schedule from another project: a guessed ID can't confirm that something exists.
* **Realtime rooms.** A socket can only join a room for a project its user belongs to. API-key sockets
  join their own project's room automatically. Events carry IDs and statuses, never payloads or results.
* **Audit log.** Sign-ups, logins, password changes, key creation and revocation, project changes,
  cancels and retries are written to `audit_logs` with actor, target and IP.

## Web protections

* **CSRF.** The session cookie is `SameSite=Lax`. On top of that, every state-changing request
  authenticated by cookie must carry an `Origin` that's in `WEB_ORIGINS`, or it's rejected with 403.
  API-key requests don't use cookies, so CSRF doesn't apply to them.
  Login, register and logout get the same Origin check, so another site can't sign a visitor in to an
  attacker's account or sign them out.
* **WebSocket hijacking.** CORS doesn't apply to WebSocket handshakes. A cookie-authenticated socket
  whose `Origin` isn't in `WEB_ORIGINS` is refused (covered by `tests/realtime.int.test.ts`).
* **CORS** allows only the origins listed in `WEB_ORIGINS`, with credentials. In production, wildcards
  are refused at startup.
* **Headers.** `helmet` defaults apply (no `X-Powered-By`, `nosniff`, frame denial, and so on).
* **Body limit.** 256 KB per request. Payloads are also capped at 64 KB, measured in UTF-8 bytes.
* **Rate limiting.**
  * A fixed window in Redis, shared across API replicas and keyed by client IP.
  * The default is 600 requests per minute (`RATE_LIMIT_PER_MINUTE`). Auth endpoints are limited to 20 per
    minute.
  * The limiter runs before authentication, so it deliberately ignores the `Authorization` header.
    Otherwise made-up tokens would each get a fresh bucket (there's a regression test for this).
  * Behind a load balancer, set `TRUST_PROXY=true` so `req.ip` is the real client.
* **Validation.** Every request body and query is parsed with Zod. A job's payload is validated against
  its handler's schema at submission, and again by the worker before execution. Unknown handler names are
  rejected.
* **Errors.** Responses carry a stable `code`, a human-readable `message` and a `requestId`. Stack traces
  are never sent to clients.

## Data handling

* **Log redaction.** Values under secret-looking keys (`password`, `secret`, `token`, `apiKey`,
  `authorization`, `cookie`, `credential`, `privateKey`) are replaced with `[REDACTED]`. This applies in
  pino logs and in stored job logs.
* **Job logs** are capped at 200 lines and 2,000 characters per line for each attempt.
* **Secrets in config.** No credentials are in the repository. `.env` is git-ignored, and `.env.example`
  holds placeholders only. Seeding generates a random demo password unless `SEED_PASSWORD` is set.
* **Untrusted code.** Workers run only handlers compiled into `apps/worker/src/handlers`. A job's `name`
  selects among them. Nothing users submit is ever evaluated as code.

## Infrastructure assumptions

* PostgreSQL and Redis are on a private network with authentication enabled (`DATABASE_URL` and
  `REDIS_URL` carry the credentials).
* TLS terminates at the platform's edge (Render, Railway, Vercel). In production the API sets `Secure`
  cookies.
* **Cross-site deployments.** If the dashboard and API are on different sites (for example `*.vercel.app`
  and `*.onrender.com`), set `COOKIE_SAMESITE=none`. It forces `Secure`, and the Origin checks above then
  carry the CSRF defense. Serving both from one site (a custom domain or a proxy) is preferable.

## Known limitations

* No email verification, password reset, MFA or SSO. Accounts are email and password only.
* No invitation flow: an organization has one owner, and members can't yet be added through the UI or API.
* The rate limiter is a fixed window, so it allows up to 2× bursts at window edges. It also limits per IP,
  so many clients behind one NAT share a budget.
* API keys can't be scoped further (read-only, or per-endpoint). A key has full job access within its
  project.
* Handlers run inside the worker process. A misbehaving handler can affect the other slots on that
  worker. Process-level sandboxing is out of scope.
