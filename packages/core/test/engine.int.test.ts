import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { JOB_STATUSES, JOB_TRANSITIONS } from "@flowforge/shared";
import { claimJob, createJobs, dispatchOutboxBatch, QueueReconciler, type Engine } from "../src/index.js";
import { closeEngine, resetState, testEngine } from "../../../tests/helpers.js";

let engine: Engine;
let projectId: string;

async function seedProject() {
  const orgId = randomUUID();
  projectId = randomUUID();
  await engine.prisma.organization.create({ data: { id: orgId, name: "o", slug: `o-${orgId}` } });
  await engine.prisma.project.create({ data: { id: projectId, orgId, name: "p" } });
}
async function fakeWorker() {
  const id = randomUUID();
  await engine.prisma.worker.create({ data: { id, name: "w", hostname: "h", pid: 1, concurrency: 1, version: "t" } });
  return id;
}
const job = (over: Record<string, unknown> = {}) =>
  ({ name: "bench.noop", payload: {}, priority: "NORMAL", maxAttempts: 3, timeoutMs: 5000, backoff: { strategy: "exponential", initialDelayMs: 100, maxDelayMs: 1000 }, ...over }) as never;

beforeAll(() => {
  engine = testEngine();
});
afterAll(() => closeEngine(engine));
beforeEach(async () => {
  await resetState(engine);
  await seedProject();
});

describe("database transition guard (trigger mirrors the TypeScript table)", () => {
  it("rejects every illegal status transition and accepts every legal one", async () => {
    const j = (await createJobs(engine, projectId, [job()]))[0]!.job;
    for (const from of JOB_STATUSES)
      for (const to of JOB_STATUSES) {
        if (from === to) continue;
        await engine.prisma.$executeRaw`UPDATE jobs SET status = ${from}::"JobStatus" WHERE id = ${j.id}::uuid AND false`;
        // force the starting state without the trigger, then attempt the transition through it
        await engine.prisma.$executeRawUnsafe(`ALTER TABLE jobs DISABLE TRIGGER jobs_status_transition_guard`);
        await engine.prisma.$executeRaw`UPDATE jobs SET status = ${from}::"JobStatus" WHERE id = ${j.id}::uuid`;
        await engine.prisma.$executeRawUnsafe(`ALTER TABLE jobs ENABLE TRIGGER jobs_status_transition_guard`);
        const attempt = engine.prisma.$executeRaw`UPDATE jobs SET status = ${to}::"JobStatus" WHERE id = ${j.id}::uuid`;
        if (JOB_TRANSITIONS[from].includes(to)) await expect(attempt).resolves.toBe(1);
        else await expect(attempt).rejects.toThrow(/invalid job status transition/);
      }
  });
});

describe("transactional outbox", () => {
  it("creates job and outbox row atomically, then dispatches to Redis and marks QUEUED", async () => {
    const j = (await createJobs(engine, projectId, [job()]))[0]!.job;
    expect(j.status).toBe("CREATED");
    expect(await engine.prisma.outboxEvent.count({ where: { aggregateId: j.id, deliveredAt: null } })).toBe(1);
    expect(await dispatchOutboxBatch(engine)).toBe(1);
    const after = await engine.prisma.job.findUniqueOrThrow({ where: { id: j.id } });
    expect(after.status).toBe("QUEUED");
    expect(await engine.redis.zscore(engine.queue.readyKey, j.id)).not.toBeNull();
    expect(await engine.prisma.outboxEvent.count({ where: { deliveredAt: null } })).toBe(0);
  });

  it("rolls back when the Redis push fails, leaving the event pending", async () => {
    const j = (await createJobs(engine, projectId, [job()]))[0]!.job;
    const original = engine.queue.enqueue.bind(engine.queue);
    engine.queue.enqueue = async () => {
      throw new Error("redis down");
    };
    await expect(dispatchOutboxBatch(engine)).rejects.toThrow("redis down");
    engine.queue.enqueue = original;
    expect((await engine.prisma.job.findUniqueOrThrow({ where: { id: j.id } })).status).toBe("CREATED");
    expect(await engine.prisma.outboxEvent.count({ where: { deliveredAt: null } })).toBe(1);
    expect(await dispatchOutboxBatch(engine)).toBe(1);
  });

  it("duplicate delivery of an outbox event is harmless: one queue entry, one execution", async () => {
    const j = (await createJobs(engine, projectId, [job()]))[0]!.job;
    await dispatchOutboxBatch(engine);
    // simulate a dispatcher that crashed after pushing but before committing: re-deliver the event
    await engine.prisma.outboxEvent.updateMany({ data: { deliveredAt: null } });
    await dispatchOutboxBatch(engine);
    expect(await engine.redis.zcard(engine.queue.readyKey)).toBe(1); // ZADD NX
    // and even with a raw duplicate entry, only one claim can win
    const [a, b] = await Promise.all([claimJob(engine, j.id, await fakeWorker()), claimJob(engine, j.id, await fakeWorker())]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(await engine.prisma.jobExecution.count({ where: { jobId: j.id } })).toBe(1);
  });

  it("a worker that pops a job before the dispatcher commits sees NOT_DISPATCHED (and requeues)", async () => {
    const j = (await createJobs(engine, projectId, [job()]))[0]!.job;
    const res = await claimJob(engine, j.id, randomUUID());
    expect(res).toMatchObject({ ok: false, reason: "NOT_DISPATCHED" });
  });

  it("concurrent dispatchers deliver each event exactly once (SKIP LOCKED)", async () => {
    await createJobs(engine, projectId, Array.from({ length: 300 }, () => job()));
    const counts = await Promise.all([1, 2, 3, 4].map(() => dispatchOutboxBatch(engine, 100)));
    let total = counts.reduce((a, b) => a + b, 0);
    while (total < 300) total += await dispatchOutboxBatch(engine, 100);
    expect(total).toBe(300);
    const events = await engine.prisma.outboxEvent.findMany({ select: { attempts: true } });
    expect(events.every((e) => e.attempts === 1)).toBe(true);
    expect(await engine.redis.zcard(engine.queue.readyKey)).toBe(300);
  });
});

describe("queue reconciler", () => {
  it("restores QUEUED jobs after Redis loses its data", async () => {
    await createJobs(engine, projectId, Array.from({ length: 50 }, () => job()));
    await dispatchOutboxBatch(engine);
    await engine.redis.del(engine.queue.readyKey); // Redis data loss
    await engine.prisma.$executeRaw`UPDATE jobs SET updated_at = now() - interval '1 minute'`;
    const restored = await new QueueReconciler(engine).run();
    expect(restored).toBe(50);
    expect(await engine.redis.zcard(engine.queue.readyKey)).toBe(50);
    expect(await new QueueReconciler(engine).run()).toBe(0); // idempotent
  });
});

describe("idempotency", () => {
  it("concurrent submissions with the same key create one job", async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => createJobs(engine, projectId, [job({ idempotencyKey: "order-42" })])));
    const ids = new Set(results.map(([r]) => r!.job.id));
    expect(ids.size).toBe(1);
    expect(results.filter(([r]) => r!.created)).toHaveLength(1);
    expect(await engine.prisma.job.count()).toBe(1);
    expect(await engine.prisma.outboxEvent.count()).toBe(1);
  });
  it("keys are scoped per project", async () => {
    const other = projectId;
    await createJobs(engine, other, [job({ idempotencyKey: "k" })]);
    await seedProject();
    const [r] = await createJobs(engine, projectId, [job({ idempotencyKey: "k" })]);
    expect(r!.created).toBe(true);
  });
});
