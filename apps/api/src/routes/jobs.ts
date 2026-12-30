import { Router } from "express";
import { z } from "zod";
import { AppError, archiveJob, cancelJob, createJobs, deleteJob, retryJob, type Engine } from "@flowforge/core";
import { Prisma } from "@flowforge/db";
import { bulkCreateJobsSchema, createJobSchema, listJobsQuery } from "@flowforge/shared";
import { authorize, projectId } from "../auth/middleware.js";
import { parse } from "../http/errors.js";
import { audit } from "../services/audit.js";
import { decodeCursor, encodeCursor, serializeExecution, serializeJob, serializeLog } from "../services/serialize.js";

const idParam = z.object({ id: z.uuid() });
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const withStep = { workflowStep: { select: { workflowId: true, key: true } } } as const;

/** Job routes. Mounted behind requireProject: every query is scoped to req.project. */
export function jobRoutes(engine: Engine) {
  const r = Router();

  r.post("/", authorize("jobs.write"), async (req, res) => {
    const body = parse(createJobSchema, req.body);
    // Idempotency-Key header is accepted as an alias for the body field; an empty one means no key
    const headerKey = req.header("idempotency-key") || undefined;
    const [result] = await createJobs(engine, projectId(req), [{ ...body, idempotencyKey: body.idempotencyKey ?? headerKey }]);
    res.setHeader("Idempotent-Replayed", String(!result!.created));
    res.status(result!.created ? 201 : 200).json({ data: serializeJob(result!.job) });
  });

  r.post("/bulk", authorize("jobs.write"), async (req, res) => {
    const body = parse(bulkCreateJobsSchema, req.body);
    const results = await createJobs(engine, projectId(req), body.jobs);
    res.status(201).json({
      data: results.map((x) => ({ ...serializeJob(x.job), created: x.created })),
      meta: { created: results.filter((x) => x.created).length, replayed: results.filter((x) => !x.created).length },
    });
  });

  r.get("/", async (req, res) => {
    const q = parse(listJobsQuery, req.query);
    const asc = q.sort === "createdAt";
    const cursor = q.cursor ? decodeCursor(q.cursor) : null;
    if (q.cursor && !cursor) throw new AppError(400, "INVALID_CURSOR", "cursor is malformed");
    const search = q.q?.trim();
    const where: Prisma.JobWhereInput = {
      projectId: projectId(req),
      ...(q.status?.length ? { status: { in: q.status } } : {}),
      ...(q.priority?.length ? { priority: { in: q.priority } } : {}),
      ...(q.name ? { name: q.name } : {}),
      ...(q.workflowId ? { workflowStep: { workflowId: q.workflowId } } : {}),
      ...(q.scheduleId ? { scheduleId: q.scheduleId } : {}),
      archivedAt: q.archived === "true" ? { not: null } : null,
      // search: full job id, idempotency key, or job-name prefix (index-backed)
      ...(search ? (UUID_RE.test(search) ? { id: search } : { OR: [{ name: { startsWith: search } }, { idempotencyKey: search }] }) : {}),
      ...(cursor
        ? {
            AND: [
              {
                OR: [
                  { createdAt: asc ? { gt: cursor.createdAt } : { lt: cursor.createdAt } },
                  { createdAt: cursor.createdAt, id: asc ? { gt: cursor.id } : { lt: cursor.id } },
                ],
              },
            ],
          }
        : {}),
    };
    const rows = await engine.prisma.job.findMany({
      where,
      orderBy: [{ createdAt: asc ? "asc" : "desc" }, { id: asc ? "asc" : "desc" }],
      take: q.limit + 1,
      include: withStep,
    });
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    res.json({
      data: page.map(serializeJob),
      meta: { nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null, limit: q.limit },
    });
  });

  /** Status counts for filter chips (index-backed group by). */
  r.get("/counts", async (req, res) => {
    const rows = await engine.prisma.job.groupBy({
      by: ["status"],
      where: { projectId: projectId(req), archivedAt: null },
      _count: { _all: true },
    });
    res.json({ data: Object.fromEntries(rows.map((x) => [x.status, x._count._all])) });
  });

  r.post("/bulk-actions", authorize("jobs.write"), async (req, res) => {
    const body = parse(
      z.object({ action: z.enum(["cancel", "retry", "archive", "delete"]), ids: z.array(z.uuid()).min(1).max(200) }),
      req.body,
    );
    const op = { cancel: cancelJob, retry: retryJob, archive: archiveJob, delete: deleteJob }[body.action];
    const results = [];
    for (const id of body.ids) {
      try {
        await op(engine, projectId(req), id);
        results.push({ id, ok: true });
      } catch (e) {
        results.push({ id, ok: false, error: e instanceof AppError ? e.message : "Internal error" });
      }
    }
    await audit(engine, req, `job.bulk_${body.action}`, undefined, { count: body.ids.length, ok: results.filter((x) => x.ok).length });
    res.json({ data: results });
  });

  r.get("/:id", async (req, res) => {
    const { id } = parse(idParam, req.params);
    const job = await engine.prisma.job.findFirst({
      where: { id, projectId: projectId(req) },
      include: { ...withStep, executions: { orderBy: { attempt: "asc" }, include: { worker: { select: { name: true } } } } },
    });
    if (!job) throw new AppError(404, "NOT_FOUND", "Job not found");
    res.json({ data: { ...serializeJob(job), executions: job.executions.map(serializeExecution) } });
  });

  r.get("/:id/logs", async (req, res) => {
    const { id } = parse(idParam, req.params);
    const q = parse(
      z.object({ executionId: z.uuid().optional(), level: z.enum(["debug", "info", "warn", "error"]).optional() }),
      req.query,
    );
    const job = await engine.prisma.job.findFirst({ where: { id, projectId: projectId(req) }, select: { id: true } });
    if (!job) throw new AppError(404, "NOT_FOUND", "Job not found");
    const logs = await engine.prisma.jobLog.findMany({
      where: { jobId: id, ...(q.executionId ? { executionId: q.executionId } : {}), ...(q.level ? { level: q.level } : {}) },
      orderBy: { id: "asc" },
      take: 1000,
    });
    res.json({ data: logs.map(serializeLog) });
  });

  r.post("/:id/cancel", authorize("jobs.write"), async (req, res) => {
    const { id } = parse(idParam, req.params);
    const job = await cancelJob(engine, projectId(req), id);
    await audit(engine, req, "job.cancelled", { type: "job", id });
    res.json({ data: serializeJob(job) });
  });

  r.post("/:id/retry", authorize("jobs.write"), async (req, res) => {
    const { id } = parse(idParam, req.params);
    const job = await retryJob(engine, projectId(req), id);
    await audit(engine, req, "job.retried", { type: "job", id });
    res.json({ data: serializeJob(job) });
  });

  r.post("/:id/archive", authorize("jobs.write"), async (req, res) => {
    const { id } = parse(idParam, req.params);
    res.json({ data: serializeJob(await archiveJob(engine, projectId(req), id)) });
  });

  r.delete("/:id", authorize("jobs.write"), async (req, res) => {
    const { id } = parse(idParam, req.params);
    await deleteJob(engine, projectId(req), id);
    await audit(engine, req, "job.deleted", { type: "job", id });
    res.status(204).end();
  });

  return r;
}
