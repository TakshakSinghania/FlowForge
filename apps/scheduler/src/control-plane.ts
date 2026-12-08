import pg from "pg";
import {
  monitorWorkers,
  nextScheduleDue,
  OutboxDispatcher,
  QueueReconciler,
  reapExpiredLeases,
  sweepRetention,
  tickSchedules,
  type Engine,
} from "@flowforge/core";

export const INTERVALS = { reaperMs: 5_000, reconcilerMs: 15_000, healthMs: 5_000, retentionMs: 600_000, cronMaxSleepMs: 5_000 };

/** Runs `fn` every `ms`, never overlapping itself, logging (not crashing on) errors. */
function every(engine: Engine, name: string, ms: number, fn: () => Promise<unknown>) {
  let busy = false;
  const t = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await fn();
    } catch (err) {
      engine.log.error({ err, loop: name }, "control-plane loop failed");
    } finally {
      busy = false;
    }
  }, ms);
  return () => clearInterval(t);
}

/**
 * The control plane: outbox dispatch, cron, lease reaping, Redis reconciliation, worker health and
 * retention. Every loop is safe to run in several replicas at once (SKIP LOCKED / fenced CAS /
 * unique idempotency keys).
 */
export class ControlPlane {
  private stops: (() => void)[] = [];
  private dispatcher: OutboxDispatcher;
  private cronClient: pg.Client | null = null;
  private cronWake: (() => void) | null = null;
  private running = false;
  private cronLoop: Promise<void> | null = null;
  readonly reconciler: QueueReconciler;

  constructor(private readonly engine: Engine) {
    this.dispatcher = new OutboxDispatcher(engine);
    this.reconciler = new QueueReconciler(engine);
  }

  async start() {
    this.running = true;
    await this.dispatcher.start();
    this.stops.push(
      every(this.engine, "reaper", INTERVALS.reaperMs, () => reapExpiredLeases(this.engine)),
      every(this.engine, "reconciler", INTERVALS.reconcilerMs, () => this.reconciler.run()),
      every(this.engine, "worker-health", INTERVALS.healthMs, () => monitorWorkers(this.engine)),
      every(this.engine, "retention", INTERVALS.retentionMs, async () => {
        const r = await sweepRetention(this.engine);
        if (Object.values(r).some(Boolean)) this.engine.log.info(r, "retention sweep");
      }),
    );
    await this.listenSchedules();
    this.cronLoop = this.runCron();
    this.engine.log.info("control plane started");
  }

  private async listenSchedules() {
    try {
      const c = new pg.Client({ connectionString: this.engine.config.DATABASE_URL });
      c.on("notification", () => this.cronWake?.());
      c.on("error", () => {
        this.cronClient = null;
        if (this.running) setTimeout(() => void this.listenSchedules(), 1_000);
      });
      await c.connect();
      await c.query("LISTEN ff_schedules");
      this.cronClient = c;
    } catch (err) {
      this.engine.log.warn({ err }, "LISTEN ff_schedules failed; retrying");
      if (this.running) setTimeout(() => void this.listenSchedules(), 2_000);
    }
  }

  /** Sleeps until the next schedule is due (max 5s), or until a schedule changes. */
  private async runCron() {
    while (this.running) {
      try {
        const fired = await tickSchedules(this.engine);
        if (fired) this.engine.log.info({ fired }, "schedules fired");
        const next = await nextScheduleDue(this.engine);
        const sleep = next ? Math.min(INTERVALS.cronMaxSleepMs, Math.max(50, next.getTime() - Date.now())) : INTERVALS.cronMaxSleepMs;
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, sleep);
          this.cronWake = () => {
            clearTimeout(t);
            resolve();
          };
        });
      } catch (err) {
        this.engine.log.error({ err }, "cron tick failed");
        await new Promise((r) => setTimeout(r, 1_000));
      }
    }
  }

  async stop() {
    this.running = false;
    this.cronWake?.();
    for (const s of this.stops) s();
    await Promise.allSettled([this.dispatcher.stop(), this.cronLoop]);
    await this.cronClient?.end().catch(() => undefined);
  }
}
