import { ArrowLeft } from "lucide-react";
import { Link, useParams } from "react-router";
import { UtilizationChart } from "@/components/charts";
import { StockChip } from "@/components/ticket";
import { Card, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { StatusBadge } from "@/components/ui/status";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { ApiError } from "@/lib/api";
import { dateTime, duration, num, timeAgo } from "@/lib/format";
import { useWorker } from "@/lib/queries";

export default function WorkerDetail() {
  const { id = "" } = useParams();
  const worker = useWorker(id);
  if (worker.error)
    return (
      <Card>
        {worker.error instanceof ApiError && worker.error.status === 404 ? <EmptyState title="Worker not found" /> : <ErrorState error={worker.error} retry={() => worker.refetch()} />}
      </Card>
    );
  if (!worker.data) return <Skeleton className="h-96" />;
  const w = worker.data;
  const util = w.heartbeats.map((h) => ({ t: h.t, utilization: h.concurrency ? h.activeJobs / h.concurrency : 0 }));
  const rss = w.heartbeats.at(-1)?.rssMb;

  return (
    <>
      <Link to="/app/workers" className="mb-3 inline-flex items-center gap-1 text-[13.5px] text-muted hover:text-fg">
        <ArrowLeft className="size-3.5" /> Workers
      </Link>
      <header className="mb-6">
        <div className="flex items-center gap-3">
          <h1 className="display text-[clamp(28px,4vw,42px)] [overflow-wrap:anywhere]">{w.name}</h1>
          <StatusBadge status={w.status} className="text-[14px]" />
        </div>
        <p className="mt-1 text-[13.5px] text-muted">
          {w.hostname} · pid {w.pid} · v{w.version} · started {dateTime(w.startedAt)}
          {w.stoppedAt && ` · stopped ${dateTime(w.stoppedAt)}`}
        </p>
      </header>

      <div className="floor mb-4 grid grid-cols-2 gap-y-2 rounded-[8px] px-2 py-3 sm:grid-cols-5">
        {[
          ["Slots busy", `${w.activeJobs}/${w.concurrency}`],
          ["Completed", num(w.completedJobs)],
          ["Failed", num(w.failedJobs)],
          ["Last heartbeat", `${duration(w.heartbeatAgeMs)} ago`],
          ["Memory (RSS)", rss != null ? `${Math.round(rss)} MB` : "—"],
        ].map(([k, v]) => (
          <div key={k} className="px-4 py-3">
            <p className="text-[13px] text-muted">{k}</p>
            <p className="display-narrow mt-1 text-[26px] tabular-nums">{v}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_360px]">
        <Card title="Slot utilization" actions={<span className="text-[13px] text-muted">from heartbeats</span>}>
          {util.length > 1 ? <UtilizationChart data={util} range="1h" height={200} /> : <p className="py-10 text-center text-[14px] text-muted">Not enough heartbeats yet.</p>}
        </Card>
        <Card title="Running now" padded={false}>
          {w.currentJobs.length === 0 ? (
            <p className="px-4 py-8 text-center text-[14px] text-muted">Idle.</p>
          ) : (
            <ul>
              {w.currentJobs.map((j) => (
                <li key={j.id} className="flex items-center justify-between border-b border-line px-5 py-3 last:border-0">
                  <Link to={`/app/jobs/${j.id}`} className="font-semibold hover:text-accent-text">
                    {j.name}
                  </Link>
                  <span className="text-[13px] text-muted">{timeAgo(j.startedAt)}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="border-t border-line px-5 py-4">
            <p className="mb-1.5 text-[13px] text-muted">Handlers</p>
            <div className="flex flex-wrap gap-1">
              {w.handlers.map((h) => (
                <span key={h} className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[12.5px] text-fg-2">
                  {h}
                </span>
              ))}
            </div>
          </div>
        </Card>
      </div>

      <Card title="Recent executions" padded={false} className="mt-4">
        {w.recentExecutions.length === 0 ? (
          <p className="px-4 py-8 text-center text-[14px] text-muted">No executions in this project yet.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Job</Th>
                <Th>Attempt</Th>
                <Th>Result</Th>
                <Th className="text-right">Duration</Th>
                <Th>Started</Th>
              </tr>
            </thead>
            <tbody>
              {w.recentExecutions.map((e) => (
                <Tr key={e.id}>
                  <Td>
                    <StockChip name={e.jobName} className="mr-3 size-8 align-middle" />
                    <Link to={`/app/jobs/${e.jobId}`} className="font-semibold hover:text-accent-text">
                      {e.jobName}
                    </Link>
                  </Td>
                  <Td className="font-mono text-[13.5px]">#{e.attempt}</Td>
                  <Td>
                    <StatusBadge status={e.status} />
                  </Td>
                  <Td className="text-right font-mono text-[13.5px] text-fg-2">{duration(e.durationMs)}</Td>
                  <Td className="text-fg-2">{timeAgo(e.startedAt)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
