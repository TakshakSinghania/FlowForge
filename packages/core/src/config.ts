import { existsSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

/** Loads the repo-root .env (if present) without overriding real environment variables. */
export function loadEnv() {
  let dir = process.cwd();
  for (let i = 0; i < 5; i++) {
    const f = path.join(dir, ".env");
    if (existsSync(f)) {
      process.loadEnvFile(f);
      return;
    }
    dir = path.dirname(dir);
  }
}

const bool = z.enum(["true", "false"]).transform((v) => v === "true");

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  DATABASE_URL: z.string().url(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(200).default(10),
  REDIS_URL: z.string().url(),
  REDIS_PREFIX: z.string().default("ff:"),
  API_PORT: z.coerce.number().int().default(4000),
  WEB_ORIGINS: z
    .string()
    .default("http://localhost:5173")
    .transform((s) => s.split(",").map((o) => o.trim()).filter(Boolean)),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).default(168),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(600),
  TRUST_PROXY: bool.default(false),
  /** "none" is required when the dashboard and API live on different sites (e.g. vercel.app + onrender.com) */
  COOKIE_SAMESITE: z.enum(["lax", "strict", "none"]).default("lax"),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(256).default(8),
  WORKER_NAME: z.string().optional(),
  LEASE_MS: z.coerce.number().int().min(100).default(30_000),
  HEARTBEAT_MS: z.coerce.number().int().min(200).default(5_000),
  SHUTDOWN_GRACE_MS: z.coerce.number().int().min(0).default(10_000),
  HEALTH_PORT: z.coerce.number().int().optional(),
});
export type Config = z.infer<typeof schema>;

/** Validates the environment once at startup; exits with a readable message on misconfiguration. */
export function loadConfig(overrides: Record<string, string | undefined> = {}): Config {
  loadEnv();
  const r = schema.safeParse({ ...process.env, ...overrides });
  if (!r.success) {
    console.error(`Invalid environment configuration:\n${z.prettifyError(r.error)}`);
    process.exit(1);
  }
  if (r.data.NODE_ENV === "production" && r.data.WEB_ORIGINS.some((o) => o.includes("*")))
    throw new Error("WEB_ORIGINS must list explicit origins in production");
  return r.data;
}
