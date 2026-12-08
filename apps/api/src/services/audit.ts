import type { Request } from "express";
import type { Engine } from "@flowforge/core";
import type { Prisma } from "@flowforge/db";

/** Append-only audit trail for security-relevant and management actions. Never stores secrets. */
export async function audit(
  engine: Engine,
  req: Request,
  action: string,
  target?: { type: string; id: string },
  metadata?: Record<string, unknown>,
  scope?: { orgId?: string; projectId?: string },
) {
  const p = req.principal;
  await engine.prisma.auditLog
    .create({
      data: {
        action,
        orgId: scope?.orgId ?? req.project?.orgId ?? null,
        projectId: scope?.projectId ?? req.project?.id ?? null,
        actorType: p?.kind === "api_key" ? "API_KEY" : req.user ? "USER" : "SYSTEM",
        actorId: p?.kind === "api_key" ? p.keyId : (req.user?.id ?? null),
        targetType: target?.type ?? null,
        targetId: target?.id ?? null,
        metadata: (metadata ?? undefined) as Prisma.InputJsonObject | undefined,
        ip: req.ip ?? null,
      },
    })
    .catch((err) => req.log.error({ err, action }, "audit write failed"));
}
