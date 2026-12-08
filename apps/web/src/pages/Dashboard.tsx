import { AlertTriangle, ArrowRight, CheckCircle2, CircleSlash, KeyRound, Play, Terminal, XOctagon } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { ChartLegend, LATENCY_LEGEND, LatencyChart, Sparkline, THROUGHPUT_LEGEND, ThroughputChart, UtilizationChart } from "@/components/charts";
import { PageHeader } from "@/components/layout/AppShell";
import { CodeBlock } from "@/components/ui/code";
import { cn } from "@/components/ui/cn";
import { Card, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Segmented } from "@/components/ui/form";
import { StatusBadge, TONE_BG, statusInfo } from "@/components/ui/status";
import { duration, num, pct, timeAgo } from "@/lib/format";
import { systemHealth, type HealthLevel } from "@/lib/health";
import { useJobCounts, useJobSeries, useJobs, useOverview, useWorkerSeries } from "@/lib/queries";
import type { Overview, Range } from "@/lib/types";
import { NewJobButton } from "./Jobs";

const RANGES: { value: Range; label: string }[] = [
  { value: "1h", label: "1h" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
  { value: "30d", label: "30d" },
];

const HEALTH_STYLE: Record<HealthLevel, { icon: typeof CheckCircle2; box: string; icon_: string }> = {
  ok: { icon: CheckCircle2, box: "border-line bg-surface", icon_: "text-ok" },
  idle: { icon: CircleSlash, box: "border-line bg-surface", icon_: "text-muted" },
  warn: { icon: AlertTriangle, box: "border-warn/35 bg-warn/[0.06]", icon_: "text-warn" },
  err: { icon: XOctagon, box: "border-err/35 bg-err/[0.06]", icon_: "text-err" },
};

function HealthBanner({ o, dlq, updatedAt }: { o: Overview; dlq: number; updatedAt: number }) {
  const h = systemHealth(o);
  const s = HEALTH_STYLE[h.level];
  const facts = [
    { label: "Ready", value: num(o.queue.projectReady), to: "/app/queues" },
    { label: "Running", value: num(o.active.running), to: "/app/jobs?status=RUNNING" },
    { label: "Dead-lettered", value: num(dlq), to: "/app/dead-letter", tone: dlq ? "text-err" : undefined },
  ];
  return (
    <section aria-label="System health" className={cn("animate-enter mb-4 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-lg border px-4 py-3", s.box)}>
      <div role="status" className="flex min-w-[min(100%,280px)] flex-1 items-center gap-3">
        <s.icon className={cn("size-5 shrink-0", s.icon_)} aria-hidden />
        <div className="min-w-0">
          <p className="text-[13.5px] font-semibold">{h.title}</p>
          <p className="text-[12.5px] text-muted">{h.detail}</p>
        </div>
      </div>
      <dl className="flex items-center gap-5 text-[12.5px]">
        {facts.map((f) => (
          <div key={f.label}>
            <dt className="text-[11.5px] text-muted">{f.label}</dt>
            <dd>
              <Link to={f.to} aria-label={`${f.value} ${f.label.toLowerCase()} jobs`} className={cn("font-semibold tabular-nums hover:text-accent-text", f.tone)}>
                {f.value}
              </Link>
            </dd>
          </div>
        ))}
        <div className="hidden text-[11.5px] text-muted sm:block" title={new Date(updatedAt).toLocaleString()}>
          Updated {timeAgo(new Date(updatedAt))}
        </div>
      </dl>
    </section>
  );
}

function Metric({ label, value, sub, tone, children }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "ok" | "err" | "warn"; children?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col justify-between gap-3 bg-surface px-4 py-3.5">
      <div className="min-w-0">
        <p className="text-[12px] font-medium text-muted">{label}</p>
        <p className={cn("mt-1 text-[26px] leading-none font-semibold tracking-[-0.02em] tabular-nums", tone && { ok: "text-ok", err: "text-err", warn: "text-warn" }[tone])}>{value}</p>
        {sub && <p className="mt-1.5 text-[12px] text-muted">{sub}</p>}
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
      <div className="flex h-1.5 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`${label}: ${parts.map((p) => `${p.value} ${p.label}`).join(", ")}`}>
        {total > 0 && parts.map((p) => p.value > 0 && <span key={p.label} className={cn("h-full transition-[width] duration-500", p.className)} style={{ width: `${(p.value / total) * 100}%` }} />)}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-muted" aria-hidden>
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-1.5">
            <span className={cn("size-1.5 rounded-full", p.className)} />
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
      <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
        <ol className="space-y-4 text-[13px]">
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
  if (!rows.length) return <p className="py-10 text-center text-[13px] text-muted">No jobs in this range.</p>;
  return (
    <ul className="space-y-2.5">
      {rows.map(({ s, n }) => (
        <li key={s}>
          <Link to={`/app/jobs?status=${s}`} className="group block">
            <div className="flex items-center justify-between text-[12.5px]">
              <span className="flex items-center gap-2 text-fg-2 group-hover:text-fg">
                <span className={cn("size-2 rounded-[2px]", TONE_BG[statusInfo(s).tone])} />
                {statusInfo(s).label}
              </span>
              <span className="tabular-nums">
                {num(n)} <span className="ml-1 inline-block w-11 text-right text-muted">{pct(n / total, 1)}</span>
              </span>
            </div>
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-2">
              <div className={cn("h-full rounded-full transition-[width] duration-500", TONE_BG[statusInfo(s).tone])} style={{ width: `${Math.max(1, (n / total) * 100)}%` }} />
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function RecentActivity() {
  const jobs = useJobs({}, null, 8);
  const rows = jobs.data?.data ?? [];
  return (
    <Card
      title="Recent activity"
      padded={false}
      actions={
        <Link to="/app/jobs" className="inline-flex items-center gap-1 text-[12px] text-muted hover:text-fg">
          All jobs <ArrowRight className="size-3" />
        </Link>
      }
    >
      {jobs.error ? (
        <ErrorState error={jobs.error} retry={() => jobs.refetch()} />
      ) : !jobs.data ? (
        <div className="space-y-2 p-4">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-7" />)}</div>
      ) : rows.length === 0 ? (
        <p className="px-4 py-10 text-center text-[13px] text-muted">Nothing has run yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((j) => (
            <li key={j.id}>
              <Link to={`/app/jobs/${j.id}`} className="flex items-center gap-3 px-4 py-2 transition-colors hover:bg-surface-2/60">
                <span className="w-[112px] shrink-0">
                  <StatusBadge status={j.status} />
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]">{j.name}</span>
                <span className="hidden w-16 text-right text-[12px] text-muted tabular-nums sm:block">{j.durationMs != null ? duration(j.durationMs) : ""}</span>
                <span className="w-20 shrink-0 text-right text-[12px] text-muted">{timeAgo(j.createdAt)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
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
      <PageHeader
        title="Overview"
        description="Health, throughput and latency for this project."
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
      ) : (
        <>
          {o ? <HealthBanner o={o} dlq={counts.data?.DEAD_LETTERED ?? 0} updatedAt={overview.dataUpdatedAt} /> : <Skeleton className="mb-4 h-[62px] rounded-lg" />}
          {o && o.jobs.total === 0 && o.active.total === 0 && <Onboarding />}

          <section aria-label="Key metrics" className="mb-4 grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2 xl:grid-cols-4">
            {!o ? (
              Array.from({ length: 4 }, (_, i) => (
                <div key={i} className="bg-surface px-4 py-3.5">
                  <Skeleton className="h-3 w-20" />
                  <Skeleton className="mt-2.5 h-7 w-24" />
                  <Skeleton className="mt-4 h-5 w-full" />
                </div>
              ))
            ) : (
              <>
                <Metric label="Jobs submitted" value={num(o.jobs.total)} sub={`${num(o.jobs.completed)} completed in the last ${range}`}>
                  <Sparkline values={s.map((b) => b.created)} color="var(--chart-neutral)" fluid height={26} label="Submissions over time" />
                </Metric>
                <Metric label="Success rate" value={pct(o.jobs.successRate)} tone={o.jobs.successRate != null && o.jobs.successRate < 0.9 ? "warn" : undefined} sub={`${num(o.jobs.failed)} failed or dead-lettered`}>
                  <Sparkline values={s.map((b) => b.succeeded)} color="var(--ok)" fluid height={26} label="Successful executions over time" />
                </Metric>
                <Metric label="In flight" value={num(o.active.total)} sub={`queue p95 wait ${duration(o.executions.p95QueueLatencyMs)}`}>
                  <SegmentBar
                    label="In-flight jobs"
                    parts={[
                      { label: "running", value: o.active.running, className: "bg-run" },
                      { label: "queued", value: o.active.queued, className: "bg-warn" },
                      { label: "retrying", value: o.active.retrying, className: "bg-sched" },
                    ]}
                  />
                </Metric>
                <Metric label="Workers online" value={num(o.workers.online)} tone={o.workers.online === 0 ? "err" : o.workers.unhealthy ? "warn" : undefined} sub={`${o.workers.busySlots}/${o.workers.capacity} slots busy${o.workers.unhealthy ? ` · ${o.workers.unhealthy} unhealthy` : ""}`}>
                  <div className="h-1.5 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`${o.workers.capacity ? Math.round((o.workers.busySlots / o.workers.capacity) * 100) : 0}% of worker slots busy`}>
                    <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${o.workers.capacity ? (o.workers.busySlots / o.workers.capacity) * 100 : 0}%` }} />
                  </div>
                </Metric>
              </>
            )}
          </section>

          <dl aria-label="Execution statistics" className="mb-4 grid grid-cols-2 gap-x-6 gap-y-2 rounded-lg border border-line bg-surface px-4 py-3 text-[12.5px] md:grid-cols-4">
            {[
              ["Avg execution", o && duration(o.executions.avgDurationMs)],
              ["p95 execution", o && duration(o.executions.p95DurationMs)],
              ["Avg queue wait", o && duration(o.executions.avgQueueLatencyMs)],
              ["Delayed jobs", o && num(o.queue.projectDelayed)],
            ].map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-3 md:block">
                <dt className="text-muted">{k}</dt>
                <dd className="font-semibold tabular-nums md:mt-0.5 md:text-[15px]">{v ?? <Skeleton className="inline-block h-4 w-12" />}</dd>
              </div>
            ))}
          </dl>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_340px]">
            <Card title="Throughput" actions={<ChartLegend items={THROUGHPUT_LEGEND} />}>
              {series.error ? <ErrorState error={series.error} retry={() => series.refetch()} /> : series.data ? <ThroughputChart data={series.data.series} range={range} /> : <Skeleton className="h-[232px]" />}
              <p className="mt-2 text-[11.5px] text-muted">Per {series.data?.bucket ?? "bucket"}. Failed attempts include ones that were later retried.</p>
            </Card>
            <Card title="Job outcomes" actions={<span className="text-[12px] text-muted">last {range}</span>}>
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
                <Link to="/app/workers" className="inline-flex items-center gap-1 text-[12px] text-muted hover:text-fg">
                  Fleet <ArrowRight className="size-3" />
                </Link>
              }
            >
              {workers.data ? <UtilizationChart data={workers.data.series} range={range} height={200} /> : <Skeleton className="h-[200px]" />}
            </Card>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[1.2fr_1fr]">
            <RecentActivity />
            <Card
              title="Busiest job types"
              padded={false}
              actions={
                <Link to="/app/queues" className="inline-flex items-center gap-1 text-[12px] text-muted hover:text-fg">
                  Queues <ArrowRight className="size-3" />
                </Link>
              }
            >
              {!series.data ? (
                <Skeleton className="m-4 h-40" />
              ) : series.data.byName.length === 0 ? (
                <p className="px-4 py-10 text-center text-[13px] text-muted">No jobs in this range.</p>
              ) : (
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="text-left">
                      <th className="eyebrow px-4 py-2 font-medium">Job</th>
                      <th className="eyebrow px-3 py-2 text-right font-medium">Runs</th>
                      <th className="eyebrow px-3 py-2 text-right font-medium max-sm:hidden">Avg</th>
                      <th className="eyebrow w-[24%] px-4 py-2 font-medium">Failures</th>
                    </tr>
                  </thead>
                  <tbody>
                    {series.data.byName.slice(0, 7).map((r) => (
                      <tr key={r.name} className="border-t border-line">
                        <td className="px-4 py-2 [overflow-wrap:anywhere]">
                          <Link to={`/app/jobs?name=${encodeURIComponent(r.name)}`} className="font-mono text-[12.5px] hover:text-accent-text">
                            {r.name}
                          </Link>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{num(r.total)}</td>
                        <td className="px-3 py-2 text-right text-fg-2 tabular-nums max-sm:hidden">{duration(r.avgDurationMs)}</td>
                        <td className="px-4 py-2">
                          <div className="flex items-center gap-2">
                            <div className="h-1 flex-1 overflow-hidden rounded-full bg-surface-2">
                              <div className="h-full rounded-full bg-err" style={{ width: `${Math.min(100, r.failureRate * 100)}%` }} />
                            </div>
                            <span className={cn("w-9 text-right text-[12px] tabular-nums", r.failureRate > 0.1 ? "text-err" : "text-muted")}>{pct(r.failureRate, 0)}</span>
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
