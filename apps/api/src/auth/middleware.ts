import type { NextFunction, Request, RequestHandler, Response } from "express";
import { AppError, type Engine } from "@flowforge/core";
import type { User } from "@flowforge/db";
import { z } from "zod";
import { can, type Action, type Principal } from "./policy.js";
import { sha256 } from "./crypto.js";

export const SESSION_COOKIE = "ff_session";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: Pick<User, "id" | "email" | "name">;
      sessionId?: string;
      principal?: Principal;
      project?: { id: string; orgId: string; name: string };
    }
  }
}

const unauthorized = () => new AppError(401, "UNAUTHENTICATED", "Authentication required");
const SLIDE_AFTER_MS = 3_600_000;

/** Resolves the session cookie to a user (sliding expiry, refreshed at most hourly). */
export async function resolveSession(engine: Engine, token: string | undefined) {
  if (!token) return null;
  const session = await engine.prisma.session.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: { select: { id: true, email: true, name: true } } },
  });
  if (!session || session.expiresAt < new Date()) return null;
  if (Date.now() - session.lastSeenAt.getTime() > SLIDE_AFTER_MS) {
    await engine.prisma.session.update({
      where: { id: session.id },
      data: { lastSeenAt: new Date(), expiresAt: new Date(Date.now() + engine.config.SESSION_TTL_HOURS * 3_600_000) },
    });
  }
  return session;
}

/** Resolves a bearer API key to its project (revoked keys rejected; last-used updated at most per minute). */
export async function resolveApiKey(engine: Engine, header: string | undefined) {
  const m = header?.match(/^Bearer\s+(ff_\S+)$/i);
  if (!m) return null;
  const key = await engine.prisma.apiKey.findUnique({
    where: { keyHash: sha256(m[1]!) },
    include: { project: { select: { id: true, orgId: true, name: true } } },
  });
  if (!key || key.revokedAt) return null;
  if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > 60_000)
    void engine.prisma.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
  return key;
}

/** Cookie-authenticated mutating requests must come from an allowed browser origin (CSRF defence in depth). */
function checkOrigin(engine: Engine, req: Request) {
  const origin = req.headers.origin;
  if (["GET", "HEAD", "OPTIONS"].includes(req.method) || !origin) return;
  if (!engine.config.WEB_ORIGINS.includes(origin)) throw new AppError(403, "FORBIDDEN_ORIGIN", "Cross-site request rejected");
}

/** For routes that set or clear the session cookie without requiring one (login, register, logout). */
export function requireAllowedOrigin(engine: Engine): RequestHandler {
  return (req, _res, next) => {
    checkOrigin(engine, req);
    next();
  };
}

export function requireUser(engine: Engine): RequestHandler {
  return async (req, _res, next) => {
    const session = await resolveSession(engine, req.cookies?.[SESSION_COOKIE]);
    if (!session) throw unauthorized();
    checkOrigin(engine, req);
    req.user = session.user;
    req.sessionId = session.id;
    next();
  };
}

const projectHeader = z.uuid();

/**
 * Project context for resource routes. An API key implies its project. A session must name the
 * project in `X-Project-Id` and be a member of its organization; otherwise 404 (no existence leak).
 */
export function requireProject(engine: Engine): RequestHandler {
  return async (req, _res, next) => {
    const key = await resolveApiKey(engine, req.headers.authorization);
    if (key) {
      req.principal = { kind: "api_key", keyId: key.id };
      req.project = key.project;
      return next();
    }
    if (req.headers.authorization) throw new AppError(401, "INVALID_API_KEY", "API key is invalid or revoked");
    const session = await resolveSession(engine, req.cookies?.[SESSION_COOKIE]);
    if (!session) throw unauthorized();
    checkOrigin(engine, req);
    req.user = session.user;
    req.sessionId = session.id;
    const pid = projectHeader.safeParse(req.headers["x-project-id"]);
    if (!pid.success) throw new AppError(400, "PROJECT_REQUIRED", "Send the X-Project-Id header (or authenticate with an API key)");
    const project = await findMemberProject(engine, session.user.id, pid.data);
    req.principal = { kind: "user", userId: session.user.id, role: project.role };
    req.project = { id: project.id, orgId: project.orgId, name: project.name };
    next();
  };
}

export async function findMemberProject(engine: Engine, userId: string, projectId: string) {
  const project = await engine.prisma.project.findFirst({
    where: { id: projectId, org: { members: { some: { userId } } } },
    include: { org: { select: { members: { where: { userId }, select: { role: true } } } } },
  });
  if (!project) throw new AppError(404, "NOT_FOUND", "Project not found");
  return { ...project, role: project.org.members[0]!.role };
}

export function authorize(action: Action): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.principal || !can(req.principal, action))
      throw new AppError(403, "FORBIDDEN", `Your role does not allow ${action}`);
    next();
  };
}

/** Narrow accessor for handlers mounted behind requireProject. */
export const projectId = (req: Request) => req.project!.id;
