import type { JobName, JobPayload } from "@flowforge/shared";

export interface HandlerContext {
  jobId: string;
  /** absolute attempt number (1-based, never reset) */
  attempt: number;
  /** stable across retries: pass to downstream APIs to deduplicate side effects */
  idempotencyKey: string;
  /** aborted on timeout, cancellation, lease loss or shutdown: stop work promptly */
  signal: AbortSignal;
  log: (level: "debug" | "info" | "warn" | "error", message: string, data?: unknown) => void;
  /** results of completed parent steps when running inside a workflow */
  parents: Record<string, unknown>;
}

export type Handler<N extends JobName> = (payload: JobPayload<N>, ctx: HandlerContext) => Promise<unknown>;
export type HandlerRegistry = { [N in JobName]: Handler<N> };

/** Abortable sleep: rejects as soon as the signal fires. */
export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Simulated latency with jitter, overridable per job via payload.simulateMs. */
export const latency = (base: number, override?: number) => override ?? Math.round(base * (0.6 + Math.random() * 0.8));
