import { ArrowRight, ChevronRight, Info } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { PageHeader } from "@/components/layout/AppShell";
import { cn } from "@/components/ui/cn";
import { Card, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Segmented } from "@/components/ui/form";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { duration, num, pct } from "@/lib/format";
import { useJobSeries, useOverview } from "@/lib/queries";
import type { Range } from "@/lib/types";

const RANGES: { value: Range; label: string }[] = [
  { value: "1h", label: "1h" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
  { value: "30d", label: "30d" },
];
const HOURS: Record<Range, number> = { "1h": 1, "24h": 24, "7d": 168, "30d": 720 };

function Stage({ label, value, sub, tone, to }: { label: string; value: string; sub: string; tone: string; to?: string }) {
  const body = (
    <>
      <div className="flex items-center gap-2">
        <span className={cn("size-2 rounded-full", tone)} aria-hidden />
        <span className="text-[12px] font-medium text-muted">{label}</span>
      </div>
      <p className="mt-2 text-[26px] leading-none font-semibold tracking-[-0.02em] tabular-nums">{value}</p>
      <p className="mt-1.5 text-[12px] text-muted">{sub}</p>
    </>
  );
  return to ? (
    <Link to={to} className="block min-w-0 flex-1 rounded-lg border border-line bg-surface px-4 py-3.5 transition-colors hover:border-line-strong">
      {body}
    </Link>
  ) : (
    <div className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-4 py-3.5">{body}</div>
  );
}

const Arrow = () => <ChevronRight className="hidden size-4 shrink-0 self-center text-line-strong lg:block" aria-hidden />;

export default function Queues() {
  const [range, setRange] = useState<Range>("24h");
  const overview = useOverview(range);
  const series = useJobSeries(range);
  const o = overview.data;
  const rows = series.data?.byName ?? [];

  return (
    <>
      <PageHeader
        title="Queues"
        description="Jobs move from delayed to ready to running. The ready queue is ordered by priority deadline, so urgent work goes first without starving low-priority jobs."
        actions={<Segmented label="Time range" value={range} onChange={setRange} options={RANGES} />}
      />

      {overview.error ? (
        <Card>
          <ErrorState error={overview.error} retry={() => overview.refetch()} />
        </Card>
      ) : (
        <section aria-label="Dispatch pipeline" className="mb-4">
          <h2 className="eyebrow mb-2">Pipeline · this project</h2>
          {!o ? (
            <Skeleton className="h-[98px] rounded-lg" />
          ) : (
            <div className="flex flex-col gap-2 lg:flex-row lg:items-stretch">
              <Stage label="Delayed" value={num(o.queue.projectDelayed)} sub="waiting for run time or backoff" tone="bg-sched" to="/app/schedules" />
              <Arrow />
              <Stage label="Ready" value={num(o.queue.projectReady)} sub="eligible, waiting for a free slot" tone="bg-warn" to="/app/jobs?status=QUEUED,RETRYING" />
              <Arrow />
              <Stage label="Running" value={num(o.active.running)} sub={`${o.workers.busySlots}/${o.workers.capacity} worker slots busy`} tone="bg-run" to="/app/jobs?status=RUNNING" />
              <Arrow />
              <Stage label={`Finished · ${range}`} value={num(o.jobs.completed + o.jobs.failed)} sub={`${num(o.jobs.completed)} completed · ${num(o.jobs.failed)} failed`} tone="bg-ok" to="/app/jobs?status=COMPLETED" />
            </div>
          )}
          {o && (
            <p className="mt-2 flex items-start gap-1.5 text-[12px] text-muted">
              <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>
                Redis dispatch index across all projects: <span className="font-medium text-fg-2 tabular-nums">{num(o.queue.globalReady)}</span> ready,{" "}
                <span className="font-medium text-fg-2 tabular-nums">{num(o.queue.globalDelayed)}</span> delayed. Postgres is the source of truth; the index is rebuilt from it if Redis is lost.
              </span>
            </p>
          )}
        </section>
      )}

      <Card
        title="Job types"
        padded={false}
        actions={<span className="text-[12px] text-muted">submitted in the last {range} · top 12 by volume</span>}
      >
        {series.error ? (
          <ErrorState error={series.error} retry={() => series.refetch()} />
        ) : !series.data ? (
          <div className="space-y-2 p-4">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-9" />)}</div>
        ) : rows.length === 0 ? (
          <EmptyState title="No jobs in this range" description="Pick a longer range, or submit a job to see it here." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Job type</Th>
                <Th className="text-right">Submitted</Th>
                <Th className="w-[28%]">Outcome</Th>
                <Th className="text-right">Failure rate</Th>
                <Th className="text-right">Avg run</Th>
                <Th className="text-right">Completed / h</Th>
                <Th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const open = Math.max(0, r.total - r.completed - r.failed);
                return (
                  <Tr key={r.name}>
                    <Td>
                      <Link to={`/app/jobs?name=${encodeURIComponent(r.name)}`} className="font-mono text-[12.5px] font-medium hover:text-accent-text">
                        {r.name}
                      </Link>
                    </Td>
                    <Td className="text-right">{num(r.total)}</Td>
                    <Td>
                      <div className="flex h-1.5 min-w-32 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`${r.completed} completed, ${r.failed} failed, ${open} open or cancelled`}>
                        <span className="h-full bg-ok" style={{ width: `${(r.completed / Math.max(1, r.total)) * 100}%` }} />
                        <span className="h-full bg-err" style={{ width: `${(r.failed / Math.max(1, r.total)) * 100}%` }} />
                        <span className="h-full bg-line-strong" style={{ width: `${(open / Math.max(1, r.total)) * 100}%` }} />
                      </div>
                      <p className="mt-1 text-[11.5px] text-muted tabular-nums" aria-hidden>
                        <span className="text-ok">{num(r.completed)}</span> · <span className={r.failed ? "text-err" : undefined}>{num(r.failed)}</span> · {num(open)} open or cancelled
                      </p>
                    </Td>
                    <Td className={cn("text-right", r.failureRate > 0.1 ? "text-err" : "text-fg-2")}>{pct(r.failureRate, 1)}</Td>
                    <Td className="text-right text-fg-2">{duration(r.avgDurationMs)}</Td>
                    <Td className="text-right text-fg-2">{(r.completed / HOURS[range]).toFixed(r.completed / HOURS[range] < 10 ? 1 : 0)}</Td>
                    <Td>
                      <Link to={`/app/jobs?name=${encodeURIComponent(r.name)}`} aria-label={`View ${r.name} jobs`} className="text-muted hover:text-fg">
                        <ArrowRight className="size-3.5" />
                      </Link>
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
