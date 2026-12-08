import { pino } from "pino";
import request from "supertest";
import { closeEngine, createEngine, createLogger, loadConfig, type Config, type Engine } from "@flowforge/core";
import { createApp } from "../apps/api/src/app.js";
import { handlers } from "../apps/worker/src/handlers/index.js";
import { Worker, type WorkerOptions } from "../apps/worker/src/worker.js";

/** Engine bound to the *test* database and Redis db (guards refuse anything else). */
export function testEngine(overrides: Record<string, string> = {}): Engine {
  const config: Config = loadConfig({ LEASE_MS: "3000", HEARTBEAT_MS: "500", ...overrides });
  if (!/_test(\?|$)/.test(new URL(config.DATABASE_URL).pathname + "")) throw new Error(`Refusing to run tests against ${config.DATABASE_URL}`);
  const log = process.env.TEST_LOG_FILE
    ? pino({ level: process.env.TEST_LOG_LEVEL ?? "debug" }, pino.destination({ dest: process.env.TEST_LOG_FILE, sync: true, append: true }))
    : createLogger("test", process.env.TEST_LOG_LEVEL ?? "silent");
  return createEngine(config, log, "test");
}

const TABLES = [
  "job_logs",
  "job_executions",
  "workflow_dependencies",
  "workflow_steps",
  "workflows",
  "jobs",
  "schedules",
  "outbox_events",
  "worker_heartbeats",
  "workers",
  "api_keys",
  "audit_logs",
  "sessions",
  "projects",
  "organization_members",
  "organizations",
  "users",
];

/** Wipes the test database and the test Redis db. Only ever runs against *_test / db 3. */
export async function resetState(engine: Engine) {
  if (!engine.config.DATABASE_URL.includes("_test")) throw new Error("resetState refused: not a test database");
  if (!engine.config.REDIS_PREFIX.startsWith("fft")) throw new Error("resetState refused: not the test redis prefix");
  await engine.prisma.$executeRawUnsafe(`TRUNCATE ${TABLES.join(", ")} RESTART IDENTITY CASCADE`);
  const keys = await engine.redis.keys(`${engine.config.REDIS_PREFIX}*`);
  if (keys.length) await engine.redis.del(...keys);
}

export { closeEngine };

export async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, { timeout = 15_000, interval = 50, label = "condition" } = {}): Promise<T> {
  const deadline = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, interval));
  }
}

export function startWorker(engine: Engine, opts: Partial<WorkerOptions> = {}) {
  const w = new Worker(engine, handlers, { concurrency: 4, heartbeatMs: 500, shutdownGraceMs: 2_000, ...opts });
  return w.start().then(() => w);
}

let userSeq = 0;
/** Registers a user, creates a project and an API key through the real HTTP API. */
export async function signup(engine: Engine) {
  const app = createApp(engine);
  const agent = request.agent(app);
  const email = `user${++userSeq}-${Date.now()}@example.com`;
  await agent.post("/api/v1/auth/register").send({ email, name: "Test User", password: "correct-horse-battery" }).expect(201);
  const project = (await agent.post("/api/v1/projects").send({ name: "Test project" }).expect(201)).body.data;
  const key = (await agent.post(`/api/v1/projects/${project.id}/keys`).send({ name: "test" }).expect(201)).body.data;
  const api = () => request(app);
  const auth = { authorization: `Bearer ${key.secret}` };
  return { app, agent, email, project, apiKey: key.secret as string, auth, api, projectId: project.id as string };
}
