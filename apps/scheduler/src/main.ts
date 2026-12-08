import http from "node:http";
import { closeEngine, createEngine, createLogger, loadConfig } from "@flowforge/core";
import { ControlPlane } from "./control-plane.js";

const config = loadConfig();
const log = createLogger("scheduler", config.LOG_LEVEL);
const engine = createEngine(config, log, "scheduler");
const cp = new ControlPlane(engine);
await cp.start();

const server = config.HEALTH_PORT
  ? http
      .createServer(async (_req, res) => {
        try {
          await engine.prisma.$queryRaw`SELECT 1`;
          await engine.redis.ping();
          res.writeHead(200, { "content-type": "application/json" }).end('{"status":"ok"}');
        } catch {
          res.writeHead(503, { "content-type": "application/json" }).end('{"status":"unavailable"}');
        }
      })
      .listen(config.HEALTH_PORT)
  : null;

for (const sig of ["SIGTERM", "SIGINT"] as const)
  process.on(sig, async () => {
    log.info({ sig }, "scheduler stopping");
    await cp.stop();
    server?.close();
    await closeEngine(engine);
    process.exit(0);
  });
