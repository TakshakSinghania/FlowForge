import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OutboxDispatcher, type Engine } from "@flowforge/core";
import { FlowForge, FlowForgeError } from "../packages/sdk/src/index.js";
import { createApp } from "../apps/api/src/app.js";
import type { Worker } from "../apps/worker/src/worker.js";
import { closeEngine, resetState, signup, startWorker, testEngine } from "./helpers.js";

let engine: Engine;
let server: http.Server;
let dispatcher: OutboxDispatcher;
let worker: Worker;
let ff: FlowForge;

beforeAll(async () => {
  engine = testEngine();
  await resetState(engine);
  server = http.createServer(createApp(engine));
  await new Promise<void>((r) => server.listen(0, r));
  const { apiKey } = await signup(engine);
  ff = new FlowForge({ apiKey, baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
  dispatcher = new OutboxDispatcher(engine, { pollMs: 200, batch: 500 });
  await dispatcher.start();
  worker = await startWorker(engine);
});
afterAll(async () => {
  await worker.stop();
  await dispatcher.stop();
  server.close();
  await closeEngine(engine);
});

describe("SDK against the real API", () => {
  it("creates a job, waits for it, reads logs", async () => {
    const job = await ff.jobs.create({ name: "email.send", payload: { to: "ada@example.com", subject: "Welcome" }, priority: "high" });
    expect(job.status).toBe("CREATED");
    const done = await ff.jobs.waitFor<{ messageId: string }>(job.id, { timeoutMs: 15_000, intervalMs: 100 });
    expect(done.status).toBe("COMPLETED");
    expect(done.result?.messageId).toContain(job.id);
    expect(done.executions[0]!.status).toBe("SUCCEEDED");
    expect((await ff.jobs.logs(job.id)).length).toBeGreaterThan(0);
  });

  it("is idempotent with a key", async () => {
    const a = await ff.jobs.create({ name: "bench.noop", idempotencyKey: "sdk-1" });
    const b = await ff.jobs.create({ name: "bench.noop", idempotencyKey: "sdk-1" });
    expect(b.id).toBe(a.id);
  });

  it("bulk creates and iterates with cursors", async () => {
    const { created } = await ff.jobs.createMany(Array.from({ length: 120 }, () => ({ name: "bench.noop", priority: "low" as const })));
    expect(created).toBe(120);
    let n = 0;
    for await (const _ of ff.jobs.iterate({ priority: "LOW", limit: 50 })) n++;
    expect(n).toBe(120);
  });

  it("cancels and retries", async () => {
    const job = await ff.jobs.create({ name: "demo.long-running", payload: { durationMs: 10_000 }, delayMs: 60_000 });
    expect((await ff.jobs.cancel(job.id)).status).toBe("CANCELLED");
    expect((await ff.jobs.retry(job.id)).status).toBe("QUEUED");
    await ff.jobs.cancel(job.id);
  });

  it("runs a workflow to completion", async () => {
    const wf = await ff.workflows.create({
      name: "sdk pipeline",
      steps: [
        { key: "a", name: "bench.noop" },
        { key: "b", name: "bench.noop", dependsOn: ["a"] },
        { key: "c", name: "bench.noop", dependsOn: ["a"] },
        { key: "d", name: "bench.noop", dependsOn: ["b", "c"] },
      ],
    });
    const done = await ff.workflows.waitFor(wf.id, { timeoutMs: 20_000, intervalMs: 100 });
    expect(done.status).toBe("COMPLETED");
    expect(done.steps.find((s) => s.key === "d")!.dependsOn.sort()).toEqual(["b", "c"]);
  });

  it("manages schedules", async () => {
    expect(await ff.schedules.preview("0 9 * * 1-5", "Europe/London")).toHaveLength(5);
    const s = await ff.schedules.create({ name: "weekday digest", cronExpression: "0 9 * * 1-5", timezone: "Europe/London", jobName: "email.send", payload: { to: "team@example.com", subject: "Digest" } });
    expect(s.upcoming).toHaveLength(5);
    expect((await ff.schedules.pause(s.id)).paused).toBe(true);
    expect((await ff.schedules.resume(s.id)).paused).toBe(false);
    await ff.schedules.delete(s.id);
    expect(await ff.schedules.list()).toHaveLength(0);
  });

  it("surfaces typed errors", async () => {
    const err = await ff.jobs.create({ name: "email.send", payload: { to: "nope" } }).catch((e) => e);
    expect(err).toBeInstanceOf(FlowForgeError);
    expect(err.code).toBe("INVALID_PAYLOAD");
    await expect(new FlowForge({ apiKey: "ff_live_wrong", baseURL: (ff as never as { jobs: { http: { baseURL: string } } }).jobs.http.baseURL }).jobs.list()).rejects.toMatchObject({ status: 401 });
  });
});
