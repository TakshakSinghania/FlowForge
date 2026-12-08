export const PRIORITIES = ["CRITICAL", "HIGH", "NORMAL", "LOW"] as const;
export type Priority = (typeof PRIORITIES)[number];

/**
 * Earliest-deadline-first slack. A job's queue score is `enqueuedAt + slack`, so higher priority
 * runs first, while a job never waits more than its slack behind work enqueued after it.
 */
export const PRIORITY_SLACK_MS: Readonly<Record<Priority, number>> = {
  CRITICAL: 0,
  HIGH: 5_000,
  NORMAL: 30_000,
  LOW: 120_000,
};

export function queueScore(priority: Priority, availableAtMs: number): number {
  return availableAtMs + PRIORITY_SLACK_MS[priority];
}
