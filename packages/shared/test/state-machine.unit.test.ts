import { describe, expect, it } from "vitest";
import { JOB_STATUSES, JOB_TRANSITIONS, allowedFrom, canTransition, isTerminal } from "../src/index.js";

describe("job state machine", () => {
  it("allows the documented happy path", () => {
    expect(canTransition("CREATED", "QUEUED")).toBe(true);
    expect(canTransition("QUEUED", "RUNNING")).toBe(true);
    expect(canTransition("RUNNING", "COMPLETED")).toBe(true);
  });

  it("allows the retry loop and manual recovery", () => {
    expect(canTransition("RUNNING", "RETRYING")).toBe(true);
    expect(canTransition("RETRYING", "RUNNING")).toBe(true);
    for (const s of ["FAILED", "DEAD_LETTERED", "CANCELLED"] as const) expect(canTransition(s, "QUEUED")).toBe(true);
  });

  it("rejects illegal transitions", () => {
    expect(canTransition("COMPLETED", "QUEUED")).toBe(false);
    expect(canTransition("CREATED", "RUNNING")).toBe(false);
    expect(canTransition("QUEUED", "COMPLETED")).toBe(false);
    expect(canTransition("RETRYING", "COMPLETED")).toBe(false);
    expect(canTransition("FAILED", "RUNNING")).toBe(false);
  });

  it("COMPLETED is absorbing; every status can reach a terminal state", () => {
    expect(JOB_TRANSITIONS.COMPLETED).toEqual([]);
    for (const s of JOB_STATUSES) {
      const seen = new Set([s]);
      const stack = [s];
      while (stack.length) for (const n of JOB_TRANSITIONS[stack.pop()!]) if (!seen.has(n)) {
          seen.add(n);
          stack.push(n);
        }
      expect([...seen].some(isTerminal)).toBe(true);
    }
  });

  it("allowedFrom is the inverse of the transition table", () => {
    expect(allowedFrom("RUNNING").sort()).toEqual(["QUEUED", "RETRYING"]);
    expect(allowedFrom("CANCELLED").sort()).toEqual(["CREATED", "QUEUED", "RETRYING", "RUNNING"]);
    expect(allowedFrom("CREATED")).toEqual([]);
  });
});
