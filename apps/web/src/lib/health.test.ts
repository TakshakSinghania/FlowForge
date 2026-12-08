import { describe, expect, it } from "vitest";
import { systemHealth } from "./health";
import type { Overview } from "./types";

const base = (): Overview =>
  ({
    range: "24h",
    jobs: { total: 100, byStatus: {}, completed: 95, failed: 5, successRate: 0.95 },
    active: { total: 0, running: 0, queued: 0, retrying: 0 },
    queue: { projectReady: 0, projectDelayed: 0, globalReady: 0, globalDelayed: 0 },
    executions: { succeeded: 95, failed: 5, avgDurationMs: 10, p95DurationMs: 20, avgQueueLatencyMs: 1, p95QueueLatencyMs: 2 },
    workers: { online: 2, unhealthy: 0, capacity: 16, busySlots: 4 },
  }) as Overview;

describe("systemHealth", () => {
  it("is operational with healthy workers and a low failure rate", () => {
    expect(systemHealth(base())).toMatchObject({ level: "ok", detail: "2 workers online, 12 of 16 slots free." });
  });
  it("flags waiting jobs with no workers as an error, but an empty idle system only as idle", () => {
    const o = base();
    o.workers = { online: 0, unhealthy: 0, capacity: 0, busySlots: 0 };
    expect(systemHealth(o).level).toBe("idle");
    o.queue.projectReady = 3;
    expect(systemHealth(o)).toMatchObject({ level: "err", detail: "3 jobs are waiting and nothing is processing them." });
  });
  it("prefers unhealthy workers over backlog and failures", () => {
    const o = base();
    o.workers.unhealthy = 1;
    o.jobs.successRate = 0.5;
    expect(systemHealth(o).title).toBe("Degraded");
  });
  it("reports a backlog only when every slot is busy and the queue exceeds capacity", () => {
    const o = base();
    o.workers.busySlots = 16;
    o.queue.projectReady = 15;
    expect(systemHealth(o).level).toBe("ok");
    o.queue.projectReady = 16;
    expect(systemHealth(o).title).toBe("Backlog building");
  });
  it("needs at least 20 finished jobs before calling failures elevated", () => {
    const o = base();
    o.jobs = { total: 10, byStatus: {}, completed: 5, failed: 5, successRate: 0.5 };
    expect(systemHealth(o).level).toBe("ok");
    o.jobs = { total: 40, byStatus: {}, completed: 30, failed: 10, successRate: 0.75 };
    expect(systemHealth(o)).toMatchObject({ title: "Elevated failures", detail: "25.0% of finished jobs failed in this range." });
  });
});
