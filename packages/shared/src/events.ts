import type { JobStatus } from "./state-machine.js";

/** Events fanned out over Redis pub/sub and Socket.IO. They carry ids and status only, never payloads. */
export type RealtimeEvent =
  | { type: "job.updated"; projectId: string; jobId: string; status: JobStatus; name?: string; workflowId?: string | null; ts: number }
  | { type: "workflow.updated"; projectId: string; workflowId: string; status: string; ts: number }
  | { type: "worker.updated"; workerId: string; status: string; ts: number }
  | { type: "schedule.fired"; projectId: string; scheduleId: string; jobId: string; ts: number };

export const SOCKET_EVENTS = { batch: "events", subscribe: "subscribe", subscribed: "subscribed" } as const;
