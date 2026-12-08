import { z } from "zod";
import { PRIORITIES } from "./priority.js";
import { JOB_STATUSES } from "./state-machine.js";
import { backoffSchema } from "./retry.js";

const priority = z
  .string()
  .transform((s) => s.toUpperCase())
  .pipe(z.enum(PRIORITIES));

export const MAX_PAYLOAD_BYTES = 64 * 1024;

const payloadSchema = z
  .record(z.string(), z.unknown())
  .default({})
  .refine((p) => new TextEncoder().encode(JSON.stringify(p)).length <= MAX_PAYLOAD_BYTES, `payload must be <= ${MAX_PAYLOAD_BYTES} bytes`);

export const createJobSchema = z.object({
  name: z.string().min(1).max(128),
  payload: payloadSchema,
  priority: priority.default("NORMAL"),
  maxAttempts: z.number().int().min(1).max(25).default(3),
  backoff: backoffSchema.prefault({}),
  timeoutMs: z.number().int().min(100).max(3_600_000).default(30_000),
  idempotencyKey: z.string().min(1).max(200).optional(),
  /** ISO timestamp for one-time scheduled execution */
  runAt: z.iso.datetime({ offset: true }).optional(),
  /** convenience alternative to runAt */
  delayMs: z.number().int().min(0).max(30 * 86_400_000).optional(),
});
export type CreateJobInput = z.input<typeof createJobSchema>;
export type CreateJob = z.output<typeof createJobSchema>;

export const bulkCreateJobsSchema = z.object({ jobs: z.array(createJobSchema).min(1).max(1000) });

const csv = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .union([z.string(), z.array(z.string())])
    .transform((v) => (Array.isArray(v) ? v : v.split(",")).map((s) => s.trim().toUpperCase()).filter(Boolean))
    .pipe(z.array(z.enum(values)));

export const listJobsQuery = z.object({
  status: csv(JOB_STATUSES).optional(),
  priority: csv(PRIORITIES).optional(),
  name: z.string().max(128).optional(),
  q: z.string().max(128).optional(),
  workflowId: z.uuid().optional(),
  scheduleId: z.uuid().optional(),
  archived: z.enum(["true", "false"]).optional(),
  sort: z.enum(["createdAt", "-createdAt"]).default("-createdAt"),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const workflowStepSchema = z.object({
  key: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9_-]+$/, "use letters, digits, - or _"),
  name: z.string().min(1).max(128),
  payload: payloadSchema,
  dependsOn: z.array(z.string()).max(50).default([]),
  priority: priority.default("NORMAL"),
  maxAttempts: z.number().int().min(1).max(25).default(3),
  timeoutMs: z.number().int().min(100).max(3_600_000).default(30_000),
  backoff: backoffSchema.prefault({}),
});
export const createWorkflowSchema = z.object({
  name: z.string().min(1).max(128),
  steps: z.array(workflowStepSchema).min(1).max(100),
});
export type CreateWorkflowInput = z.input<typeof createWorkflowSchema>;

const payloadRecord = z
  .record(z.string(), z.unknown())
  .refine((p) => new TextEncoder().encode(JSON.stringify(p)).length <= MAX_PAYLOAD_BYTES, `payload must be <= ${MAX_PAYLOAD_BYTES} bytes`);

/** Schedule fields without defaults: PATCH must not reset omitted fields (zod's partial() keeps defaults). */
const scheduleFields = z.object({
  name: z.string().min(1).max(128),
  cronExpression: z.string().min(1).max(120),
  timezone: z.string().min(1).max(64),
  jobName: z.string().min(1).max(128),
  payload: payloadRecord,
  priority,
  maxAttempts: z.number().int().min(1).max(25),
  timeoutMs: z.number().int().min(100).max(3_600_000),
  missedPolicy: z.enum(["SKIP", "RUN_ONCE"]),
  paused: z.boolean(),
});
export const createScheduleSchema = scheduleFields.extend({
  timezone: scheduleFields.shape.timezone.default("UTC"),
  payload: payloadRecord.default({}),
  priority: priority.default("NORMAL"),
  maxAttempts: scheduleFields.shape.maxAttempts.default(3),
  timeoutMs: scheduleFields.shape.timeoutMs.default(30_000),
  missedPolicy: scheduleFields.shape.missedPolicy.default("RUN_ONCE"),
  paused: z.boolean().default(false),
});
export const updateScheduleSchema = scheduleFields.partial();
export type CreateScheduleInput = z.input<typeof createScheduleSchema>;

export const registerSchema = z.object({
  email: z.email().max(254).transform((e) => e.toLowerCase()),
  name: z.string().trim().min(1).max(100),
  password: z.string().min(10, "password must be at least 10 characters").max(200),
});
export const loginSchema = z.object({
  email: z.email().transform((e) => e.toLowerCase()),
  password: z.string().min(1).max(200),
});
export const projectNameSchema = z.object({ name: z.string().trim().min(1).max(80) });
export const createApiKeySchema = z.object({ name: z.string().trim().min(1).max(80) });

export const analyticsRangeQuery = z.object({ range: z.enum(["1h", "24h", "7d", "30d"]).default("24h") });
