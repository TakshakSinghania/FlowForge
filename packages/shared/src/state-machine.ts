export const JOB_STATUSES = [
  "CREATED",
  "QUEUED",
  "RUNNING",
  "RETRYING",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
  "DEAD_LETTERED",
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/**
 * The only legal status transitions. Mirrored by the `ff_job_status_guard` trigger in
 * packages/db/prisma/migrations (an integration test checks both agree).
 */
export const JOB_TRANSITIONS: Readonly<Record<JobStatus, readonly JobStatus[]>> = {
  CREATED: ["QUEUED", "CANCELLED"],
  QUEUED: ["RUNNING", "CANCELLED"],
  RUNNING: ["COMPLETED", "RETRYING", "FAILED", "DEAD_LETTERED", "CANCELLED"],
  RETRYING: ["RUNNING", "CANCELLED"],
  COMPLETED: [],
  FAILED: ["QUEUED"],
  CANCELLED: ["QUEUED"],
  DEAD_LETTERED: ["QUEUED"],
};

export const TERMINAL_STATUSES: readonly JobStatus[] = ["COMPLETED", "FAILED", "CANCELLED", "DEAD_LETTERED"];
export const ACTIVE_STATUSES: readonly JobStatus[] = ["CREATED", "QUEUED", "RUNNING", "RETRYING"];

export function canTransition(from: JobStatus, to: JobStatus): boolean {
  return JOB_TRANSITIONS[from].includes(to);
}

/** Statuses a job may be in for a transition to `to` to be legal. */
export function allowedFrom(to: JobStatus): JobStatus[] {
  return JOB_STATUSES.filter((s) => JOB_TRANSITIONS[s].includes(to));
}

export const isTerminal = (s: JobStatus) => TERMINAL_STATUSES.includes(s);
