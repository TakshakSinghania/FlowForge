import { confirmAction } from "@/store/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowDownUp, ChevronLeft, ChevronRight, ListTree, Plus, RefreshCw, Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { PageHeader } from "@/components/layout/AppShell";
import { JobTicket, StockChip } from "@/components/ticket";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { Dialog } from "@/components/ui/dialog";
import { Card, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Field, Input, Segmented, Select, Textarea } from "@/components/ui/form";
import { PriorityBadge, StatusBadge, StatusMark, statusInfo } from "@/components/ui/status";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { api, errorMessage } from "@/lib/api";
import { duration, shortId, timeAgo } from "@/lib/format";
import { type JobFilters, useBulkAction, useCatalog, useJobCounts, useJobs } from "@/lib/queries";
import type { Job, JobStatus } from "@/lib/types";
import { toast, useUi } from "@/store/ui";

const STATUSES: JobStatus[] = ["QUEUED", "RUNNING", "RETRYING", "COMPLETED", "FAILED", "DEAD_LETTERED", "CANCELLED", "CREATED"];
const PRIORITIES = ["CRITICAL", "HIGH", "NORMAL", "LOW"];

/** Filters live in the URL so views are shareable and survive reloads. */
function useFilters() {
  const [params, setParams] = useSearchParams();
  const filters: JobFilters = useMemo(
    () => ({
      status: params.get("status")?.split(",").filter(Boolean),
      priority: params.get("priority")?.split(",").filter(Boolean),
      q: params.get("q") ?? undefined,
      name: params.get("name") ?? undefined,
      workflowId: params.get("workflowId") ?? undefined,
      sort: params.get("sort") === "createdAt" ? "createdAt" : undefined,
    }),
    [params],
  );
  const set = (patch: Partial<Record<keyof JobFilters, string | undefined>>) =>
    setParams(
      (p) => {
        for (const [k, v] of Object.entries(patch)) {
          if (v) p.set(k, v);
          else p.delete(k);
        }
        return p;
      },
      { replace: true },
    );
  return { filters, set, hasAny: [...params.keys()].length > 0, clear: () => setParams({}, { replace: true }) };
}

export default function Jobs() {
  const { filters, set, hasAny, clear } = useFilters();
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState(filters.q ?? "");
  const cursor = cursors[cursors.length - 1]!;
  const jobs = useJobs(filters, cursor);
  const counts = useJobCounts();
  const bulk = useBulkAction();
  const navigate = useNavigate();
  const { jobsView, setJobsView } = useUi();

  // new filters → back to page one, clear selection
  const filterKey = JSON.stringify(filters);
  useEffect(() => {
    setCursors([null]);
    setSelected(new Set());
  }, [filterKey]);

  useEffect(() => {
    const t = setTimeout(() => search !== (filters.q ?? "") && set({ q: search.trim() || undefined }), 300);
    return () => clearTimeout(t);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = jobs.data?.data ?? [];
  const nextCursor = (jobs.data?.meta?.nextCursor as string | null) ?? null;
  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggleStatus = (s: string) => {
    const cur = new Set(filters.status ?? []);
    if (!cur.delete(s)) cur.add(s);
    set({ status: [...cur].join(",") || undefined });
  };
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)));
  const toggleOne = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  const runBulk = async (action: "cancel" | "retry" | "archive" | "delete") => {
    if (action === "delete" && !(await confirmAction({ title: `Delete ${selected.size} job${selected.size === 1 ? "" : "s"}?`, description: "Their executions and logs are removed permanently. This cannot be undone.", confirmLabel: "Delete", tone: "danger" }))) return;
    bulk.mutate({ action, ids: [...selected] }, { onSuccess: () => setSelected(new Set()) });
  };

  return (
    <>
      <PageHeader
        title="Jobs"
        description="Every job gets a ticket. The colour is its type, each hole is an attempt, and the stamp is how it ended."
        actions={
          <>
            <Segmented
              label="Layout"
              value={jobsView}
              onChange={setJobsView}
              options={[
                { value: "tickets", label: "Tickets" },
                { value: "list", label: "List" },
              ]}
            />
            <NewJobButton />
          </>
        }
      />

      <div className="mb-4 flex flex-wrap gap-x-1 gap-y-1.5" role="group" aria-label="Filter by status">
        <StatusFilter on={!filters.status?.length} onClick={() => set({ status: undefined })} count={Object.values(counts.data ?? {}).reduce((a, b) => a + b, 0)}>
          All
        </StatusFilter>
        {/* a job is only "created" for a moment, so that filter appears when there is something in it */}
        {STATUSES.filter((s) => s !== "CREATED" || counts.data?.[s] || filters.status?.includes(s)).map((s) => (
          <StatusFilter key={s} on={!!filters.status?.includes(s)} onClick={() => toggleStatus(s)} count={counts.data?.[s] ?? 0}>
            <StatusMark status={s} />
            {statusInfo(s).label}
          </StatusFilter>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[min(100%,220px)] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
          <Input aria-label="Search jobs" placeholder="Search by job ID, idempotency key or name prefix" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
        </div>
        <Select aria-label="Priority" className="w-38" value={filters.priority?.[0] ?? ""} onChange={(e) => set({ priority: e.target.value || undefined })}>
          <option value="">Any priority</option>
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {p.toLowerCase()}
            </option>
          ))}
        </Select>
        <Button variant="ghost" icon={<ArrowDownUp className="size-4" />} onClick={() => set({ sort: filters.sort ? undefined : "createdAt" })}>
          {filters.sort ? "Oldest first" : "Newest first"}
        </Button>
        <Button variant="ghost" aria-label="Refresh" icon={<RefreshCw className={cn("size-4", jobs.isFetching && "animate-spin")} />} onClick={() => jobs.refetch()} />
        {hasAny && (
          <Button variant="ghost" icon={<X className="size-4" />} onClick={() => (clear(), setSearch(""))}>
            Clear
          </Button>
        )}
      </div>

      {(filters.name || filters.workflowId) && (
        <div className="mb-4 flex flex-wrap gap-2">
          {filters.name && <Chip label={`name: ${filters.name}`} onClear={() => set({ name: undefined })} />}
          {filters.workflowId && <Chip label={`workflow: ${shortId(filters.workflowId)}`} onClear={() => set({ workflowId: undefined })} />}
        </div>
      )}

      {selected.size > 0 && (
        <div className="floor animate-enter sticky top-16 z-10 mb-4 flex flex-wrap items-center gap-2 rounded-[6px] px-4 py-2.5 md:top-3">
          <span className="text-[16px] font-bold">{selected.size} selected</span>
          <div className="ml-auto flex flex-wrap gap-1.5">
            {(["retry", "cancel", "archive", "delete"] as const).map((a) => (
              <Button key={a} size="sm" variant={a === "delete" ? "danger" : "secondary"} loading={bulk.isPending && bulk.variables?.action === a} onClick={() => runBulk(a)}>
                {a[0]!.toUpperCase() + a.slice(1)}
              </Button>
            ))}
          </div>
        </div>
      )}

      {jobs.error ? (
        <Card>
          <ErrorState error={jobs.error} retry={() => jobs.refetch()} />
        </Card>
      ) : jobs.isLoading ? (
        <div className={TICKET_GRID}>
          {Array.from({ length: 9 }, (_, i) => (
            <Skeleton key={i} className="h-[124px]" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ListTree />}
            title={hasAny ? "No jobs match these filters" : "No jobs yet"}
            description={hasAny ? "Try removing a filter." : "Submit a job from here, the SDK or the REST API."}
            action={hasAny ? <Button onClick={() => (clear(), setSearch(""))}>Clear filters</Button> : <NewJobButton />}
          />
        </Card>
      ) : jobsView === "tickets" ? (
        <>
          <label className="mb-2.5 inline-flex cursor-pointer items-center gap-2 text-[14px] text-fg-2">
            <input type="checkbox" checked={allSelected} onChange={toggleAll} />
            Select all on this page
          </label>
          <ul className={TICKET_GRID}>
            {rows.map((j) => (
              <li key={j.id} className="min-w-0">
                <JobTicket job={j} checked={selected.has(j.id)} onCheck={() => toggleOne(j.id)} />
              </li>
            ))}
          </ul>
        </>
      ) : (
        <Card padded={false}>
          <Table>
            <thead>
              <tr>
                <Th className="w-8">
                  <input type="checkbox" aria-label="Select all on this page" checked={allSelected} onChange={toggleAll} />
                </Th>
                <Th>Job</Th>
                <Th className="max-sm:hidden">Status</Th>
                <Th className="max-md:hidden">Priority</Th>
                <Th className="text-right max-sm:hidden">Attempts</Th>
                <Th className="text-right max-sm:hidden">Duration</Th>
                <Th className="max-sm:hidden">Created</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((j) => (
                <JobRow key={j.id} job={j} checked={selected.has(j.id)} onCheck={() => toggleOne(j.id)} onOpen={() => navigate(`/app/jobs/${j.id}`)} />
              ))}
            </tbody>
          </Table>
        </Card>
      )}

      <div className="mt-4 flex items-center justify-between text-[14px] text-fg-2">
        <span>
          Page {cursors.length}
          {rows.length > 0 && ` · ${rows.length} jobs`}
        </span>
        <div className="flex gap-1.5">
          <Button aria-label="Previous page" disabled={cursors.length === 1} onClick={() => setCursors((c) => c.slice(0, -1))} icon={<ChevronLeft className="size-4" />} />
          <Button aria-label="Next page" disabled={!nextCursor} onClick={() => setCursors((c) => [...c, nextCursor])} icon={<ChevronRight className="size-4" />} />
        </div>
      </div>
    </>
  );
}

export const TICKET_GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,320px),1fr))] gap-3";

function StatusFilter({ on, onClick, count, children }: { on: boolean; onClick: () => void; count: number; children: React.ReactNode }) {
  return (
    <button
      aria-pressed={on}
      onClick={onClick}
      className={cn("inline-flex h-9 items-center gap-2 rounded-[5px] px-3 text-[15px] font-semibold transition-colors", on ? "bg-surface text-fg shadow-[inset_0_-3px_0_var(--fg)]" : "text-fg-2 hover:bg-fg/8", !count && !on && "font-normal")}
    >
      {children}
      <span className="text-[14px] font-normal text-muted tabular-nums">{count}</span>
    </button>
  );
}

function Chip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-[4px] bg-surface py-1 pr-1.5 pl-2.5 font-mono text-[14px]">
      {label}
      <button onClick={onClear} aria-label={`Remove ${label}`} className="rounded p-0.5 text-muted hover:text-fg">
        <X className="size-3" />
      </button>
    </span>
  );
}

function JobRow({ job: j, checked, onCheck, onOpen }: { job: Job; checked: boolean; onCheck: () => void; onOpen: () => void }) {
  return (
    <Tr className="cursor-pointer" onClick={onOpen}>
      <Td onClick={(e) => e.stopPropagation()}>
        <input type="checkbox" aria-label={`Select job ${shortId(j.id)}`} checked={checked} onChange={onCheck} />
      </Td>
      <Td className="max-sm:whitespace-normal">
        <StockChip name={j.name} className="mr-3 size-8 align-middle" />
        <Link to={`/app/jobs/${j.id}`} onClick={(e) => e.stopPropagation()} className="font-semibold hover:text-accent-text">
          {j.name}
        </Link>
        <span className="ml-2 font-mono text-[12.5px] text-muted">{shortId(j.id)}</span>
        {j.workflow && <span className="ml-2 rounded border border-line px-1 font-mono text-[12px] text-muted max-sm:hidden">step {j.workflow.stepKey}</span>}
        <div className="mt-1 flex items-center gap-2 text-[13px] text-muted sm:hidden">
          <StatusBadge status={j.status} />
          {duration(j.durationMs)} · {timeAgo(j.createdAt)}
        </div>
      </Td>
      <Td className="max-sm:hidden">
        <StatusBadge status={j.status} />
      </Td>
      <Td className="max-md:hidden">
        <PriorityBadge priority={j.priority} />
      </Td>
      <Td className={cn("text-right text-[13.5px] max-sm:hidden", j.attempts > 1 ? "text-warn" : "text-fg-2")}>
        {j.attempts}/{j.maxAttempts}
      </Td>
      <Td className="text-right text-[13.5px] text-fg-2 max-sm:hidden">{duration(j.durationMs)}</Td>
      <Td className="text-fg-2 max-sm:hidden" title={new Date(j.createdAt).toLocaleString()}>
        {timeAgo(j.createdAt)}
        {j.status === "QUEUED" && new Date(j.availableAt) > new Date() && <span className="ml-1.5 text-[12.5px] text-sched">runs {timeAgo(j.availableAt)}</span>}
      </Td>
    </Tr>
  );
}

/** Submit a job from the catalog: payload starts from the handler's example and is validated server-side. */
export function NewJobButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setOpen(true)}>
        New job
      </Button>
      <NewJobDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function NewJobDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const catalog = useCatalog();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const projectId = useUi((s) => s.projectId);
  const [name, setName] = useState("");
  const [payload, setPayload] = useState("{}");
  const [priority, setPriority] = useState("NORMAL");
  const [maxAttempts, setMaxAttempts] = useState(3);
  const [timeoutMs, setTimeoutMs] = useState(30_000);
  const [delaySec, setDelaySec] = useState(0);
  const [idem, setIdem] = useState("");
  const [count, setCount] = useState(1);

  const entry = catalog.data?.find((c) => c.name === name);
  useEffect(() => {
    if (!name && catalog.data?.[0]) setName(catalog.data[0].name);
  }, [catalog.data, name]);
  useEffect(() => {
    if (entry) setPayload(JSON.stringify(entry.example, null, 2));
  }, [entry]);

  let parsed: unknown = null;
  let jsonError: string | null = null;
  try {
    parsed = JSON.parse(payload);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) jsonError = "Payload must be a JSON object";
  } catch (e) {
    jsonError = (e as Error).message;
  }

  const fieldErrors = {
    maxAttempts: Number.isInteger(maxAttempts) && maxAttempts >= 1 && maxAttempts <= 25 ? null : "Between 1 and 25",
    timeoutMs: Number.isInteger(timeoutMs) && timeoutMs >= 100 && timeoutMs <= 3_600_000 ? null : "Between 100 ms and 1 hour",
    delaySec: Number.isFinite(delaySec) && delaySec >= 0 && delaySec <= 30 * 86_400 ? null : "0 to 30 days",
  };
  const invalid = !!jsonError || !name || Object.values(fieldErrors).some(Boolean);

  const submit = useMutation({
    mutationFn: async () => {
      const job = { name, payload: parsed, priority, maxAttempts, timeoutMs, ...(delaySec > 0 ? { delayMs: delaySec * 1000 } : {}) };
      if (count > 1) {
        const r = await api<Job[]>("/jobs/bulk", { method: "POST", body: { jobs: Array.from({ length: count }, () => job) } });
        return { jobs: r.data, replayed: false };
      }
      const r = await fetchCreate({ ...job, ...(idem ? { idempotencyKey: idem } : {}) });
      return { jobs: [r.job], replayed: r.replayed };
    },
    onSuccess: ({ jobs, replayed }) => {
      void qc.invalidateQueries({ queryKey: ["jobs", projectId] });
      if (replayed) toast.info("Idempotent replay", "A job with this key already exists; showing it.");
      else toast.success(jobs.length > 1 ? `${jobs.length} jobs submitted` : "Job submitted");
      onClose();
      if (jobs.length === 1) navigate(`/app/jobs/${jobs[0]!.id}`);
    },
    onError: (err) => toast.error("Could not submit job", errorMessage(err)),
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New job"
      description="Runs on any worker that registers this handler."
      wide
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={invalid} loading={submit.isPending} onClick={() => submit.mutate()}>
            Submit {count > 1 ? `${count} jobs` : "job"}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!invalid) submit.mutate();
        }}
      >
        <div className="sm:col-span-2">
          <Field label="Handler" htmlFor="job-name" hint={entry?.description}>
            <Select id="job-name" value={name} onChange={(e) => setName(e.target.value)}>
              {catalog.data?.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Payload (JSON)" htmlFor="job-payload" error={jsonError}>
            <Textarea id="job-payload" rows={8} value={payload} onChange={(e) => setPayload(e.target.value)} aria-invalid={!!jsonError} spellCheck={false} />
          </Field>
        </div>
        <Field label="Priority" htmlFor="job-priority">
          <Select id="job-priority" value={priority} onChange={(e) => setPriority(e.target.value)}>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {p.toLowerCase()}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Max attempts" htmlFor="job-attempts" error={fieldErrors.maxAttempts}>
          <Input id="job-attempts" aria-invalid={!!fieldErrors.maxAttempts} type="number" min={1} max={25} value={maxAttempts} onChange={(e) => setMaxAttempts(Number(e.target.value))} />
        </Field>
        <Field label="Timeout (ms)" htmlFor="job-timeout" error={fieldErrors.timeoutMs}>
          <Input id="job-timeout" aria-invalid={!!fieldErrors.timeoutMs} type="number" min={100} max={3_600_000} step={1000} value={timeoutMs} onChange={(e) => setTimeoutMs(Number(e.target.value))} />
        </Field>
        <Field label="Delay (seconds)" htmlFor="job-delay" hint="0 runs as soon as a worker is free." error={fieldErrors.delaySec}>
          <Input id="job-delay" aria-invalid={!!fieldErrors.delaySec} type="number" min={0} value={delaySec} onChange={(e) => setDelaySec(Number(e.target.value))} />
        </Field>
        <Field label="Idempotency key" htmlFor="job-idem" hint="Optional. Re-submitting with the same key returns the original job.">
          <Input id="job-idem" value={idem} disabled={count > 1} onChange={(e) => setIdem(e.target.value)} placeholder="order-1234-receipt" />
        </Field>
        <Field label="Copies" htmlFor="job-count" hint="Submit up to 1000 identical jobs in one request.">
          <Input id="job-count" type="number" min={1} max={1000} value={count} onChange={(e) => setCount(Math.max(1, Math.min(1000, Number(e.target.value))))} />
        </Field>
      </form>
    </Dialog>
  );
}

/** POST /jobs: the API answers 200 instead of 201 when an idempotency key replays an existing job. */
async function fetchCreate(body: Record<string, unknown>) {
  const r = await api<Job>("/jobs", { method: "POST", body });
  return { job: r.data, replayed: r.status === 200 };
}
