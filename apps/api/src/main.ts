import http from "node:http";
import { closeEngine, createEngine, createLogger, loadConfig } from "@flowforge/core";
import { createApp } from "./app.js";
import { attachRealtime } from "./realtime/socket.js";

const config = loadConfig();
const log = createLogger("api", config.LOG_LEVEL);
const engine = createEngine(config, log, "api");
const server = http.createServer(createApp(engine));
const realtime = attachRealtime(engine, server);

server.keepAliveTimeout = 65_000;
server.listen(config.API_PORT, () => log.info({ port: config.API_PORT }, "api listening"));

let closing = false;
for (const sig of ["SIGTERM", "SIGINT"] as const)
  process.on(sig, async () => {
    if (closing) process.exit(1);
    closing = true;
    log.info({ sig }, "api draining");
    // stop accepting connections, let in-flight requests finish (bounded)
    const forced = setTimeout(() => process.exit(1), 10_000);
    await realtime.close(); // also closes the HTTP server
    await closeEngine(engine);
    clearTimeout(forced);
    process.exit(0);
  });
