import http from "node:http";
import { closeEngine, createEngine, createLogger, loadConfig } from "@flowforge/core";
import { handlers } from "./handlers/index.js";
import { Worker } from "./worker.js";

const config = loadConfig();
const log = createLogger("worker", config.LOG_LEVEL);
const engine = createEngine(config, log, "worker");
const worker = new Worker(engine, handlers, {
  concurrency: config.WORKER_CONCURRENCY,
  name: config.WORKER_NAME,
  heartbeatMs: config.HEARTBEAT_MS,
  shutdownGraceMs: config.SHUTDOWN_GRACE_MS,
});

await worker.start();

// optional liveness endpoint for platforms that require a port (e.g. Render web services)
const server = config.HEALTH_PORT
  ? http
      .createServer((_req, res) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "ok", workerId: worker.id, active: worker.activeCount }));
      })
      .listen(config.HEALTH_PORT)
  : null;

let shuttingDown = false;
for (const sig of ["SIGTERM", "SIGINT"] as const)
  process.on(sig, async () => {
    if (shuttingDown) process.exit(1); // second signal forces exit
    shuttingDown = true;
    log.info({ sig }, "shutdown requested");
    await worker.stop();
    server?.close();
    await closeEngine(engine);
    process.exit(0);
  });
