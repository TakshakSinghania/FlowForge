import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  cancelJob,
  claimJob,
  closeEngine,
  completeJob,
  createJobs,
  createWorkflow,
  dispatchOutboxBatch,
  monitorWorkers,
  OutboxDispatcher,
  reapExpiredLeases,
  retryJob,
  type Engine,
} from "@flowforge/core";
import { createWorkflowSchema } from "@flowforge/shared";
import type { Worker } from "../apps/worker/src/worker.js";
import { resetState, signup, startWorker, testEngine, waitFor } from "./helpers.js";

let engine: Engine;
let dispatcher: OutboxDispatcher;
let workers: Worker[] = [];
let extraEngines: Engine[] = [];
let projectId: string;

const base = { payload: {}, priority: "NORMAL", maxAttempts: 3, timeoutMs: 10_000, backoff: { strategy: "fixed", initialDelayMs: 100, maxDelayMs: 1_000 } };
const jobs = (n: number, over: Record<string, unknown> = {}) => Array.from({ length: n }, () => ({ ...base, name: "bench.noop", ...over }) as never);
const countWhere = (status: string) => engine.prisma.job.count({ where: { status: status as never } });

/** N workers, each with its own DB pool and Redis connections, like separate processes. */
async function fleet(n: number, concurrency = 4) {
  for (let i = 0; i < n; i++) {
    const e = testEngine({ DATABASE_POOL_MAX: "4" });
    extraEngines.push(e);
    workers.push(await startWorker(e, { concurrency, name: `w${i}` }));
  }
}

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
  await dispatcher.stop();
  await Promise.all(extraEngines.map(closeEngine));
  workers = [];
  extraEngines = [];
});

describe("competing workers", () => {
  it("6 workers x 4 slots drain 600 jobs with zero double execution", async () => {
    await fleet(6, 4);
    await createJobs(engine, projectId, jobs(600, { payload: { sleepMs: 5 } }));
    await waitFor(async () => (await countWhere("COMPLETED")) === 600, { timeout: 60_000, label: "600 completed" });
    const execs = await engine.prisma.jobExecution.groupBy({ by: ["jobId"], _count: { _all: true } });
    expect(execs).toHaveLength(600);
    expect(execs.every((e) => e._count._all === 1)).toBe(true);
    expect(await engine.prisma.job.count({ where: { attempts: { not: 1 } } })).toBe(0);
    const perWorker = await engine.prisma.jobExecution.groupBy({ by: ["workerId"], _count: { _all: true } });
    expect(perWorker.length).toBeGreaterThan(3); // work was actually distributed
  });

  it("duplicate queue entries for the same jobs still execute each job once", async () => {
    const created = await createJobs(engine, projectId, jobs(100));
    await waitFor(async () => (await countWhere("QUEUED")) === 100, { label: "queued" });
    // add a second, delayed copy of every job (like a redelivered outbox event or reconciler re-add)
    await engine.queue.enqueue(created.map((r) => ({ jobId: r.job.id, priority: "HIGH", availableAtMs: Date.now() + 50 })));
    await fleet(4, 4);
    await waitFor(async () => (await countWhere("COMPLETED")) === 100, { label: "100 completed" });
    await new Promise((r) => setTimeout(r, 500)); // let the duplicate copies be popped and dropped
    expect(await engine.prisma.jobExecution.count()).toBe(100);
  });

  it("concurrent submissions from many clients are all persisted and dispatched exactly once", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => createJobs(engine, projectId, jobs(50))));
    expect(results.flat()).toHaveLength(1000);
    await waitFor(async () => (await countWhere("QUEUED")) === 1000, { label: "1000 queued", timeout: 30_000 });
    expect(await engine.redis.zcard(engine.queue.readyKey)).toBe(1000);
    const events = await engine.prisma.outboxEvent.groupBy({ by: ["aggregateId"], _count: { _all: true } });
    expect(events.every((e) => e._count._all === 1)).toBe(true);
  });
});

describe("crash recovery and fencing", () => {
  it("a SIGKILLed worker process's job is recovered via lease expiry and completed by another worker", async () => {
    const root = path.resolve(import.meta.dirname, "..");
    const child = spawn(process.execPath, ["--import", "tsx", "apps/worker/src/main.ts"], {
      cwd: root,
      env: { ...process.env, LEASE_MS: "2000", HEARTBEAT_MS: "500", WORKER_NAME: "doomed", WORKER_CONCURRENCY: "2", LOG_LEVEL: "silent" },
      stdio: "ignore",
    });
    const { job } = (await createJobs(engine, projectId, [{ ...base, name: "demo.long-running", payload: { durationMs: 30_000, steps: 30 } } as never]))[0]!;
    const running = await waitFor(() => engine.prisma.job.findFirst({ where: { id: job.id, status: "RUNNING" } }), { timeout: 20_000, label: "child picked job" });
    const doomed = await engine.prisma.worker.findFirstOrThrow({ where: { name: "doomed" } });
    expect(running.leaseOwner).toBe(doomed.id);
    child.kill("SIGKILL");
    await new Promise((r) => child.once("exit", r));

    // nothing renews the lease now; after it expires the reaper retries the job
    await waitFor(async () => (await reapExpiredLeases(engine)) === 1, { timeout: 10_000, interval: 250, label: "lease reaped" });
    const retrying = await engine.prisma.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(retrying.status).toBe("RETRYING");
    expect(retrying.error).toMatchObject({ code: "WORKER_LOST" });

    // shorten the remaining work and let a healthy worker finish it
    await engine.prisma.job.update({ where: { id: job.id }, data: { payload: { durationMs: 200, steps: 2 } } });
    await fleet(1);
    const done = await waitFor(() => engine.prisma.job.findFirst({ where: { id: job.id, status: "COMPLETED" }, include: { executions: { orderBy: { attempt: "asc" } } } }), { timeout: 15_000, label: "completed" });
    expect(done.executions.map((e) => [e.status, e.workerId === doomed.id])).toEqual([
      ["LOST", true],
      ["SUCCEEDED", false],
    ]);

    // the dead worker's heartbeat stops: health monitor marks it OFFLINE once it is stale
    await engine.prisma.worker.update({ where: { id: doomed.id }, data: { lastHeartbeatAt: new Date(Date.now() - 60_000) } });
    await monitorWorkers(engine);
    expect((await engine.prisma.worker.findUniqueOrThrow({ where: { id: doomed.id } })).status).toBe("OFFLINE");
  });

  it("a stalled (zombie) worker's late result is fenced out after its lease was taken over", async () => {
    const short = testEngine({ LEASE_MS: "500" });
    extraEngines.push(short);
    const zombieId = randomUUID();
    await engine.prisma.worker.create({ data: { id: zombieId, name: "zombie", hostname: "h", pid: 1, concurrency: 1, version: "t" } });
    const { job } = (await createJobs(engine, projectId, jobs(1)))[0]!;
    await waitFor(async () => (await countWhere("QUEUED")) === 1, { label: "queued" });
    await dispatcher.stop(); // keep the queue still while we drive the race by hand
    const zombie = await claimJob(short, job.id, zombieId);
    expect(zombie.ok).toBe(true);
    await new Promise((r) => setTimeout(r, 700)); // zombie pauses past its lease
    expect(await reapExpiredLeases(engine)).toBe(1);
    await dispatchOutboxBatch(engine);
    await new Promise((r) => setTimeout(r, 150)); // let the 100ms backoff elapse
    await engine.queue.promoteDue();
    const liveId = randomUUID();
    await engine.prisma.worker.create({ data: { id: liveId, name: "live", hostname: "h", pid: 2, concurrency: 1, version: "t" } });
    const live = await claimJob(engine, job.id, liveId);
    expect(live.ok).toBe(true);
    if (!zombie.ok || !live.ok) throw new Error("claims failed");
    expect(live.job.leaseVersion).toBe(zombie.job.leaseVersion + 1);

    const late = await completeJob(engine, zombie.job, { from: "zombie" }, 700);
    expect(late.recorded).toBe(false);
    const fresh = await completeJob(engine, live.job, { from: "live" }, 10);
    expect(fresh.recorded).toBe(true);
    const final = await engine.prisma.job.findUniqueOrThrow({ where: { id: job.id }, include: { executions: { orderBy: { attempt: "asc" } } } });
    expect(final.result).toEqual({ from: "live" });
    expect(final.executions.map((e) => e.status)).toEqual(["LOST", "SUCCEEDED"]);
    await dispatcher.start();
  });

  it("concurrent reapers process an expired lease exactly once", async () => {
    const short = testEngine({ LEASE_MS: "200" });
    extraEngines.push(short);
    const wid = randomUUID();
    await engine.prisma.worker.create({ data: { id: wid, name: "z", hostname: "h", pid: 1, concurrency: 1, version: "t" } });
    const created = await createJobs(engine, projectId, jobs(20));
    await waitFor(async () => (await countWhere("QUEUED")) === 20, { label: "queued" });
    for (const r of created) await claimJob(short, r.job.id, wid);
    await new Promise((r) => setTimeout(r, 300));
    const reaped = await Promise.all([1, 2, 3, 4].map(() => reapExpiredLeases(engine)));
    expect(reaped.reduce((a, b) => a + b, 0)).toBe(20);
    expect(await engine.prisma.jobExecution.count({ where: { status: "LOST" } })).toBe(20);
    expect(await countWhere("RETRYING")).toBe(20);
  });
});

describe("concurrent control requests", () => {
  it("simultaneous retry requests enqueue the job once", async () => {
    await fleet(1);
    const { job } = (await createJobs(engine, projectId, [{ ...base, name: "demo.flaky", payload: { nonRetryable: true } } as never]))[0]!;
    await waitFor(async () => (await countWhere("FAILED")) === 1, { label: "failed" });
    await Promise.all(workers.map((w) => w.stop()));
    workers = [];
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => retryJob(engine, projectId, job.id)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected").every((r) => (r as PromiseRejectedResult).reason.status === 409)).toBe(true);
    expect(await engine.prisma.outboxEvent.count({ where: { aggregateId: job.id } })).toBe(2); // submit + one retry
  });

  it("simultaneous cancellations are idempotent", async () => {
    const { job } = (await createJobs(engine, projectId, jobs(1)))[0]!;
    const results = await Promise.all(Array.from({ length: 10 }, () => cancelJob(engine, projectId, job.id)));
    expect(results.every((j) => j.status === "CANCELLED")).toBe(true);
    expect(await engine.redis.zcard(engine.queue.readyKey)).toBe(0);
  });

  it("cancel racing completion: every job ends in exactly one consistent terminal state", async () => {
    await fleet(3, 4);
    const created = await createJobs(engine, projectId, jobs(150, { payload: { sleepMs: 20 } }));
    await new Promise((r) => setTimeout(r, 100));
    await Promise.allSettled(created.map((r) => cancelJob(engine, projectId, r.job.id)));
    await waitFor(async () => (await engine.prisma.job.count({ where: { status: { in: ["COMPLETED", "CANCELLED"] } } })) === 150, { label: "all terminal" });
    const all = await engine.prisma.job.findMany({ include: { executions: true } });
    for (const j of all) {
      const succeeded = j.executions.filter((e) => e.status === "SUCCEEDED").length;
      expect(succeeded).toBe(j.status === "COMPLETED" ? 1 : 0);
      expect(j.executions.filter((e) => e.status === "RUNNING")).toHaveLength(0);
    }
  });
});

describe("workflow concurrency", () => {
  const wf = (input: unknown) => createWorkflow(engine, projectId, createWorkflowSchema.parse(input));

  it("independent steps run in parallel; a 10-parent fan-in starts only after every parent completed, exactly once", async () => {
    await fleet(4, 4);
    const parents = Array.from({ length: 10 }, (_, i) => ({ key: `p${i}`, name: "bench.noop", payload: { sleepMs: 150 } }));
    const runs = await Promise.all(
      Array.from({ length: 5 }, () => wf({ name: "fan-in", steps: [{ key: "root", name: "bench.noop" }, ...parents.map((p) => ({ ...p, dependsOn: ["root"] })), { key: "join", name: "bench.noop", dependsOn: parents.map((p) => p.key) }] })),
    );
    await waitFor(async () => (await engine.prisma.workflow.count({ where: { status: "COMPLETED" } })) === 5, { timeout: 30_000, label: "workflows completed" });
    for (const run of runs) {
      const steps = await engine.prisma.workflowStep.findMany({ where: { workflowId: run.id }, include: { job: { include: { executions: true } } } });
      const join = steps.find((s) => s.key === "join")!;
      const ps = steps.filter((s) => s.key.startsWith("p"));
      expect(join.job.executions).toHaveLength(1);
      const lastParentDone = Math.max(...ps.map((s) => s.job.finishedAt!.getTime()));
      expect(join.job.startedAt!.getTime()).toBeGreaterThanOrEqual(lastParentDone);
      // parallelism: some parents' execution windows overlap
      const windows = ps.map((s) => [s.job.startedAt!.getTime(), s.job.finishedAt!.getTime()] as const).sort((a, b) => a[0] - b[0]);
      expect(windows.some((w, i) => i > 0 && w[0] < windows[i - 1]![1])).toBe(true);
      expect(steps.every((s) => s.remainingDeps === 0)).toBe(true);
    }
  });

  it("a permanently failing step fails the workflow and cancels steps that never started", async () => {
    await fleet(1);
    const run = await wf({
      name: "fails",
      steps: [
        { key: "a", name: "bench.noop" },
        { key: "b", name: "demo.flaky", payload: { nonRetryable: true }, dependsOn: ["a"] },
        { key: "c", name: "bench.noop", dependsOn: ["b"] },
      ],
    });
    const failed = await waitFor(() => engine.prisma.workflow.findFirst({ where: { id: run.id, status: "FAILED" } }), { label: "workflow failed" });
    expect(failed.error).toMatchObject({ stepKey: "b" });
    const steps = await engine.prisma.workflowStep.findMany({ where: { workflowId: run.id }, include: { job: { include: { executions: true } } } });
    const byKey = Object.fromEntries(steps.map((s) => [s.key, s.job]));
    expect([byKey.a!.status, byKey.b!.status, byKey.c!.status]).toEqual(["COMPLETED", "FAILED", "CANCELLED"]);
    expect(byKey.c!.executions).toHaveLength(0);
  });

  it("workflow state survives a full worker/dispatcher outage and resumes", async () => {
    await fleet(1);
    const run = await wf({ name: "resume", steps: [{ key: "a", name: "bench.noop" }, { key: "b", name: "bench.noop", payload: { sleepMs: 50 }, dependsOn: ["a"] }, { key: "c", name: "bench.noop", dependsOn: ["b"] }] });
    await waitFor(() => engine.prisma.job.findFirst({ where: { workflowStep: { workflowId: run.id, key: "a" }, status: "COMPLETED" } }), { label: "step a" });
    await Promise.all(workers.map((w) => w.stop()));
    workers = [];
    await dispatcher.stop();
    await engine.redis.flushdb(); // lose all transient state too
    // everything restarts from PostgreSQL: dispatcher re-delivers pending outbox rows, reconciler would re-add the rest
    dispatcher = new OutboxDispatcher(engine, { pollMs: 200, batch: 500 });
    await dispatcher.start();
    await engine.prisma.$executeRaw`UPDATE jobs SET updated_at = now() - interval '1 minute' WHERE status IN ('QUEUED','RETRYING')`;
    const { QueueReconciler } = await import("@flowforge/core");
    await new QueueReconciler(engine).run();
    await fleet(1);
    await waitFor(() => engine.prisma.workflow.findFirst({ where: { id: run.id, status: "COMPLETED" } }), { timeout: 20_000, label: "workflow resumed" });
  });
});
