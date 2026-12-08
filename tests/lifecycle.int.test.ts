import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cancelJob, createJobs, OutboxDispatcher, retryJob, type Engine } from "@flowforge/core";
import type { Worker } from "../apps/worker/src/worker.js";
import { closeEngine, resetState, signup, startWorker, testEngine, waitFor } from "./helpers.js";

let engine: Engine;
let dispatcher: OutboxDispatcher;
let workers: Worker[] = [];
let projectId: string;

const base = { payload: {}, priority: "NORMAL", maxAttempts: 3, timeoutMs: 10_000, backoff: { strategy: "exponential", initialDelayMs: 400, maxDelayMs: 5_000 } };
const submit = (over: Record<string, unknown>) => createJobs(engine, projectId, [{ ...base, ...over } as never]).then(([r]) => r!.job);
const status = (id: string, want: string | string[]) =>
  waitFor(
    async () => {
      const j = await engine.prisma.job.findUnique({ where: { id }, include: { executions: { orderBy: { attempt: "asc" } } } });
      return j && (Array.isArray(want) ? want : [want]).includes(j.status) ? j : null;
    },
    { label: `job ${id} -> ${want}` },
  );

beforeAll(() => {
  engine = testEngine();
});
afterAll(() => closeEngine(engine));
beforeEach(async () => {
  await resetState(engine);
  projectId = (await signup(engine)).projectId;
  dispatcher = new OutboxDispatcher(engine, { pollMs: 200, batch: 500 });
  await dispatcher.start();
});
afterEach(async () => {
  await Promise.all(workers.map((w) => w.stop()));
  workers = [];
  await dispatcher.stop();
});

describe("job execution lifecycle", () => {
  it("runs a job through CREATED -> QUEUED -> RUNNING -> COMPLETED and records the execution", async () => {
    workers.push(await startWorker(engine));
    const j = await submit({ name: "email.send", payload: { to: "a@b.co", subject: "hi" } });
    const done = await status(j.id, "COMPLETED");
    expect(done.result).toMatchObject({ to: "a@b.co" });
    expect(done.executions).toHaveLength(1);
    expect(done.executions[0]).toMatchObject({ status: "SUCCEEDED", attempt: 1, workerId: workers[0]!.id });
    expect(done.executions[0]!.durationMs).toBeGreaterThan(0);
    expect(done.queuedAt).not.toBeNull();
    const logs = await engine.prisma.jobLog.findMany({ where: { jobId: j.id } });
    expect(logs.map((l) => l.message)).toContain("Accepted by SMTP relay");
  });

  it("retries with exponential backoff and persists retry history", async () => {
    workers.push(await startWorker(engine));
    const j = await submit({ name: "demo.flaky", payload: { failTimes: 2 } });
    const done = await status(j.id, "COMPLETED");
    expect(done.attempts).toBe(3);
    const [e1, e2, e3] = done.executions;
    expect([e1!.status, e2!.status, e3!.status]).toEqual(["FAILED", "FAILED", "SUCCEEDED"]);
    expect(e1!.retryReason).toMatch(/UPSTREAM_UNAVAILABLE/);
    // backoff: 400ms after attempt 1, 800ms after attempt 2 (failure recorded -> next attempt started)
    const gap1 = e2!.startedAt.getTime() - e1!.finishedAt!.getTime();
    const gap2 = e3!.startedAt.getTime() - e2!.finishedAt!.getTime();
    expect(gap1).toBeGreaterThanOrEqual(380);
    expect(gap1).toBeLessThan(700);
    expect(gap2).toBeGreaterThanOrEqual(780);
    expect(gap2).toBeLessThan(1_100);
  });

  it("dead-letters after exhausting attempts, then a manual retry grants a fresh budget", async () => {
    workers.push(await startWorker(engine));
    const j = await submit({ name: "demo.flaky", payload: { failTimes: 4 }, maxAttempts: 2 });
    const dead = await status(j.id, "DEAD_LETTERED");
    expect(dead.attempts).toBe(2);
    expect(dead.error).toMatchObject({ code: "UPSTREAM_UNAVAILABLE", retryable: true });
    await retryJob(engine, projectId, j.id);
    const done = await status(j.id, ["COMPLETED", "DEAD_LETTERED"]);
    // attempts 3 and 4 still fail (failTimes 4)... budget 2 more -> dead-lettered again at attempt 4
    expect(done.status).toBe("DEAD_LETTERED");
    expect(done.attempts).toBe(4);
    await retryJob(engine, projectId, j.id);
    const finally_ = await status(j.id, "COMPLETED");
    expect(finally_.attempts).toBe(5);
    expect(finally_.executions.map((e) => e.attempt)).toEqual([1, 2, 3, 4, 5]);
  });

  it("non-retryable errors fail immediately without retries", async () => {
    workers.push(await startWorker(engine));
    const j = await submit({ name: "email.send", payload: { to: "x@y.co", subject: "s", simulateBounce: true } });
    const failed = await status(j.id, "FAILED");
    expect(failed.attempts).toBe(1);
    expect(failed.error).toMatchObject({ code: "HARD_BOUNCE", retryable: false });
  });

  it("times out an attempt that exceeds timeoutMs and retries it", async () => {
    workers.push(await startWorker(engine));
    const j = await submit({ name: "demo.long-running", payload: { durationMs: 5_000, steps: 5 }, timeoutMs: 300, maxAttempts: 2 });
    const dead = await status(j.id, "DEAD_LETTERED");
    expect(dead.executions.map((e) => e.status)).toEqual(["TIMED_OUT", "TIMED_OUT"]);
    expect(dead.error).toMatchObject({ code: "TIMEOUT" });
    expect(dead.executions[0]!.durationMs).toBeLessThan(1_500);
  });

  it("cancelling a running job aborts the handler and the worker's result is not recorded", async () => {
    const w = await startWorker(engine);
    workers.push(w);
    const j = await submit({ name: "demo.long-running", payload: { durationMs: 10_000, steps: 20 } });
    await status(j.id, "RUNNING");
    await cancelJob(engine, projectId, j.id);
    await waitFor(async () => w.activeCount === 0, { label: "worker slot freed" });
    const after = await engine.prisma.job.findUniqueOrThrow({ where: { id: j.id }, include: { executions: true } });
    expect(after.status).toBe("CANCELLED");
    expect(after.executions.map((e) => e.status)).toEqual(["CANCELLED"]);
  });

  it("delayed jobs do not run before runAt", async () => {
    workers.push(await startWorker(engine));
    const runAt = new Date(Date.now() + 1_500);
    const j = await submit({ name: "bench.noop", runAt: runAt.toISOString() });
    const done = await status(j.id, "COMPLETED");
    expect(done.startedAt!.getTime()).toBeGreaterThanOrEqual(runAt.getTime());
    expect(done.startedAt!.getTime() - runAt.getTime()).toBeLessThan(1_500);
  });

  it("priority affects execution order under backlog", async () => {
    // build a backlog first, then start a single-slot worker
    const low = await Promise.all(Array.from({ length: 5 }, () => submit({ name: "bench.noop", priority: "LOW" })));
    const normal = await Promise.all(Array.from({ length: 5 }, () => submit({ name: "bench.noop", priority: "NORMAL" })));
    const critical = await Promise.all(Array.from({ length: 5 }, () => submit({ name: "bench.noop", priority: "CRITICAL" })));
    await waitFor(async () => (await engine.redis.zcard(engine.queue.readyKey)) === 15, { label: "backlog queued" });
    workers.push(await startWorker(engine, { concurrency: 1 }));
    await waitFor(async () => (await engine.prisma.job.count({ where: { status: "COMPLETED" } })) === 15, { label: "drain" });
    const done = await engine.prisma.job.findMany({ orderBy: { startedAt: "asc" }, select: { id: true } });
    const rank = (ids: { id: string }[]) => ids.map((j) => done.findIndex((d) => d.id === j.id));
    expect(Math.max(...rank(critical))).toBeLessThan(Math.min(...rank(normal)));
    expect(Math.max(...rank(normal))).toBeLessThan(Math.min(...rank(low)));
  });

  it("graceful shutdown releases in-flight jobs without charging an attempt", async () => {
    const w = await startWorker(engine, { shutdownGraceMs: 200 });
    const j = await submit({ name: "demo.long-running", payload: { durationMs: 5_000, steps: 10 } });
    await status(j.id, "RUNNING");
    await w.stop();
    const released = await engine.prisma.job.findUniqueOrThrow({ where: { id: j.id }, include: { executions: true } });
    expect(released.status).toBe("RETRYING");
    expect(released.attempts - released.attemptBase).toBe(0); // budget refunded
    expect(released.executions[0]!.status).toBe("RELEASED");
    expect((await engine.prisma.worker.findUniqueOrThrow({ where: { id: w.id } })).status).toBe("OFFLINE");
    // a new worker picks it up immediately
    workers.push(await startWorker(engine));
    await status(j.id, "RUNNING");
  });
});
