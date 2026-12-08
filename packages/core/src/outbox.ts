import pg from "pg";
import type { JobStatus, Priority, RealtimeEvent } from "@flowforge/shared";
import type { Engine } from "./engine.js";
import { transitionJobs } from "./transitions.js";

const PUSHABLE: JobStatus[] = ["CREATED", "QUEUED", "RETRYING"];

/**
 * Publishes pending outbox rows to Redis. The transaction is held open across the Redis push and
 * commits only afterwards, so a failed push rolls back (rows stay pending) and a crash after the
 * push re-delivers (ZADD NX + the claim CAS make duplicates harmless).
 */
export async function dispatchOutboxBatch(engine: Engine, limit = 500): Promise<number> {
  const events: RealtimeEvent[] = [];
  const n = await engine.prisma.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<
        { id: bigint; job_id: string; status: JobStatus | null; priority: Priority | null; available_at: Date | null; project_id: string | null; name: string | null }[]
      >`
        SELECT o.id, o.aggregate_id AS job_id, j.status, j.priority, j.available_at, j.project_id, j.name
        FROM outbox_events o LEFT JOIN jobs j ON j.id = o.aggregate_id
        WHERE o.delivered_at IS NULL
        ORDER BY o.id LIMIT ${limit}
        FOR UPDATE OF o SKIP LOCKED`;
      if (!rows.length) return 0;
      const pushable = rows.filter((r) => r.status && PUSHABLE.includes(r.status));
      const created = pushable.filter((r) => r.status === "CREATED").map((r) => r.job_id);
      const now = new Date();
      await transitionJobs(tx, { ids: created, to: "QUEUED", from: ["CREATED"], data: { queuedAt: now } });
      await engine.queue.enqueue(
        pushable.map((r) => ({ jobId: r.job_id, priority: r.priority!, availableAtMs: r.available_at!.getTime() })),
      );
      await tx.outboxEvent.updateMany({
        where: { id: { in: rows.map((r) => r.id) } },
        data: { deliveredAt: now, attempts: { increment: 1 } },
      });
      for (const r of pushable)
        if (r.status === "CREATED")
          events.push({ type: "job.updated", projectId: r.project_id!, jobId: r.job_id, status: "QUEUED", name: r.name!, ts: Date.now() });
      return rows.length;
    },
    { timeout: 30_000 },
  );
  await engine.events.publish(events);
  return n;
}

/**
 * Dispatcher loop: wakes on LISTEN ff_outbox (fired by an insert trigger) with a polling fallback
 * because NOTIFY is not durable (missed while disconnected / restarting). It also promotes delayed
 * jobs at their due time; a retry inserts an outbox row, so the NOTIFY re-arms the promotion timer.
 */
export class OutboxDispatcher {
  private client: pg.Client | null = null;
  private wake: (() => void) | null = null;
  private pending = true;
  private running = false;
  private loop: Promise<void> | null = null;

  constructor(
    private readonly engine: Engine,
    private readonly opts = { pollMs: 2_000, batch: 500 },
  ) {}

  async start(): Promise<void> {
    this.running = true;
    await this.listen();
    this.loop = this.run();
  }

  private async listen() {
    try {
      const client = new pg.Client({ connectionString: this.engine.config.DATABASE_URL });
      client.on("notification", () => this.nudge());
      client.on("error", (err) => {
        this.engine.log.warn({ err }, "outbox LISTEN connection lost; relying on polling until reconnect");
        this.client = null;
        if (this.running) setTimeout(() => void this.listen(), 1_000);
      });
      await client.connect();
      await client.query("LISTEN ff_outbox");
      this.client = client;
    } catch (err) {
      this.engine.log.warn({ err }, "outbox LISTEN failed; retrying");
      if (this.running) setTimeout(() => void this.listen(), 2_000);
    }
  }

  private nudge() {
    this.pending = true;
    this.wake?.();
  }

  private async run() {
    while (this.running) {
      if (this.pending) {
        this.pending = false;
        try {
          let n: number;
          do {
            n = await dispatchOutboxBatch(this.engine, this.opts.batch);
            if (n) this.engine.log.debug({ n }, "outbox dispatched");
          } while (n === this.opts.batch && this.running);
        } catch (err) {
          this.engine.log.error({ err }, "outbox dispatch failed; will retry");
          this.pending = true;
          await new Promise((r) => setTimeout(r, 500));
          continue;
        }
      }
      // promote due delayed/backoff jobs precisely; workers only promote as a ~1s fallback
      let waitMs = this.opts.pollMs;
      try {
        const { nextDueMs } = await this.engine.queue.promoteDue();
        if (nextDueMs !== null) waitMs = Math.min(waitMs, Math.max(5, nextDueMs - Date.now()));
      } catch (err) {
        this.engine.log.warn({ err }, "delayed-job promotion failed");
      }
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          if (waitMs === this.opts.pollMs) this.pending = true;
          resolve();
        }, waitMs);
        this.wake = () => {
          clearTimeout(t);
          resolve();
        };
      });
      this.wake = null;
    }
  }

  async stop(): Promise<void> {
    this.running = false;
    this.wake?.();
    await this.loop;
    await this.client?.end().catch(() => undefined);
  }
}
