import { describe, expect, it } from "vitest";
import { DEFAULT_BACKOFF, decideFailure, retryDelayMs } from "../src/index.js";

describe("retry backoff", () => {
  it("exponential matches the documented 2s, 4s, 8s sequence", () => {
    expect([1, 2, 3].map((n) => retryDelayMs(DEFAULT_BACKOFF, n))).toEqual([2000, 4000, 8000]);
  });
  it("linear and fixed strategies", () => {
    expect([1, 2, 3].map((n) => retryDelayMs({ ...DEFAULT_BACKOFF, strategy: "linear" }, n))).toEqual([2000, 4000, 6000]);
    expect([1, 5].map((n) => retryDelayMs({ ...DEFAULT_BACKOFF, strategy: "fixed" }, n))).toEqual([2000, 2000]);
  });
  it("caps at maxDelayMs", () => {
    expect(retryDelayMs({ strategy: "exponential", initialDelayMs: 1000, maxDelayMs: 5000 }, 10)).toBe(5000);
  });
});

describe("failure decision", () => {
  const job = { attempts: 1, attemptBase: 0, maxAttempts: 3, backoff: DEFAULT_BACKOFF };
  it("retries while the budget allows", () => {
    expect(decideFailure(job, true)).toEqual({ kind: "retry", delayMs: 2000 });
    expect(decideFailure({ ...job, attempts: 2 }, true)).toEqual({ kind: "retry", delayMs: 4000 });
  });
  it("dead-letters once attempts are exhausted", () => {
    expect(decideFailure({ ...job, attempts: 3 }, true)).toEqual({ kind: "dead_letter" });
  });
  it("fails immediately on non-retryable errors", () => {
    expect(decideFailure(job, false)).toEqual({ kind: "fail" });
  });
  it("a manual retry (attemptBase) grants a fresh budget", () => {
    expect(decideFailure({ ...job, attempts: 4, attemptBase: 3 }, true)).toEqual({ kind: "retry", delayMs: 2000 });
    expect(decideFailure({ ...job, attempts: 6, attemptBase: 3 }, true)).toEqual({ kind: "dead_letter" });
  });
});
