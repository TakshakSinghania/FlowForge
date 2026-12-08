import { randomUUID } from "node:crypto";
import { Prisma, type Tx, type Workflow, type WorkflowStatus } from "@flowforge/db";
import { ACTIVE_STATUSES, validateDag, type RealtimeEvent, type createWorkflowSchema } from "@flowforge/shared";
import type { z } from "zod";
import type { Engine } from "./engine.js";
import { AppError, conflict, notFound } from "./errors.js";
import { buildJobRows } from "./jobs.js";
import { enqueueOutbox, transitionJobs } from "./transitions.js";

type WorkflowInput = z.output<typeof createWorkflowSchema>;

const wfEvent = (projectId: string, workflowId: string, status: string): RealtimeEvent => ({
  type: "workflow.updated",
  projectId,
  workflowId,
  status,
  ts: Date.now(),
});

/**
 * Creates a workflow run in one transaction: workflow, one CREATED job per step, steps with their
 * remaining-dependency counters, dependency edges, and outbox rows for root steps only.
 */
export async function createWorkflow(engine: Engine, projectId: string, input: WorkflowInput): Promise<Workflow> {
  const dag = validateDag(input.steps);
  if (!dag.ok) throw new AppError(422, "INVALID_WORKFLOW", dag.error);
  const jobRows = buildJobRows(
    projectId,
    input.steps.map((s) => ({ ...s, idempotencyKey: undefined, runAt: undefined, delayMs: undefined })),
  );
  const workflowId = randomUUID();
  const stepIds = new Map(input.steps.map((s) => [s.key, randomUUID()]));
  const workflow = await engine.prisma.$transaction(async (tx) => {
    const wf = await tx.workflow.create({
      data: {
        id: workflowId,
        projectId,
        name: input.name,
        totalSteps: input.steps.length,
        definition: input as unknown as Prisma.InputJsonObject,
      },
    });
    await tx.job.createMany({ data: jobRows });
    await tx.workflowStep.createMany({
      data: input.steps.map((s, i) => ({
        id: stepIds.get(s.key)!,
        workflowId,
        key: s.key,
        jobId: jobRows[i]!.id,
        remainingDeps: new Set(s.dependsOn).size,
      })),
    });
    await tx.workflowDependency.createMany({
      data: input.steps.flatMap((s) =>
        [...new Set(s.dependsOn)].map((d) => ({ workflowId, stepId: stepIds.get(s.key)!, dependsOnStepId: stepIds.get(d)! })),
      ),
    });
    await enqueueOutbox(
      tx,
      input.steps.flatMap((s, i) => (s.dependsOn.length === 0 ? [jobRows[i]!.id] : [])),
    );
    return wf;
  });
  await engine.events.publish([wfEvent(projectId, workflowId, "RUNNING")]);
  return workflow;
}

/**
 * Runs inside the fenced completion transaction of a step's job. Decrements each child's
 * remaining_deps under its row lock; only the decrement that reaches 0 enqueues the child, so a
 * child can neither start early nor be enqueued twice.
 */
export async function advanceWorkflow(tx: Tx, jobId: string, workflowId: string, projectId: string): Promise<RealtimeEvent[]> {
  const children = await tx.$queryRaw<{ job_id: string; remaining_deps: number }[]>`
    UPDATE workflow_steps s SET remaining_deps = s.remaining_deps - 1
    FROM workflow_dependencies d, workflow_steps parent
    WHERE parent.job_id = ${jobId}::uuid AND d.depends_on_step_id = parent.id AND s.id = d.step_id
    RETURNING s.job_id, s.remaining_deps`;
  const ready = children.filter((r) => r.remaining_deps === 0);
  await enqueueOutbox(
    tx,
    ready.map((r) => r.job_id),
  );
  const [wf] = await tx.$queryRaw<{ status: WorkflowStatus }[]>`
    UPDATE workflows SET
      completed_steps = completed_steps + 1,
      status = CASE WHEN status = 'RUNNING' AND completed_steps + 1 >= total_steps THEN 'COMPLETED'::"WorkflowStatus" ELSE status END,
      finished_at = CASE WHEN status = 'RUNNING' AND completed_steps + 1 >= total_steps THEN now() ELSE finished_at END
    WHERE id = ${workflowId}::uuid
    RETURNING status`;
  return wf?.status === "COMPLETED" ? [wfEvent(projectId, workflowId, "COMPLETED")] : [];
}

/** Marks a running workflow FAILED/CANCELLED and cancels every step job that has not finished. */
export async function failWorkflow(
  tx: Tx,
  workflowId: string,
  status: Extract<WorkflowStatus, "FAILED" | "CANCELLED">,
  error: Record<string, unknown> | null,
): Promise<{ changed: boolean; cancelledJobIds: string[]; events: RealtimeEvent[] }> {
  const now = new Date();
  const { count } = await tx.workflow.updateMany({
    where: { id: workflowId, status: "RUNNING" },
    data: { status, finishedAt: now, error: error ? (error as Prisma.InputJsonObject) : Prisma.DbNull },
  });
  if (!count) return { changed: false, cancelledJobIds: [], events: [] };
  const steps = await tx.workflowStep.findMany({
    where: { workflowId, job: { status: { in: [...ACTIVE_STATUSES] } } },
    select: { job: { select: { id: true, projectId: true, name: true } } },
  });
  const ids = steps.map((s) => s.job.id);
  await transitionJobs(tx, { ids, to: "CANCELLED", data: { finishedAt: now, leaseOwner: null, leaseExpiresAt: null } });
  await tx.jobExecution.updateMany({ where: { jobId: { in: ids }, status: "RUNNING" }, data: { status: "CANCELLED", finishedAt: now } });
  const projectId = steps[0]?.job.projectId ?? (await tx.workflow.findUniqueOrThrow({ where: { id: workflowId } })).projectId;
  return {
    changed: true,
    cancelledJobIds: ids,
    events: [
      wfEvent(projectId, workflowId, status),
      ...steps.map(
        (s): RealtimeEvent => ({ type: "job.updated", projectId, jobId: s.job.id, status: "CANCELLED", name: s.job.name, workflowId, ts: Date.now() }),
      ),
    ],
  };
}

export async function cancelWorkflow(engine: Engine, projectId: string, workflowId: string): Promise<Workflow> {
  const wf = await engine.prisma.workflow.findFirst({ where: { id: workflowId, projectId } });
  if (!wf) throw notFound("Workflow");
  if (wf.status === "CANCELLED") return wf;
  if (wf.status !== "RUNNING") throw conflict(`Workflow is ${wf.status} and can no longer be cancelled`);
  const res = await engine.prisma.$transaction((tx) => failWorkflow(tx, workflowId, "CANCELLED", null));
  const after = await engine.prisma.workflow.findUniqueOrThrow({ where: { id: workflowId } });
  if (!res.changed && after.status !== "CANCELLED") throw conflict(`Workflow is ${after.status} and can no longer be cancelled`);
  // best-effort cleanup of queue entries; claims of cancelled jobs fail anyway
  const jobs = await engine.prisma.job.findMany({ where: { id: { in: res.cancelledJobIds } }, select: { id: true, priority: true } });
  await Promise.all(jobs.map((j) => engine.queue.remove({ jobId: j.id, priority: j.priority })));
  await engine.events.signalCancel(res.cancelledJobIds);
  await engine.events.publish(res.events);
  return after;
}
