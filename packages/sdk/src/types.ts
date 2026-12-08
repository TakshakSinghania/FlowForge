export type JobStatus = "CREATED" | "QUEUED" | "RUNNING" | "RETRYING" | "COMPLETED" | "FAILED" | "CANCELLED" | "DEAD_LETTERED";
export type Priority = "critical" | "high" | "normal" | "low" | "CRITICAL" | "HIGH" | "NORMAL" | "LOW";
export type WorkflowStatus = "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED";

export interface Backoff {
  strategy?: "exponential" | "linear" | "fixed";
  initialDelayMs?: number;
  maxDelayMs?: number;
}

export interface CreateJobInput<P = Record<string, unknown>> {
  name: string;
  payload?: P;
  priority?: Priority;
  maxAttempts?: number;
  backoff?: Backoff;
  timeoutMs?: number;
  idempotencyKey?: string;
  /** one-time scheduled execution (Date or ISO string) */
  runAt?: Date | string;
  delayMs?: number;
}

export interface JobError {
  code: string;
  message: string;
  stack?: string;
  retryable: boolean;
}

export interface Job<R = unknown> {
  id: string;
  projectId: string;
  name: string;
  status: JobStatus;
  priority: Uppercase<Priority>;
  payload: Record<string, unknown>;
  attempts: number;
  maxAttempts: number;
  attemptsRemaining: number;
  backoff: Required<Backoff>;
  timeoutMs: number;
  idempotencyKey: string | null;
  result: R | null;
  error: JobError | null;
  workerId: string | null;
  scheduleId: string | null;
  workflow: { id: string; stepKey: string } | null;
  createdAt: string;
  availableAt: string;
  queuedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  archivedAt: string | null;
  durationMs: number | null;
}

export interface Execution {
  id: string;
  attempt: number;
  status: "RUNNING" | "SUCCEEDED" | "FAILED" | "TIMED_OUT" | "LOST" | "CANCELLED" | "RELEASED";
  workerId: string | null;
  workerName: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  queueLatencyMs: number | null;
  output: unknown;
  error: JobError | null;
  retryReason: string | null;
  nextRetryAt: string | null;
}

export interface JobDetail<R = unknown> extends Job<R> {
  executions: Execution[];
}

export interface JobLog {
  id: string;
  executionId: string;
  level: "debug" | "info" | "warn" | "error";
  message: string;
  data: unknown;
  createdAt: string;
}

export interface ListJobsParams {
  status?: JobStatus | JobStatus[];
  priority?: Priority | Priority[];
  name?: string;
  q?: string;
  workflowId?: string;
  limit?: number;
  cursor?: string;
}

export interface Page<T> {
  data: T[];
  nextCursor: string | null;
}

export interface WorkflowStepInput {
  key: string;
  name: string;
  payload?: Record<string, unknown>;
  dependsOn?: string[];
  priority?: Priority;
  maxAttempts?: number;
  timeoutMs?: number;
  backoff?: Backoff;
}

export interface Workflow {
  id: string;
  projectId: string;
  name: string;
  status: WorkflowStatus;
  totalSteps: number;
  completedSteps: number;
  error: Record<string, unknown> | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface WorkflowDetail extends Workflow {
  steps: { id: string; key: string; dependsOn: string[]; remainingDeps: number; job: Pick<Job, "id" | "name" | "status" | "attempts" | "startedAt" | "finishedAt" | "error"> }[];
}

export interface CreateScheduleInput {
  name: string;
  cronExpression: string;
  timezone?: string;
  jobName: string;
  payload?: Record<string, unknown>;
  priority?: Priority;
  maxAttempts?: number;
  timeoutMs?: number;
  missedPolicy?: "SKIP" | "RUN_ONCE";
  paused?: boolean;
}

export interface Schedule extends Required<Omit<CreateScheduleInput, "payload" | "priority">> {
  id: string;
  payload: Record<string, unknown>;
  priority: Uppercase<Priority>;
  nextRunAt: string;
  lastRunAt: string | null;
  upcoming: string[];
  createdAt: string;
}
