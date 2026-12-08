import type { Engine } from "@flowforge/core";

export type Range = "1h" | "24h" | "7d" | "30d";
const RANGES: Record<Range, { ms: number; bucket: string; bucketMs: number }> = {
  "1h": { ms: 3_600_000, bucket: "1 minute", bucketMs: 60_000 },
  "24h": { ms: 86_400_000, bucket: "30 minutes", bucketMs: 1_800_000 },
  "7d": { ms: 7 * 86_400_000, bucket: "6 hours", bucketMs: 21_600_000 },
  "30d": { ms: 30 * 86_400_000, bucket: "1 day", bucketMs: 86_400_000 },
};

function window(range: Range) {
  const r = RANGES[range];
  // align the origin to the bucket size so buckets are stable between refreshes
  const since = new Date(Math.floor((Date.now() - r.ms) / r.bucketMs) * r.bucketMs);
  return { ...r, since };
}

/** Emits one row per bucket (zero-filled) so charts never skip empty intervals. */
function fill<T extends Record<string, number>>(since: Date, bucketMs: number, rows: ({ t: Date } & Partial<T>)[], zero: T) {
  const byT = new Map(rows.map((r) => [new Date(r.t).getTime(), r]));
  const out: ({ t: string } & T)[] = [];
  for (let t = since.getTime(); t <= Date.now(); t += bucketMs) {
    const row = byT.get(t);
    const filled = { ...zero };
    for (const k of Object.keys(zero) as (keyof T)[]) if (row?.[k] != null) filled[k] = Number(row[k]) as T[keyof T];
    out.push({ t: new Date(t).toISOString(), ...filled });
  }
  return out;
}

const num = (v: unknown) => (v == null ? null : Math.round(Number(v)));

/** Dashboard summary. Every figure is computed from PostgreSQL/Redis, nothing is synthesized. */
export async function overview(engine: Engine, projectId: string, range: Range) {
  const { since } = window(range);
  const p = engine.prisma;
  const [inRange, active, exec, due, workers, redisDepth] = await Promise.all([
    p.job.groupBy({ by: ["status"], where: { projectId, createdAt: { gte: since } }, _count: { _all: true } }),
    p.job.groupBy({ by: ["status"], where: { projectId, status: { in: ["CREATED", "QUEUED", "RUNNING", "RETRYING"] } }, _count: { _all: true } }),
    p.$queryRaw<{ succeeded: number; failed: number; avg_ms: number | null; p95_ms: number | null; avg_latency: number | null; p95_latency: number | null }[]>`
      SELECT count(*) FILTER (WHERE status = 'SUCCEEDED')::int AS succeeded,
             count(*) FILTER (WHERE status IN ('FAILED','TIMED_OUT','LOST'))::int AS failed,
             avg(duration_ms) FILTER (WHERE status = 'SUCCEEDED') AS avg_ms,
             percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) FILTER (WHERE status = 'SUCCEEDED') AS p95_ms,
             avg(queue_latency_ms) AS avg_latency,
             percentile_cont(0.95) WITHIN GROUP (ORDER BY queue_latency_ms) AS p95_latency
      FROM job_executions WHERE project_id = ${projectId}::uuid AND started_at >= ${since}`,
    p.$queryRaw<{ ready: number; delayed: number }[]>`
      SELECT count(*) FILTER (WHERE available_at <= now())::int AS ready, count(*) FILTER (WHERE available_at > now())::int AS delayed
      FROM jobs WHERE project_id = ${projectId}::uuid AND status IN ('QUEUED','RETRYING')`,
    p.worker.findMany({ where: { status: { not: "OFFLINE" } }, select: { status: true, concurrency: true, activeJobs: true } }),
    engine.queue.depth(),
  ]);
  const counts = Object.fromEntries(inRange.map((r) => [r.status, r._count._all])) as Record<string, number>;
  const activeCounts = Object.fromEntries(active.map((r) => [r.status, r._count._all])) as Record<string, number>;
  const completed = counts.COMPLETED ?? 0;
  const failed = (counts.FAILED ?? 0) + (counts.DEAD_LETTERED ?? 0);
  const e = exec[0]!;
  const healthy = workers.filter((w) => w.status !== "UNHEALTHY");
  return {
    range,
    since,
    jobs: {
      total: Object.values(counts).reduce((a, b) => a + b, 0),
      byStatus: counts,
      completed,
      failed,
      successRate: completed + failed ? completed / (completed + failed) : null,
    },
    active: {
      total: Object.values(activeCounts).reduce((a, b) => a + b, 0),
      running: activeCounts.RUNNING ?? 0,
      queued: (activeCounts.QUEUED ?? 0) + (activeCounts.CREATED ?? 0),
      retrying: activeCounts.RETRYING ?? 0,
    },
    queue: { projectReady: due[0]!.ready, projectDelayed: due[0]!.delayed, globalReady: redisDepth.ready, globalDelayed: redisDepth.delayed },
    executions: {
      succeeded: e.succeeded,
      failed: e.failed,
      avgDurationMs: num(e.avg_ms),
      p95DurationMs: num(e.p95_ms),
      avgQueueLatencyMs: num(e.avg_latency),
      p95QueueLatencyMs: num(e.p95_latency),
    },
    workers: {
      online: healthy.length,
      unhealthy: workers.length - healthy.length,
      capacity: healthy.reduce((n, w) => n + w.concurrency, 0),
      busySlots: healthy.reduce((n, w) => n + w.activeJobs, 0),
    },
  };
}

export async function jobSeries(engine: Engine, projectId: string, range: Range) {
  const { since, bucket, bucketMs } = window(range);
  const [created, finished, byName] = await Promise.all([
    engine.prisma.$queryRaw<{ t: Date; created: number }[]>`
      SELECT date_bin(${bucket}::interval, created_at, ${since}) AS t, count(*)::int AS created
      FROM jobs WHERE project_id = ${projectId}::uuid AND created_at >= ${since} GROUP BY 1`,
    engine.prisma.$queryRaw<{ t: Date; succeeded: number; failed: number; avg_ms: number | null; avg_latency: number | null }[]>`
      SELECT date_bin(${bucket}::interval, finished_at, ${since}) AS t,
             count(*) FILTER (WHERE status = 'SUCCEEDED')::int AS succeeded,
             count(*) FILTER (WHERE status IN ('FAILED','TIMED_OUT','LOST'))::int AS failed,
             avg(duration_ms) FILTER (WHERE status = 'SUCCEEDED') AS avg_ms,
             avg(queue_latency_ms) AS avg_latency
      FROM job_executions WHERE project_id = ${projectId}::uuid AND started_at >= ${since} AND finished_at IS NOT NULL GROUP BY 1`,
    engine.prisma.$queryRaw<{ name: string; total: number; completed: number; failed: number; avg_ms: number | null }[]>`
      SELECT j.name, count(DISTINCT j.id)::int AS total,
             count(DISTINCT j.id) FILTER (WHERE j.status = 'COMPLETED')::int AS completed,
             count(DISTINCT j.id) FILTER (WHERE j.status IN ('FAILED','DEAD_LETTERED'))::int AS failed,
             avg(e.duration_ms) FILTER (WHERE e.status = 'SUCCEEDED') AS avg_ms
      FROM jobs j LEFT JOIN job_executions e ON e.job_id = j.id
      WHERE j.project_id = ${projectId}::uuid AND j.created_at >= ${since}
      GROUP BY j.name ORDER BY total DESC LIMIT 12`,
  ]);
  const merged = new Map<number, Record<string, unknown> & { t: Date }>();
  for (const r of created) merged.set(new Date(r.t).getTime(), { t: r.t, created: r.created });
  for (const r of finished) {
    const k = new Date(r.t).getTime();
    merged.set(k, { ...(merged.get(k) ?? { t: r.t }), succeeded: r.succeeded, failed: r.failed, avgDurationMs: num(r.avg_ms), avgQueueLatencyMs: num(r.avg_latency) });
  }
  return {
    range,
    bucket,
    series: fill(since, bucketMs, [...merged.values()] as never, { created: 0, succeeded: 0, failed: 0, avgDurationMs: 0, avgQueueLatencyMs: 0 }),
    byName: byName.map((r) => ({ ...r, avgDurationMs: num(r.avg_ms), failureRate: r.total ? r.failed / r.total : 0 })),
  };
}

/** Fleet utilization from heartbeats (workers are shared infrastructure, see ENGINEERING_DECISIONS ED-7). */
export async function workerSeries(engine: Engine, range: Range) {
  const { since, bucket, bucketMs } = window(range);
  const rows = await engine.prisma.$queryRaw<{ t: Date; utilization: number; workers: number; active: number }[]>`
    SELECT t, avg(util)::float AS utilization, count(DISTINCT worker_id)::int AS workers, avg(active)::float AS active FROM (
      SELECT date_bin(${bucket}::interval, created_at, ${since}) AS t, worker_id,
             avg(active_jobs::float / NULLIF(concurrency, 0)) AS util, avg(active_jobs) AS active
      FROM worker_heartbeats WHERE created_at >= ${since} GROUP BY 1, 2) per_worker
    GROUP BY t`;
  return {
    range,
    bucket,
    series: fill(since, bucketMs, rows, { utilization: 0, workers: 0, active: 0 }),
  };
}
