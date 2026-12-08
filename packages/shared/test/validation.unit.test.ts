import { describe, expect, it } from "vitest";
import { createJobSchema, listJobsQuery, parsePayload, redact, registerSchema } from "../src/index.js";

describe("job input validation", () => {
  it("applies defaults and normalises priority case", () => {
    const j = createJobSchema.parse({ name: "email.send", payload: { to: "a@b.co", subject: "x" }, priority: "high" });
    expect(j).toMatchObject({ priority: "HIGH", maxAttempts: 3, timeoutMs: 30_000, backoff: { strategy: "exponential", initialDelayMs: 2000 } });
  });
  it("rejects oversized payloads and bad limits", () => {
    expect(createJobSchema.safeParse({ name: "x", payload: { blob: "a".repeat(70_000) } }).success).toBe(false);
    expect(createJobSchema.safeParse({ name: "x", maxAttempts: 0 }).success).toBe(false);
    expect(createJobSchema.safeParse({ name: "x", priority: "urgent" }).success).toBe(false);
  });
  it("validates payloads against the job catalog", () => {
    expect(parsePayload("email.send", { to: "not-an-email", subject: "x" }).success).toBe(false);
    expect(parsePayload("nope.unknown", {})).toMatchObject({ success: false, error: expect.stringMatching(/Unknown job/) });
    expect(parsePayload("demo.flaky", {})).toMatchObject({ success: true, data: { failTimes: 2, nonRetryable: false } });
  });
  it("parses comma separated list filters", () => {
    expect(listJobsQuery.parse({ status: "failed,DEAD_LETTERED", limit: "10" })).toMatchObject({ status: ["FAILED", "DEAD_LETTERED"], limit: 10 });
    expect(listJobsQuery.safeParse({ status: "bogus" }).success).toBe(false);
  });
  it("enforces password length and lowercases email", () => {
    expect(registerSchema.safeParse({ email: "a@b.co", name: "A", password: "short" }).success).toBe(false);
    expect(registerSchema.parse({ email: "Ada@Example.COM", name: "A", password: "long-enough-pw" }).email).toBe("ada@example.com");
  });
});

describe("secret redaction", () => {
  it("redacts secret-looking keys at any depth", () => {
    expect(redact({ user: "a", password: "p", nested: { apiKey: "k", list: [{ token: "t", ok: 1 }] }, Authorization: "Bearer x" })).toEqual({
      user: "a",
      password: "[REDACTED]",
      nested: { apiKey: "[REDACTED]", list: [{ token: "[REDACTED]", ok: 1 }] },
      Authorization: "[REDACTED]",
    });
  });
});

describe("schedule update validation", () => {
  it("PATCH does not inject defaults for omitted fields", async () => {
    const { updateScheduleSchema } = await import("../src/index.js");
    expect(updateScheduleSchema.parse({ paused: true })).toEqual({ paused: true });
  });
});
