import type { Prisma, Tx } from "@flowforge/db";
import { allowedFrom, type JobStatus } from "@flowforge/shared";

/**
 * The single choke point for job status changes. Runs a compare-and-set UPDATE that only matches
 * rows currently in a status from which `to` is legal (optionally narrowed by `from` and `where`).
 * Returns how many rows changed; 0 means someone else won the race or the job moved on.
 * The DB trigger `jobs_status_transition_guard` enforces the same table as a backstop.
 */
export async function transitionJobs(
  tx: Tx,
  args: {
    ids: string | string[];
    to: JobStatus;
    from?: JobStatus[];
    where?: Prisma.JobWhereInput;
    data?: Omit<Prisma.JobUpdateManyMutationInput, "status">;
  },
): Promise<number> {
  const legal = allowedFrom(args.to);
  const from = args.from ?? legal;
  const illegal = from.filter((s) => !legal.includes(s));
  if (illegal.length) throw new Error(`Illegal job transition ${illegal.join("|")} -> ${args.to}`);
  const ids = typeof args.ids === "string" ? [args.ids] : args.ids;
  if (!ids.length) return 0;
  const { count } = await tx.job.updateMany({
    where: { ...args.where, id: { in: ids }, status: { in: from } },
    data: { ...args.data, status: args.to },
  });
  return count;
}

export const transitionJob = async (tx: Tx, args: Parameters<typeof transitionJobs>[1] & { ids: string }) =>
  (await transitionJobs(tx, args)) === 1;

/** Durable dispatch request: the dispatcher will (re)push these jobs to Redis. */
export async function enqueueOutbox(tx: Tx, jobIds: string[]): Promise<void> {
  if (!jobIds.length) return;
  await tx.outboxEvent.createMany({ data: jobIds.map((id) => ({ type: "job.enqueue", aggregateId: id, payload: {} })) });
}
