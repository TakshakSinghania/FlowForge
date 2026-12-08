import { describe, expect, it, vi } from "vitest";
import { FlowForge, FlowForgeError } from "../src/index.js";

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

describe("SDK transport", () => {
  it("sends the bearer key and idempotency header", async () => {
    const fetch = vi.fn(async (_url: URL, _init: RequestInit) => json(201, { data: { id: "j1" } }));
    const ff = new FlowForge({ apiKey: "ff_live_test", baseURL: "http://x/", fetch: fetch as never });
    await ff.jobs.create({ name: "bench.noop", idempotencyKey: "k1", runAt: new Date("2030-01-01T00:00:00Z") });
    const [url, init] = fetch.mock.calls[0]!;
    expect(String(url)).toBe("http://x/api/v1/jobs");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer ff_live_test");
    expect((init.headers as Record<string, string>)["idempotency-key"]).toBe("k1");
    expect(JSON.parse(init.body as string).runAt).toBe("2030-01-01T00:00:00.000Z");
  });

  it("maps API errors to FlowForgeError with code and request id", async () => {
    const ff = new FlowForge({ apiKey: "k", fetch: (async () => json(422, { error: { code: "INVALID_PAYLOAD", message: "bad", requestId: "r1" } })) as never });
    const err = await ff.jobs.create({ name: "x" }).catch((e) => e);
    expect(err).toBeInstanceOf(FlowForgeError);
    expect(err).toMatchObject({ status: 422, code: "INVALID_PAYLOAD", requestId: "r1" });
  });

  it("retries safe requests on 5xx and 429, but not non-idempotent POSTs", async () => {
    let calls = 0;
    const flaky = (async () => (++calls < 3 ? json(503, { error: { code: "X", message: "down" } }) : json(200, { data: [], meta: { nextCursor: null } }))) as never;
    const ff = new FlowForge({ apiKey: "k", fetch: flaky, maxRetries: 3 });
    await ff.jobs.list();
    expect(calls).toBe(3);
    calls = 0;
    await expect(ff.jobs.create({ name: "x" })).rejects.toMatchObject({ status: 503 });
    expect(calls).toBe(1);
  });

  it("enforces the configured request timeout", async () => {
    const hang = ((_u: URL, init: RequestInit) =>
      new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(Object.assign(new Error("t"), { name: "TimeoutError" }))))) as never;
    const ff = new FlowForge({ apiKey: "k", fetch: hang, timeoutMs: 50, maxRetries: 0 });
    await expect(ff.jobs.get("j")).rejects.toMatchObject({ code: "TIMEOUT" });
  });

  it("requires an API key", () => {
    const prev = process.env.FLOWFORGE_API_KEY;
    delete process.env.FLOWFORGE_API_KEY;
    expect(() => new FlowForge()).toThrow(/apiKey is required/);
    if (prev) process.env.FLOWFORGE_API_KEY = prev;
  });
});
