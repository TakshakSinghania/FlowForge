import type { Priority, RealtimeEvent } from "@flowforge/shared";
import type { Engine } from "./engine.js";
import { failAttempt } from "./execution.js";

/**
 * Lease reaper: RUNNING jobs whose lease expired (worker crashed, hung or partitioned) are failed
 * through the normal retry path with a LOST execution. The fenced CAS (lease_version + expiry)
 * means a worker that renewed in time, or another reaper, wins instead.
 */
export async function reapExpiredLeases(engine: Engine, limit = 200): Promise<number> {
  const expired = await engine.prisma.job.findMany({
    where: { status: "RUNNING", leaseExpiresAt: { lt: new Date() } },
    select: { id: true, leaseVersion: true, attempts: true, leaseOwner: true },
    take: limit,
  });
  let reaped = 0;
  for (const j of expired) {
    const exec = await engine.prisma.jobExecution.findUnique({ where: { jobId_attempt: { jobId: j.id, attempt: j.attempts } }, select: { id: true, startedAt: true } });
    const res = await failAttempt(
      engine,
      { id: j.id, leaseVersion: j.leaseVersion, executionId: exec?.id ?? "00000000-0000-0000-0000-000000000000" },
      { code: "WORKER_LOST", message: `Lease expired: worker ${j.leaseOwner ?? "?"} stopped renewing (crash, hang or partition)`, retryable: true },
      { executionStatus: "LOST", durationMs: exec ? Date.now() - exec.startedAt.getTime() : 0, requireExpiredLease: true },
    );
    if (res.recorded) reaped++;
  }
  if (reaped) engine.log.warn({ reaped }, "reaped expired leases");
  return reaped;
}

/**
 * Reconciler: Redis is not durable, so QUEUED/RETRYING jobs that PostgreSQL says should be queued
 * but Redis does not hold (flush, failover, pop-then-crash) are re-added. Scans with a keyset
 * cursor so a deep backlog is covered over successive passes.
 */
export class QueueReconciler {
  private cursor: { availableAt: Date; id: string } | null = null;

  constructor(
    private readonly engine: Engine,
    private readonly opts = { batch: 1000, minAgeMs: 10_000 },
  ) {}

  async run(): Promise<number> {
    const threshold = new Date(Date.now() - this.opts.minAgeMs);
    const c = this.cursor;
    const jobs = await this.engine.prisma.job.findMany({
      where: {
        status: { in: ["QUEUED", "RETRYING"] },
        updatedAt: { lt: threshold },
        ...(c ? { OR: [{ availableAt: { gt: c.availableAt } }, { availableAt: c.availableAt, id: { gt: c.id } }] } : {}),
      },
      orderBy: [{ availableAt: "asc" }, { id: "asc" }],
      select: { id: true, priority: true, availableAt: true },
      take: this.opts.batch,
    });
    const last = jobs.at(-1);
    this.cursor = jobs.length === this.opts.batch && last ? { availableAt: last.availableAt, id: last.id } : null;
    if (!jobs.length) return 0;
    const present = await this.engine.queue.present(jobs.map((j) => ({ jobId: j.id, priority: j.priority as Priority })));
    const missing = jobs.filter((_, i) => !present[i]);
    await this.engine.queue.enqueue(missing.map((j) => ({ jobId: j.id, priority: j.priority as Priority, availableAtMs: j.availableAt.getTime() })));
    if (missing.length) this.engine.log.warn({ restored: missing.length }, "reconciler restored jobs missing from Redis");
    return missing.length;
  }
}

export const HEALTH = { unhealthyAfterMs: 15_000, offlineAfterMs: 45_000 };

/** Heartbeat-based worker health: late -> UNHEALTHY, silent -> OFFLINE. */
export async function monitorWorkers(engine: Engine): Promise<RealtimeEvent[]> {
  const now = Date.now();
  const offline = await engine.prisma.worker.updateManyAndReturn({
    where: { status: { not: "OFFLINE" }, lastHeartbeatAt: { lt: new Date(now - HEALTH.offlineAfterMs) } },
    data: { status: "OFFLINE", stoppedAt: new Date(), activeJobs: 0 },
    select: { id: true },
  });
  const unhealthy = await engine.prisma.worker.updateManyAndReturn({
    where: { status: { notIn: ["OFFLINE", "UNHEALTHY"] }, lastHeartbeatAt: { lt: new Date(now - HEALTH.unhealthyAfterMs) } },
    data: { status: "UNHEALTHY" },
    select: { id: true },
  });
  const events: RealtimeEvent[] = [
    ...offline.map((w) => ({ type: "worker.updated" as const, workerId: w.id, status: "OFFLINE", ts: now })),
    ...unhealthy.map((w) => ({ type: "worker.updated" as const, workerId: w.id, status: "UNHEALTHY", ts: now })),
  ];
  await engine.events.publish(events);
  return events;
}

export const RETENTION = {
  outboxDeliveredMs: 86_400_000,
  heartbeatsMs: 86_400_000,
  jobLogsMs: 14 * 86_400_000,
  offlineWorkersMs: 7 * 86_400_000,
  expiredSessions: true,
};

/** Deletes operational data past its retention window, in bounded batches. */
export async function sweepRetention(engine: Engine): Promise<Record<string, number>> {
  const ago = (ms: number) => new Date(Date.now() - ms);
  const p = engine.prisma;
  const out: Record<string, number> = {};
  out.outbox = await p.$executeRaw`DELETE FROM outbox_events WHERE id IN (SELECT id FROM outbox_events WHERE delivered_at < ${ago(RETENTION.outboxDeliveredMs)} LIMIT 10000)`;
  out.heartbeats = await p.$executeRaw`DELETE FROM worker_heartbeats WHERE id IN (SELECT id FROM worker_heartbeats WHERE created_at < ${ago(RETENTION.heartbeatsMs)} LIMIT 10000)`;
  out.jobLogs = await p.$executeRaw`DELETE FROM job_logs WHERE id IN (SELECT id FROM job_logs WHERE created_at < ${ago(RETENTION.jobLogsMs)} LIMIT 10000)`;
  out.workers = (await p.worker.deleteMany({ where: { status: "OFFLINE", lastHeartbeatAt: { lt: ago(RETENTION.offlineWorkersMs) } } })).count;
  out.sessions = (await p.session.deleteMany({ where: { expiresAt: { lt: new Date() } } })).count;
  return out;
}
