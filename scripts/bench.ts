/**
 * Throughput / latency benchmark against real processes: one scheduler (outbox dispatcher) and N worker
 * processes, on a dedicated database (flowforge_bench) and Redis db 4, so it never touches dev or test data.
 *
 *   npm run bench                       # default matrix
 *   npm run bench -- --sizes 1000 --workers 2 --concurrency 16 --sleep 0
 *
 * Every number printed is measured in this run; results are also written to bench-results/<timestamp>.json.
 * The database is created and migrated if missing. Nothing is deleted: each run uses a fresh project.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import { parseArgs } from "node:util";
import pg from "pg";
import { closeEngine, createEngine, createJobs, createLogger, loadConfig } from "@flowforge/core";
import { createJobSchema } from "@flowforge/shared";

if (existsSync(".env")) process.loadEnvFile(".env");
const { values } = parseArgs({
  options: {
    sizes: { type: "string", default: "100,1000,10000" },
    workers: { type: "string", default: "1,2,4" },
    concurrency: { type: "string", default: "16" },
    sleep: { type: "string", default: "0" },
  },
});
const sizes = values.sizes.split(",").map(Number);
const workerCounts = values.workers.split(",").map(Number);
const concurrency = Number(values.concurrency);
const sleepMs = Number(values.sleep);

const baseUrl = process.env.DATABASE_URL!;
const DB = process.env.BENCH_DATABASE_URL ?? baseUrl.replace(/\/([^/?]+)(\?|$)/, "/flowforge_bench$2");
const REDIS = process.env.BENCH_REDIS_URL ?? "redis://localhost:6379/4";
const env = { ...process.env, DATABASE_URL: DB, REDIS_URL: REDIS, REDIS_PREFIX: "ffb:", LOG_LEVEL: "warn", NODE_ENV: "production", HEARTBEAT_MS: "2000" };

async function ensureDb() {
  const name = new URL(DB).pathname.slice(1);
  const admin = new URL(DB);
  admin.pathname = "/postgres";
  const c = new pg.Client({ connectionString: admin.toString() });
  await c.connect();
  if (!(await c.query("SELECT 1 FROM pg_database WHERE datname=$1", [name])).rowCount) await c.query(`CREATE DATABASE "${name}"`);
  await c.end();
  execFileSync("npx", ["prisma", "migrate", "deploy"], { cwd: "packages/db", stdio: "ignore", env: { ...process.env, DATABASE_URL: DB } });
}

const children = new Set<ChildProcess>();
function start(entry: string, extra: Record<string, string> = {}) {
  const child = spawn(process.execPath, ["--import", "tsx", entry], { env: { ...env, ...extra }, stdio: ["ignore", "ignore", "inherit"] });
  children.add(child);
  child.on("exit", () => children.delete(child));
  return child;
}
const stopAll = async () => {
  const waits = [...children].map((c) => new Promise((r) => c.once("exit", r)));
  for (const c of children) c.kill("SIGTERM");
  await Promise.race([Promise.all(waits), new Promise((r) => setTimeout(r, 15_000))]);
  for (const c of children) c.kill("SIGKILL");
};
process.on("SIGINT", async () => (await stopAll(), process.exit(130)));

const pct = (xs: number[], p: number) => xs[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))] ?? 0;

await ensureDb();
const config = loadConfig({ DATABASE_URL: DB, REDIS_URL: REDIS, REDIS_PREFIX: "ffb:", DATABASE_POOL_MAX: "20" });
const engine = createEngine(config, createLogger("bench", "warn"), "bench");
const orgId = randomUUID();
await engine.prisma.organization.create({ data: { id: orgId, name: "bench", slug: `bench-${orgId.slice(0, 8)}` } });

start("apps/scheduler/src/main.ts");
const results: Record<string, unknown>[] = [];

for (const workers of workerCounts) {
  const procs = Array.from({ length: workers }, (_, i) => start("apps/worker/src/main.ts", { WORKER_CONCURRENCY: String(concurrency), WORKER_NAME: `bench-${workers}-${i}`, DATABASE_POOL_MAX: String(Math.min(40, concurrency + 4)) }));
  // wait until every worker has registered a heartbeat
  const since = new Date();
  while ((await engine.prisma.worker.count({ where: { name: { startsWith: `bench-${workers}-` }, lastHeartbeatAt: { gte: since } } })) < workers) await new Promise((r) => setTimeout(r, 200));

  for (const n of sizes) {
    const projectId = randomUUID();
    await engine.prisma.project.create({ data: { id: projectId, orgId, name: `bench ${workers}x${concurrency} n=${n}` } });
    const inputs = Array.from({ length: n }, () => createJobSchema.parse({ name: "bench.noop", payload: { sleepMs }, maxAttempts: 1 }));

    const t0 = performance.now();
    for (let i = 0; i < n; i += 1000) await createJobs(engine, projectId, inputs.slice(i, i + 1000));
    const submitMs = performance.now() - t0;

    let done = 0;
    const deadline = Date.now() + Math.max(120_000, n * 50);
    while (Date.now() < deadline) {
      done = await engine.prisma.job.count({ where: { projectId, status: { in: ["COMPLETED", "FAILED", "DEAD_LETTERED"] } } });
      if (done >= n) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    const wallMs = performance.now() - t0;

    const rows = await engine.prisma.$queryRaw<{ queue_ms: number; e2e_ms: number; failed: boolean }[]>`
      SELECT EXTRACT(EPOCH FROM (started_at - created_at)) * 1000 AS queue_ms,
             EXTRACT(EPOCH FROM (finished_at - created_at)) * 1000 AS e2e_ms,
             status <> 'COMPLETED' AS failed
      FROM jobs WHERE project_id = ${projectId}::uuid AND finished_at IS NOT NULL`;
    const queue = rows.map((r) => Number(r.queue_ms)).sort((a, b) => a - b);
    const e2e = rows.map((r) => Number(r.e2e_ms)).sort((a, b) => a - b);
    const dupes = await engine.prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM (SELECT job_id FROM job_executions e JOIN jobs j ON j.id = e.job_id WHERE j.project_id = ${projectId}::uuid AND e.status = 'SUCCEEDED' GROUP BY job_id HAVING count(*) > 1) x`;

    const r = {
      jobs: n,
      workers,
      concurrencyPerWorker: concurrency,
      handlerSleepMs: sleepMs,
      completed: rows.filter((x) => !x.failed).length,
      notFinished: n - done,
      duplicateSuccesses: Number(dupes[0]?.n ?? 0),
      submitMs: Math.round(submitMs),
      submitPerSec: Math.round(n / (submitMs / 1000)),
      wallMs: Math.round(wallMs),
      throughputPerSec: Math.round(rows.length / (wallMs / 1000)),
      queueLatencyMs: { p50: Math.round(pct(queue, 50)), p95: Math.round(pct(queue, 95)), p99: Math.round(pct(queue, 99)) },
      endToEndMs: { p50: Math.round(pct(e2e, 50)), p95: Math.round(pct(e2e, 95)), p99: Math.round(pct(e2e, 99)) },
    };
    results.push(r);
    console.log(
      `n=${String(n).padStart(5)}  workers=${workers}x${concurrency}  submit ${String(r.submitPerSec).padStart(6)}/s  ` +
        `throughput ${String(r.throughputPerSec).padStart(5)} jobs/s  wall ${(r.wallMs / 1000).toFixed(2)}s  ` +
        `queue p50/p95/p99 ${r.queueLatencyMs.p50}/${r.queueLatencyMs.p95}/${r.queueLatencyMs.p99}ms  ` +
        `e2e p95 ${r.endToEndMs.p95}ms  unfinished ${r.notFinished}  dup ${r.duplicateSuccesses}`,
    );
  }
  await Promise.all(procs.map((p) => new Promise((res) => (p.once("exit", res), p.kill("SIGTERM")))));
}

await stopAll();
await closeEngine(engine);

const machine = { cpu: os.cpus()[0]?.model, cores: os.cpus().length, memGb: Math.round(os.totalmem() / 2 ** 30), platform: `${os.platform()} ${os.release()}`, node: process.version };
mkdirSync("bench-results", { recursive: true });
const file = `bench-results/${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
writeFileSync(file, JSON.stringify({ machine, ranAt: new Date().toISOString(), results }, null, 2));
console.log(`\n${JSON.stringify(machine)}\nwrote ${file}`);
