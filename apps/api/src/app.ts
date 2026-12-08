import { randomUUID } from "node:crypto";
import cookieParser from "cookie-parser";
import cors from "cors";
import express, { Router } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { z } from "zod";
import type { Engine } from "@flowforge/core";
import { JOB_CATALOG } from "@flowforge/shared";
import { requireProject } from "./auth/middleware.js";
import { errorHandler, notFoundRoute } from "./http/errors.js";
import { rateLimit } from "./http/rate-limit.js";
import { openApiSpec } from "./openapi.js";
import { authRoutes } from "./routes/auth.js";
import { analyticsRoutes, deadLetterRoutes, workerRoutes } from "./routes/fleet.js";
import { jobRoutes } from "./routes/jobs.js";
import { projectRoutes } from "./routes/projects.js";
import { scheduleRoutes } from "./routes/schedules.js";
import { workflowRoutes } from "./routes/workflows.js";

export function createApp(engine: Engine) {
  const app = express();
  app.disable("x-powered-by");
  if (engine.config.TRUST_PROXY) app.set("trust proxy", 1);

  app.use(
    pinoHttp({
      logger: engine.log,
      genReqId: (req, res) => {
        const incoming = req.headers["x-request-id"];
        const id = typeof incoming === "string" && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
        res.setHeader("x-request-id", id);
        return id;
      },
      autoLogging: { ignore: (req) => req.url === "/healthz" || req.url === "/readyz" },
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info"),
      serializers: { req: (req) => ({ id: req.id, method: req.method, url: req.url }), res: (res) => ({ statusCode: res.statusCode }) },
    }),
  );
  app.use(helmet());
  app.use(
    cors({
      origin: engine.config.WEB_ORIGINS,
      credentials: true,
      allowedHeaders: ["content-type", "authorization", "x-project-id", "x-request-id", "idempotency-key"],
      exposedHeaders: ["x-request-id", "idempotent-replayed", "ratelimit-remaining", "retry-after"],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: "256kb" }));
  app.use(cookieParser());

  // ---- health ----
  app.get("/healthz", (_req, res) => {
    res.json({ status: "ok", uptimeS: Math.round(process.uptime()) });
  });
  app.get("/readyz", async (_req, res) => {
    const checks = await Promise.allSettled([engine.prisma.$queryRaw`SELECT 1`, engine.redis.ping()]);
    const [db, redis] = checks.map((c) => (c.status === "fulfilled" ? "ok" : "down"));
    res.status(db === "ok" && redis === "ok" ? 200 : 503).json({ status: db === "ok" && redis === "ok" ? "ready" : "unavailable", db, redis });
  });

  const v1 = Router();
  v1.use(rateLimit(engine, { name: "api", perMinute: engine.config.RATE_LIMIT_PER_MINUTE }));
  v1.get("/openapi.json", (_req, res) => {
    res.json(openApiSpec());
  });
  v1.get("/catalog", (_req, res) => {
    res.json({
      data: Object.entries(JOB_CATALOG).map(([name, def]) => ({
        name,
        description: def.description,
        example: def.example,
        schema: z.toJSONSchema(def.schema, { io: "input" }),
      })),
    });
  });
  v1.use("/auth", authRoutes(engine));
  v1.use("/projects", projectRoutes(engine));

  const scoped = Router();
  scoped.use(requireProject(engine));
  scoped.use("/jobs", jobRoutes(engine));
  scoped.use("/workflows", workflowRoutes(engine));
  scoped.use("/schedules", scheduleRoutes(engine));
  scoped.use("/workers", workerRoutes(engine));
  scoped.use("/analytics", analyticsRoutes(engine));
  scoped.use("/dead-letter", deadLetterRoutes(engine));
  v1.use(scoped);

  app.use("/api/v1", v1);
  app.use(notFoundRoute);
  app.use(errorHandler);
  return app;
}
