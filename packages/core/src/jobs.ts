import { randomUUID } from "node:crypto";
import { Prisma, type Job, type Tx } from "@flowforge/db";
import { parsePayload, type CreateJob, type RealtimeEvent } from "@flowforge/shared";
import type { Engine } from "./engine.js";
import { AppError, conflict, notFound } from "./errors.js";
import { enqueueOutbox, transitionJob } from "./transitions.js";
import { cancelWorkflow } from "./workflows.js";

export interface InsertResult {
  job: Job;
  created: boolean;
}

export const jobEvent = (j: Pick<Job, "id" | "projectId" | "status" | "name">, workflowId?: string | null): RealtimeEvent => ({
  type: "job.updated",
  projectId: j.projectId,
  jobId: j.id,
  status: j.status,
  name: j.name,
  workflowId: workflowId ?? null,
  ts: Date.now(),
});

/** Validated job row data for insertion (payload checked against the job catalog). */
export function buildJobRows(projectId: string, inputs: CreateJob[], extra: { scheduleId?: string } = {}) {
  const now = Date.now();
  return inputs.map((input, index) => {
    const parsed = parsePayload(input.name, input.payload);
    if (!parsed.success)
      throw new AppError(422, "INVALID_PAYLOAD", parsed.error, { index, name: input.name });
    const availableAt = input.runAt ? new Date(input.runAt) : new Date(now + (input.delayMs ?? 0));
    return {
      id: randomUUID(),
      projectId,
      name: input.name,
      payload: parsed.data as Prisma.InputJsonObject,
      priority: input.priority,
      maxAttempts: input.maxAttempts,
      backoff: input.backoff,
      timeoutMs: input.timeoutMs,
      idempotencyKey: input.idempotencyKey ?? null,
      availableAt,
      scheduleId: extra.scheduleId ?? null,
    } satisfies Prisma.JobCreateManyInput;
  });
}

/**
 * Inserts jobs and their outbox rows in the caller's transaction. Duplicate idempotency keys are
 * skipped by ON CONFLICT DO NOTHING and the existing job is returned instead (created=false), so
 * concurrent submissions with one key can never create two jobs.
 */
export async function insertJobs(
  tx: Tx,
  projectId: string,
  inputs: CreateJob[],
  extra: { scheduleId?: string } = {},
): Promise<InsertResult[]> {
  const rows = buildJobRows(projectId, inputs, extra);
  const inserted = await tx.job.createManyAndReturn({ data: rows, skipDuplicates: true });
  await enqueueOutbox(
    tx,
    inserted.map((j) => j.id),
  );
  const byId = new Map(inserted.map((j) => [j.id, j]));
  const missingKeys = rows.filter((r) => !byId.has(r.id)).map((r) => r.idempotencyKey!);
  const existing = missingKeys.length
    ? await tx.job.findMany({ where: { projectId, idempotencyKey: { in: missingKeys } } })
    : [];
  const byKey = new Map(existing.map((j) => [j.idempotencyKey!, j]));
  return rows.map((r) => {
    const created = byId.get(r.id);
    if (created) return { job: created, created: true };
    const job = byKey.get(r.idempotencyKey!);
    if (!job) throw new Error(`Job insert skipped without a matching idempotency key (${r.idempotencyKey})`);
    return { job, created: false };
  });
}

export async function createJobs(engine: Engine, projectId: string, inputs: CreateJob[]): Promise<InsertResult[]> {
  const results = await engine.prisma.$transaction((tx) => insertJobs(tx, projectId, inputs), { timeout: 30_000 });
  await engine.events.publish(results.filter((r) => r.created).map((r) => jobEvent(r.job)));
  return results;
}

async function findJob(engine: Engine, projectId: string, jobId: string) {
  const job = await engine.prisma.job.findFirst({
    where: { id: jobId, projectId },
    include: { workflowStep: { select: { workflowId: true } } },
  });
  if (!job) throw notFound("Job");
  return job;
}

/** Cancels a job (or, for a workflow step, the whole workflow). Idempotent for already-cancelled jobs. */
export async function cancelJob(engine: Engine, projectId: string, jobId: string): Promise<Job> {
  const job = await findJob(engine, projectId, jobId);
  if (job.workflowStep) {
    await cancelWorkflow(engine, projectId, job.workflowStep.workflowId);
    return engine.prisma.job.findUniqueOrThrow({ where: { id: jobId } });
  }
  if (job.status === "CANCELLED") return job;
  const now = new Date();
  const ok = await engine.prisma.$transaction(async (tx) => {
    const changed = await transitionJob(tx, {
      ids: jobId,
      to: "CANCELLED",
      data: { finishedAt: now, leaseOwner: null, leaseExpiresAt: null },
    });
    if (changed)
      await tx.jobExecution.updateMany({ where: { jobId, status: "RUNNING" }, data: { status: "CANCELLED", finishedAt: now } });
    return changed;
  });
  const current = await engine.prisma.job.findUniqueOrThrow({ where: { id: jobId } });
  if (!ok) {
    if (current.status === "CANCELLED") return current;
    throw conflict(`Job is ${current.status} and can no longer be cancelled`);
  }
  await engine.queue.remove({ jobId: job.id, priority: job.priority });
  await engine.events.signalCancel([jobId]);
  await engine.events.publish([jobEvent(current)]);
  return current;
}

/**
 * Manual retry from FAILED / DEAD_LETTERED / CANCELLED. Gives the job a fresh retry budget.
 * Compare-and-set on (status, attempts) makes concurrent retry requests enqueue exactly once.
 */
export async function retryJob(engine: Engine, projectId: string, jobId: string): Promise<Job> {
  const job = await findJob(engine, projectId, jobId);
  if (job.workflowStep) throw conflict("Workflow steps cannot be retried individually; re-run the workflow instead");
  if (job.archivedAt) throw conflict("Archived jobs cannot be retried");
  const now = new Date();
  const ok = await engine.prisma.$transaction(async (tx) => {
    const changed = await transitionJob(tx, {
      ids: jobId,
      to: "QUEUED",
      from: ["FAILED", "DEAD_LETTERED", "CANCELLED"],
      where: { attempts: job.attempts },
      data: {
        attemptBase: job.attempts,
        availableAt: now,
        queuedAt: now,
        finishedAt: null,
        error: Prisma.DbNull,
        result: Prisma.DbNull,
      },
    });
    if (changed) await enqueueOutbox(tx, [jobId]);
    return changed;
  });
  const current = await engine.prisma.job.findUniqueOrThrow({ where: { id: jobId } });
  if (!ok) throw conflict(`Job is ${current.status}; only failed, dead-lettered or cancelled jobs can be retried`);
  await engine.events.publish([jobEvent(current)]);
  return current;
}

const TERMINAL = ["COMPLETED", "FAILED", "CANCELLED", "DEAD_LETTERED"] as const;

export async function archiveJob(engine: Engine, projectId: string, jobId: string): Promise<Job> {
  const job = await findJob(engine, projectId, jobId);
  if (!(TERMINAL as readonly string[]).includes(job.status)) throw conflict("Only finished jobs can be archived");
  return engine.prisma.job.update({ where: { id: jobId }, data: { archivedAt: job.archivedAt ?? new Date() } });
}

export async function deleteJob(engine: Engine, projectId: string, jobId: string): Promise<void> {
  const job = await findJob(engine, projectId, jobId);
  if (job.workflowStep) throw conflict("Workflow steps are deleted with their workflow");
  const { count } = await engine.prisma.job.deleteMany({ where: { id: jobId, status: { in: [...TERMINAL] } } });
  if (!count) throw conflict("Only finished jobs can be deleted");
}
