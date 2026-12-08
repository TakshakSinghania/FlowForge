import { randomUUID } from "node:crypto";
import { Router, type Response } from "express";
import { z } from "zod";
import { AppError, type Engine } from "@flowforge/core";
import { loginSchema, registerSchema } from "@flowforge/shared";
import { DUMMY_HASH, hashPassword, randomToken, sha256, verifyPassword } from "../auth/crypto.js";
import { SESSION_COOKIE, requireAllowedOrigin, requireUser } from "../auth/middleware.js";
import { parse } from "../http/errors.js";
import { rateLimit } from "../http/rate-limit.js";
import { audit } from "../services/audit.js";

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "workspace";

export function authRoutes(engine: Engine) {
  const r = Router();
  // login/register/logout change the session cookie, so cross-site posts are refused here too (login and logout CSRF)
  r.use(requireAllowedOrigin(engine));
  const authLimit = rateLimit(engine, { name: "auth", perMinute: engine.config.NODE_ENV === "test" ? 10_000 : 20 });
  const ttlMs = engine.config.SESSION_TTL_HOURS * 3_600_000;

  async function startSession(res: Response, userId: string, req: Parameters<typeof audit>[1]) {
    const token = randomToken();
    await engine.prisma.session.create({
      data: {
        id: randomUUID(),
        tokenHash: sha256(token),
        userId,
        expiresAt: new Date(Date.now() + ttlMs),
        userAgent: req.headers["user-agent"]?.slice(0, 300) ?? null,
        ip: req.ip ?? null,
      },
    });
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: engine.config.COOKIE_SAMESITE,
      // browsers reject SameSite=None cookies that aren't Secure
      secure: engine.config.NODE_ENV === "production" || engine.config.COOKIE_SAMESITE === "none",
      maxAge: ttlMs,
      path: "/",
    });
  }

  r.post("/register", authLimit, async (req, res) => {
    const body = parse(registerSchema, req.body);
    const exists = await engine.prisma.user.findUnique({ where: { email: body.email }, select: { id: true } });
    if (exists) throw new AppError(409, "EMAIL_TAKEN", "An account with this email already exists");
    const userId = randomUUID();
    const orgId = randomUUID();
    const passwordHash = await hashPassword(body.password);
    const user = await engine.prisma.$transaction(async (tx) => {
      const u = await tx.user.create({ data: { id: userId, email: body.email, name: body.name, passwordHash } });
      await tx.organization.create({
        data: { id: orgId, name: `${body.name}'s workspace`, slug: `${slugify(body.name)}-${orgId.slice(0, 6)}` },
      });
      await tx.organizationMember.create({ data: { orgId, userId, role: "OWNER" } });
      return u;
    });
    await startSession(res, user.id, req);
    req.user = user;
    await audit(engine, req, "user.registered", { type: "user", id: user.id }, undefined, { orgId });
    res.status(201).json({ data: { id: user.id, email: user.email, name: user.name } });
  });

  r.post("/login", authLimit, async (req, res) => {
    const body = parse(loginSchema, req.body);
    const user = await engine.prisma.user.findUnique({ where: { email: body.email } });
    const ok = await verifyPassword(body.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) throw new AppError(401, "INVALID_CREDENTIALS", "Email or password is incorrect");
    await startSession(res, user.id, req);
    req.user = user;
    await audit(engine, req, "user.login", { type: "user", id: user.id });
    res.json({ data: { id: user.id, email: user.email, name: user.name } });
  });

  r.post("/logout", async (req, res) => {
    const token = req.cookies?.[SESSION_COOKIE];
    if (token) await engine.prisma.session.deleteMany({ where: { tokenHash: sha256(token) } });
    // same attributes as when set, or browsers ignore the clear for SameSite=None cookies
    res.clearCookie(SESSION_COOKIE, { path: "/", httpOnly: true, sameSite: engine.config.COOKIE_SAMESITE, secure: engine.config.NODE_ENV === "production" || engine.config.COOKIE_SAMESITE === "none" });
    res.status(204).end();
  });

  r.get("/me", requireUser(engine), async (req, res) => {
    const memberships = await engine.prisma.organizationMember.findMany({
      where: { userId: req.user!.id },
      include: { org: { select: { id: true, name: true, slug: true } } },
    });
    res.json({
      data: { ...req.user, organizations: memberships.map((m) => ({ ...m.org, role: m.role })) },
    });
  });

  r.patch("/me", requireUser(engine), async (req, res) => {
    const body = parse(z.object({ name: z.string().trim().min(1).max(100) }), req.body);
    const user = await engine.prisma.user.update({ where: { id: req.user!.id }, data: { name: body.name }, select: { id: true, email: true, name: true } });
    res.json({ data: user });
  });

  /** Changing the password revokes every other session. */
  r.post("/password", requireUser(engine), authLimit, async (req, res) => {
    const body = parse(z.object({ currentPassword: z.string().min(1), newPassword: registerSchema.shape.password }), req.body);
    const user = await engine.prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
    if (!(await verifyPassword(body.currentPassword, user.passwordHash)))
      throw new AppError(401, "INVALID_CREDENTIALS", "Current password is incorrect");
    await engine.prisma.$transaction([
      engine.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(body.newPassword) } }),
      engine.prisma.session.deleteMany({ where: { userId: user.id, id: { not: req.sessionId! } } }),
    ]);
    await audit(engine, req, "user.password_changed", { type: "user", id: user.id });
    res.status(204).end();
  });

  return r;
}
