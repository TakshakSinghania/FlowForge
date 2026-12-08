import { randomUUID } from "node:crypto";
import { Prisma, type ExecutionStatus, type Tx } from "@flowforge/db";
import { decideFailure, redact, type Backoff, type Priority, type RealtimeEvent } from "@flowforge/shared";
import type { Engine } from "./engine.js";
import type { SerializedError } from "./errors.js";
import { jobEvent } from "./jobs.js";
import { enqueueOutbox, transitionJob } from "./transitions.js";
import { advanceWorkflow, failWorkflow } from "./workflows.js";

export interface ClaimedJob {
  id: string;
  projectId: string;
  name: string;
  payload: unknown;
  priority: Priority;
  attempts: number;
  attemptBase: number;
  maxAttempts: number;
  backoff: Backoff;
  timeoutMs: number;
  /** fencing token: every later write must match it */
  leaseVersion: number;
  executionId: string;
  workflowId: string | null;
  stepKey: string | null;
  /** results of completed parent steps, keyed by step key */
  parents: Record<string, unknown>;
}

export type ClaimResult =
  | { ok: true; job: ClaimedJob }
  | {
      ok: false;
      /** NOT_DISPATCHED / NOT_DUE / CONTENDED: still runnable, requeue it. NOT_FOUND / NOT_CLAIMABLE: drop the entry. */
      reason: "NOT_FOUND" | "NOT_DISPATCHED" | "NOT_DUE" | "CONTENDED" | "NOT_CLAIMABLE";
      status?: string;
      availableAt?: Date;
      priority?: Priority;
    };

export interface LogLine {
  level: "debug" | "info" | "warn" | "error";
  message: string;
  data?: unknown;
  ts: number;
}

/**
 * Claims a popped job id. The compare-and-set QUEUED|RETRYING -> RUNNING (bumping lease_version)
 * is the only thing that grants execution rights, so duplicate queue entries are harmless.
 */
export async function claimJob(engine: Engine, jobId: string, workerId: string): Promise<ClaimResult> {
  return engine.prisma.$transaction(async (tx) => {
    const now = new Date();
    const ok = await transitionJob(tx, {
      ids: jobId,
      to: "RUNNING",
      where: { availableAt: { lte: now } },
      data: {
        attempts: { increment: 1 },
        leaseVersion: { increment: 1 },
        leaseOwner: workerId,
        leaseExpiresAt: new Date(now.getTime() + engine.config.LEASE_MS),
        startedAt: now,
      },
    });
    const job = await tx.job.findUnique({
      where: { id: jobId },
      include: {
        workflowStep: {
          select: {
            workflowId: true,
            key: true,
            dependsOn: { select: { dependsOn: { select: { key: true, job: { select: { result: true } } } } } },
          },
        },
      },
    });
    if (!job) return { ok: false, reason: "NOT_FOUND" } as const;
    if (!ok) {
      const pending = job.status === "QUEUED" || job.status === "RETRYING";
      // CONTENDED: our CAS ran before a concurrent commit (e.g. the dispatcher's CREATED -> QUEUED)
      // became visible; the job is runnable, so the entry must be requeued, never dropped.
      const reason =
        job.status === "CREATED" ? "NOT_DISPATCHED" : pending && job.availableAt > now ? "NOT_DUE" : pending ? "CONTENDED" : "NOT_CLAIMABLE";
      return { ok: false, reason, status: job.status, availableAt: job.availableAt, priority: job.priority } as const;
    }
    const executionId = randomUUID();
    await tx.jobExecution.create({
      data: {
        id: executionId,
        jobId,
        projectId: job.projectId,
        attempt: job.attempts,
        workerId,
        leaseVersion: job.leaseVersion,
        startedAt: now,
        queueLatencyMs: Math.max(0, now.getTime() - job.availableAt.getTime()),
      },
    });
    const parents = Object.fromEntries((job.workflowStep?.dependsOn ?? []).map((d) => [d.dependsOn.key, d.dependsOn.job.result]));
    return {
      ok: true,
      job: {
        id: job.id,
        projectId: job.projectId,
        name: job.name,
        payload: job.payload,
        priority: job.priority,
        attempts: job.attempts,
        attemptBase: job.attemptBase,
        maxAttempts: job.maxAttempts,
        backoff: job.backoff as Backoff,
        timeoutMs: job.timeoutMs,
        leaseVersion: job.leaseVersion,
        executionId,
        workflowId: job.workflowStep?.workflowId ?? null,
        stepKey: job.workflowStep?.key ?? null,
        parents,
      },
    } as const;
  });
}

const MAX_LOG_LINES = 200;
const MAX_LOG_CHARS = 2000;

async function insertLogs(tx: Tx, job: Pick<ClaimedJob, "id" | "executionId">, logs: LogLine[]) {
  if (!logs.length) return;
  const kept = logs.length > MAX_LOG_LINES ? [...logs.slice(0, MAX_LOG_LINES - 1), { level: "warn" as const, message: `${logs.length - MAX_LOG_LINES + 1} log lines dropped`, ts: Date.now() }] : logs;
  await tx.jobLog.createMany({
    data: kept.map((l) => ({
      executionId: job.executionId,
      jobId: job.id,
      level: l.level,
      message: l.message.slice(0, MAX_LOG_CHARS),
      data: l.data === undefined ? Prisma.DbNull : (redact(l.data) as Prisma.InputJsonValue),
      createdAt: new Date(l.ts),
    })),
  });
}

/** Marks an execution that lost its fencing race (job cancelled or lease taken over). */
async function closeFencedExecution(tx: Tx, job: Pick<ClaimedJob, "id" | "executionId">, finishedAt: Date, durationMs: number) {
  const current = await tx.job.findUnique({ where: { id: job.id }, select: { status: true } });
  await tx.jobExecution.updateMany({
    where: { id: job.executionId, status: "RUNNING" },
    data: { status: current?.status === "CANCELLED" ? "CANCELLED" : "LOST", finishedAt, durationMs },
  });
}

export interface AttemptOutcome {
  recorded: boolean;
  events: RealtimeEvent[];
  cancelledJobIds: string[];
}

async function emit(engine: Engine, outcome: AttemptOutcome) {
  await engine.events.publish(outcome.events);
  await engine.events.signalCancel(outcome.cancelledJobIds);
}

/** Records success. Fenced: ignored (recorded=false) if the job was cancelled or re-leased meanwhile. */
export async function completeJob(
  engine: Engine,
  job: ClaimedJob,
  result: unknown,
  durationMs: number,
  logs: LogLine[] = [],
): Promise<AttemptOutcome> {
  const outcome = await engine.prisma.$transaction(async (tx): Promise<AttemptOutcome> => {
    const now = new Date();
    const output = (result === undefined ? null : redact(result)) as Prisma.InputJsonValue | null;
    const ok = await transitionJob(tx, {
      ids: job.id,
      to: "COMPLETED",
      where: { leaseVersion: job.leaseVersion },
      data: {
        result: output ?? Prisma.DbNull,
        error: Prisma.DbNull,
        finishedAt: now,
        leaseOwner: null,
        leaseExpiresAt: null,
      },
    });
    await insertLogs(tx, job, logs);
    if (!ok) {
      await closeFencedExecution(tx, job, now, durationMs);
      return { recorded: false, events: [], cancelledJobIds: [] };
    }
    await tx.jobExecution.update({
      where: { id: job.executionId },
      data: { status: "SUCCEEDED", finishedAt: now, durationMs, output: output ?? Prisma.DbNull },
    });
    const events: RealtimeEvent[] = [jobEvent({ ...job, status: "COMPLETED" }, job.workflowId)];
    if (job.workflowId) events.push(...(await advanceWorkflow(tx, job.id, job.workflowId, job.projectId)));
    return { recorded: true, events, cancelledJobIds: [] };
  });
  await emit(engine, outcome);
  return outcome;
}

/**
 * Records a failed attempt and decides retry / dead-letter / fail. Used by workers (handler error,
 * timeout) and by the reaper (expired lease). `requireExpiredLease` makes the reaper lose the race
 * to a worker that renewed in time.
 */
export async function failAttempt(
  engine: Engine,
  job: Pick<ClaimedJob, "id" | "executionId" | "leaseVersion">,
  error: SerializedError,
  opts: { executionStatus: ExecutionStatus; durationMs: number; logs?: LogLine[]; requireExpiredLease?: boolean },
): Promise<AttemptOutcome> {
  const outcome = await engine.prisma.$transaction(async (tx): Promise<AttemptOutcome> => {
    const now = new Date();
    const row = await tx.job.findFirst({
      where: { id: job.id, leaseVersion: job.leaseVersion, status: "RUNNING" },
      include: { workflowStep: { select: { workflowId: true, key: true } } },
    });
    await insertLogs(tx, job, opts.logs ?? []);
    const fenced = { recorded: false, events: [], cancelledJobIds: [] };
    if (!row) {
      await closeFencedExecution(tx, job, now, opts.durationMs);
      return fenced;
    }
    const decision = decideFailure({ ...row, backoff: row.backoff as Backoff }, error.retryable);
    const where = {
      leaseVersion: job.leaseVersion,
      ...(opts.requireExpiredLease ? { leaseExpiresAt: { lt: now } } : {}),
    };
    const errJson = error as unknown as Prisma.InputJsonObject;
    const release = { leaseOwner: null, leaseExpiresAt: null, error: errJson };
    let ok: boolean;
    let nextRetryAt: Date | null = null;
    if (decision.kind === "retry") {
      nextRetryAt = new Date(now.getTime() + decision.delayMs);
      ok = await transitionJob(tx, { ids: job.id, to: "RETRYING", where, data: { ...release, availableAt: nextRetryAt } });
      if (ok) await enqueueOutbox(tx, [job.id]);
    } else {
      ok = await transitionJob(tx, {
        ids: job.id,
        to: decision.kind === "fail" ? "FAILED" : "DEAD_LETTERED",
        where,
        data: { ...release, finishedAt: now },
      });
    }
    if (!ok) {
      await closeFencedExecution(tx, job, now, opts.durationMs);
      return fenced;
    }
    await tx.jobExecution.updateMany({
      where: { id: job.executionId },
      data: {
        status: opts.executionStatus,
        finishedAt: now,
        durationMs: opts.durationMs,
        error: errJson,
        retryReason: decision.kind === "retry" ? `${error.code}: ${error.message}`.slice(0, 500) : null,
        nextRetryAt,
      },
    });
    const status = decision.kind === "retry" ? "RETRYING" : decision.kind === "fail" ? "FAILED" : "DEAD_LETTERED";
    const workflowId = row.workflowStep?.workflowId ?? null;
    const events: RealtimeEvent[] = [jobEvent({ ...row, status }, workflowId)];
    let cancelledJobIds: string[] = [];
    if (decision.kind !== "retry" && workflowId) {
      const wf = await failWorkflow(tx, workflowId, "FAILED", {
        stepKey: row.workflowStep!.key,
        jobId: row.id,
        message: error.message,
      });
      cancelledJobIds = wf.cancelledJobIds;
      events.push(...wf.events);
    }
    return { recorded: true, events, cancelledJobIds };
  });
  await emit(engine, outcome);
  return outcome;
}

/**
 * Extends leases for jobs this worker still owns (one statement for all of them).
 * Returns the ids that were renewed; anything missing was cancelled or taken over.
 */
export async function renewLeases(
  engine: Engine,
  workerId: string,
  leases: { jobId: string; leaseVersion: number }[],
): Promise<Set<string>> {
  if (!leases.length) return new Set();
  const expires = new Date(Date.now() + engine.config.LEASE_MS);
  const rows = await engine.prisma.$queryRaw<{ id: string }[]>`
    UPDATE jobs SET lease_expires_at = ${expires}
    WHERE status = 'RUNNING' AND lease_owner = ${workerId}::uuid
      AND (id, lease_version) IN (
        SELECT * FROM unnest(${leases.map((l) => l.jobId)}::uuid[], ${leases.map((l) => l.leaseVersion)}::int[])
      )
    RETURNING id`;
  return new Set(rows.map((r) => r.id));
}

/**
 * Graceful shutdown: hands a running job back without charging the attempt (attempt_base + 1),
 * so another worker can pick it up immediately.
 */
export async function releaseJob(engine: Engine, job: ClaimedJob, durationMs: number, logs: LogLine[] = []): Promise<boolean> {
  const ok = await engine.prisma.$transaction(async (tx) => {
    const now = new Date();
    const changed = await transitionJob(tx, {
      ids: job.id,
      to: "RETRYING",
      where: { leaseVersion: job.leaseVersion },
      data: { attemptBase: { increment: 1 }, availableAt: now, leaseOwner: null, leaseExpiresAt: null },
    });
    await insertLogs(tx, job, logs);
    if (changed) {
      await enqueueOutbox(tx, [job.id]);
      await tx.jobExecution.update({
        where: { id: job.executionId },
        data: { status: "RELEASED", finishedAt: now, durationMs, retryReason: "Worker shutting down; job released" },
      });
    } else await closeFencedExecution(tx, job, now, durationMs);
    return changed;
  });
  if (ok) await engine.events.publish([jobEvent({ ...job, status: "RETRYING" }, job.workflowId)]);
  return ok;
}
