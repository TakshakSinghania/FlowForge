import { randomUUID } from "node:crypto";
import os from "node:os";
import type { Redis } from "ioredis";
import {
  claimJob,
  completeJob,
  createRedis,
  failAttempt,
  JobQueue,
  JobTimeoutError,
  NonRetryableError,
  releaseJob,
  renewLeases,
  serializeError,
  type ClaimedJob,
  type Engine,
  type LogLine,
} from "@flowforge/core";
import type { WorkerStatus } from "@flowforge/db";
import { parsePayload, type JobName } from "@flowforge/shared";
import type { HandlerContext, HandlerRegistry } from "./handlers/index.js";

type AbortReason = "timeout" | "cancelled" | "lease_lost" | "shutdown";

interface Running {
  job: ClaimedJob;
  controller: AbortController;
  startedAt: number;
  logs: LogLine[];
  done: Promise<void>;
}

export interface WorkerOptions {
  concurrency: number;
  name?: string;
  heartbeatMs: number;
  shutdownGraceMs: number;
}

const VERSION = "0.1.0";

/**
 * A worker process: one fetch loop that pops only while a slot is free, `concurrency` executor
 * slots, a heartbeat, batched lease renewal and a cancel subscription.
 */
export class Worker {
  readonly id = randomUUID();
  readonly name: string;
  private readonly running = new Map<string, Running>();
  private stopping = false;
  private blocking!: Redis;
  private sub!: Redis;
  private timers: NodeJS.Timeout[] = [];
  private slotWaiter: (() => void) | null = null;
  private loop: Promise<void> | null = null;
  private status: WorkerStatus = "ONLINE";
  readonly stats = { completed: 0, failed: 0 };

  constructor(
    private readonly engine: Engine,
    private readonly handlers: HandlerRegistry,
    private readonly opts: WorkerOptions,
  ) {
    this.name = opts.name || `${os.hostname().split(".")[0]}-${process.pid}`;
  }

  private get log() {
    return this.engine.log;
  }

  async start(): Promise<void> {
    const { config } = this.engine;
    await this.engine.prisma.worker.create({
      data: {
        id: this.id,
        name: this.name,
        hostname: os.hostname(),
        pid: process.pid,
        concurrency: this.opts.concurrency,
        handlers: Object.keys(this.handlers),
        version: VERSION,
        status: "IDLE",
      },
    });
    this.blocking = createRedis(config.REDIS_URL, `worker-${this.id}-pop`);
    this.sub = createRedis(config.REDIS_URL, `worker-${this.id}-sub`);
    for (const r of [this.blocking, this.sub]) r.on("error", (err) => this.log.warn({ err }, "redis connection error"));
    await this.sub.subscribe(this.engine.events.cancelChannel);
    this.sub.on("message", (_channel, msg) => {
      for (const id of JSON.parse(msg) as string[]) this.abort(id, "cancelled");
    });
    this.timers.push(
      setInterval(() => void this.heartbeat(), this.opts.heartbeatMs),
      setInterval(() => void this.renew(), Math.max(500, Math.floor(config.LEASE_MS / 3))),
    );
    await this.engine.events.publish([{ type: "worker.updated", workerId: this.id, status: "IDLE", ts: Date.now() }]);
    this.loop = this.fetchLoop();
    this.log.info({ workerId: this.id, name: this.name, concurrency: this.opts.concurrency }, "worker started");
  }

  get activeCount() {
    return this.running.size;
  }

  private async fetchLoop(): Promise<void> {
    const { queue } = this.engine;
    while (!this.stopping) {
      try {
        if (this.running.size >= this.opts.concurrency) {
          await new Promise<void>((r) => (this.slotWaiter = r));
          continue;
        }
        const { nextDueMs } = await queue.promoteDue();
        const timeoutSec = nextDueMs ? Math.min(1, Math.max(0.05, (nextDueMs - Date.now()) / 1000)) : 1;
        const jobId = await JobQueue.pop(this.blocking, queue.readyKey, timeoutSec);
        if (!jobId) continue;
        if (this.stopping) {
          // popped during shutdown: hand it straight back (still QUEUED in PostgreSQL)
          await this.requeueRaw(jobId, Date.now());
          break;
        }
        const claim = await claimJob(this.engine, jobId, this.id);
        if (!claim.ok) {
          if (claim.reason === "NOT_DISPATCHED") await this.requeueRaw(jobId, Date.now() + 1_000, claim.priority);
          else if (claim.reason === "NOT_DUE" || claim.reason === "CONTENDED") await this.requeueRaw(jobId, claim.availableAt!.getTime(), claim.priority);
          else this.log.debug({ jobId, reason: claim.reason, status: claim.status }, "dropped stale queue entry");
          continue;
        }
        this.execute(claim.job);
      } catch (err) {
        if (this.stopping) break;
        this.log.error({ err }, "fetch loop error; backing off");
        await new Promise((r) => setTimeout(r, 1_000));
      }
    }
  }

  private async requeueRaw(jobId: string, availableAtMs: number, priority?: ClaimedJob["priority"]) {
    const p = priority ?? (await this.engine.prisma.job.findUnique({ where: { id: jobId }, select: { priority: true } }))?.priority;
    if (p) await this.engine.queue.enqueue([{ jobId, priority: p, availableAtMs }]);
  }

  private abort(jobId: string, reason: AbortReason) {
    const r = this.running.get(jobId);
    if (r && !r.controller.signal.aborted) {
      this.log.info({ jobId, reason }, "aborting job");
      r.controller.abort(reason);
    }
  }

  private execute(job: ClaimedJob) {
    const controller = new AbortController();
    const logs: LogLine[] = [];
    const startedAt = performance.now();
    const log = this.log.child({ jobId: job.id, attempt: job.attempts, workerId: this.id, job: job.name });
    const ctx: HandlerContext = {
      jobId: job.id,
      attempt: job.attempts,
      idempotencyKey: job.id,
      signal: controller.signal,
      parents: job.parents,
      log: (level, message, data) => logs.push({ level, message: String(message), data, ts: Date.now() }),
    };
    const entry = { job, controller, startedAt, logs } as Running;
    this.running.set(job.id, entry);
    void this.engine.events.publish([{ type: "job.updated", projectId: job.projectId, jobId: job.id, status: "RUNNING", name: job.name, workflowId: job.workflowId, ts: Date.now() }]);
    log.debug("job started");

    entry.done = (async () => {
      let timer: NodeJS.Timeout | undefined;
      let outcome: { ok: true; result: unknown } | { ok: false; err: unknown };
      try {
        const handler = this.handlers[job.name as JobName] as ((p: unknown, c: HandlerContext) => Promise<unknown>) | undefined;
        if (!handler) throw new NonRetryableError(`No handler registered for "${job.name}"`, "NO_HANDLER");
        const parsed = parsePayload(job.name, job.payload);
        if (!parsed.success) throw new NonRetryableError(parsed.error, "INVALID_PAYLOAD");
        const aborted = new Promise<never>((_, reject) => {
          timer = setTimeout(() => controller.abort("timeout"), job.timeoutMs);
          controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
        });
        // the race frees the slot even if a handler ignores its signal
        outcome = { ok: true, result: await Promise.race([handler(parsed.data, ctx), aborted]) };
      } catch (err) {
        outcome = { ok: false, err };
      } finally {
        clearTimeout(timer);
      }
      // recording errors (DB unavailable) are not handler failures: if recording throws, the lease
      // expires and the reaper retries the job
      const durationMs = Math.round(performance.now() - startedAt);
      try {
        if (outcome.ok) {
          const out = await completeJob(this.engine, job, outcome.result, durationMs, logs);
          if (out.recorded) this.stats.completed++;
          log.info({ durationMs, recorded: out.recorded }, "job completed");
          return;
        }
        const reason = controller.signal.aborted ? (controller.signal.reason as AbortReason) : null;
        if (reason === "shutdown") {
          await releaseJob(this.engine, job, durationMs, logs);
          log.info("job released for another worker (shutdown)");
        } else {
          const isTimeout = reason === "timeout";
          const error = isTimeout
            ? serializeError(new JobTimeoutError(job.timeoutMs))
            : reason
              ? { code: reason === "cancelled" ? "CANCELLED" : "LEASE_LOST", message: `Attempt aborted: ${reason}`, retryable: true }
              : serializeError(outcome.err);
          // cancelled/lease-lost attempts are fenced out inside failAttempt; nothing is recorded twice
          const out = await failAttempt(this.engine, job, error, {
            executionStatus: isTimeout ? "TIMED_OUT" : "FAILED",
            durationMs,
            logs,
          });
          if (out.recorded) this.stats.failed++;
          log.warn({ durationMs, code: error.code, recorded: out.recorded }, "job attempt failed");
        }
      } finally {
        this.running.delete(job.id);
        this.slotWaiter?.();
        this.slotWaiter = null;
      }
    })().catch((err) => this.log.error({ err, jobId: job.id }, "failed to record job outcome; the lease reaper will recover it"));
  }

  private async renew() {
    if (!this.running.size) return;
    try {
      const leases = [...this.running.values()].map((r) => ({ jobId: r.job.id, leaseVersion: r.job.leaseVersion }));
      const renewed = await renewLeases(this.engine, this.id, leases);
      for (const l of leases) if (!renewed.has(l.jobId)) this.abort(l.jobId, "lease_lost");
    } catch (err) {
      this.log.warn({ err }, "lease renewal failed");
    }
  }

  private computeStatus(): WorkerStatus {
    if (this.running.size === 0) return "IDLE";
    return this.running.size >= this.opts.concurrency ? "BUSY" : "ONLINE";
  }

  private async heartbeat() {
    try {
      const status = this.computeStatus();
      const rss = process.memoryUsage().rss;
      await this.engine.prisma.$transaction([
        this.engine.prisma.worker.update({
          where: { id: this.id },
          data: { lastHeartbeatAt: new Date(), activeJobs: this.running.size, status, stoppedAt: null },
        }),
        this.engine.prisma.workerHeartbeat.create({
          data: { workerId: this.id, activeJobs: this.running.size, concurrency: this.opts.concurrency, rssBytes: BigInt(rss) },
        }),
      ]);
      if (status !== this.status) {
        this.status = status;
        await this.engine.events.publish([{ type: "worker.updated", workerId: this.id, status, ts: Date.now() }]);
      }
    } catch (err) {
      this.log.warn({ err }, "heartbeat failed");
    }
  }

  /** Stop fetching, let running jobs finish for up to the grace period, release the rest, go OFFLINE. */
  async stop(): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    this.slotWaiter?.();
    this.log.info({ active: this.running.size }, "worker stopping");
    await this.loop;
    const deadline = Date.now() + this.opts.shutdownGraceMs;
    while (this.running.size && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    for (const id of this.running.keys()) this.abort(id, "shutdown");
    await Promise.allSettled([...this.running.values()].map((r) => r.done));
    for (const t of this.timers) clearInterval(t);
    await this.engine.prisma.worker
      .update({ where: { id: this.id }, data: { status: "OFFLINE", stoppedAt: new Date(), activeJobs: 0 } })
      .catch(() => undefined);
    await this.engine.events.publish([{ type: "worker.updated", workerId: this.id, status: "OFFLINE", ts: Date.now() }]).catch(() => undefined);
    this.blocking.disconnect();
    await this.sub.quit().catch(() => undefined);
    this.log.info(this.stats, "worker stopped");
  }
}
