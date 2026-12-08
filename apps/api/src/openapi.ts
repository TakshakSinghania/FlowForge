import { z } from "zod";
import {
  bulkCreateJobsSchema,
  createApiKeySchema,
  createJobSchema,
  createScheduleSchema,
  createWorkflowSchema,
  loginSchema,
  projectNameSchema,
  registerSchema,
  updateScheduleSchema,
} from "@flowforge/shared";

const json = (schema: z.ZodType) => ({ content: { "application/json": { schema: z.toJSONSchema(schema, { io: "input" }) } } });
const ok = (description: string) => ({ description, content: { "application/json": { schema: { type: "object", properties: { data: {} } } } } });
const errors = {
  "400": { $ref: "#/components/responses/Error" },
  "401": { $ref: "#/components/responses/Error" },
  "404": { $ref: "#/components/responses/Error" },
  "409": { $ref: "#/components/responses/Error" },
  "422": { $ref: "#/components/responses/Error" },
  "429": { $ref: "#/components/responses/Error" },
};
const idParam = (name = "id") => ({ name, in: "path", required: true, schema: { type: "string", format: "uuid" } });

type Op = { summary: string; tags: string[]; body?: z.ZodType; params?: object[]; query?: object[]; auth?: "none" | "session" | "project"; status?: string };
function op(o: Op) {
  return {
    summary: o.summary,
    tags: o.tags,
    ...(o.body ? { requestBody: { required: true, ...json(o.body) } } : {}),
    parameters: [...(o.params ?? []), ...(o.query ?? [])],
    security: o.auth === "none" ? [] : o.auth === "session" ? [{ session: [] }] : [{ apiKey: [] }, { session: [], projectHeader: [] }],
    responses: { [o.status ?? "200"]: ok(o.summary), ...errors },
  };
}
const q = (name: string, description: string, schema: object = { type: "string" }) => ({ name, in: "query", required: false, description, schema });

/** OpenAPI 3.1 description of the public REST API. Request schemas are generated from the same Zod schemas the server validates with. */
export function openApiSpec() {
  return {
    openapi: "3.1.0",
    info: {
      title: "FlowForge API",
      version: "1.0.0",
      description:
        "Distributed job processing and workflow orchestration. Authenticate machine clients with `Authorization: Bearer ff_live_...` " +
        "(an API key implies its project). Dashboard sessions use the `ff_session` cookie plus an `X-Project-Id` header. " +
        "Success responses are `{ data, meta? }`; errors are `{ error: { code, message, details?, requestId } }`.",
    },
    servers: [{ url: "/api/v1" }],
    components: {
      securitySchemes: {
        apiKey: { type: "http", scheme: "bearer", description: "Project API key (ff_live_...)" },
        session: { type: "apiKey", in: "cookie", name: "ff_session" },
        projectHeader: { type: "apiKey", in: "header", name: "X-Project-Id" },
      },
      responses: {
        Error: {
          description: "Error",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  error: {
                    type: "object",
                    properties: { code: { type: "string" }, message: { type: "string" }, details: {}, requestId: { type: "string" } },
                    required: ["code", "message"],
                  },
                },
              },
            },
          },
        },
      },
    },
    paths: {
      "/auth/register": { post: op({ summary: "Create an account (starts a session)", tags: ["Auth"], body: registerSchema, auth: "none", status: "201" }) },
      "/auth/login": { post: op({ summary: "Log in (sets the ff_session cookie)", tags: ["Auth"], body: loginSchema, auth: "none" }) },
      "/auth/logout": { post: op({ summary: "Log out and revoke the session", tags: ["Auth"], auth: "session", status: "204" }) },
      "/auth/me": { get: op({ summary: "Current user and organizations", tags: ["Auth"], auth: "session" }) },
      "/projects": {
        get: op({ summary: "List projects you belong to", tags: ["Projects"], auth: "session" }),
        post: op({ summary: "Create a project", tags: ["Projects"], body: projectNameSchema, auth: "session", status: "201" }),
      },
      "/projects/{id}": {
        get: op({ summary: "Project with statistics", tags: ["Projects"], params: [idParam()], auth: "session" }),
        patch: op({ summary: "Rename a project", tags: ["Projects"], params: [idParam()], body: projectNameSchema, auth: "session" }),
        delete: op({ summary: "Delete a project and all its data", tags: ["Projects"], params: [idParam()], auth: "session", status: "204" }),
      },
      "/projects/{id}/keys": {
        get: op({ summary: "List API keys (secrets are never returned)", tags: ["API keys"], params: [idParam()], auth: "session" }),
        post: op({ summary: "Create an API key. The secret is returned once.", tags: ["API keys"], params: [idParam()], body: createApiKeySchema, auth: "session", status: "201" }),
      },
      "/projects/{id}/keys/{keyId}": { delete: op({ summary: "Revoke an API key", tags: ["API keys"], params: [idParam(), idParam("keyId")], auth: "session", status: "204" }) },
      "/catalog": { get: op({ summary: "Registered job types and their payload schemas", tags: ["Jobs"], auth: "none" }) },
      "/jobs": {
        post: op({ summary: "Submit a job. Returns 200 with the existing job when idempotencyKey was seen before.", tags: ["Jobs"], body: createJobSchema, status: "201" }),
        get: op({
          summary: "List jobs (cursor pagination, newest first)",
          tags: ["Jobs"],
          query: [
            q("status", "Comma separated statuses"),
            q("priority", "Comma separated priorities"),
            q("name", "Exact job name"),
            q("q", "Job id, idempotency key or name prefix"),
            q("workflowId", "Only steps of this workflow"),
            q("archived", "true to list archived jobs"),
            q("cursor", "meta.nextCursor of the previous page"),
            q("limit", "1-200 (default 50)", { type: "integer" }),
          ],
        }),
      },
      "/jobs/bulk": { post: op({ summary: "Submit up to 1000 jobs atomically", tags: ["Jobs"], body: bulkCreateJobsSchema, status: "201" }) },
      "/jobs/counts": { get: op({ summary: "Job counts by status", tags: ["Jobs"] }) },
      "/jobs/{id}": {
        get: op({ summary: "Job with its execution history", tags: ["Jobs"], params: [idParam()] }),
        delete: op({ summary: "Delete a finished job", tags: ["Jobs"], params: [idParam()], status: "204" }),
      },
      "/jobs/{id}/logs": { get: op({ summary: "Execution logs", tags: ["Jobs"], params: [idParam()], query: [q("executionId", "Filter by attempt"), q("level", "debug|info|warn|error")] }) },
      "/jobs/{id}/cancel": { post: op({ summary: "Cancel a job (aborts it if running)", tags: ["Jobs"], params: [idParam()] }) },
      "/jobs/{id}/retry": { post: op({ summary: "Retry a failed, dead-lettered or cancelled job with a fresh retry budget", tags: ["Jobs"], params: [idParam()] }) },
      "/jobs/{id}/archive": { post: op({ summary: "Archive a finished job", tags: ["Jobs"], params: [idParam()] }) },
      "/dead-letter/summary": { get: op({ summary: "Permanent failures grouped by job and error code", tags: ["Jobs"] }) },
      "/workflows": {
        post: op({ summary: "Start a workflow (DAG of steps)", tags: ["Workflows"], body: createWorkflowSchema, status: "201" }),
        get: op({ summary: "List workflow runs", tags: ["Workflows"], query: [q("status", "RUNNING|COMPLETED|FAILED|CANCELLED"), q("cursor", "")] }),
      },
      "/workflows/{id}": { get: op({ summary: "Workflow with steps and dependency graph", tags: ["Workflows"], params: [idParam()] }) },
      "/workflows/{id}/cancel": { post: op({ summary: "Cancel a running workflow", tags: ["Workflows"], params: [idParam()] }) },
      "/workflows/{id}/rerun": { post: op({ summary: "Start a new run with the same definition", tags: ["Workflows"], params: [idParam()], status: "201" }) },
      "/schedules": {
        get: op({ summary: "List recurring schedules with upcoming run times", tags: ["Schedules"] }),
        post: op({ summary: "Create a cron schedule", tags: ["Schedules"], body: createScheduleSchema, status: "201" }),
      },
      "/schedules/preview": { get: op({ summary: "Validate a cron expression and preview next runs", tags: ["Schedules"], query: [q("cron", "5-field cron"), q("timezone", "IANA timezone")] }) },
      "/schedules/delayed-jobs": { get: op({ summary: "Upcoming one-time scheduled jobs", tags: ["Schedules"] }) },
      "/schedules/{id}": {
        get: op({ summary: "Get a schedule", tags: ["Schedules"], params: [idParam()] }),
        patch: op({ summary: "Update, pause or resume a schedule", tags: ["Schedules"], params: [idParam()], body: updateScheduleSchema }),
        delete: op({ summary: "Delete a schedule", tags: ["Schedules"], params: [idParam()], status: "204" }),
      },
      "/workers": { get: op({ summary: "Worker fleet with health and project-scoped stats", tags: ["Workers"], query: [q("includeOffline", "true|false")] }) },
      "/workers/{id}": { get: op({ summary: "Worker detail with heartbeat history", tags: ["Workers"], params: [idParam()] }) },
      "/analytics/overview": { get: op({ summary: "Dashboard metrics", tags: ["Analytics"], query: [q("range", "1h|24h|7d|30d")] }) },
      "/analytics/jobs": { get: op({ summary: "Job throughput time series and per-job breakdown", tags: ["Analytics"], query: [q("range", "1h|24h|7d|30d")] }) },
      "/analytics/workers": { get: op({ summary: "Fleet utilization time series", tags: ["Analytics"], query: [q("range", "1h|24h|7d|30d")] }) },
    },
  };
}
