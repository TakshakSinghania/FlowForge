import { HttpClient, sleep, type ClientOptions } from "./client.js";
import type {
  CreateJobInput,
  CreateScheduleInput,
  Job,
  JobDetail,
  JobLog,
  JobStatus,
  ListJobsParams,
  Page,
  Schedule,
  Workflow,
  WorkflowDetail,
  WorkflowStepInput,
} from "./types.js";

export { FlowForgeError, type ClientOptions } from "./client.js";
export type * from "./types.js";

const TERMINAL: JobStatus[] = ["COMPLETED", "FAILED", "CANCELLED", "DEAD_LETTERED"];
const serializeJob = (j: CreateJobInput) => ({ ...j, runAt: j.runAt instanceof Date ? j.runAt.toISOString() : j.runAt });

class Jobs {
  constructor(private readonly http: HttpClient) {}

  /** Submit a job. With an idempotencyKey, retries and duplicate calls return the same job. */
  async create<R = unknown>(input: CreateJobInput): Promise<Job<R>> {
    return (await this.http.request<Job<R>>("POST", "/jobs", { body: serializeJob(input), idempotencyKey: input.idempotencyKey })).data;
  }

  /** Submit up to 1000 jobs in one atomic request. */
  async createMany(inputs: CreateJobInput[]): Promise<{ jobs: (Job & { created: boolean })[]; created: number; replayed: number }> {
    const res = await this.http.request<(Job & { created: boolean })[]>("POST", "/jobs/bulk", { body: { jobs: inputs.map(serializeJob) } });
    return { jobs: res.data, created: Number(res.meta?.created ?? 0), replayed: Number(res.meta?.replayed ?? 0) };
  }

  async get<R = unknown>(id: string): Promise<JobDetail<R>> {
    return (await this.http.request<JobDetail<R>>("GET", `/jobs/${encodeURIComponent(id)}`)).data;
  }

  async list(params: ListJobsParams = {}): Promise<Page<Job>> {
    const res = await this.http.request<Job[]>("GET", "/jobs", { query: params as Record<string, string> });
    return { data: res.data, nextCursor: (res.meta?.nextCursor as string | null) ?? null };
  }

  /** Iterates every matching job, following cursors. */
  async *iterate(params: Omit<ListJobsParams, "cursor"> = {}): AsyncGenerator<Job> {
    let cursor: string | undefined;
    do {
      const page = await this.list({ ...params, cursor });
      yield* page.data;
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
  }

  async cancel(id: string): Promise<Job> {
    return (await this.http.request<Job>("POST", `/jobs/${encodeURIComponent(id)}/cancel`, { retry: true })).data;
  }

  async retry(id: string): Promise<Job> {
    return (await this.http.request<Job>("POST", `/jobs/${encodeURIComponent(id)}/retry`)).data;
  }

  async logs(id: string, opts: { executionId?: string; level?: JobLog["level"] } = {}): Promise<JobLog[]> {
    return (await this.http.request<JobLog[]>("GET", `/jobs/${encodeURIComponent(id)}/logs`, { query: opts })).data;
  }

  /** Polls until the job reaches a terminal state (COMPLETED, FAILED, CANCELLED, DEAD_LETTERED). */
  async waitFor<R = unknown>(id: string, opts: { timeoutMs?: number; intervalMs?: number } = {}): Promise<JobDetail<R>> {
    const deadline = Date.now() + (opts.timeoutMs ?? 60_000);
    for (;;) {
      const job = await this.get<R>(id);
      if (TERMINAL.includes(job.status)) return job;
      if (Date.now() > deadline) throw new Error(`Job ${id} still ${job.status} after ${opts.timeoutMs ?? 60_000}ms`);
      await sleep(opts.intervalMs ?? 500);
    }
  }
}

class Workflows {
  constructor(private readonly http: HttpClient) {}
  async create(input: { name: string; steps: WorkflowStepInput[] }): Promise<Workflow> {
    return (await this.http.request<Workflow>("POST", "/workflows", { body: input })).data;
  }
  async get(id: string): Promise<WorkflowDetail> {
    return (await this.http.request<WorkflowDetail>("GET", `/workflows/${encodeURIComponent(id)}`)).data;
  }
  async list(params: { status?: Workflow["status"]; cursor?: string; limit?: number } = {}): Promise<Page<Workflow>> {
    const res = await this.http.request<Workflow[]>("GET", "/workflows", { query: params });
    return { data: res.data, nextCursor: (res.meta?.nextCursor as string | null) ?? null };
  }
  async cancel(id: string): Promise<Workflow> {
    return (await this.http.request<Workflow>("POST", `/workflows/${encodeURIComponent(id)}/cancel`, { retry: true })).data;
  }
  async waitFor(id: string, opts: { timeoutMs?: number; intervalMs?: number } = {}): Promise<WorkflowDetail> {
    const deadline = Date.now() + (opts.timeoutMs ?? 120_000);
    for (;;) {
      const wf = await this.get(id);
      if (wf.status !== "RUNNING") return wf;
      if (Date.now() > deadline) throw new Error(`Workflow ${id} still RUNNING after ${opts.timeoutMs ?? 120_000}ms`);
      await sleep(opts.intervalMs ?? 500);
    }
  }
}

class Schedules {
  constructor(private readonly http: HttpClient) {}
  async create(input: CreateScheduleInput): Promise<Schedule> {
    return (await this.http.request<Schedule>("POST", "/schedules", { body: input })).data;
  }
  async list(): Promise<Schedule[]> {
    return (await this.http.request<Schedule[]>("GET", "/schedules")).data;
  }
  async update(id: string, patch: Partial<CreateScheduleInput>): Promise<Schedule> {
    return (await this.http.request<Schedule>("PATCH", `/schedules/${encodeURIComponent(id)}`, { body: patch })).data;
  }
  pause = (id: string) => this.update(id, { paused: true });
  resume = (id: string) => this.update(id, { paused: false });
  async delete(id: string): Promise<void> {
    await this.http.request("DELETE", `/schedules/${encodeURIComponent(id)}`);
  }
  /** Validates a cron expression and returns its next five fire times. */
  async preview(cron: string, timezone = "UTC"): Promise<string[]> {
    return (await this.http.request<{ upcoming: string[] }>("GET", "/schedules/preview", { query: { cron, timezone } })).data.upcoming;
  }
}

/**
 * FlowForge client.
 *
 * ```ts
 * const flowforge = new FlowForge({ apiKey: process.env.FLOWFORGE_API_KEY, baseURL: "http://localhost:4000" });
 * const job = await flowforge.jobs.create({ name: "email.send", payload: { to: "ada@example.com", subject: "Hi" }, priority: "high" });
 * ```
 */
export class FlowForge {
  readonly jobs: Jobs;
  readonly workflows: Workflows;
  readonly schedules: Schedules;

  constructor(opts: ClientOptions = {}) {
    const http = new HttpClient(opts);
    this.jobs = new Jobs(http);
    this.workflows = new Workflows(http);
    this.schedules = new Schedules(http);
  }
}

export default FlowForge;
