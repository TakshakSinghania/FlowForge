import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { PageHeader } from "@/components/layout/AppShell";
import { Glyph, RackTicket, StockChip, stockOf } from "@/components/ticket";
import { cn } from "@/components/ui/cn";
import { Card, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Segmented } from "@/components/ui/form";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { duration, num, pct, shortId, timeAgo } from "@/lib/format";
import { useDelayedJobs, useJobs, useJobSeries, useOverview, useWorkers } from "@/lib/queries";
import type { Range, WorkerInfo } from "@/lib/types";
import { NewJobButton } from "./Jobs";

const RANGES: { value: Range; label: string }[] = [
  { value: "1h", label: "1h" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
  { value: "30d", label: "30d" },
];
const HOURS: Record<Range, number> = { "1h": 1, "24h": 24, "7d": 168, "30d": 720 };

function Station({ label, value, sub, to, children }: { label: string; value: string; sub: string; to: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <Link to={to} className="group block rounded-[4px]">
        <p className="subhead text-[19px] group-hover:text-accent-text">{label}</p>
        <p className="display mt-1.5 text-[52px] tabular-nums">{value}</p>
        <p className="mt-1.5 text-[14px] text-muted">{sub}</p>
      </Link>
      <div className="mt-5 flex items-end sm:min-h-[150px]">{children}</div>
    </div>
  );
}

/** Outline of a ticket that isn't there, so an idle station still shows what belongs in it. */
const Vacant = ({ children }: { children: React.ReactNode }) => (
  <div className="flex items-end gap-3">
    <span className="h-[128px] w-[84px] shrink-0 rounded-[4px] border-2 border-dashed border-line-strong" aria-hidden />
    <span className="max-w-28 pb-1 text-[14px] text-muted">{children}</span>
  </div>
);

type Racked = { id: string; name: string; status: string };

/** Tickets standing in line, overlapped so a long queue looks long. First to go is on the right, on top, next to the workers. */
function Rack({ jobs, total, show = 8, width = 290 }: { jobs: Racked[]; total: number; show?: number; width?: number }) {
  const shown = jobs.slice(0, show);
  const step = shown.length > 1 ? Math.min(56, (width - 84) / (shown.length - 1)) : 0;
  return (
    <div className="min-w-0">
      <ul className="relative flex h-[128px]">
        {shown.reverse().map((j, i) => (
          <li key={j.id} className="ticket-cut animate-deal" style={{ marginLeft: i ? step - 84 : 0 }}>
            <RackTicket job={j} />
          </li>
        ))}
      </ul>
      {total > shown.length && <p className="mt-2 text-[14px] text-muted">and {num(total - shown.length)} more behind</p>}
    </div>
  );
}

/** One worker: a row of slots, each holding the ticket it is running. Slots taken by other projects are shown filled but blank. */
export function Bench({ worker: w }: { worker: WorkerInfo }) {
  const others = Math.max(0, w.activeJobs - w.currentJobs.length);
  const free = Math.max(0, Math.min(w.concurrency, 24) - w.currentJobs.length - others);
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={`${w.name}: ${w.activeJobs} of ${w.concurrency} slots busy`}>
      {w.currentJobs.map((j) => (
        <Link
          key={j.id}
          to={`/app/jobs/${j.id}`}
          aria-label={`${j.name} ${shortId(j.id)}, running, started ${timeAgo(j.startedAt)}`}
          title={`${j.name}, started ${timeAgo(j.startedAt)}`}
          data-stock={stockOf(j.name)}
          className="animate-deal grid h-[52px] w-10 place-items-center rounded-[3px] bg-linear-to-b from-stock-deep from-30% to-stock to-30% text-ink transition-transform hover:-translate-y-1"
        >
          <Glyph name={j.name} className="animate-soft-pulse mt-2.5 size-5" />
        </Link>
      ))}
      {Array.from({ length: others }, (_, i) => (
        <span key={`o${i}`} title="Running a job from another project" className="h-[52px] w-10 rounded-[3px] bg-line-strong" />
      ))}
      {Array.from({ length: free }, (_, i) => (
        <span key={`f${i}`} className="h-[52px] w-10 rounded-[3px] border-2 border-dashed border-line-strong/80" />
      ))}
    </div>
  );
}

/** The latest finished tickets, held like a hand of cards. */
function Hand({ jobs }: { jobs: Racked[] }) {
  const mid = (jobs.length - 1) / 2;
  return (
    <ul className="relative h-[146px] w-full max-w-[240px]">
      {jobs.map((j, i) => (
        <li key={j.id} className="ticket-cut absolute bottom-0 left-[calc(50%-42px)]" style={{ transform: `translateX(${(i - mid) * 29}px) translateY(${Math.abs(i - mid) ** 2 * 3}px) rotate(${(i - mid) * 6}deg)`, transformOrigin: "50% 120%" }}>
          <RackTicket job={j} />
        </li>
      ))}
    </ul>
  );
}

export default function Queues() {
  const [range, setRange] = useState<Range>("24h");
  const overview = useOverview(range);
  const series = useJobSeries(range);
  const delayed = useDelayedJobs();
  const retrying = useJobs({ status: ["RETRYING"], sort: "createdAt" }, null, 50);
  const waiting = useJobs({ status: ["QUEUED", "RETRYING"], sort: "createdAt" }, null, 50);
  const finished = useJobs({ status: ["COMPLETED", "FAILED", "DEAD_LETTERED"] }, null, 5);
  const workers = useWorkers(false);
  const o = overview.data;
  const rows = series.data?.byName ?? [];
  const biggest = Math.max(1, ...rows.map((r) => r.total));
  const due = (j: { availableAt: string }) => new Date(j.availableAt).getTime() <= Date.now();
  const ready = (waiting.data?.data ?? []).filter(due);
  // the count covers scheduled jobs and retries in backoff, so the tickets do too, soonest first
  const later = [...(delayed.data ?? []), ...(retrying.data?.data ?? []).filter((j) => !due(j))].sort((a, b) => a.availableAt.localeCompare(b.availableAt));
  const done = finished.data?.data ?? [];

  return (
    <>
      <PageHeader
        title="Queues"
        description="Urgent jobs go first, but every job’s turn comes: the line is ordered by priority deadline, so low priority never starves."
        actions={
          <>
            <Segmented label="Time range" value={range} onChange={setRange} options={RANGES} />
            <NewJobButton />
          </>
        }
      />

      {overview.error ? (
        <Card>
          <ErrorState error={overview.error} retry={() => overview.refetch()} />
        </Card>
      ) : !o ? (
        <Skeleton className="mb-6 h-[340px] rounded-[8px]" />
      ) : (
        <section aria-label="Dispatch pipeline" className="floor mb-6 overflow-hidden rounded-[8px] px-5 pt-6 pb-5 sm:px-7">
          <div className="grid gap-x-8 gap-y-9 sm:grid-cols-2 xl:grid-cols-[1fr_1.35fr_1.35fr_1.1fr]">
            <Station label="Delayed" value={num(o.queue.projectDelayed)} sub="waiting for run time or backoff" to="/app/schedules">
              {later.length ? <Rack jobs={later} total={o.queue.projectDelayed} show={4} width={190} /> : <Vacant>{o.queue.projectDelayed ? "Due any moment" : "Nothing set for later"}</Vacant>}
            </Station>
            <Station label="Ready" value={num(o.queue.projectReady)} sub="in line for a free slot" to="/app/jobs?status=QUEUED,RETRYING">
              {ready.length ? <Rack jobs={ready} total={o.queue.projectReady} /> : <Vacant>The line is empty</Vacant>}
            </Station>
            <Station label="Running" value={num(o.active.running)} sub={`${o.workers.busySlots}/${o.workers.capacity} worker slots busy`} to="/app/jobs?status=RUNNING">
              <div className="flex w-full flex-col gap-3">
                {workers.data?.length ? workers.data.slice(0, 3).map((w) => <Bench key={w.id} worker={w} />) : <Vacant>No workers online</Vacant>}
                {(workers.data?.length ?? 0) > 3 && (
                  <Link to="/app/workers" className="text-[14px] text-muted hover:text-fg">
                    and {workers.data!.length - 3} more workers
                  </Link>
                )}
              </div>
            </Station>
            <Station label={`Finished in ${range}`} value={num(o.jobs.completed + o.jobs.failed)} sub={`${num(o.jobs.completed)} completed, ${num(o.jobs.failed)} failed`} to="/app/jobs?status=COMPLETED">
              {done.length ? <Hand jobs={done} /> : <Vacant>Nothing finished yet</Vacant>}
            </Station>
          </div>
          <p className="mt-6 border-t border-line pt-4 text-[14px] text-muted">
            Across all projects, Redis holds <span className="font-bold text-fg tabular-nums">{num(o.queue.globalReady)}</span> ready and <span className="font-bold text-fg tabular-nums">{num(o.queue.globalDelayed)}</span> delayed. Postgres is the source of truth; the index is rebuilt from it if Redis is lost.
          </p>
        </section>
      )}

      <Card title="Job types" padded={false} actions={<span className="text-[14px] text-muted">submitted in the last {range}, top 12 by volume</span>}>
        {series.error ? (
          <ErrorState error={series.error} retry={() => series.refetch()} />
        ) : !series.data ? (
          <div className="space-y-2 p-5">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-10" />)}</div>
        ) : rows.length === 0 ? (
          <EmptyState title="No jobs in this range" description="Pick a longer range, or submit a job to see it here." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Job type</Th>
                <Th className="w-[34%]">Volume and outcome</Th>
                <Th className="text-right">Submitted</Th>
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
                    <Td className="h-16">
                      <span className="flex items-center gap-3">
                        <StockChip name={r.name} className="size-10" />
                        <Link to={`/app/jobs?name=${encodeURIComponent(r.name)}`} className="display-narrow text-[19px] hover:text-accent-text">
                          {r.name}
                        </Link>
                      </span>
                    </Td>
                    <Td>
                      <div className="flex h-4 min-w-32 gap-0.5" role="img" aria-label={`${r.completed} completed, ${r.failed} failed, ${open} open or cancelled`} style={{ width: `${Math.max(4, (r.total / biggest) * 100)}%` }}>
                        {r.completed > 0 && <span className="rounded-[2px] bg-[var(--chart-ok)]" style={{ flexGrow: r.completed }} />}
                        {r.failed > 0 && <span className="rounded-[2px] bg-[var(--chart-err)]" style={{ flexGrow: r.failed }} />}
                        {open > 0 && <span className="rounded-[2px] bg-line-strong" style={{ flexGrow: open }} />}
                      </div>
                      <p className="mt-1 text-[13px] text-muted tabular-nums" aria-hidden>
                        {num(r.completed)} completed{r.failed > 0 && `, ${num(r.failed)} failed`}
                        {open > 0 && `, ${num(open)} open or cancelled`}
                      </p>
                    </Td>
                    <Td className="text-right text-[17px] font-bold">{num(r.total)}</Td>
                    <Td className={cn("text-right", r.failureRate > 0.1 ? "font-bold text-err" : "text-fg-2")}>{pct(r.failureRate, 1)}</Td>
                    <Td className="text-right text-fg-2">{duration(r.avgDurationMs)}</Td>
                    <Td className="text-right text-fg-2">{(r.completed / HOURS[range]).toFixed(r.completed / HOURS[range] < 10 ? 1 : 0)}</Td>
                    <Td>
                      <Link to={`/app/jobs?name=${encodeURIComponent(r.name)}`} aria-label={`View ${r.name} jobs`} className="text-muted hover:text-fg">
                        <ArrowRight className="size-4" />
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
