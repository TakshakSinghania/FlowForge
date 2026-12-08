import type { Redis } from "ioredis";
import { PRIORITY_SLACK_MS, queueScore, type Priority } from "@flowforge/shared";

export interface QueueItem {
  jobId: string;
  priority: Priority;
  availableAtMs: number;
}

/**
 * Moves due members of the delayed ZSET into the ready ZSET, atomically.
 * Delayed members are "<slackMs>|<jobId>" scored by runAt; ready score = runAt + slack (EDF).
 * Returns { promotedCount, nextDueScore or -1 }.
 */
const PROMOTE_LUA = `
local items = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'WITHSCORES', 'LIMIT', 0, tonumber(ARGV[2]))
for i = 1, #items, 2 do
  local member = items[i]
  local sep = string.find(member, '|', 1, true)
  local slack = tonumber(string.sub(member, 1, sep - 1))
  redis.call('ZADD', KEYS[2], 'NX', tonumber(items[i + 1]) + slack, string.sub(member, sep + 1))
  redis.call('ZREM', KEYS[1], member)
end
local nxt = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
if #nxt == 0 then return {#items / 2, -1} end
return {#items / 2, nxt[2]}
`;

/**
 * Redis queue: a ready ZSET (earliest virtual deadline first) and a delayed ZSET.
 * Redis only orders job ids; PostgreSQL decides whether a popped id may run (see claimJob).
 */
export class JobQueue {
  readonly readyKey: string;
  readonly delayedKey: string;

  constructor(
    private readonly redis: Redis,
    prefix: string,
  ) {
    // hash tag keeps both keys in one cluster slot so the Lua script is cluster-safe
    this.readyKey = `${prefix}{q}:ready`;
    this.delayedKey = `${prefix}{q}:delayed`;
  }

  private static delayedMember(item: Pick<QueueItem, "jobId" | "priority">) {
    return `${PRIORITY_SLACK_MS[item.priority]}|${item.jobId}`;
  }

  async enqueue(items: QueueItem[], nowMs = Date.now()): Promise<void> {
    if (!items.length) return;
    const p = this.redis.pipeline();
    for (const it of items) {
      if (it.availableAtMs <= nowMs) p.zadd(this.readyKey, "NX", queueScore(it.priority, it.availableAtMs), it.jobId);
      else p.zadd(this.delayedKey, "NX", it.availableAtMs, JobQueue.delayedMember(it));
    }
    const res = await p.exec();
    const err = res?.find(([e]) => e)?.[0];
    if (err) throw err;
  }

  async promoteDue(nowMs = Date.now(), limit = 500): Promise<{ promoted: number; nextDueMs: number | null }> {
    const [promoted, next] = (await this.redis.eval(PROMOTE_LUA, 2, this.delayedKey, this.readyKey, nowMs, limit)) as [
      number,
      string | number,
    ];
    const n = Number(next);
    return { promoted, nextDueMs: n < 0 ? null : n };
  }

  /** Blocking pop of the earliest-deadline job. Needs a dedicated connection (it blocks it). */
  static async pop(blocking: Redis, readyKey: string, timeoutSec: number): Promise<string | null> {
    const r = await blocking.bzpopmin(readyKey, timeoutSec);
    return r ? r[1] : null;
  }

  async remove(item: Pick<QueueItem, "jobId" | "priority">): Promise<void> {
    await this.redis.pipeline().zrem(this.readyKey, item.jobId).zrem(this.delayedKey, JobQueue.delayedMember(item)).exec();
  }

  /** Which of these jobs are present in either ZSET (used by the reconciler). */
  async present(items: Pick<QueueItem, "jobId" | "priority">[]): Promise<boolean[]> {
    if (!items.length) return [];
    const p = this.redis.pipeline();
    for (const it of items) p.zscore(this.readyKey, it.jobId).zscore(this.delayedKey, JobQueue.delayedMember(it));
    const res = (await p.exec()) ?? [];
    return items.map((_, i) => res[2 * i]?.[1] != null || res[2 * i + 1]?.[1] != null);
  }

  async depth(): Promise<{ ready: number; delayed: number }> {
    const [[, ready], [, delayed]] = (await this.redis.pipeline().zcard(this.readyKey).zcard(this.delayedKey).exec()) as [
      [unknown, number],
      [unknown, number],
    ];
    return { ready, delayed };
  }
}
