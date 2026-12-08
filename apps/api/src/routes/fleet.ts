import { Router } from "express";
import { z } from "zod";
import { AppError, type Engine } from "@flowforge/core";
import { analyticsRangeQuery } from "@flowforge/shared";
import { projectId } from "../auth/middleware.js";
import { parse } from "../http/errors.js";
import { jobSeries, overview, workerSeries } from "../services/analytics.js";

/** Workers are shared platform infrastructure; job details shown on them are scoped to the caller's project. */
export function workerRoutes(engine: Engine) {
  const r = Router();

  async function projectStats(pid: string, workerIds: string[]) {
    const [counts, running] = await Promise.all([
      engine.prisma.jobExecution.groupBy({
        by: ["workerId", "status"],
        where: { projectId: pid, workerId: { in: workerIds } },
        _count: { _all: true },
      }),
      engine.prisma.job.findMany({
        where: { projectId: pid, status: "RUNNING", leaseOwner: { in: workerIds } },
        select: { id: true, name: true, leaseOwner: true, startedAt: true },
      }),
    ]);
    return (id: string) => ({
      completedJobs: counts.filter((c) => c.workerId === id && c.status === "SUCCEEDED").reduce((n, c) => n + c._count._all, 0),
      failedJobs: counts.filter((c) => c.workerId === id && ["FAILED", "TIMED_OUT", "LOST"].includes(c.status)).reduce((n, c) => n + c._count._all, 0),
      currentJobs: running.filter((j) => j.leaseOwner === id).map(({ leaseOwner: _, ...j }) => j),
    });
  }

  r.get("/", async (req, res) => {
    const q = parse(z.object({ includeOffline: z.enum(["true", "false"]).default("false") }), req.query);
    const workers = await engine.prisma.worker.findMany({
      where: q.includeOffline === "true" ? { lastHeartbeatAt: { gte: new Date(Date.now() - 86_400_000) } } : { status: { not: "OFFLINE" } },
      orderBy: [{ status: "asc" }, { startedAt: "desc" }],
      take: 200,
    });
    const stats = await projectStats(projectId(req), workers.map((w) => w.id));
    const now = Date.now();
    res.json({
      data: workers.map((w) => ({
        ...w,
        uptimeMs: (w.stoppedAt?.getTime() ?? now) - w.startedAt.getTime(),
        heartbeatAgeMs: now - w.lastHeartbeatAt.getTime(),
        ...stats(w.id),
      })),
    });
  });

  r.get("/:id", async (req, res) => {
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const w = await engine.prisma.worker.findUnique({ where: { id } });
    if (!w) throw new AppError(404, "NOT_FOUND", "Worker not found");
    const [stats, heartbeats, recent] = await Promise.all([
      projectStats(projectId(req), [id]),
      engine.prisma.workerHeartbeat.findMany({ where: { workerId: id }, orderBy: { createdAt: "desc" }, take: 120 }),
      engine.prisma.jobExecution.findMany({
        where: { workerId: id, projectId: projectId(req) },
        orderBy: { startedAt: "desc" },
        take: 25,
        include: { job: { select: { name: true } } },
      }),
    ]);
    const now = Date.now();
    res.json({
      data: {
        ...w,
        uptimeMs: (w.stoppedAt?.getTime() ?? now) - w.startedAt.getTime(),
        heartbeatAgeMs: now - w.lastHeartbeatAt.getTime(),
        ...stats(id),
        heartbeats: heartbeats.reverse().map((h) => ({ t: h.createdAt, activeJobs: h.activeJobs, concurrency: h.concurrency, rssMb: Math.round(Number(h.rssBytes) / 1_048_576) })),
        recentExecutions: recent.map((e) => ({ id: e.id, jobId: e.jobId, jobName: e.job.name, attempt: e.attempt, status: e.status, startedAt: e.startedAt, durationMs: e.durationMs })),
      },
    });
  });

  return r;
}

export function analyticsRoutes(engine: Engine) {
  const r = Router();
  r.get("/overview", async (req, res) => res.json({ data: await overview(engine, projectId(req), parse(analyticsRangeQuery, req.query).range) }));
  r.get("/jobs", async (req, res) => res.json({ data: await jobSeries(engine, projectId(req), parse(analyticsRangeQuery, req.query).range) }));
  r.get("/workers", async (req, res) => res.json({ data: await workerSeries(engine, parse(analyticsRangeQuery, req.query).range) }));
  return r;
}

export function deadLetterRoutes(engine: Engine) {
  const r = Router();
  /** Failure reasons grouped by job type and error code. */
  r.get("/summary", async (req, res) => {
    const rows = await engine.prisma.$queryRaw<{ name: string; code: string | null; count: number; last_failed_at: Date | null; sample: string | null }[]>`
      SELECT name, error->>'code' AS code, count(*)::int AS count, max(finished_at) AS last_failed_at, max(error->>'message') AS sample
      FROM jobs
      WHERE project_id = ${projectId(req)}::uuid AND status IN ('FAILED', 'DEAD_LETTERED') AND archived_at IS NULL
      GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 25`;
    res.json({ data: rows.map((r) => ({ name: r.name, code: r.code, count: r.count, lastFailedAt: r.last_failed_at, sampleMessage: r.sample })) });
  });
  return r;
}
