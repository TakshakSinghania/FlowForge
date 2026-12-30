import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Engine } from "@flowforge/core";
import { createApp } from "../src/app.js";
import { closeEngine, resetState, signup, testEngine } from "../../../tests/helpers.js";

let engine: Engine;
beforeAll(() => {
  engine = testEngine();
});
afterAll(() => closeEngine(engine));
beforeEach(() => resetState(engine));

const email = { name: "email.send", payload: { to: "ada@example.com", subject: "Hello" } };

describe("authentication", () => {
  it("registers, reads the profile, logs out and loses access", async () => {
    const agent = request.agent(createApp(engine));
    const reg = await agent.post("/api/v1/auth/register").send({ email: "Ada@Example.com", name: "Ada", password: "correct-horse-battery" }).expect(201);
    expect(reg.body.data).toMatchObject({ email: "ada@example.com", name: "Ada" });
    expect(reg.body.data.passwordHash).toBeUndefined();
    const cookie = reg.headers["set-cookie"]![0]!;
    expect(cookie).toMatch(/ff_session=.+HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    const me = await agent.get("/api/v1/auth/me").expect(200);
    expect(me.body.data.organizations).toHaveLength(1);
    await agent.post("/api/v1/auth/logout").expect(204);
    await agent.get("/api/v1/auth/me").expect(401);
  });

  it("stores only a hash of the password and of the session token", async () => {
    const agent = request.agent(createApp(engine));
    const res = await agent.post("/api/v1/auth/register").send({ email: "b@example.com", name: "B", password: "correct-horse-battery" });
    const user = await engine.prisma.user.findUniqueOrThrow({ where: { email: "b@example.com" } });
    expect(user.passwordHash).toMatch(/^scrypt\$/);
    const token = /ff_session=([^;]+)/.exec(res.headers["set-cookie"]![0]!)![1]!;
    expect(await engine.prisma.session.count({ where: { tokenHash: token } })).toBe(0);
  });

  it("rejects bad credentials with a generic message, and duplicate emails", async () => {
    const app = createApp(engine);
    await request(app).post("/api/v1/auth/register").send({ email: "c@example.com", name: "C", password: "correct-horse-battery" }).expect(201);
    const wrong = await request(app).post("/api/v1/auth/login").send({ email: "c@example.com", password: "nope-nope-nope" }).expect(401);
    const unknown = await request(app).post("/api/v1/auth/login").send({ email: "zz@example.com", password: "nope-nope-nope" }).expect(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
    await request(app).post("/api/v1/auth/register").send({ email: "c@example.com", name: "C", password: "correct-horse-battery" }).expect(409);
  });

  it("expired sessions are rejected", async () => {
    const { agent } = await signup(engine);
    await engine.prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    await agent.get("/api/v1/auth/me").expect(401);
  });

  it("validates registration input", async () => {
    const res = await request(createApp(engine)).post("/api/v1/auth/register").send({ email: "nope", name: "", password: "short" }).expect(422);
    expect(res.body.error.code).toBe("VALIDATION_FAILED");
    expect(res.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual(["email", "name", "password"]);
  });

  it("rejects cookie-authenticated writes from a foreign origin (CSRF)", async () => {
    const { agent, projectId } = await signup(engine);
    await agent.post("/api/v1/jobs").set("x-project-id", projectId).set("origin", "https://evil.example").send(email).expect(403);
    await agent.post("/api/v1/jobs").set("x-project-id", projectId).set("origin", "http://localhost:5173").send(email).expect(201);
  });

  it("refuses login, register and logout posted from a foreign origin", async () => {
    const app = createApp(engine);
    const evil = "https://evil.example";
    await request(app).post("/api/v1/auth/login").set("origin", evil).send({ email: "a@b.co", password: "irrelevant-pass" }).expect(403);
    await request(app).post("/api/v1/auth/register").set("origin", evil).send({ name: "x", email: "x@b.co", password: "long-enough-pass" }).expect(403);
    const { agent } = await signup(engine);
    await agent.post("/api/v1/auth/logout").set("origin", evil).expect(403);
    await agent.get("/api/v1/auth/me").expect(200); // still signed in
    await agent.post("/api/v1/auth/logout").set("origin", "http://localhost:5173").expect(204);
  });
});

describe("projects, API keys and isolation", () => {
  it("creates, renames, lists and deletes projects", async () => {
    const { agent, projectId } = await signup(engine);
    await agent.patch(`/api/v1/projects/${projectId}`).send({ name: "Renamed" }).expect(200);
    const list = await agent.get("/api/v1/projects").expect(200);
    expect(list.body.data).toEqual([expect.objectContaining({ id: projectId, name: "Renamed", role: "OWNER" })]);
    await agent.delete(`/api/v1/projects/${projectId}`).expect(204);
    expect((await agent.get("/api/v1/projects")).body.data).toEqual([]);
  });

  it("returns the API key secret once and never again; revoked keys stop working", async () => {
    const { agent, projectId, api, auth } = await signup(engine);
    const keys = await agent.get(`/api/v1/projects/${projectId}/keys`).expect(200);
    expect(JSON.stringify(keys.body)).not.toMatch(/ff_live_[\w-]{20,}/);
    expect(keys.body.data[0].prefix).toMatch(/^ff_live_/);
    await api().post("/api/v1/jobs").set(auth).send(email).expect(201);
    await agent.delete(`/api/v1/projects/${projectId}/keys/${keys.body.data[0].id}`).expect(204);
    const denied = await api().post("/api/v1/jobs").set(auth).send(email).expect(401);
    expect(denied.body.error.code).toBe("INVALID_API_KEY");
  });

  it("a user cannot read or act on another account's project, jobs or keys", async () => {
    const alice = await signup(engine);
    const bob = await signup(engine);
    const job = (await alice.api().post("/api/v1/jobs").set(alice.auth).send(email).expect(201)).body.data;

    // Bob's session naming Alice's project: 404, never 403 (no existence leak)
    await bob.agent.get("/api/v1/jobs").set("x-project-id", alice.projectId).expect(404);
    await bob.agent.get(`/api/v1/projects/${alice.projectId}`).expect(404);
    await bob.agent.get(`/api/v1/projects/${alice.projectId}/keys`).expect(404);
    await bob.agent.post(`/api/v1/projects/${alice.projectId}/keys`).send({ name: "x" }).expect(404);
    // Bob's API key cannot see Alice's job even with its id
    await bob.api().get(`/api/v1/jobs/${job.id}`).set(bob.auth).expect(404);
    await bob.api().post(`/api/v1/jobs/${job.id}/cancel`).set(bob.auth).expect(404);
    expect((await bob.api().get("/api/v1/jobs").set(bob.auth)).body.data).toEqual([]);
    // an API key ignores X-Project-Id: it is bound to its own project
    expect((await bob.api().get("/api/v1/jobs").set(bob.auth).set("x-project-id", alice.projectId)).body.data).toEqual([]);
  });

  it("API keys cannot manage projects", async () => {
    const { api, auth, projectId } = await signup(engine);
    await api().get("/api/v1/projects").set(auth).expect(401);
    await api().post(`/api/v1/projects/${projectId}/keys`).set(auth).send({ name: "x" }).expect(401);
  });

  it("requires a project for session requests to resource routes", async () => {
    const { agent } = await signup(engine);
    const res = await agent.get("/api/v1/jobs").expect(400);
    expect(res.body.error.code).toBe("PROJECT_REQUIRED");
  });

  it("writes an audit trail for management actions", async () => {
    const { agent, projectId } = await signup(engine);
    const logs = await agent.get(`/api/v1/projects/${projectId}/audit-logs`).expect(200);
    expect(logs.body.data.map((l: { action: string }) => l.action)).toEqual(expect.arrayContaining(["project.created", "api_key.created"]));
    expect(JSON.stringify(logs.body)).not.toMatch(/ff_live_[\w-]{20,}/);
  });
});

describe("jobs API", () => {
  it("creates a job with defaults and validates payloads against the job catalog", async () => {
    const { api, auth } = await signup(engine);
    const res = await api().post("/api/v1/jobs").set(auth).send({ ...email, priority: "high" }).expect(201);
    expect(res.body.data).toMatchObject({ status: "CREATED", priority: "HIGH", attempts: 0, maxAttempts: 3, payload: { template: "default" } });
    const bad = await api().post("/api/v1/jobs").set(auth).send({ name: "email.send", payload: { to: "nope" } }).expect(422);
    expect(bad.body.error.code).toBe("INVALID_PAYLOAD");
    await api().post("/api/v1/jobs").set(auth).send({ name: "rm -rf", payload: {} }).expect(422);
  });

  it("idempotency key: replay returns the original job with 200", async () => {
    const { api, auth } = await signup(engine);
    const a = await api().post("/api/v1/jobs").set(auth).set("idempotency-key", "signup-42").send(email).expect(201);
    const b = await api().post("/api/v1/jobs").set(auth).set("idempotency-key", "signup-42").send(email).expect(200);
    expect(b.body.data.id).toBe(a.body.data.id);
    expect(b.headers["idempotent-replayed"]).toBe("true");
  });

  it("idempotency key: an empty header counts as no key", async () => {
    const { api, auth } = await signup(engine);
    const a = await api().post("/api/v1/jobs").set(auth).set("idempotency-key", "").send(email).expect(201);
    const b = await api().post("/api/v1/jobs").set(auth).set("idempotency-key", "").send(email).expect(201);
    expect(b.body.data.id).not.toBe(a.body.data.id);
    expect(b.body.data.idempotencyKey).toBeNull();
  });

  it("rejects oversized bodies and malformed JSON with clean errors", async () => {
    const { api, auth } = await signup(engine);
    const big = await api().post("/api/v1/jobs").set(auth).send({ name: "bench.noop", payload: { blob: "x".repeat(300_000) } }).expect(413);
    expect(big.body.error.code).toBe("PAYLOAD_TOO_LARGE");
    const bad = await api().post("/api/v1/jobs").set(auth).set("content-type", "application/json").send("{oops").expect(400);
    expect(bad.body.error).toMatchObject({ code: "INVALID_JSON", requestId: expect.any(String) });
  });

  it("bulk creates atomically and rejects the whole batch if one job is invalid", async () => {
    const { api, auth } = await signup(engine);
    const ok = await api().post("/api/v1/jobs/bulk").set(auth).send({ jobs: Array.from({ length: 25 }, () => email) }).expect(201);
    expect(ok.body.meta.created).toBe(25);
    const bad = await api().post("/api/v1/jobs/bulk").set(auth).send({ jobs: [email, { name: "email.send", payload: {} }] }).expect(422);
    expect(bad.body.error.details).toMatchObject({ index: 1 });
    expect(await engine.prisma.job.count()).toBe(25);
  });

  it("filters, searches and paginates with a stable cursor", async () => {
    const { api, auth } = await signup(engine);
    await api().post("/api/v1/jobs/bulk").set(auth).send({
      jobs: [
        ...Array.from({ length: 30 }, () => ({ name: "bench.noop", priority: "low" })),
        ...Array.from({ length: 5 }, () => ({ ...email, priority: "critical" })),
      ],
    });
    const seen = new Set<string>();
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res: request.Response = await api().get("/api/v1/jobs").query({ limit: 10, ...(cursor ? { cursor } : {}) }).set(auth).expect(200);
      for (const j of res.body.data) seen.add(j.id);
      cursor = res.body.meta.nextCursor;
      pages++;
    } while (cursor);
    expect(seen.size).toBe(35);
    expect(pages).toBe(4);
    const crit = await api().get("/api/v1/jobs").query({ priority: "CRITICAL" }).set(auth);
    expect(crit.body.data).toHaveLength(5);
    const search = await api().get("/api/v1/jobs").query({ q: "email" }).set(auth);
    expect(search.body.data.every((j: { name: string }) => j.name === "email.send")).toBe(true);
    const counts = await api().get("/api/v1/jobs/counts").set(auth);
    expect(counts.body.data).toEqual({ CREATED: 35 });
    await api().get("/api/v1/jobs").query({ cursor: "garbage" }).set(auth).expect(400);
  });

  it("cancels, rejects retrying a non-failed job, and supports bulk actions", async () => {
    const { api, auth } = await signup(engine);
    const ids = (await api().post("/api/v1/jobs/bulk").set(auth).send({ jobs: [email, email, email] })).body.data.map((j: { id: string }) => j.id);
    const c = await api().post(`/api/v1/jobs/${ids[0]}/cancel`).set(auth).expect(200);
    expect(c.body.data.status).toBe("CANCELLED");
    await api().post(`/api/v1/jobs/${ids[1]}/retry`).set(auth).expect(409);
    const r = await api().post(`/api/v1/jobs/${ids[0]}/retry`).set(auth).expect(200);
    expect(r.body.data.status).toBe("QUEUED");
    const bulk = await api().post("/api/v1/jobs/bulk-actions").set(auth).send({ action: "cancel", ids }).expect(200);
    expect(bulk.body.data.every((x: { ok: boolean }) => x.ok)).toBe(true);
    await api().delete(`/api/v1/jobs/${ids[2]}`).set(auth).expect(204);
  });

  it("serves health, readiness, the catalog and the OpenAPI document", async () => {
    const app = createApp(engine);
    await request(app).get("/healthz").expect(200);
    expect((await request(app).get("/readyz").expect(200)).body).toMatchObject({ db: "ok", redis: "ok" });
    const cat = await request(app).get("/api/v1/catalog").expect(200);
    expect(cat.body.data.map((c: { name: string }) => c.name)).toContain("email.send");
    const spec = await request(app).get("/api/v1/openapi.json").expect(200);
    expect(spec.body.openapi).toBe("3.1.0");
    expect(spec.body.paths["/jobs"].post.requestBody).toBeDefined();
  });

  it("sends security headers and a request id", async () => {
    const res = await request(createApp(engine)).get("/healthz").set("x-request-id", "trace-abc-123");
    expect(res.headers["x-request-id"]).toBe("trace-abc-123");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });

  it("rate limits per client, and made-up bearer tokens don't get fresh buckets", async () => {
    const limited = testEngine({ RATE_LIMIT_PER_MINUTE: "8" });
    try {
      const { api, auth } = await signup(limited);
      const codes = [];
      for (let i = 0; i < 10; i++) codes.push((await api().get("/api/v1/jobs/counts").set(auth)).status);
      expect(codes.filter((c) => c === 429).length).toBeGreaterThan(0);
      // rotating fake keys must not reset the limit (the limiter runs before auth)
      const fake = await api().get("/api/v1/jobs/counts").set("authorization", `Bearer ff_live_${Math.random().toString(36).slice(2)}`);
      expect(fake.status).toBe(429);
    } finally {
      await closeEngine(limited);
    }
  });
});
