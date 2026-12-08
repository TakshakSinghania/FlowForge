import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { del, errorMessage, get, post } from "./api";
import type { ApiKey, CatalogEntry, Job, JobDetail, JobLog, JobSeries, Overview, Project, ProjectDetail, Range, Schedule, User, WorkerDetail, WorkerInfo, WorkerSeries, Workflow, WorkflowDetail, DlqGroup, AuditEntry } from "./types";
import { api } from "./api";
import { toast, useUi } from "@/store/ui";

export const useMe = () => useQuery({ queryKey: ["me"], queryFn: () => get<User>("/auth/me"), retry: false, staleTime: 60_000 });
export const useProjects = () => useQuery({ queryKey: ["projects"], queryFn: () => get<Project[]>("/projects"), staleTime: 30_000 });
export const useProject = (id: string | null) => useQuery({ queryKey: ["project", id], queryFn: () => get<ProjectDetail>(`/projects/${id}`), enabled: !!id });
export const useCatalog = () => useQuery({ queryKey: ["catalog"], queryFn: () => get<CatalogEntry[]>("/catalog"), staleTime: Infinity });

const pid = () => useUi.getState().projectId;

export interface JobFilters {
  status?: string[];
  priority?: string[];
  q?: string;
  name?: string;
  sort?: "createdAt" | "-createdAt";
  workflowId?: string;
  archived?: "true";
}
export function useJobs(filters: JobFilters, cursor: string | null, limit = 50) {
  const projectId = useUi((s) => s.projectId);
  return useQuery({
    queryKey: ["jobs", projectId, filters, cursor, limit],
    queryFn: () => api<Job[]>("/jobs", { query: { ...filters, cursor, limit } }),
    placeholderData: keepPreviousData,
    enabled: !!projectId,
  });
}
export const useJobCounts = () => {
  const projectId = useUi((s) => s.projectId);
  return useQuery({ queryKey: ["jobs", projectId, "counts"], queryFn: () => get<Record<string, number>>("/jobs/counts"), enabled: !!projectId });
};
export const useJob = (id: string) => useQuery({ queryKey: ["job", id], queryFn: () => get<JobDetail>(`/jobs/${id}`) });
export const useJobLogs = (id: string, executionId?: string, level?: string) =>
  useQuery({ queryKey: ["job", id, "logs", executionId, level], queryFn: () => get<JobLog[]>(`/jobs/${id}/logs`, { executionId, level }) });

export function useOverview(range: Range) {
  const projectId = useUi((s) => s.projectId);
  return useQuery({ queryKey: ["analytics", projectId, "overview", range], queryFn: () => get<Overview>("/analytics/overview", { range }), enabled: !!projectId, refetchInterval: 30_000 });
}
export function useJobSeries(range: Range) {
  const projectId = useUi((s) => s.projectId);
  return useQuery({ queryKey: ["analytics", projectId, "jobs", range], queryFn: () => get<JobSeries>("/analytics/jobs", { range }), enabled: !!projectId, refetchInterval: 30_000 });
}
export function useWorkerSeries(range: Range) {
  const projectId = useUi((s) => s.projectId);
  return useQuery({ queryKey: ["analytics", projectId, "workers", range], queryFn: () => get<WorkerSeries>("/analytics/workers", { range }), enabled: !!projectId, refetchInterval: 30_000 });
}
export function useWorkers(includeOffline: boolean) {
  const projectId = useUi((s) => s.projectId);
  // heartbeat ages tick even without events, so refresh periodically as well
  return useQuery({ queryKey: ["workers", projectId, includeOffline], queryFn: () => get<WorkerInfo[]>("/workers", { includeOffline }), enabled: !!projectId, refetchInterval: 5_000 });
}
export const useWorker = (id: string) => {
  const projectId = useUi((s) => s.projectId);
  return useQuery({ queryKey: ["workers", projectId, "detail", id], queryFn: () => get<WorkerDetail>(`/workers/${id}`), refetchInterval: 5_000 });
};
export function useWorkflows(status?: string) {
  const projectId = useUi((s) => s.projectId);
  return useQuery({ queryKey: ["workflows", projectId, status], queryFn: () => api<Workflow[]>("/workflows", { query: { status, limit: 50 } }), enabled: !!projectId });
}
export const useWorkflow = (id: string) => useQuery({ queryKey: ["workflow", id], queryFn: () => get<WorkflowDetail>(`/workflows/${id}`) });
export function useSchedules() {
  const projectId = useUi((s) => s.projectId);
  return useQuery({ queryKey: ["schedules", projectId], queryFn: () => get<Schedule[]>("/schedules"), enabled: !!projectId });
}
export function useDelayedJobs() {
  const projectId = useUi((s) => s.projectId);
  return useQuery({
    queryKey: ["schedules", projectId, "delayed"],
    queryFn: () => get<Pick<Job, "id" | "name" | "priority" | "availableAt" | "createdAt" | "status">[]>("/schedules/delayed-jobs"),
    enabled: !!projectId,
  });
}
export function useDlqSummary() {
  const projectId = useUi((s) => s.projectId);
  return useQuery({ queryKey: ["dlq", projectId], queryFn: () => get<DlqGroup[]>("/dead-letter/summary"), enabled: !!projectId });
}
export const useApiKeys = (projectId: string | null) => useQuery({ queryKey: ["keys", projectId], queryFn: () => get<ApiKey[]>(`/projects/${projectId}/keys`), enabled: !!projectId });
export const useAuditLog = (projectId: string | null, enabled: boolean) =>
  useQuery({ queryKey: ["audit", projectId], queryFn: () => get<AuditEntry[]>(`/projects/${projectId}/audit-logs`), enabled: !!projectId && enabled });

/** Job actions with toasts; real backend errors are shown verbatim. */
export function useJobAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: "cancel" | "retry" | "archive" | "delete" }) =>
      action === "delete" ? del(`/jobs/${id}`) : post<Job>(`/jobs/${id}/${action}`),
    onSuccess: (_d, v) => {
      toast.success({ cancel: "Job cancelled", retry: "Job re-queued", archive: "Job archived", delete: "Job deleted" }[v.action]);
      void qc.invalidateQueries({ queryKey: ["job", v.id] });
      void qc.invalidateQueries({ queryKey: ["jobs", pid()] });
      void qc.invalidateQueries({ queryKey: ["dlq", pid()] });
    },
    onError: (err) => toast.error("Action failed", errorMessage(err)),
  });
}

export function useBulkAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { action: "cancel" | "retry" | "archive" | "delete"; ids: string[] }) => post<{ id: string; ok: boolean; error?: string }[]>("/jobs/bulk-actions", v),
    onSuccess: (res, v) => {
      const ok = res.filter((r) => r.ok).length;
      const failed = res.length - ok;
      if (failed) toast.error(`${v.action}: ${ok} succeeded, ${failed} failed`, res.find((r) => !r.ok)?.error);
      else toast.success(`${ok} job${ok === 1 ? "" : "s"} ${v.action === "retry" ? "re-queued" : `${v.action}${v.action.endsWith("e") ? "d" : "ed"}`}`);
      void qc.invalidateQueries({ queryKey: ["jobs", pid()] });
      void qc.invalidateQueries({ queryKey: ["dlq", pid()] });
    },
    onError: (err) => toast.error("Bulk action failed", errorMessage(err)),
  });
}
