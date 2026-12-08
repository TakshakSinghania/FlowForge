import { Redis } from "ioredis";
import { createPrisma, type PrismaClient } from "@flowforge/db";
import type { Config } from "./config.js";
import { EventBus } from "./events.js";
import type { Logger } from "./logger.js";
import { JobQueue } from "./queue.js";

/** Shared handles every backend process needs. Built once per process and passed explicitly. */
export interface Engine {
  prisma: PrismaClient;
  redis: Redis;
  queue: JobQueue;
  events: EventBus;
  log: Logger;
  config: Config;
}

export function createRedis(url: string, name: string): Redis {
  return new Redis(url, { connectionName: name, maxRetriesPerRequest: null, enableReadyCheck: true, lazyConnect: false });
}

export function createEngine(config: Config, log: Logger, name: string): Engine {
  const prisma = createPrisma(config.DATABASE_URL, config.DATABASE_POOL_MAX);
  const redis = createRedis(config.REDIS_URL, `${name}-cmd`);
  redis.on("error", (err) => log.error({ err }, "redis error"));
  return {
    prisma,
    redis,
    queue: new JobQueue(redis, config.REDIS_PREFIX),
    events: new EventBus(redis, config.REDIS_PREFIX),
    log,
    config,
  };
}

export async function closeEngine(engine: Engine): Promise<void> {
  await Promise.allSettled([engine.prisma.$disconnect(), engine.redis.quit()]);
}
