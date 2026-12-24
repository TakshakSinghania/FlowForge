import { Cpu } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { PageHeader } from "@/components/layout/AppShell";
import { cn } from "@/components/ui/cn";
import { CodeBlock } from "@/components/ui/code";
import { Card, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { StatusBadge } from "@/components/ui/status";
import { duration, num } from "@/lib/format";
import { useWorkers } from "@/lib/queries";
import { Bench } from "./Queues";

export default function Workers() {
  const [showOffline, setShowOffline] = useState(false);
  const workers = useWorkers(showOffline);
  const rows = workers.data ?? [];
  const live = rows.filter((w) => w.status !== "OFFLINE");
  const capacity = live.reduce((n, w) => n + w.concurrency, 0);
  const busy = live.reduce((n, w) => n + w.activeJobs, 0);
  const unhealthy = live.filter((w) => w.status === "UNHEALTHY").length;

  return (
    <>
      <PageHeader title="Workers" description="Each worker is a bench with a fixed number of slots, and every busy slot holds the ticket it is running. If a worker goes silent, its jobs are recovered when their leases expire." />
      <section aria-label="Fleet summary" className="mb-7 flex flex-wrap gap-x-12 gap-y-5">
        {[
          { label: "Live workers", value: num(live.length) },
          { label: "Slots busy", value: `${busy}/${capacity}` },
          { label: unhealthy ? "Unhealthy, missed heartbeats" : "Unhealthy", value: num(unhealthy), tone: unhealthy ? "text-warn" : undefined },
          { label: "Completed (lifetime)", value: num(live.reduce((n, w) => n + w.completedJobs, 0)) },
          { label: "Failed attempts", value: num(live.reduce((n, w) => n + w.failedJobs, 0)) },
        ].map((m) => (
          <div key={m.label}>
            <p className={cn("display text-[44px] tabular-nums", m.tone)}>{workers.isLoading ? "—" : m.value}</p>
            <p className="mt-1.5 text-[15px] text-fg-2">{m.label}</p>
          </div>
        ))}
      </section>

      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="subhead text-[24px]">Fleet</h2>
        <label className="flex cursor-pointer items-center gap-2 text-[15px] text-fg-2">
          <input type="checkbox" checked={showOffline} onChange={(e) => setShowOffline(e.target.checked)} /> Show offline
        </label>
      </div>
      {workers.error ? (
        <Card>
          <ErrorState error={workers.error} retry={() => workers.refetch()} />
        </Card>
      ) : workers.isLoading ? (
        <div className="space-y-3">{Array.from({ length: 2 }, (_, i) => <Skeleton key={i} className="h-[190px] rounded-[8px]" />)}</div>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState icon={<Cpu />} title="No workers running" description="Jobs wait in the queue until a worker connects. Start one from the repository root:" />
          <CodeBlock className="mx-auto max-w-md" lang="shell" code="npm run dev:worker" />
        </Card>
      ) : (
        <ul aria-label="Fleet" className="grid gap-4">
          {rows.map((w) => (
            <li key={w.id} className={cn("floor flex flex-wrap items-start justify-between gap-x-12 gap-y-6 rounded-[8px] p-6", w.status === "OFFLINE" && "opacity-60")}>
              <div className="min-w-0 flex-[1_1_420px]">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <Link to={`/app/workers/${w.id}`} className="display-narrow text-[26px] [overflow-wrap:anywhere] hover:text-accent-text">
                    {w.name}
                  </Link>
                  <StatusBadge status={w.status} />
                </div>
                <p className="mt-1 mb-5 text-[14px] text-muted [overflow-wrap:anywhere]">
                  {w.hostname}, pid {w.pid}
                </p>
                <Bench worker={w} />
                <p className="mt-3 text-[14px] text-fg-2">
                  {w.activeJobs} of {w.concurrency} slots busy
                </p>
              </div>
              <dl className="grid grid-cols-2 gap-x-9 gap-y-4">
                {(
                  [
                    ["Completed", num(w.completedJobs)],
                    ["Failed", num(w.failedJobs), w.failedJobs ? "text-err" : undefined],
                    ["Heartbeat", `${duration(w.heartbeatAgeMs)} ago`, w.heartbeatAgeMs > 15_000 && w.status !== "OFFLINE" ? "text-warn" : undefined],
                    ["Uptime", w.status === "OFFLINE" ? "—" : duration(w.uptimeMs)],
                  ] as const
                ).map(([k, v, tone]) => (
                  <div key={k}>
                    <dt className="text-[14px] text-muted">{k}</dt>
                    <dd className={cn("display-narrow text-[23px] tabular-nums", tone)}>{v}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
