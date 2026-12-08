import { NonRetryableError } from "@flowforge/core";
import { latency, sleep, type HandlerRegistry } from "./types.js";

export type { HandlerContext, HandlerRegistry } from "./types.js";

const hash = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);

/**
 * Demo handlers. They simulate real work (latency, CPU, transient upstream failures) and genuinely
 * run through the worker: nothing about their status is faked.
 */
export const handlers: HandlerRegistry = {
  "email.send": async (p, ctx) => {
    ctx.log("info", `Rendering template "${p.template}"`);
    await sleep(latency(120, p.simulateMs), ctx.signal);
    if (p.simulateBounce) throw new NonRetryableError(`550 5.1.1 <${p.to}>: mailbox does not exist`, "HARD_BOUNCE");
    ctx.log("info", "Accepted by SMTP relay", { to: p.to });
    return { messageId: `<${ctx.idempotencyKey}@mail.flowforge.dev>`, to: p.to, subject: p.subject };
  },

  "image.process": async (p, ctx) => {
    for (const stage of ["decode", "resize", "encode"]) {
      ctx.log("info", `${stage}…`);
      await sleep(latency(180, p.simulateMs), ctx.signal);
    }
    const bytes = Math.round((p.width * p.height * (p.format === "png" ? 1.2 : 0.35)) / 4);
    return { output: `s3://flowforge-demo/${ctx.jobId}.${p.format}`, width: p.width, height: p.height, bytes };
  },

  "image.download": async (p, ctx) => {
    ctx.log("info", `GET ${p.imageUrl}`);
    await sleep(latency(300, p.simulateMs), ctx.signal);
    return { path: `/scratch/${ctx.jobId}/original.jpg`, bytes: 2_400_000 + (hash(p.imageUrl) % 900_000) };
  },

  "image.resize": async (p, ctx) => {
    const src = Object.values(ctx.parents)[0] as { path?: string } | undefined;
    ctx.log("info", `Resizing ${src?.path ?? "input"} to ${p.width}x${p.height}`);
    await sleep(latency(450, p.simulateMs), ctx.signal);
    return { path: `/scratch/${ctx.jobId}/resized.webp`, width: p.width, height: p.height };
  },

  "image.thumbnail": async (p, ctx) => {
    ctx.log("info", `Generating ${p.size}px thumbnail`);
    await sleep(latency(250, p.simulateMs), ctx.signal);
    return { path: `/scratch/${ctx.jobId}/thumb_${p.size}.webp`, size: p.size };
  },

  "image.upload": async (p, ctx) => {
    const files = Object.values(ctx.parents).map((r) => (r as { path?: string })?.path).filter(Boolean);
    ctx.log("info", `Uploading ${files.length} renditions to ${p.bucket}`, { files });
    await sleep(latency(350, p.simulateMs), ctx.signal);
    return { bucket: p.bucket, keys: files.map((f) => `${p.bucket}/${String(f).split("/").pop()}`) };
  },

  "report.generate": async (p, ctx) => {
    // real CPU work: aggregate a deterministic synthetic dataset, yielding to the event loop
    let seed = hash(p.reportType);
    const totals: Record<string, number> = {};
    const regions = ["NA", "EU", "APAC", "LATAM"];
    for (let i = 0; i < p.rows; i++) {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      const region = regions[seed % 4]!;
      totals[region] = (totals[region] ?? 0) + (seed % 10_000) / 100;
      if (i % 5000 === 4999) {
        ctx.log("debug", `Aggregated ${i + 1}/${p.rows} rows`);
        await new Promise((r) => setImmediate(r));
        if (ctx.signal.aborted) throw ctx.signal.reason;
      }
    }
    if (p.simulateMs) await sleep(p.simulateMs, ctx.signal);
    ctx.log("info", "Report written", { rows: p.rows });
    return { reportType: p.reportType, rows: p.rows, totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, Math.round(v)])) };
  },

  "data.sync": async (p, ctx) => {
    const pages = Math.ceil(p.records / 100);
    for (let page = 1; page <= pages; page++) {
      await sleep(latency(40, p.simulateMs), ctx.signal);
      if (Math.random() < p.failureRate) throw new Error(`${p.source}: upstream returned 503 on page ${page}/${pages}`);
      if (page % 5 === 0 || page === pages) ctx.log("info", `Synced page ${page}/${pages}`);
    }
    return { source: p.source, synced: p.records, pages };
  },

  "notification.deliver": async (p, ctx) => {
    await sleep(latency(80, p.simulateMs), ctx.signal);
    ctx.log("info", `Delivered via ${p.channel}`, { userId: p.userId });
    return { delivered: true, channel: p.channel, userId: p.userId };
  },

  "demo.flaky": async (p, ctx) => {
    if (p.simulateMs) await sleep(p.simulateMs, ctx.signal);
    if (p.nonRetryable) throw new NonRetryableError(p.message, "PERMANENT_FAILURE");
    if (ctx.attempt <= p.failTimes) {
      ctx.log("warn", `Failing on purpose (attempt ${ctx.attempt} of ${p.failTimes} planned failures)`);
      throw Object.assign(new Error(p.message), { code: "UPSTREAM_UNAVAILABLE" });
    }
    if (Math.random() < p.failureRate) throw Object.assign(new Error(p.message), { code: "RANDOM_FAILURE" });
    ctx.log("info", `Succeeded on attempt ${ctx.attempt}`);
    return { succeededOnAttempt: ctx.attempt };
  },

  "demo.long-running": async (p, ctx) => {
    const step = p.durationMs / p.steps;
    for (let i = 1; i <= p.steps; i++) {
      await sleep(step, ctx.signal);
      ctx.log("info", `Progress ${Math.round((i / p.steps) * 100)}%`);
    }
    return { durationMs: p.durationMs, steps: p.steps };
  },

  "bench.noop": async (p, ctx) => {
    if (p.sleepMs) await sleep(p.sleepMs, ctx.signal);
    return null;
  },
};
