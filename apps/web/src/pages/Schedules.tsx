import { confirmAction } from "@/store/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Pause, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { PageHeader } from "@/components/layout/AppShell";
import { StockChip } from "@/components/ticket";
import { Button } from "@/components/ui/button";
import { Mono } from "@/components/ui/code";
import { Dialog } from "@/components/ui/dialog";
import { Card, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { PriorityBadge, StatusBadge } from "@/components/ui/status";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { del, errorMessage, get, patch, post } from "@/lib/api";
import { dateTime, shortId, timeAgo } from "@/lib/format";
import { useCatalog, useDelayedJobs, useSchedules } from "@/lib/queries";
import type { Schedule } from "@/lib/types";
import { toast, useUi } from "@/store/ui";

const PRESETS = [
  { label: "Every minute", cron: "* * * * *" },
  { label: "Every 5 minutes", cron: "*/5 * * * *" },
  { label: "Hourly", cron: "0 * * * *" },
  { label: "Daily 09:00", cron: "0 9 * * *" },
  { label: "Weekdays 18:00", cron: "0 18 * * 1-5" },
  { label: "Mondays 08:00", cron: "0 8 * * 1" },
];
const TIMEZONES = ["UTC", Intl.DateTimeFormat().resolvedOptions().timeZone, "America/New_York", "America/Los_Angeles", "Europe/London", "Europe/Berlin", "Asia/Kolkata", "Asia/Tokyo", "Australia/Sydney"].filter((v, i, a) => a.indexOf(v) === i);

function useScheduleMutations() {
  const qc = useQueryClient();
  const projectId = useUi((s) => s.projectId);
  const done = (msg: string) => () => {
    toast.success(msg);
    void qc.invalidateQueries({ queryKey: ["schedules", projectId] });
  };
  return {
    toggle: useMutation({ mutationFn: (s: Schedule) => patch<Schedule>(`/schedules/${s.id}`, { paused: !s.paused }), onSuccess: (s) => done(s.paused ? "Schedule paused" : "Schedule resumed")(), onError: (e) => toast.error("Update failed", errorMessage(e)) }),
    remove: useMutation({ mutationFn: (id: string) => del(`/schedules/${id}`), onSuccess: done("Schedule deleted"), onError: (e) => toast.error("Delete failed", errorMessage(e)) }),
  };
}

export default function Schedules() {
  const schedules = useSchedules();
  const delayed = useDelayedJobs();
  const { toggle, remove } = useScheduleMutations();
  const [editing, setEditing] = useState<Schedule | "new" | null>(null);
  const rows = schedules.data ?? [];

  return (
    <>
      <PageHeader
        title="Schedules"
        description="Recurring jobs on cron, evaluated in the schedule’s own timezone."
        actions={
          <Button variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setEditing("new")}>
            New schedule
          </Button>
        }
      />
      <Card padded={false}>
        {schedules.error ? (
          <ErrorState error={schedules.error} retry={() => schedules.refetch()} />
        ) : schedules.isLoading ? (
          <div className="space-y-2 p-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-10" />)}</div>
        ) : rows.length === 0 ? (
          <EmptyState icon={<CalendarClock className="size-4" />} title="No schedules" description="Run a job every few minutes, nightly, or on any cron expression." action={<Button onClick={() => setEditing("new")}>Create a schedule</Button>} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Schedule</Th>
                <Th>Cron</Th>
                <Th>Job</Th>
                <Th>Next run</Th>
                <Th>Last run</Th>
                <Th>Missed runs</Th>
                <Th className="text-right">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <Tr key={s.id} className={s.paused ? "opacity-60" : undefined}>
                  <Td>
                    <span className="subhead text-[19px]">{s.name}</span>
                    {s.paused && <span className="ml-2 rounded bg-surface-2 px-1.5 py-0.5 text-[12px] text-muted">paused</span>}
                  </Td>
                  <Td>
                    <Mono>{s.cronExpression}</Mono>
                    <span className="ml-1.5 text-[12.5px] text-muted">{s.timezone}</span>
                  </Td>
                  <Td>
                    <StockChip name={s.jobName} className="mr-3 size-8 align-middle" />
                    <Link to={`/app/jobs?name=${encodeURIComponent(s.jobName)}`} className="font-semibold hover:text-accent-text">
                      {s.jobName}
                    </Link>
                    <span className="ml-2">
                      <PriorityBadge priority={s.priority} />
                    </span>
                  </Td>
                  <Td title={s.upcoming.map((u) => dateTime(u)).join("\n")}>{s.paused ? <span className="text-muted">—</span> : <>{timeAgo(s.nextRunAt)} <span className="text-[12.5px] text-muted">{dateTime(s.nextRunAt)}</span></>}</Td>
                  <Td className="text-fg-2">{timeAgo(s.lastRunAt)}</Td>
                  <Td className="text-[13px] text-muted">{s.missedPolicy === "RUN_ONCE" ? "run once" : "skip"}</Td>
                  <Td className="text-right">
                    <div className="inline-flex gap-1">
                      <Button size="sm" variant="ghost" aria-label={s.paused ? `Resume ${s.name}` : `Pause ${s.name}`} icon={s.paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />} loading={toggle.isPending && toggle.variables?.id === s.id} onClick={() => toggle.mutate(s)} />
                      <Button size="sm" variant="ghost" aria-label={`Edit ${s.name}`} icon={<Pencil className="size-3.5" />} onClick={() => setEditing(s)} />
                      <Button size="sm" variant="ghost" aria-label={`Delete ${s.name}`} icon={<Trash2 className="size-3.5" />} onClick={async () => (await confirmAction({ title: `Delete schedule "${s.name}"?`, description: "It stops firing immediately. Jobs it already created are kept.", confirmLabel: "Delete schedule", tone: "danger" })) && remove.mutate(s.id)} />
                    </div>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card title="Delayed jobs" padded={false} className="mt-4" actions={<span className="text-[13px] text-muted">one-time jobs waiting for their run time</span>}>
        {delayed.error ? (
          <ErrorState error={delayed.error} />
        ) : !delayed.data ? (
          <Skeleton className="m-4 h-16" />
        ) : delayed.data.length === 0 ? (
          <p className="px-4 py-8 text-center text-[14px] text-muted">No delayed jobs. Submit a job with a delay or runAt to see it here.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Job</Th>
                <Th>Status</Th>
                <Th>Priority</Th>
                <Th>Runs</Th>
                <Th>Submitted</Th>
              </tr>
            </thead>
            <tbody>
              {delayed.data.map((j) => (
                <Tr key={j.id}>
                  <Td>
                    <StockChip name={j.name} className="mr-3 size-8 align-middle" />
                    <Link to={`/app/jobs/${j.id}`} className="font-semibold hover:text-accent-text">
                      {j.name}
                    </Link>
                    <span className="ml-2 font-mono text-[12.5px] text-muted">{shortId(j.id)}</span>
                  </Td>
                  <Td>
                    <StatusBadge status={j.status} />
                  </Td>
                  <Td>
                    <PriorityBadge priority={j.priority} />
                  </Td>
                  <Td>
                    {timeAgo(j.availableAt)} <span className="text-[12.5px] text-muted">{dateTime(j.availableAt)}</span>
                  </Td>
                  <Td className="text-fg-2">{timeAgo(j.createdAt)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      {editing && <ScheduleDialog schedule={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function ScheduleDialog({ schedule, onClose }: { schedule: Schedule | null; onClose: () => void }) {
  const catalog = useCatalog();
  const qc = useQueryClient();
  const projectId = useUi((s) => s.projectId);
  const [form, setForm] = useState({
    name: schedule?.name ?? "",
    cronExpression: schedule?.cronExpression ?? "*/5 * * * *",
    timezone: schedule?.timezone ?? "UTC",
    jobName: schedule?.jobName ?? "",
    payload: JSON.stringify(schedule?.payload ?? {}, null, 2),
    priority: schedule?.priority ?? "NORMAL",
    maxAttempts: schedule?.maxAttempts ?? 3,
    missedPolicy: schedule?.missedPolicy ?? "RUN_ONCE",
  });
  const set = (p: Partial<typeof form>) => setForm((f) => ({ ...f, ...p }));
  useEffect(() => {
    if (!schedule && !form.jobName && catalog.data?.[0]) set({ jobName: catalog.data[0].name, payload: JSON.stringify(catalog.data[0].example, null, 2) });
  }, [catalog.data]); // eslint-disable-line react-hooks/exhaustive-deps

  // live preview doubles as cron validation (the server's parser, not a client re-implementation)
  const [debounced, setDebounced] = useState(form);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(form), 300);
    return () => clearTimeout(t);
  }, [form]);
  const preview = useQuery({
    queryKey: ["cron-preview", debounced.cronExpression, debounced.timezone],
    queryFn: () => get<{ upcoming: string[] }>("/schedules/preview", { cron: debounced.cronExpression, timezone: debounced.timezone }),
    retry: false,
    enabled: !!debounced.cronExpression.trim(),
  });

  let payloadError: string | null = null;
  try {
    const v = JSON.parse(form.payload);
    if (typeof v !== "object" || !v || Array.isArray(v)) payloadError = "Payload must be a JSON object";
  } catch (e) {
    payloadError = (e as Error).message;
  }

  const save = useMutation({
    mutationFn: () => {
      const body = { ...form, payload: JSON.parse(form.payload) };
      return schedule ? patch<Schedule>(`/schedules/${schedule.id}`, body) : post<Schedule>("/schedules", body);
    },
    onSuccess: () => {
      toast.success(schedule ? "Schedule updated" : "Schedule created");
      void qc.invalidateQueries({ queryKey: ["schedules", projectId] });
      onClose();
    },
    onError: (e) => toast.error("Could not save schedule", errorMessage(e)),
  });

  return (
    <Dialog
      open
      onClose={onClose}
      wide
      title={schedule ? "Edit schedule" : "New schedule"}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={!form.name.trim() || !!payloadError || !!preview.error} onClick={() => save.mutate()}>
            {schedule ? "Save changes" : "Create schedule"}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="sc-name">
          <Input id="sc-name" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Nightly cleanup" />
        </Field>
        <Field label="Handler" htmlFor="sc-job">
          <Select id="sc-job" value={form.jobName} onChange={(e) => set({ jobName: e.target.value, payload: JSON.stringify(catalog.data?.find((c) => c.name === e.target.value)?.example ?? {}, null, 2) })}>
            {catalog.data?.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Cron expression" htmlFor="sc-cron" error={preview.error ? errorMessage(preview.error) : null} hint="minute hour day-of-month month day-of-week">
          <Input id="sc-cron" className="font-mono" value={form.cronExpression} onChange={(e) => set({ cronExpression: e.target.value })} aria-invalid={!!preview.error} />
        </Field>
        <Field label="Timezone" htmlFor="sc-tz">
          <Select id="sc-tz" value={form.timezone} onChange={(e) => set({ timezone: e.target.value })}>
            {[...new Set([form.timezone, ...TIMEZONES])].map((tz) => (
              <option key={tz}>{tz}</option>
            ))}
          </Select>
        </Field>
        <div className="flex flex-wrap gap-1.5 sm:col-span-2">
          {PRESETS.map((p) => (
            <button key={p.cron} type="button" onClick={() => set({ cronExpression: p.cron })} className="rounded border border-line px-2 py-0.5 text-[13px] text-fg-2 hover:border-line-strong hover:text-fg">
              {p.label}
            </button>
          ))}
        </div>
        <div className="rounded-md border border-line bg-surface-2/60 p-3 sm:col-span-2">
          <p className="mb-1.5 text-[13px] font-medium text-fg-2">Next runs ({form.timezone})</p>
          {preview.data ? (
            <ol className="grid gap-0.5 font-mono text-[13px] text-fg-2 sm:grid-cols-2">
              {preview.data.upcoming.map((u) => (
                <li key={u}>{new Date(u).toLocaleString("en", { timeZone: form.timezone, weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}</li>
              ))}
            </ol>
          ) : (
            <p className="text-[13px] text-muted">{preview.error ? "Fix the expression to see upcoming runs." : "Calculating…"}</p>
          )}
        </div>
        <div className="sm:col-span-2">
          <Field label="Payload" htmlFor="sc-payload" error={payloadError}>
            <Textarea id="sc-payload" rows={5} value={form.payload} spellCheck={false} onChange={(e) => set({ payload: e.target.value })} aria-invalid={!!payloadError} />
          </Field>
        </div>
        <Field label="Priority" htmlFor="sc-prio">
          <Select id="sc-prio" value={form.priority} onChange={(e) => set({ priority: e.target.value as Schedule["priority"] })}>
            {["CRITICAL", "HIGH", "NORMAL", "LOW"].map((p) => (
              <option key={p} value={p}>
                {p.toLowerCase()}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="If runs were missed (scheduler down)" htmlFor="sc-missed">
          <Select id="sc-missed" value={form.missedPolicy} onChange={(e) => set({ missedPolicy: e.target.value as "SKIP" | "RUN_ONCE" })}>
            <option value="RUN_ONCE">Run once to catch up</option>
            <option value="SKIP">Skip missed runs</option>
          </Select>
        </Field>
      </div>
    </Dialog>
  );
}
