import type { Overview } from "./types";

export type HealthLevel = "ok" | "warn" | "err" | "idle";
export interface Health {
  level: HealthLevel;
  title: string;
  detail: string;
}

/**
 * One-line system state for the overview banner, derived only from the analytics API.
 * Order matters: the most actionable problem wins.
 */
export function systemHealth(o: Overview): Health {
  const waiting = o.queue.projectReady;
  const finished = o.jobs.completed + o.jobs.failed;
  if (o.workers.online === 0)
    return waiting > 0
      ? { level: "err", title: "No workers online", detail: `${waiting} job${waiting === 1 ? " is" : "s are"} waiting and nothing is processing them.` }
      : { level: "idle", title: "No workers online", detail: "Jobs will queue until a worker connects." };
  if (o.workers.unhealthy > 0) return { level: "warn", title: "Degraded", detail: `${o.workers.unhealthy} worker${o.workers.unhealthy === 1 ? " has" : "s have"} stopped sending heartbeats; their jobs are recovered when the lease expires.` };
  const free = o.workers.capacity - o.workers.busySlots;
  if (waiting > 0 && free === 0 && waiting >= o.workers.capacity) return { level: "warn", title: "Backlog building", detail: `${waiting} ready jobs and every worker slot is busy.` };
  if (finished >= 20 && o.jobs.successRate != null && o.jobs.successRate < 0.9)
    return { level: "warn", title: "Elevated failures", detail: `${((1 - o.jobs.successRate) * 100).toFixed(1)}% of finished jobs failed in this range.` };
  return { level: "ok", title: "All systems operational", detail: `${o.workers.online} worker${o.workers.online === 1 ? "" : "s"} online, ${free} of ${o.workers.capacity} slots free.` };
}
