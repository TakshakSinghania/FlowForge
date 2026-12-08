export type { Job, JobDetail, JobLog, JobStatus, Execution, Workflow, WorkflowDetail, Schedule } from "flowforge-sdk";

export interface User {
  id: string;
  email: string;
  name: string;
  organizations: { id: string; name: string; slug: string; role: string }[];
}

export interface Project {
  id: string;
  name: string;
  orgId: string;
  orgName?: string;
  role: "OWNER" | "ADMIN" | "MEMBER";
  createdAt: string;
}

export interface ProjectDetail extends Project {
  stats: { jobsByStatus: Record<string, number>; totalJobs: number; activeApiKeys: number; workflows: number; schedules: number };
}

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdBy: string | null;
}

export type WorkerStatus = "ONLINE" | "BUSY" | "IDLE" | "UNHEALTHY" | "OFFLINE";
export interface WorkerInfo {
  id: string;
  name: string;
  hostname: string;
  pid: number;
  concurrency: number;
  activeJobs: number;
  status: WorkerStatus;
  handlers: string[];
  version: string;
  startedAt: string;
  lastHeartbeatAt: string;
  stoppedAt: string | null;
  uptimeMs: number;
  heartbeatAgeMs: number;
  completedJobs: number;
  failedJobs: number;
  currentJobs: { id: string; name: string; startedAt: string | null }[];
}
export interface WorkerDetail extends WorkerInfo {
  heartbeats: { t: string; activeJobs: number; concurrency: number; rssMb: number }[];
  recentExecutions: { id: string; jobId: string; jobName: string; attempt: number; status: string; startedAt: string; durationMs: number | null }[];
}

export type Range = "1h" | "24h" | "7d" | "30d";
export interface Overview {
  range: Range;
  jobs: { total: number; byStatus: Record<string, number>; completed: number; failed: number; successRate: number | null };
  active: { total: number; running: number; queued: number; retrying: number };
  queue: { projectReady: number; projectDelayed: number; globalReady: number; globalDelayed: number };
  executions: { succeeded: number; failed: number; avgDurationMs: number | null; p95DurationMs: number | null; avgQueueLatencyMs: number | null; p95QueueLatencyMs: number | null };
  workers: { online: number; unhealthy: number; capacity: number; busySlots: number };
}
export interface JobSeries {
  bucket: string;
  series: { t: string; created: number; succeeded: number; failed: number; avgDurationMs: number; avgQueueLatencyMs: number }[];
  byName: { name: string; total: number; completed: number; failed: number; avgDurationMs: number | null; failureRate: number }[];
}
export interface WorkerSeries {
  series: { t: string; utilization: number; workers: number; active: number }[];
}
export interface CatalogEntry {
  name: string;
  description: string;
  example: Record<string, unknown>;
  schema: Record<string, unknown>;
}
export interface AuditEntry {
  id: string;
  action: string;
  actorType: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}
export interface DlqGroup {
  name: string;
  code: string | null;
  count: number;
  lastFailedAt: string | null;
  sampleMessage: string | null;
}
