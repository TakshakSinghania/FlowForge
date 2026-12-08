import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSchedule, cronNext, tickSchedules, updateSchedule, type Engine } from "@flowforge/core";
import { createScheduleSchema } from "@flowforge/shared";
import { ControlPlane } from "../apps/scheduler/src/control-plane.js";
import type { Worker } from "../apps/worker/src/worker.js";
import { closeEngine, resetState, signup, startWorker, testEngine, waitFor } from "./helpers.js";

let engine: Engine;
let projectId: string;
let cp: ControlPlane | null = null;
let worker: Worker | null = null;
const make = (over: Record<string, unknown> = {}) =>
  createSchedule(engine, projectId, createScheduleSchema.parse({ name: "nightly", cronExpression: "*/5 * * * *", jobName: "report.generate", payload: { reportType: "usage", rows: 100 }, ...over }));

beforeAll(() => {
  engine = testEngine();
});
afterAll(() => closeEngine(engine));
beforeEach(async () => {
  await resetState(engine);
  projectId = (await signup(engine)).projectId;
});
afterEach(async () => {
  await worker?.stop();
  await cp?.stop();
  worker = null;
  cp = null;
});

describe("cron schedules", () => {
  it("validates cron expressions, timezones and payloads", async () => {
    await expect(make({ cronExpression: "every tuesday" })).rejects.toMatchObject({ code: "INVALID_CRON" });
    await expect(make({ timezone: "Mars/Olympus" })).rejects.toMatchObject({ code: "INVALID_TIMEZONE" });
    await expect(make({ payload: { reportType: "nope" } })).rejects.toMatchObject({ code: "INVALID_PAYLOAD" });
  });

  it("evaluates expressions in the schedule's timezone", () => {
    const [next] = cronNext("0 9 * * *", "Asia/Kolkata", new Date("2026-06-01T00:00:00Z"));
    expect(next!.toISOString()).toBe("2026-06-01T03:30:00.000Z");
    const [ny] = cronNext("0 9 * * *", "America/New_York", new Date("2026-01-15T00:00:00Z"));
    expect(ny!.toISOString()).toBe("2026-01-15T14:00:00.000Z");
  });

  it("fires a due schedule once and advances next_run_at", async () => {
    const s = await make();
    await engine.prisma.schedule.update({ where: { id: s.id }, data: { nextRunAt: new Date(Date.now() - 1000) } });
    expect(await tickSchedules(engine)).toBe(1);
    const jobs = await engine.prisma.job.findMany({ where: { scheduleId: s.id } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.idempotencyKey).toMatch(/^sched:/);
    const after = await engine.prisma.schedule.findUniqueOrThrow({ where: { id: s.id } });
    expect(after.nextRunAt.getTime()).toBeGreaterThan(Date.now());
    expect(after.lastRunAt).not.toBeNull();
    expect(await tickSchedules(engine)).toBe(0);
  });

  it("five concurrent scheduler instances create exactly one job per slot", async () => {
    const schedules = await Promise.all(Array.from({ length: 10 }, () => make()));
    await engine.prisma.schedule.updateMany({ data: { nextRunAt: new Date(Date.now() - 1000) } });
    const fired = await Promise.all(Array.from({ length: 5 }, () => tickSchedules(engine)));
    expect(fired.reduce((a, b) => a + b, 0)).toBe(10);
    for (const s of schedules) expect(await engine.prisma.job.count({ where: { scheduleId: s.id } })).toBe(1);
  });

  it("downtime: RUN_ONCE fires the latest missed slot once; SKIP drops stale slots", async () => {
    const yearly = { cronExpression: "0 0 1 1 *" };
    const once = await make({ ...yearly, missedPolicy: "RUN_ONCE" });
    const skip = await make({ ...yearly, missedPolicy: "SKIP" });
    await engine.prisma.schedule.updateMany({ data: { nextRunAt: new Date("2024-01-01T00:00:00Z") } }); // two years of missed slots
    expect(await tickSchedules(engine)).toBe(1);
    const onceJobs = await engine.prisma.job.findMany({ where: { scheduleId: once.id } });
    expect(onceJobs).toHaveLength(1);
    expect(onceJobs[0]!.idempotencyKey).toBe(`sched:${once.id}:2026-01-01T00:00:00.000Z`);
    expect(await engine.prisma.job.count({ where: { scheduleId: skip.id } })).toBe(0);
    for (const s of await engine.prisma.schedule.findMany()) expect(s.nextRunAt.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("paused schedules never fire; resuming recomputes next_run_at from now", async () => {
    const s = await make({ paused: true });
    await engine.prisma.schedule.update({ where: { id: s.id }, data: { nextRunAt: new Date(Date.now() - 60_000) } });
    expect(await tickSchedules(engine)).toBe(0);
    const resumed = await updateSchedule(engine, projectId, s.id, { paused: false });
    expect(resumed.nextRunAt.getTime()).toBeGreaterThan(Date.now());
    expect(await tickSchedules(engine)).toBe(0);
  });

  it("the running scheduler service fires a due schedule and a worker executes the job", async () => {
    cp = new ControlPlane(engine);
    await cp.start();
    worker = await startWorker(engine);
    const s = await make();
    await engine.prisma.schedule.update({ where: { id: s.id }, data: { nextRunAt: new Date(Date.now() + 300) } });
    const job = await waitFor(() => engine.prisma.job.findFirst({ where: { scheduleId: s.id, status: "COMPLETED" } }), { label: "scheduled job completed" });
    expect(job.result).toMatchObject({ reportType: "usage", rows: 100 });
  });
});
