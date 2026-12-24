import { AlertTriangle, ArrowRight, CheckCircle2, CircleSlash, KeyRound, Play, Terminal, XOctagon } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { ChartLegend, LATENCY_LEGEND, LatencyChart, Sparkline, THROUGHPUT_LEGEND, ThroughputChart, UtilizationChart } from "@/components/charts";
import { JobTicket, StockChip } from "@/components/ticket";
import { CodeBlock } from "@/components/ui/code";
import { cn } from "@/components/ui/cn";
import { Card, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Segmented } from "@/components/ui/form";
import { TONE_BG, statusInfo } from "@/components/ui/status";
import { duration, num, pct, timeAgo } from "@/lib/format";
import { systemHealth, type HealthLevel } from "@/lib/health";
import { useJobCounts, useJobSeries, useJobs, useOverview, useWorkerSeries } from "@/lib/queries";
import type { Overview, Range } from "@/lib/types";
import { NewJobButton, TICKET_GRID } from "./Jobs";

const RANGES: { value: Range; label: string }[] = [
  { value: "1h", label: "1h" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
  { value: "30d", label: "30d" },
];

const HEALTH_ICON: Record<HealthLevel, { icon: typeof CheckCircle2; tone: string }> = {
  ok: { icon: CheckCircle2, tone: "text-ok" },
  idle: { icon: CircleSlash, tone: "text-muted" },
  warn: { icon: AlertTriangle, tone: "text-warn" },
  err: { icon: XOctagon, tone: "text-err" },
};

/** The answer to "is everything fine?", set as the loudest thing on the page. */
function HealthBanner({ o, dlq, updatedAt }: { o: Overview; dlq: number; updatedAt: number }) {
  const h = systemHealth(o);
  const s = HEALTH_ICON[h.level];
  const facts = [
    { label: "Ready", value: num(o.queue.projectReady), to: "/app/queues" },
    { label: "Running", value: num(o.active.running), to: "/app/jobs?status=RUNNING" },
    { label: "Dead-lettered", value: num(dlq), to: "/app/dead-letter", tone: dlq ? "text-err" : undefined },
  ];
  return (
    <section aria-label="System health" className="animate-enter mb-7 flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
      <div role="status" className="min-w-0 max-w-[820px]">
        <p className="display text-[clamp(38px,5.6vw,72px)] text-balance">{h.title}</p>
        <p className="mt-3 flex items-start gap-2 text-[17px] text-fg-2">
          <s.icon className={cn("mt-[3px] size-5 shrink-0", s.tone)} strokeWidth={2.5} aria-hidden />
          <span>
            {h.detail} <span className="text-muted" title={new Date(updatedAt).toLocaleString()}>Updated {timeAgo(new Date(updatedAt))}.</span>
          </span>
        </p>
      </div>
      <dl className="flex gap-8">
        {facts.map((f) => (
          <div key={f.label} className="flex flex-col-reverse">
            <dt className="mt-1 text-[14px] text-fg-2">{f.label}</dt>
            <dd>
              <Link to={f.to} aria-label={`${f.value} ${f.label.toLowerCase()} jobs`} className={cn("display text-[34px] tabular-nums hover:text-accent-text", f.tone)}>
                {f.value}
              </Link>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** A figure printed on a block of coloured stock. Ink and paper are the same in both themes. */
function Metric({ label, value, sub, stock, flag, children, className, big }: { label: string; value: React.ReactNode; sub?: React.ReactNode; stock?: string; flag?: boolean; children?: React.ReactNode; className?: string; big?: boolean }) {
  return (
    <div data-stock={stock} className={cn("flex min-w-0 flex-col justify-between gap-4 rounded-[8px] p-5", stock ? "on-stock" : "floor", className)}>
      <div className="min-w-0">
        <p className="subhead flex items-center gap-2 text-[18px]">
          {label}
          {flag && <AlertTriangle className="size-4" strokeWidth={2.5} aria-label="Needs attention" />}
        </p>
        <p className={cn("display mt-2 tabular-nums", big ? "text-[clamp(64px,9vw,116px)] text-butter" : "text-[54px]")}>{value}</p>
        {sub && <p className="mt-2 text-[15px] text-fg-2">{sub}</p>}
      </div>
      {children}
    </div>
  );
}

/** Proportional bar of named segments, with an accessible text equivalent. */
function SegmentBar({ parts, label }: { parts: { label: string; value: number; className: string }[]; label: string }) {
  const total = parts.reduce((n, p) => n + p.value, 0);
  return (
    <div>
      <div className="flex h-3 gap-0.5 overflow-hidden rounded-[2px] bg-ink/12" role="img" aria-label={`${label}: ${parts.map((p) => `${p.value} ${p.label}`).join(", ")}`}>
        {total > 0 && parts.map((p) => p.value > 0 && <span key={p.label} className={cn("h-full transition-[width] duration-500", p.className)} style={{ width: `${(p.value / total) * 100}%` }} />)}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[14px] text-fg-2" aria-hidden>
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-1.5">
            <span className={cn("size-2.5", p.className)} />
            <span className="tabular-nums">{num(p.value)}</span> {p.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Onboarding() {
  const origin = window.location.origin;
  return (
    <Card title="Send your first job" className="mb-4">
      <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        <ol className="space-y-4 text-[14px]">
          <li className="flex gap-3">
            <KeyRound className="mt-0.5 size-4 text-muted" />
            <div>
              <p className="font-medium">Create an API key</p>
              <Link to="/app/settings" className="text-accent-text hover:underline">
                Settings → API keys
              </Link>
            </div>
          </li>
          <li className="flex gap-3">
            <Terminal className="mt-0.5 size-4 text-muted" />
            <div>
              <p className="font-medium">Submit a job</p>
              <p className="text-muted">With cURL, the TypeScript SDK, or “New job” above.</p>
            </div>
          </li>
          <li className="flex gap-3">
            <Play className="mt-0.5 size-4 text-muted" />
            <div>
              <p className="font-medium">Watch it run</p>
              <p className="text-muted">This page updates live as workers pick it up.</p>
            </div>
          </li>
        </ol>
        <CodeBlock
          lang="shell"
          code={`curl -X POST ${origin.replace(":5173", ":4000")}/api/v1/jobs \\
  -H "Authorization: Bearer $FLOWFORGE_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"name":"email.send","payload":{"to":"ada@example.com","subject":"Hello"},"priority":"high"}'`}
        />
      </div>
    </Card>
  );
}

const OUTCOMES = ["COMPLETED", "FAILED", "DEAD_LETTERED", "CANCELLED", "RUNNING", "RETRYING", "QUEUED", "CREATED"];

function OutcomeMix({ byStatus, total }: { byStatus: Record<string, number>; total: number }) {
  const rows = OUTCOMES.map((s) => ({ s, n: byStatus[s] ?? 0 })).filter((r) => r.n > 0);
  if (!rows.length) return <p className="py-10 text-center text-[14px] text-muted">No jobs in this range.</p>;
  return (
    <ul className="space-y-2.5">
      {rows.map(({ s, n }) => (
        <li key={s}>
          <Link to={`/app/jobs?status=${s}`} className="group block">
            <div className="flex items-center justify-between text-[15px]">
              <span className="flex items-center gap-2 text-fg-2 group-hover:text-fg">
                                {statusInfo(s).label}
              </span>
              <span className="tabular-nums">
                {num(n)} <span className="ml-1 inline-block w-12 text-right text-muted">{pct(n / total, 1)}</span>
              </span>
            </div>
            <div className="mt-1.5 h-2.5 overflow-hidden rounded-[2px] bg-surface-2">
              <div className={cn("h-full rounded-[2px] transition-[width] duration-500", TONE_BG[statusInfo(s).tone])} style={{ width: `${Math.max(1, (n / total) * 100)}%` }} />
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function LatestTickets() {
  const jobs = useJobs({}, null, 6);
  const rows = jobs.data?.data ?? [];
  return (
    <section aria-label="Latest tickets" className="mb-6">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="subhead text-[24px]">Latest tickets</h2>
        <Link to="/app/jobs" className="inline-flex items-center gap-1 text-[15px] font-semibold text-accent-text hover:underline">
          All jobs <ArrowRight className="size-4" />
        </Link>
      </div>
      {jobs.error ? (
        <Card>
          <ErrorState error={jobs.error} retry={() => jobs.refetch()} />
        </Card>
      ) : !jobs.data ? (
        <div className={TICKET_GRID}>{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-[124px]" />)}</div>
      ) : rows.length === 0 ? (
        <Card>
          <p className="py-6 text-center text-muted">Nothing has run yet. The first job you submit prints its ticket here.</p>
        </Card>
      ) : (
        <ul className={TICKET_GRID}>
          {rows.map((j) => (
            <li key={j.id} className="animate-deal min-w-0">
              <JobTicket job={j} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function Dashboard() {
  const [range, setRange] = useState<Range>("24h");
  const overview = useOverview(range);
  const series = useJobSeries(range);
  const workers = useWorkerSeries(range);
  const counts = useJobCounts();
  const o = overview.data;
  const s = series.data?.series ?? [];

  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="subhead text-[24px]">Overview</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented label="Time range" value={range} onChange={setRange} options={RANGES} />
          <NewJobButton />
        </div>
      </div>

      {overview.error ? (
        <Card>
          <ErrorState error={overview.error} retry={() => overview.refetch()} />
        </Card>
      ) : (
        <>
          {o ? <HealthBanner o={o} dlq={counts.data?.DEAD_LETTERED ?? 0} updatedAt={overview.dataUpdatedAt} /> : <Skeleton className="mb-7 h-[110px] rounded-[8px]" />}
          {o && o.jobs.total === 0 && o.active.total === 0 && <Onboarding />}

          <section aria-label="Key metrics" className="mb-7 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-[1.45fr_1fr_1fr]">
            {!o ? (
              Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className={cn("h-[200px] rounded-[8px]", i === 0 && "sm:col-span-2 xl:col-span-1 xl:row-span-2 xl:h-full")} />)
            ) : (
              <>
                <Metric big className="sm:col-span-2 xl:col-span-1 xl:row-span-2" label="Success rate" flag={o.jobs.successRate != null && o.jobs.successRate < 0.9} value={pct(o.jobs.successRate)} sub={`${num(o.jobs.completed)} completed and ${num(o.jobs.failed)} failed or dead-lettered in the last ${range}`}>
                  <div>
                    <Sparkline values={s.map((b) => b.succeeded)} color="var(--butter)" fluid height={56} label="Successful executions over time" />
                    <dl aria-label="Execution statistics" className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-line pt-4 sm:grid-cols-4 xl:grid-cols-2">
                      {[
                        ["Avg execution", duration(o.executions.avgDurationMs)],
                        ["p95 execution", duration(o.executions.p95DurationMs)],
                        ["Avg queue wait", duration(o.executions.avgQueueLatencyMs)],
                        ["Delayed jobs", num(o.queue.projectDelayed)],
                      ].map(([k, v]) => (
                        <div key={k}>
                          <dt className="text-[14px] text-muted">{k}</dt>
                          <dd className="display-narrow text-[24px] tabular-nums">{v}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                </Metric>
                <Metric stock="data" className="sm:col-span-2" label="Jobs submitted" value={num(o.jobs.total)} sub={`in the last ${range}`}>
                  <Sparkline values={s.map((b) => b.created)} color="var(--ink)" fluid height={44} label="Submissions over time" />
                </Metric>
                <Metric stock="image" label="In flight" value={num(o.active.total)} sub={`queue p95 wait ${duration(o.executions.p95QueueLatencyMs)}`}>
                  <SegmentBar
                    label="In-flight jobs"
                    parts={[
                      { label: "running", value: o.active.running, className: "bg-run" },
                      { label: "queued", value: o.active.queued, className: "bg-warn" },
                      { label: "retrying", value: o.active.retrying, className: "bg-sched" },
                    ]}
                  />
                </Metric>
                <Metric stock="email" label="Workers online" flag={o.workers.online === 0 || o.workers.unhealthy > 0} value={num(o.workers.online)} sub={`${o.workers.busySlots}/${o.workers.capacity} slots busy${o.workers.unhealthy ? ` · ${o.workers.unhealthy} unhealthy` : ""}`}>
                  <div className="flex flex-wrap gap-[3px]" role="img" aria-label={`${o.workers.capacity ? Math.round((o.workers.busySlots / o.workers.capacity) * 100) : 0}% of worker slots busy`}>
                    {Array.from({ length: Math.min(o.workers.capacity, 40) }, (_, i) => (
                      <span key={i} className={cn("h-5 w-3 rounded-[2px] transition-colors", i < o.workers.busySlots ? "bg-ink" : "shadow-[inset_0_0_0_1.5px_var(--line-strong)]")} />
                    ))}
                  </div>
                </Metric>
              </>
            )}
          </section>

          <LatestTickets />

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_340px]">
            <Card title="Throughput" actions={<ChartLegend items={THROUGHPUT_LEGEND} />}>
              {series.error ? <ErrorState error={series.error} retry={() => series.refetch()} /> : series.data ? <ThroughputChart data={series.data.series} range={range} height={270} /> : <Skeleton className="h-[270px]" />}
              <p className="mt-2 text-[12.5px] text-muted">Per {series.data?.bucket ?? "bucket"}. Failed attempts include ones that were later retried.</p>
            </Card>
            <Card title="Job outcomes" actions={<span className="text-[13px] text-muted">last {range}</span>}>
              {o ? <OutcomeMix byStatus={o.jobs.byStatus} total={o.jobs.total} /> : <Skeleton className="h-48" />}
            </Card>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card title="Latency" actions={<ChartLegend items={LATENCY_LEGEND} />}>
              {series.data ? <LatencyChart data={series.data.series} range={range} /> : <Skeleton className="h-[200px]" />}
            </Card>
            <Card
              title="Worker utilization"
              actions={
                <Link to="/app/workers" className="inline-flex items-center gap-1 text-[15px] font-semibold text-accent-text hover:underline">
                  Fleet <ArrowRight className="size-3" />
                </Link>
              }
            >
              {workers.data ? <UtilizationChart data={workers.data.series} range={range} height={200} /> : <Skeleton className="h-[200px]" />}
            </Card>
          </div>

          <div className="mt-4">
            <Card
              title="Busiest job types"
              padded={false}
              actions={
                <Link to="/app/queues" className="inline-flex items-center gap-1 text-[15px] font-semibold text-accent-text hover:underline">
                  Queues <ArrowRight className="size-3" />
                </Link>
              }
            >
              {!series.data ? (
                <Skeleton className="m-4 h-40" />
              ) : series.data.byName.length === 0 ? (
                <p className="px-4 py-10 text-center text-[14px] text-muted">No jobs in this range.</p>
              ) : (
                <table className="w-full text-[15px]">
                  <thead>
                    <tr className="text-left">
                      <th className="eyebrow px-5 py-2">Job</th>
                      <th className="eyebrow px-3 py-2 text-right">Runs</th>
                      <th className="eyebrow px-3 py-2 text-right max-sm:hidden">Avg</th>
                      <th className="eyebrow w-[24%] px-5 py-2">Failures</th>
                    </tr>
                  </thead>
                  <tbody>
                    {series.data.byName.slice(0, 7).map((r) => (
                      <tr key={r.name} className="border-t border-line">
                        <td className="px-5 py-2.5 [overflow-wrap:anywhere]">
                          <StockChip name={r.name} className="mr-3 size-8 align-middle" />
                          <Link to={`/app/jobs?name=${encodeURIComponent(r.name)}`} className="font-semibold hover:text-accent-text">
                            {r.name}
                          </Link>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{num(r.total)}</td>
                        <td className="px-3 py-2 text-right text-fg-2 tabular-nums max-sm:hidden">{duration(r.avgDurationMs)}</td>
                        <td className="px-5 py-2.5">
                          <div className="flex items-center gap-2">
                            <div className="h-2 flex-1 overflow-hidden rounded-[2px] bg-surface-2">
                              <div className="h-full rounded-[2px] bg-[var(--chart-err)]" style={{ width: `${Math.min(100, r.failureRate * 100)}%` }} />
                            </div>
                            <span className={cn("w-10 text-right text-[14px] tabular-nums", r.failureRate > 0.1 ? "text-err" : "text-muted")}>{pct(r.failureRate, 0)}</span>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </div>
        </>
      )}
    </>
  );
}
