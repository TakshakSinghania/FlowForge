import { z } from "zod";

/**
 * Registered job types. Workers only run handlers listed here, and the API rejects any other job
 * name, so no user-supplied code ever runs (see docs/SECURITY.md).
 */
const sleepish = { simulateMs: z.number().int().min(0).max(60_000).optional() };

export const JOB_CATALOG = {
  "email.send": {
    description: "Render a template and deliver an email (simulated SMTP).",
    schema: z.object({
      to: z.email(),
      subject: z.string().min(1).max(200),
      template: z.string().max(64).default("default"),
      simulateBounce: z.boolean().default(false),
      ...sleepish,
    }),
    example: { to: "ada@example.com", subject: "Welcome to Acme", template: "welcome" },
  },
  "image.process": {
    description: "Resize and re-encode an image (simulated).",
    schema: z.object({
      imageUrl: z.url(),
      width: z.number().int().min(1).max(8192),
      height: z.number().int().min(1).max(8192),
      format: z.enum(["jpeg", "png", "webp"]).default("webp"),
      ...sleepish,
    }),
    example: { imageUrl: "https://cdn.example.com/u/42/avatar.png", width: 512, height: 512, format: "webp" },
  },
  "image.download": {
    description: "Workflow step: fetch an image into scratch storage.",
    schema: z.object({ imageUrl: z.url(), ...sleepish }),
    example: { imageUrl: "https://cdn.example.com/raw/beach.jpg" },
  },
  "image.resize": {
    description: "Workflow step: resize the downloaded image.",
    schema: z.object({ width: z.number().int().min(1).max(8192), height: z.number().int().min(1).max(8192), ...sleepish }),
    example: { width: 1600, height: 900 },
  },
  "image.thumbnail": {
    description: "Workflow step: produce a square thumbnail.",
    schema: z.object({ size: z.number().int().min(16).max(1024).default(256), ...sleepish }),
    example: { size: 256 },
  },
  "image.upload": {
    description: "Workflow step: upload processed renditions to object storage.",
    schema: z.object({ bucket: z.string().min(1).max(63), ...sleepish }),
    example: { bucket: "processed-media" },
  },
  "report.generate": {
    description: "Aggregate rows into a CSV report (CPU-bound simulation).",
    schema: z.object({
      reportType: z.enum(["revenue", "usage", "churn", "audit"]),
      rows: z.number().int().min(1).max(200_000).default(10_000),
      ...sleepish,
    }),
    example: { reportType: "revenue", rows: 25_000 },
  },
  "data.sync": {
    description: "Page through an external API and upsert records; transient errors are retryable.",
    schema: z.object({
      source: z.string().min(1).max(64),
      records: z.number().int().min(1).max(100_000).default(500),
      failureRate: z.number().min(0).max(1).default(0),
      ...sleepish,
    }),
    example: { source: "stripe.invoices", records: 1200, failureRate: 0.2 },
  },
  "notification.deliver": {
    description: "Fan out a notification to a channel.",
    schema: z.object({
      userId: z.string().min(1).max(64),
      channel: z.enum(["push", "sms", "slack", "email"]),
      message: z.string().min(1).max(1000),
      ...sleepish,
    }),
    example: { userId: "usr_123", channel: "slack", message: "Your export is ready" },
  },
  "demo.flaky": {
    description: "Intentionally failing job: fails the first N attempts, randomly, or permanently.",
    schema: z.object({
      failTimes: z.number().int().min(0).max(100).default(2),
      failureRate: z.number().min(0).max(1).default(0),
      nonRetryable: z.boolean().default(false),
      message: z.string().max(200).default("Upstream returned 503"),
      ...sleepish,
    }),
    example: { failTimes: 2 },
  },
  "demo.long-running": {
    description: "Long job that reports progress, honours cancellation and can exceed its timeout.",
    schema: z.object({
      durationMs: z.number().int().min(100).max(3_600_000).default(20_000),
      steps: z.number().int().min(1).max(100).default(10),
    }),
    example: { durationMs: 20_000, steps: 10 },
  },
  "bench.noop": {
    description: "Benchmark job: optional fixed sleep, no side effects.",
    schema: z.object({ sleepMs: z.number().int().min(0).max(60_000).default(0) }),
    example: { sleepMs: 0 },
  },
} as const satisfies Record<string, { description: string; schema: z.ZodType; example: unknown }>;

export type JobName = keyof typeof JOB_CATALOG;
export const JOB_NAMES = Object.keys(JOB_CATALOG) as JobName[];
export type JobPayload<N extends JobName> = z.infer<(typeof JOB_CATALOG)[N]["schema"]>;

export function isJobName(name: string): name is JobName {
  return Object.hasOwn(JOB_CATALOG, name);
}

/** Validates (and applies defaults to) a payload for a registered job. */
export function parsePayload(name: string, payload: unknown) {
  if (!isJobName(name)) return { success: false as const, error: `Unknown job "${name}". Registered: ${JOB_NAMES.join(", ")}` };
  const r = JOB_CATALOG[name].schema.safeParse(payload ?? {});
  return r.success
    ? { success: true as const, data: r.data as Record<string, unknown> }
    : { success: false as const, error: z.prettifyError(r.error) };
}
