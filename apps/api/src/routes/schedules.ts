import { Router } from "express";
import { z } from "zod";
import { AppError, assertValidCron, createSchedule, cronNext, updateSchedule, type Engine } from "@flowforge/core";
import type { Schedule } from "@flowforge/db";
import { createScheduleSchema, updateScheduleSchema } from "@flowforge/shared";
import { authorize, projectId } from "../auth/middleware.js";
import { parse } from "../http/errors.js";
import { audit } from "../services/audit.js";

const idParam = z.object({ id: z.uuid() });

const withPreview = (s: Schedule) => ({
  ...s,
  upcoming: s.paused ? [] : cronNext(s.cronExpression, s.timezone, new Date(), 5),
});

export function scheduleRoutes(engine: Engine) {
  const r = Router();

  r.get("/", async (req, res) => {
    const rows = await engine.prisma.schedule.findMany({ where: { projectId: projectId(req) }, orderBy: { createdAt: "desc" } });
    res.json({ data: rows.map(withPreview) });
  });

  /** Upcoming one-time (delayed) jobs, shown alongside recurring schedules. */
  r.get("/delayed-jobs", async (req, res) => {
    const rows = await engine.prisma.job.findMany({
      where: { projectId: projectId(req), status: { in: ["CREATED", "QUEUED"] }, availableAt: { gt: new Date() }, workflowStep: null },
      orderBy: { availableAt: "asc" },
      take: 100,
      select: { id: true, name: true, priority: true, availableAt: true, createdAt: true, status: true, scheduleId: true },
    });
    res.json({ data: rows });
  });

  /** Validates a cron expression and previews its next runs (used by the schedule form). */
  r.get("/preview", async (req, res) => {
    const q = parse(z.object({ cron: z.string().min(1).max(120), timezone: z.string().default("UTC") }), req.query);
    assertValidCron(q.cron, q.timezone);
    res.json({ data: { upcoming: cronNext(q.cron, q.timezone, new Date(), 5) } });
  });

  r.post("/", authorize("jobs.write"), async (req, res) => {
    const body = parse(createScheduleSchema, req.body);
    const s = await createSchedule(engine, projectId(req), body);
    await audit(engine, req, "schedule.created", { type: "schedule", id: s.id }, { name: s.name, cron: s.cronExpression });
    res.status(201).json({ data: withPreview(s) });
  });

  r.get("/:id", async (req, res) => {
    const { id } = parse(idParam, req.params);
    const s = await engine.prisma.schedule.findFirst({ where: { id, projectId: projectId(req) } });
    if (!s) throw new AppError(404, "NOT_FOUND", "Schedule not found");
    res.json({ data: withPreview(s) });
  });

  r.patch("/:id", authorize("jobs.write"), async (req, res) => {
    const { id } = parse(idParam, req.params);
    const body = parse(updateScheduleSchema, req.body);
    const s = await updateSchedule(engine, projectId(req), id, body);
    await audit(engine, req, "schedule.updated", { type: "schedule", id }, body);
    res.json({ data: withPreview(s) });
  });

  r.delete("/:id", authorize("jobs.write"), async (req, res) => {
    const { id } = parse(idParam, req.params);
    const { count } = await engine.prisma.schedule.deleteMany({ where: { id, projectId: projectId(req) } });
    if (!count) throw new AppError(404, "NOT_FOUND", "Schedule not found");
    await audit(engine, req, "schedule.deleted", { type: "schedule", id });
    res.status(204).end();
  });

  return r;
}
