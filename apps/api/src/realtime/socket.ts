import type http from "node:http";
import { parse as parseCookie } from "cookie";
import { Server, type Socket } from "socket.io";
import type { Redis } from "ioredis";
import { createRedis, type Engine } from "@flowforge/core";
import { SOCKET_EVENTS, type RealtimeEvent } from "@flowforge/shared";
import { SESSION_COOKIE, findMemberProject, resolveApiKey, resolveSession } from "../auth/middleware.js";

const FLUSH_MS = 250;
const FLEET_ROOM = "fleet";
const room = (projectId: string) => `project:${projectId}`;

/**
 * Socket.IO gateway. Sockets authenticate with the session cookie (or an API key), and may only join
 * the room of a project they belong to. Events from Redis are batched per room every 250ms.
 */
export function attachRealtime(engine: Engine, server: http.Server) {
  const io = new Server(server, {
    cors: { origin: engine.config.WEB_ORIGINS, credentials: true },
    serveClient: false,
    pingInterval: 10_000,
    pingTimeout: 8_000,
  });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.apiKey as string | undefined;
      if (token) {
        const key = await resolveApiKey(engine, `Bearer ${token}`);
        if (!key) return next(new Error("unauthorized"));
        socket.data.apiKeyProjectId = key.projectId;
        return next();
      }
      // CORS doesn't cover WebSocket handshakes: refuse cookie auth from foreign pages (cross-site WS hijacking)
      const origin = socket.handshake.headers.origin;
      if (origin && !engine.config.WEB_ORIGINS.includes(origin)) return next(new Error("forbidden origin"));
      const cookies = parseCookie(socket.handshake.headers.cookie ?? "");
      const session = await resolveSession(engine, cookies[SESSION_COOKIE]);
      if (!session) return next(new Error("unauthorized"));
      socket.data.userId = session.user.id;
      next();
    } catch {
      next(new Error("unauthorized"));
    }
  });

  io.on("connection", (socket: Socket) => {
    void socket.join(FLEET_ROOM);
    if (socket.data.apiKeyProjectId) {
      void socket.join(room(socket.data.apiKeyProjectId));
      socket.emit(SOCKET_EVENTS.subscribed, { projectId: socket.data.apiKeyProjectId });
    }
    socket.on(SOCKET_EVENTS.subscribe, async (msg: { projectId?: string }, ack?: (r: unknown) => void) => {
      try {
        if (!socket.data.userId || typeof msg?.projectId !== "string") throw new Error("bad request");
        await findMemberProject(engine, socket.data.userId, msg.projectId);
        for (const r of socket.rooms) if (r.startsWith("project:")) await socket.leave(r);
        await socket.join(room(msg.projectId));
        ack?.({ ok: true });
      } catch {
        ack?.({ ok: false, error: "forbidden" });
      }
    });
  });

  // ---- Redis pub/sub -> batched room emits ----
  const sub: Redis = createRedis(engine.config.REDIS_URL, "api-events-sub");
  const buffers = new Map<string, RealtimeEvent[]>();
  void sub.subscribe(engine.events.channel);
  sub.on("message", (_ch, msg) => {
    try {
      for (const ev of JSON.parse(msg) as RealtimeEvent[]) {
        const target = "projectId" in ev ? room(ev.projectId) : FLEET_ROOM;
        const buf = buffers.get(target) ?? [];
        buf.push(ev);
        buffers.set(target, buf);
      }
    } catch (err) {
      engine.log.warn({ err }, "bad realtime event");
    }
  });
  const flush = setInterval(() => {
    for (const [target, events] of buffers) {
      // collapse repeated updates for the same entity within one window; keep the latest
      const latest = new Map<string, RealtimeEvent>();
      for (const e of events) latest.set(`${e.type}:${"jobId" in e ? e.jobId : "workflowId" in e ? e.workflowId : "workerId" in e ? e.workerId : ""}`, e);
      io.to(target).emit(SOCKET_EVENTS.batch, [...latest.values()]);
    }
    buffers.clear();
  }, FLUSH_MS);

  return {
    io,
    async close() {
      clearInterval(flush);
      await sub.quit().catch(() => undefined);
      await io.close();
    },
  };
}
