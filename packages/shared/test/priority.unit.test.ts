import { describe, expect, it } from "vitest";
import { PRIORITY_SLACK_MS, queueScore, type Priority } from "../src/index.js";

/** Simulates a single consumer draining an EDF queue while producers keep adding work. */
function simulate(arrivals: { id: string; priority: Priority; at: number }[], serviceMs: number) {
  const queue: { id: string; score: number; at: number }[] = [];
  const order: { id: string; waited: number }[] = [];
  let t = 0;
  let i = 0;
  const sorted = [...arrivals].sort((a, b) => a.at - b.at);
  while (order.length < arrivals.length) {
    while (i < sorted.length && sorted[i]!.at <= t) {
      const a = sorted[i++]!;
      queue.push({ id: a.id, score: queueScore(a.priority, a.at), at: a.at });
    }
    if (!queue.length) {
      t = sorted[i]!.at;
      continue;
    }
    queue.sort((a, b) => a.score - b.score);
    const next = queue.shift()!;
    order.push({ id: next.id, waited: t - next.at });
    t += serviceMs;
  }
  return order;
}

describe("earliest-deadline-first priority", () => {
  it("orders by priority for jobs enqueued at the same time", () => {
    const now = 1_000_000;
    const scores = (["LOW", "NORMAL", "HIGH", "CRITICAL"] as const).map((p) => [p, queueScore(p, now)] as const);
    expect(scores.sort((a, b) => a[1] - b[1]).map(([p]) => p)).toEqual(["CRITICAL", "HIGH", "NORMAL", "LOW"]);
  });

  it("is FIFO within one priority", () => {
    expect(queueScore("NORMAL", 1)).toBeLessThan(queueScore("NORMAL", 2));
  });

  it("a critical job overtakes normal work enqueued less than 30s earlier", () => {
    expect(queueScore("CRITICAL", 29_000)).toBeLessThan(queueScore("NORMAL", 0));
    expect(queueScore("CRITICAL", 31_000)).toBeGreaterThan(queueScore("NORMAL", 0));
  });

  it("never starves LOW: a LOW job runs before CRITICAL work arriving more than 120s after it", () => {
    // one LOW job at t=0, then a CRITICAL job every 100ms for 10 minutes (consumer is saturated)
    const arrivals: { id: string; priority: Priority; at: number }[] = [{ id: "low", priority: "LOW", at: 0 }];
    for (let t = 0; t < 600_000; t += 100) arrivals.push({ id: `c${t}`, priority: "CRITICAL", at: t });
    const order = simulate(arrivals, 100);
    const low = order.find((o) => o.id === "low")!;
    // waits at most its slack (plus one service slot), despite unbounded higher-priority arrivals
    expect(low.waited).toBeLessThanOrEqual(PRIORITY_SLACK_MS.LOW + 100);
    expect(low.waited).toBeGreaterThan(0);
  });
});
