import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { io } from "socket.io-client";
import { API_URL } from "./api";
import { useUi } from "@/store/ui";

interface RealtimeEvent {
  type: "job.updated" | "workflow.updated" | "worker.updated" | "schedule.fired";
  jobId?: string;
  workflowId?: string | null;
  workerId?: string;
}

/**
 * Live updates. Events are treated as hints: they invalidate the affected queries (debounced), and
 * REST stays the source of truth. After a reconnect everything is refetched, which reconciles any
 * events missed while disconnected.
 */
export function useRealtime(projectId: string | null) {
  const qc = useQueryClient();
  const setConnection = useUi((s) => s.setConnection);

  useEffect(() => {
    if (!projectId) return;
    const socket = io(API_URL || window.location.origin, { withCredentials: true, transports: ["websocket", "polling"], reconnectionDelayMax: 5000 });
    let pending = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let everConnected = false;

    const flush = () => {
      timer = null;
      const keys = pending;
      pending = new Set();
      for (const k of keys) void qc.invalidateQueries({ queryKey: JSON.parse(k) });
    };
    const mark = (key: unknown[]) => {
      pending.add(JSON.stringify(key));
      timer ??= setTimeout(flush, 300);
    };

    socket.on("connect", () => {
      socket.emit("subscribe", { projectId }, () => undefined);
      setConnection("live");
      if (everConnected) void qc.invalidateQueries(); // reconcile after a gap
      everConnected = true;
    });
    socket.on("disconnect", () => setConnection("reconnecting"));
    socket.io.on("reconnect_attempt", () => setConnection("reconnecting"));
    socket.on("connect_error", () => setConnection(everConnected ? "reconnecting" : "offline"));
    socket.on("events", (batch: RealtimeEvent[]) => {
      for (const e of batch) {
        if (e.type === "job.updated" || e.type === "schedule.fired") {
          mark(["jobs", projectId]);
          mark(["analytics", projectId]);
          mark(["dlq", projectId]);
          if (e.jobId) mark(["job", e.jobId]);
          if (e.type === "schedule.fired") mark(["schedules", projectId]);
          if (e.workflowId) mark(["workflow", e.workflowId]);
        } else if (e.type === "workflow.updated") {
          mark(["workflows", projectId]);
          if (e.workflowId) mark(["workflow", e.workflowId]);
        } else if (e.type === "worker.updated") {
          mark(["workers", projectId]);
          mark(["analytics", projectId]);
        }
      }
    });
    return () => {
      if (timer) clearTimeout(timer);
      socket.close();
      setConnection("connecting");
    };
  }, [projectId, qc, setConnection]);
}
