import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { AppError, type Engine } from "@flowforge/core";
import { createApiKeySchema, projectNameSchema } from "@flowforge/shared";
import { newApiKey } from "../auth/crypto.js";
import { findMemberProject, requireUser } from "../auth/middleware.js";
import { can, type Action } from "../auth/policy.js";
import { parse } from "../http/errors.js";
import { audit } from "../services/audit.js";

const idParam = z.object({ id: z.uuid() });

/** Project management for dashboard users (session auth). Membership is checked per request. */
export function projectRoutes(engine: Engine) {
  const r = Router();
  r.use(requireUser(engine));

  async function load(userId: string, id: string, action: Action) {
    const project = await findMemberProject(engine, userId, id);
    if (!can({ kind: "user", userId, role: project.role }, action))
      throw new AppError(403, "FORBIDDEN", `Your role does not allow ${action}`);
    return project;
  }

  r.get("/", async (req, res) => {
    const projects = await engine.prisma.project.findMany({
      where: { org: { members: { some: { userId: req.user!.id } } } },
      orderBy: { createdAt: "asc" },
      include: { org: { select: { name: true, members: { where: { userId: req.user!.id }, select: { role: true } } } } },
    });
    res.json({
      data: projects.map((p) => ({ id: p.id, name: p.name, orgId: p.orgId, orgName: p.org.name, role: p.org.members[0]?.role, createdAt: p.createdAt })),
    });
  });

  r.post("/", async (req, res) => {
    const body = parse(projectNameSchema.extend({ orgId: z.uuid().optional() }), req.body);
    const membership = await engine.prisma.organizationMember.findFirst({
      where: { userId: req.user!.id, ...(body.orgId ? { orgId: body.orgId } : {}), role: { in: ["OWNER", "ADMIN"] } },
      orderBy: { createdAt: "asc" },
    });
    if (!membership) throw new AppError(403, "FORBIDDEN", "You cannot create projects in this organization");
    const project = await engine.prisma.project.create({ data: { id: randomUUID(), orgId: membership.orgId, name: body.name } });
    await audit(engine, req, "project.created", { type: "project", id: project.id }, { name: project.name }, { orgId: project.orgId, projectId: project.id });
    res.status(201).json({ data: { ...project, role: membership.role } });
  });

  r.get("/:id", async (req, res) => {
    const { id } = parse(idParam, req.params);
    const project = await load(req.user!.id, id, "project.read");
    const [byStatus, keys, workflows, schedules] = await Promise.all([
      engine.prisma.job.groupBy({ by: ["status"], where: { projectId: id }, _count: { _all: true } }),
      engine.prisma.apiKey.count({ where: { projectId: id, revokedAt: null } }),
      engine.prisma.workflow.count({ where: { projectId: id } }),
      engine.prisma.schedule.count({ where: { projectId: id } }),
    ]);
    res.json({
      data: {
        id: project.id,
        name: project.name,
        orgId: project.orgId,
        role: project.role,
        createdAt: project.createdAt,
        stats: {
          jobsByStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])),
          totalJobs: byStatus.reduce((n, s) => n + s._count._all, 0),
          activeApiKeys: keys,
          workflows,
          schedules,
        },
      },
    });
  });

  r.patch("/:id", async (req, res) => {
    const { id } = parse(idParam, req.params);
    const body = parse(projectNameSchema, req.body);
    await load(req.user!.id, id, "project.write");
    const project = await engine.prisma.project.update({ where: { id }, data: { name: body.name } });
    await audit(engine, req, "project.renamed", { type: "project", id }, { name: body.name }, { orgId: project.orgId, projectId: id });
    res.json({ data: project });
  });

  r.delete("/:id", async (req, res) => {
    const { id } = parse(idParam, req.params);
    const project = await load(req.user!.id, id, "project.delete");
    const running = await engine.prisma.job.count({ where: { projectId: id, status: "RUNNING" } });
    if (running && req.query.force !== "true")
      throw new AppError(409, "PROJECT_BUSY", `${running} jobs are running; cancel them or pass ?force=true`, { running });
    await engine.prisma.project.delete({ where: { id } });
    await audit(engine, req, "project.deleted", { type: "project", id }, { name: project.name }, { orgId: project.orgId, projectId: id });
    res.status(204).end();
  });

  // ----- API keys -----
  r.get("/:id/keys", async (req, res) => {
    const { id } = parse(idParam, req.params);
    await load(req.user!.id, id, "project.read");
    const keys = await engine.prisma.apiKey.findMany({
      where: { projectId: id },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, prefix: true, createdAt: true, lastUsedAt: true, revokedAt: true, createdBy: { select: { name: true } } },
    });
    res.json({ data: keys.map(({ createdBy, ...k }) => ({ ...k, createdBy: createdBy?.name ?? null })) });
  });

  r.post("/:id/keys", async (req, res) => {
    const { id } = parse(idParam, req.params);
    const body = parse(createApiKeySchema, req.body);
    const project = await load(req.user!.id, id, "keys.manage");
    const { secret, prefix, hash } = newApiKey();
    const key = await engine.prisma.apiKey.create({
      data: { id: randomUUID(), projectId: id, name: body.name, prefix, keyHash: hash, createdById: req.user!.id },
      select: { id: true, name: true, prefix: true, createdAt: true },
    });
    await audit(engine, req, "api_key.created", { type: "api_key", id: key.id }, { name: key.name, prefix }, { orgId: project.orgId, projectId: id });
    // the only time the secret is ever returned
    res.status(201).json({ data: { ...key, secret } });
  });

  r.delete("/:id/keys/:keyId", async (req, res) => {
    const { id, keyId } = parse(idParam.extend({ keyId: z.uuid() }), req.params);
    const project = await load(req.user!.id, id, "keys.manage");
    const { count } = await engine.prisma.apiKey.updateMany({ where: { id: keyId, projectId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!count) throw new AppError(404, "NOT_FOUND", "Active API key not found");
    await audit(engine, req, "api_key.revoked", { type: "api_key", id: keyId }, undefined, { orgId: project.orgId, projectId: id });
    res.status(204).end();
  });

  r.get("/:id/audit-logs", async (req, res) => {
    const { id } = parse(idParam, req.params);
    await load(req.user!.id, id, "project.write");
    const logs = await engine.prisma.auditLog.findMany({ where: { projectId: id }, orderBy: { createdAt: "desc" }, take: 100 });
    res.json({ data: logs.map((l) => ({ ...l, id: l.id.toString() })) });
  });

  return r;
}
