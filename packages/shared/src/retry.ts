import { z } from "zod";

export const backoffSchema = z.object({
  strategy: z.enum(["exponential", "linear", "fixed"]).default("exponential"),
  initialDelayMs: z.number().int().min(0).max(3_600_000).default(2_000),
  maxDelayMs: z.number().int().min(0).max(86_400_000).default(300_000),
});
export type Backoff = z.infer<typeof backoffSchema>;

export const DEFAULT_BACKOFF: Backoff = { strategy: "exponential", initialDelayMs: 2_000, maxDelayMs: 300_000 };

/**
 * Delay before the next attempt, given how many attempts in the current budget have failed (>= 1).
 * exponential: initial * 2^(n-1)  -> 2s, 4s, 8s ...
 * linear:      initial * n        -> 2s, 4s, 6s ...
 * fixed:       initial
 */
export function retryDelayMs(backoff: Backoff, failedAttempts: number): number {
  const n = Math.max(1, failedAttempts);
  const raw =
    backoff.strategy === "exponential"
      ? backoff.initialDelayMs * 2 ** (n - 1)
      : backoff.strategy === "linear"
        ? backoff.initialDelayMs * n
        : backoff.initialDelayMs;
  return Math.min(raw, backoff.maxDelayMs);
}

/** Attempts used in the current retry budget. */
export const budgetAttempts = (job: { attempts: number; attemptBase: number }) => job.attempts - job.attemptBase;

export type FailureDecision = { kind: "retry"; delayMs: number } | { kind: "dead_letter" } | { kind: "fail" };

export function decideFailure(
  job: { attempts: number; attemptBase: number; maxAttempts: number; backoff: Backoff },
  retryable: boolean,
): FailureDecision {
  if (!retryable) return { kind: "fail" };
  const used = budgetAttempts(job);
  if (used >= job.maxAttempts) return { kind: "dead_letter" };
  return { kind: "retry", delayMs: retryDelayMs(job.backoff, used) };
}
