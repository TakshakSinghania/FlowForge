import type { Job, JobExecution, JobLog } from "@flowforge/db";

/** Public job shape. Lease internals are exposed only as the current worker id. */
export function serializeJob(j: Job & { workflowStep?: { workflowId: string; key: string } | null }) {
  return {
    id: j.id,
    projectId: j.projectId,
    name: j.name,
    status: j.status,
    priority: j.priority,
    payload: j.payload,
    attempts: j.attempts,
    maxAttempts: j.maxAttempts,
    attemptsRemaining: Math.max(0, j.maxAttempts - (j.attempts - j.attemptBase)),
    backoff: j.backoff,
    timeoutMs: j.timeoutMs,
    idempotencyKey: j.idempotencyKey,
    result: j.result,
    error: j.error,
    workerId: j.status === "RUNNING" ? j.leaseOwner : null,
    scheduleId: j.scheduleId,
    workflow: j.workflowStep ? { id: j.workflowStep.workflowId, stepKey: j.workflowStep.key } : null,
    createdAt: j.createdAt,
    availableAt: j.availableAt,
    queuedAt: j.queuedAt,
    startedAt: j.startedAt,
    finishedAt: j.finishedAt,
    archivedAt: j.archivedAt,
    durationMs: j.startedAt && j.finishedAt ? j.finishedAt.getTime() - j.startedAt.getTime() : null,
  };
}

export const serializeExecution = (e: JobExecution & { worker?: { name: string } | null }) => ({
  id: e.id,
  attempt: e.attempt,
  status: e.status,
  workerId: e.workerId,
  workerName: e.worker?.name ?? null,
  startedAt: e.startedAt,
  finishedAt: e.finishedAt,
  durationMs: e.durationMs,
  queueLatencyMs: e.queueLatencyMs,
  output: e.output,
  error: e.error,
  retryReason: e.retryReason,
  nextRetryAt: e.nextRetryAt,
});

export const serializeLog = (l: JobLog) => ({
  id: l.id.toString(),
  executionId: l.executionId,
  level: l.level,
  message: l.message,
  data: l.data,
  createdAt: l.createdAt,
});

/** Opaque keyset cursor over (createdAt, id). */
export const encodeCursor = (createdAt: Date, id: string) => Buffer.from(JSON.stringify([createdAt.toISOString(), id])).toString("base64url");
export function decodeCursor(cursor: string): { createdAt: Date; id: string } | null {
  try {
    const [c, id] = JSON.parse(Buffer.from(cursor, "base64url").toString()) as [string, string];
    const createdAt = new Date(c);
    return Number.isNaN(createdAt.getTime()) || typeof id !== "string" ? null : { createdAt, id };
  } catch {
    return null;
  }
}
