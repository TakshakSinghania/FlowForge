import { Cpu } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { PageHeader } from "@/components/layout/AppShell";
import { CodeBlock } from "@/components/ui/code";
import { Card, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { StatusBadge } from "@/components/ui/status";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { duration, num } from "@/lib/format";
import { useWorkers } from "@/lib/queries";

export default function Workers() {
  const [showOffline, setShowOffline] = useState(false);
  const workers = useWorkers(showOffline);
  const navigate = useNavigate();
  const rows = workers.data ?? [];
  const live = rows.filter((w) => w.status !== "OFFLINE");
  const capacity = live.reduce((n, w) => n + w.concurrency, 0);
  const busy = live.reduce((n, w) => n + w.activeJobs, 0);
  const unhealthy = live.filter((w) => w.status === "UNHEALTHY").length;

  return (
    <>
      <PageHeader title="Workers" description="Processes pulling jobs from the queue. Each heartbeats every few seconds; a silent worker is marked unhealthy, then offline, and its jobs are recovered when their leases expire." />
      <section aria-label="Fleet summary" className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line lg:grid-cols-4">
        {[
          { label: "Live workers", value: num(live.length), sub: `${rows.length - live.length} offline shown`, hideSub: !showOffline },
          { label: "Slots busy", value: `${busy}/${capacity}`, bar: capacity ? busy / capacity : 0 },
          { label: "Unhealthy", value: num(unhealthy), tone: unhealthy ? "text-warn" : undefined, sub: unhealthy ? "missed heartbeats" : "all heartbeating" },
          { label: "Completed (lifetime)", value: num(live.reduce((n, w) => n + w.completedJobs, 0)), sub: `${num(live.reduce((n, w) => n + w.failedJobs, 0))} failed attempts` },
        ].map((m) => (
          <div key={m.label} className="bg-surface px-4 py-3.5">
            <p className="text-[12px] font-medium text-muted">{m.label}</p>
            <p className={`mt-1 text-[24px] leading-none font-semibold tracking-[-0.02em] tabular-nums ${m.tone ?? ""}`}>{workers.isLoading ? "—" : m.value}</p>
            {m.bar != null ? (
              <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`${Math.round(m.bar * 100)}% of slots busy`}>
                <div className="h-full rounded-full bg-run transition-[width] duration-500" style={{ width: `${m.bar * 100}%` }} />
              </div>
            ) : (
              m.sub && !m.hideSub && <p className="mt-1.5 text-[12px] text-muted">{m.sub}</p>
            )}
          </div>
        ))}
      </section>
      <Card
        padded={false}
        title="Fleet"
        actions={
          <label className="flex cursor-pointer items-center gap-1.5 text-[12.5px] text-fg-2">
            <input type="checkbox" checked={showOffline} onChange={(e) => setShowOffline(e.target.checked)} /> Show offline
          </label>
        }
      >
        {workers.error ? (
          <ErrorState error={workers.error} retry={() => workers.refetch()} />
        ) : workers.isLoading ? (
          <div className="space-y-2 p-4">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-10" />)}</div>
        ) : rows.length === 0 ? (
          <div className="p-4">
            <EmptyState icon={<Cpu className="size-4" />} title="No workers running" description="Jobs wait in the queue until a worker connects. Start one from the repository root:" />
            <CodeBlock className="mx-auto max-w-md" lang="shell" code="npm run dev:worker" />
          </div>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Worker</Th>
                <Th>Status</Th>
                <Th className="w-[22%]">Slots</Th>
                <Th className="text-right">Completed</Th>
                <Th className="text-right">Failed</Th>
                <Th>Heartbeat</Th>
                <Th>Uptime</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((w) => (
                <Tr key={w.id} className="cursor-pointer" onClick={() => navigate(`/app/workers/${w.id}`)}>
                  <Td>
                    <Link to={`/app/workers/${w.id}`} className="font-mono text-[12.5px] font-medium hover:text-accent-text" onClick={(e) => e.stopPropagation()}>
                      {w.name}
                    </Link>
                    <span className="ml-2 text-[11.5px] text-muted">
                      {w.hostname} · pid {w.pid}
                    </span>
                  </Td>
                  <Td>
                    <StatusBadge status={w.status} />
                  </Td>
                  <Td>
                    <div className="flex items-center gap-2">
                      <div className="flex flex-1 gap-0.5" aria-label={`${w.activeJobs} of ${w.concurrency} slots busy`}>
                        {Array.from({ length: Math.min(w.concurrency, 32) }, (_, i) => (
                          <span key={i} className={`h-3 max-w-2 flex-1 rounded-[2px] transition-colors ${i < w.activeJobs ? "bg-run" : "bg-surface-2 shadow-[inset_0_0_0_1px_var(--line)]"}`} />
                        ))}
                      </div>
                      <span className="w-10 text-right text-[11.5px] text-muted tabular-nums">
                        {w.activeJobs}/{w.concurrency}
                      </span>
                    </div>
                  </Td>
                  <Td className="text-right text-[12.5px]">{num(w.completedJobs)}</Td>
                  <Td className={`text-right text-[12.5px] ${w.failedJobs ? "text-err" : "text-fg-2"}`}>{num(w.failedJobs)}</Td>
                  <Td className={w.heartbeatAgeMs > 15_000 && w.status !== "OFFLINE" ? "text-warn" : "text-fg-2"}>{duration(w.heartbeatAgeMs)} ago</Td>
                  <Td className="text-fg-2">{w.status === "OFFLINE" ? "—" : duration(w.uptimeMs)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
