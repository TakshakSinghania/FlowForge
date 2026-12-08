import { Router } from "express";
import { z } from "zod";
import { AppError, cancelWorkflow, createWorkflow, type Engine } from "@flowforge/core";
import { createWorkflowSchema } from "@flowforge/shared";
import { authorize, projectId } from "../auth/middleware.js";
import { parse } from "../http/errors.js";
import { audit } from "../services/audit.js";
import { decodeCursor, encodeCursor } from "../services/serialize.js";

const idParam = z.object({ id: z.uuid() });

export function workflowRoutes(engine: Engine) {
  const r = Router();

  r.post("/", authorize("jobs.write"), async (req, res) => {
    const body = parse(createWorkflowSchema, req.body);
    const wf = await createWorkflow(engine, projectId(req), body);
    await audit(engine, req, "workflow.created", { type: "workflow", id: wf.id }, { name: wf.name, steps: wf.totalSteps });
    res.status(201).json({ data: wf });
  });

  r.get("/", async (req, res) => {
    const q = parse(
      z.object({
        status: z.enum(["RUNNING", "COMPLETED", "FAILED", "CANCELLED"]).optional(),
        cursor: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(25),
      }),
      req.query,
    );
    const cursor = q.cursor ? decodeCursor(q.cursor) : null;
    const rows = await engine.prisma.workflow.findMany({
      where: {
        projectId: projectId(req),
        ...(q.status ? { status: q.status } : {}),
        ...(cursor ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] } : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: q.limit + 1,
      omit: { definition: true },
    });
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    res.json({ data: page, meta: { nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null } });
  });

  r.get("/:id", async (req, res) => {
    const { id } = parse(idParam, req.params);
    const wf = await engine.prisma.workflow.findFirst({
      where: { id, projectId: projectId(req) },
      include: {
        steps: {
          include: {
            job: { select: { id: true, name: true, status: true, attempts: true, maxAttempts: true, startedAt: true, finishedAt: true, error: true, priority: true } },
            dependsOn: { select: { dependsOn: { select: { key: true } } } },
          },
        },
      },
    });
    if (!wf) throw new AppError(404, "NOT_FOUND", "Workflow not found");
    res.json({
      data: {
        ...wf,
        steps: wf.steps.map((s) => ({
          id: s.id,
          key: s.key,
          remainingDeps: s.remainingDeps,
          dependsOn: s.dependsOn.map((d) => d.dependsOn.key),
          job: s.job,
        })),
      },
    });
  });

  r.post("/:id/cancel", authorize("jobs.write"), async (req, res) => {
    const { id } = parse(idParam, req.params);
    const wf = await cancelWorkflow(engine, projectId(req), id);
    await audit(engine, req, "workflow.cancelled", { type: "workflow", id });
    res.json({ data: wf });
  });

  /** Starts a new run with the same definition. */
  r.post("/:id/rerun", authorize("jobs.write"), async (req, res) => {
    const { id } = parse(idParam, req.params);
    const wf = await engine.prisma.workflow.findFirst({ where: { id, projectId: projectId(req) }, select: { definition: true } });
    if (!wf) throw new AppError(404, "NOT_FOUND", "Workflow not found");
    const next = await createWorkflow(engine, projectId(req), parse(createWorkflowSchema, wf.definition));
    await audit(engine, req, "workflow.rerun", { type: "workflow", id: next.id }, { from: id });
    res.status(201).json({ data: next });
  });

  return r;
}
