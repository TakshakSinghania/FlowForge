import http from "node:http";
import type { AddressInfo } from "node:net";
import { io as connect, type Socket } from "socket.io-client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createJobs, type Engine } from "@flowforge/core";
import type { RealtimeEvent } from "@flowforge/shared";
import { createApp } from "../apps/api/src/app.js";
import { attachRealtime } from "../apps/api/src/realtime/socket.js";
import { closeEngine, resetState, signup, testEngine, waitFor } from "./helpers.js";

let engine: Engine;
let server: http.Server;
let rt: ReturnType<typeof attachRealtime>;
let url: string;
const sockets: Socket[] = [];

beforeAll(async () => {
  engine = testEngine();
  server = http.createServer(createApp(engine));
  rt = attachRealtime(engine, server);
  await new Promise<void>((r) => server.listen(0, r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  sockets.forEach((s) => s.close());
  await rt.close();
  await closeEngine(engine);
});
beforeEach(() => resetState(engine));

function client(opts: { cookie?: string; apiKey?: string; origin?: string }) {
  const headers = { ...(opts.cookie ? { cookie: opts.cookie } : {}), ...(opts.origin ? { origin: opts.origin } : {}) };
  const s = connect(url, { transports: ["websocket"], extraHeaders: headers, auth: opts.apiKey ? { apiKey: opts.apiKey } : {}, reconnectionDelay: 100 });
  sockets.push(s);
  const received: RealtimeEvent[] = [];
  s.on("events", (batch: RealtimeEvent[]) => received.push(...batch));
  return { s, received };
}
const connected = (s: Socket) => new Promise<void>((resolve, reject) => (s.connected ? resolve() : (s.once("connect", () => resolve()), s.once("connect_error", reject))));
const subscribe = (s: Socket, projectId: string) => new Promise<{ ok: boolean }>((r) => s.emit("subscribe", { projectId }, r));

async function user() {
  const u = await signup(engine);
  const login = await u.agent.post("/api/v1/auth/login").send({ email: u.email, password: "correct-horse-battery" }).expect(200);
  const cookie = login.headers["set-cookie"]![0]!.split(";")[0]!;
  return { ...u, cookie };
}

describe("realtime gateway", () => {
  it("rejects unauthenticated sockets", async () => {
    const { s } = client({});
    await expect(connected(s)).rejects.toThrow(/unauthorized/);
  });

  it("refuses a valid session cookie sent from a foreign origin", async () => {
    const alice = await user();
    const { s } = client({ cookie: alice.cookie, origin: "https://evil.example" });
    await expect(connected(s)).rejects.toThrow(/forbidden origin/);
  });

  it("delivers a project's events only to members subscribed to that project", async () => {
    const alice = await user();
    const bob = await user();
    const a = client({ cookie: alice.cookie });
    const b = client({ cookie: bob.cookie });
    await Promise.all([connected(a.s), connected(b.s)]);
    expect(await subscribe(a.s, alice.projectId)).toEqual({ ok: true });
    expect(await subscribe(b.s, bob.projectId)).toEqual({ ok: true });
    expect(await subscribe(b.s, alice.projectId)).toEqual({ ok: false, error: "forbidden" });

    await createJobs(engine, alice.projectId, [{ name: "bench.noop", payload: {}, priority: "NORMAL", maxAttempts: 1, timeoutMs: 1000, backoff: { strategy: "fixed", initialDelayMs: 1, maxDelayMs: 1 } } as never]);
    await waitFor(async () => a.received.some((e) => e.type === "job.updated"), { label: "alice receives" });
    await new Promise((r) => setTimeout(r, 400));
    expect(b.received.filter((e) => e.type === "job.updated")).toHaveLength(0);
    // events carry ids/status only, never payloads
    expect(JSON.stringify(a.received)).not.toContain("payload");
  });

  it("API-key sockets join their own project automatically", async () => {
    const u = await user();
    const c = client({ apiKey: u.apiKey });
    await connected(c.s);
    await new Promise((r) => setTimeout(r, 100));
    await engine.events.publish([{ type: "job.updated", projectId: u.projectId, jobId: "00000000-0000-0000-0000-000000000001", status: "COMPLETED", ts: Date.now() }]);
    await waitFor(async () => c.received.length > 0, { label: "api key socket receives" });
  });

  it("batches bursts and collapses repeated updates of one job", async () => {
    const u = await user();
    const c = client({ cookie: u.cookie });
    await connected(c.s);
    await subscribe(c.s, u.projectId);
    let batches = 0;
    c.s.on("events", () => batches++);
    const id = "00000000-0000-0000-0000-000000000002";
    await engine.events.publish(["QUEUED", "RUNNING", "COMPLETED"].map((status) => ({ type: "job.updated" as const, projectId: u.projectId, jobId: id, status: status as never, ts: Date.now() })));
    await waitFor(async () => c.received.length > 0, { label: "batch" });
    await new Promise((r) => setTimeout(r, 300));
    expect(batches).toBe(1);
    expect(c.received).toEqual([expect.objectContaining({ jobId: id, status: "COMPLETED" })]);
  });

  it("recovers after a dropped connection: re-subscribes and receives new events", async () => {
    const u = await user();
    const c = client({ cookie: u.cookie });
    await connected(c.s);
    await subscribe(c.s, u.projectId);
    c.s.io.engine.close(); // simulate a network drop; the client reconnects on its own
    await new Promise<void>((r) => c.s.io.once("reconnect", () => r()));
    expect(await subscribe(c.s, u.projectId)).toEqual({ ok: true });
    await engine.events.publish([{ type: "job.updated", projectId: u.projectId, jobId: "00000000-0000-0000-0000-000000000003", status: "FAILED", ts: Date.now() }]);
    await waitFor(async () => c.received.some((e) => e.type === "job.updated" && e.status === "FAILED"), { label: "event after reconnect" });
  });
});
