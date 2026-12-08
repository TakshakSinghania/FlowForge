import type { RequestHandler } from "express";
import { AppError, type Engine } from "@flowforge/core";

/**
 * Fixed-window limiter in Redis (shared by all API replicas), keyed by client IP.
 * It runs before authentication, so it must not trust the Authorization header: keying on it would let
 * anyone mint fresh buckets with made-up tokens. (Set TRUST_PROXY behind a load balancer so req.ip is real.)
 * shortcut: fixed windows allow up to 2x bursts at window edges; switch to a sliding window if that matters.
 */
export function rateLimit(engine: Engine, opts: { name: string; perMinute: number }): RequestHandler {
  return async (req, res, next) => {
    const who = `ip:${req.ip}`;
    const window = Math.floor(Date.now() / 60_000);
    const key = `${engine.config.REDIS_PREFIX}rl:${opts.name}:${who}:${window}`;
    const [[, count]] = (await engine.redis.multi().incr(key).expire(key, 61).exec()) as [[unknown, number]];
    res.setHeader("RateLimit-Limit", opts.perMinute);
    res.setHeader("RateLimit-Remaining", Math.max(0, opts.perMinute - count));
    if (count > opts.perMinute) {
      res.setHeader("Retry-After", 60 - Math.floor((Date.now() / 1000) % 60));
      throw new AppError(429, "RATE_LIMITED", "Too many requests; slow down");
    }
    next();
  };
}
