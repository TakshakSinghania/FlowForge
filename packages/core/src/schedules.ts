import { randomUUID } from "node:crypto";
import { CronExpressionParser } from "cron-parser";
import type { Prisma, Schedule } from "@flowforge/db";
import { DEFAULT_BACKOFF, parsePayload, type RealtimeEvent, type createScheduleSchema, type updateScheduleSchema } from "@flowforge/shared";
import type { z } from "zod";
import type { Engine } from "./engine.js";
import { AppError, notFound } from "./errors.js";
import { insertJobs, jobEvent } from "./jobs.js";

/** Grace window for SKIP schedules: a slot later than this is considered missed and skipped. */
export const SKIP_GRACE_MS = 60_000;

export function validateTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Next `count` fire times strictly after `after`, evaluated in the schedule's timezone. */
export function cronNext(expr: string, tz: string, after: Date, count = 1): Date[] {
  const it = CronExpressionParser.parse(expr, { currentDate: after, tz });
  return Array.from({ length: count }, () => it.next().toDate());
}

/** Latest fire time at or before `at`. */
export function cronLatest(expr: string, tz: string, at: Date): Date {
  return CronExpressionParser.parse(expr, { currentDate: new Date(at.getTime() + 1), tz }).prev().toDate();
}

export function assertValidCron(expr: string, tz: string) {
  if (!validateTimezone(tz)) throw new AppError(422, "INVALID_TIMEZONE", `Unknown IANA timezone "${tz}"`);
  try {
    cronNext(expr, tz, new Date());
  } catch (e) {
    throw new AppError(422, "INVALID_CRON", `Invalid cron expression: ${(e as Error).message}`);
  }
  if (expr.trim().split(/\s+/).length === 6) throw new AppError(422, "INVALID_CRON", "Second-level cron fields are not supported; use 5 fields");
}

function assertPayload(name: string, payload: unknown) {
  const p = parsePayload(name, payload);
  if (!p.success) throw new AppError(422, "INVALID_PAYLOAD", p.error);
  return p.data as Prisma.InputJsonObject;
}

export async function createSchedule(engine: Engine, projectId: string, input: z.output<typeof createScheduleSchema>): Promise<Schedule> {
  assertValidCron(input.cronExpression, input.timezone);
  const payload = assertPayload(input.jobName, input.payload);
  return engine.prisma.schedule.create({
    data: { ...input, payload, id: randomUUID(), projectId, nextRunAt: cronNext(input.cronExpression, input.timezone, new Date())[0]! },
  });
}

export async function updateSchedule(
  engine: Engine,
  projectId: string,
  id: string,
  patch: z.output<typeof updateScheduleSchema>,
): Promise<Schedule> {
  const current = await engine.prisma.schedule.findFirst({ where: { id, projectId } });
  if (!current) throw notFound("Schedule");
  const next = { ...current, ...patch };
  assertValidCron(next.cronExpression, next.timezone);
  const payload = assertPayload(next.jobName, next.payload);
  const timingChanged =
    patch.cronExpression !== undefined || patch.timezone !== undefined || (patch.paused === false && current.paused);
  return engine.prisma.schedule.update({
    where: { id },
    data: {
      ...patch,
      payload,
      // resuming or re-timing starts from now: missed slots while paused are never replayed
      ...(timingChanged ? { nextRunAt: cronNext(next.cronExpression, next.timezone, new Date())[0]! } : {}),
    },
  });
}

/**
 * Fires due schedules. `FOR UPDATE SKIP LOCKED` keeps concurrent schedulers off the same rows and
 * the idempotency key `sched:<id>:<slot>` (unique per project) makes duplicate jobs impossible.
 * Missed slots (downtime) are never replayed one by one: RUN_ONCE fires the latest missed slot,
 * SKIP drops slots older than SKIP_GRACE_MS.
 */
export async function tickSchedules(engine: Engine, now = new Date()): Promise<number> {
  const events: RealtimeEvent[] = [];
  const fired = await engine.prisma.$transaction(async (tx) => {
    const due = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM schedules WHERE paused = false AND next_run_at <= ${now}
      ORDER BY next_run_at LIMIT 100 FOR UPDATE SKIP LOCKED`;
    if (!due.length) return 0;
    const schedules = await tx.schedule.findMany({ where: { id: { in: due.map((d) => d.id) } } });
    let count = 0;
    for (const s of schedules) {
      const slot = cronLatest(s.cronExpression, s.timezone, now);
      const fire = s.missedPolicy === "RUN_ONCE" || now.getTime() - slot.getTime() <= SKIP_GRACE_MS;
      if (fire) {
        const [res] = await insertJobs(
          tx,
          s.projectId,
          [
            {
              name: s.jobName,
              payload: s.payload as Record<string, unknown>,
              priority: s.priority,
              maxAttempts: s.maxAttempts,
              timeoutMs: s.timeoutMs,
              backoff: DEFAULT_BACKOFF,
              idempotencyKey: `sched:${s.id}:${slot.toISOString()}`,
            },
          ],
          { scheduleId: s.id },
        );
        if (res?.created) {
          count++;
          events.push(jobEvent(res.job), { type: "schedule.fired", projectId: s.projectId, scheduleId: s.id, jobId: res.job.id, ts: Date.now() });
        }
      }
      await tx.schedule.update({
        where: { id: s.id },
        data: { nextRunAt: cronNext(s.cronExpression, s.timezone, now)[0]!, ...(fire ? { lastRunAt: slot } : {}) },
      });
    }
    return count;
  });
  await engine.events.publish(events);
  return fired;
}

/** Earliest next_run_at among active schedules (for the scheduler's sleep). */
export async function nextScheduleDue(engine: Engine): Promise<Date | null> {
  const s = await engine.prisma.schedule.findFirst({ where: { paused: false }, orderBy: { nextRunAt: "asc" }, select: { nextRunAt: true } });
  return s?.nextRunAt ?? null;
}
