import { confirmAction } from "@/store/ui";
import { Archive, Inbox, RotateCcw } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { PageHeader } from "@/components/layout/AppShell";
import { StockChip } from "@/components/ticket";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { Card, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { num, shortId, timeAgo } from "@/lib/format";
import { useBulkAction, useDlqSummary, useJobs } from "@/lib/queries";

/** Jobs that exhausted their retries. Grouped by job type and error code so a single bad deploy is one row, not 500. */
export default function DeadLetter() {
  const summary = useDlqSummary();
  const [group, setGroup] = useState<{ name: string; code: string | null } | null>(null);
  const jobs = useJobs({ status: ["DEAD_LETTERED"], name: group?.name }, null, 100);
  const bulk = useBulkAction();
  const rows = (jobs.data?.data ?? []).filter((j) => !group || (j.error?.code ?? null) === group.code);
  const total = summary.data?.reduce((n, g) => n + g.count, 0) ?? 0;

  const act = async (action: "retry" | "archive") => {
    if (action === "archive" && !(await confirmAction({ title: `Archive ${rows.length} job${rows.length === 1 ? "" : "s"}?`, description: "They leave this list and the job views, but are kept and can still be fetched by ID or with archived=true in the API.", confirmLabel: "Archive" }))) return;
    bulk.mutate({ action, ids: rows.map((r) => r.id) });
  };

  return (
    <>
      <PageHeader title="Dead letter queue" description="Jobs that failed every attempt. Fix the cause, then retry them with a fresh attempt budget." />
      {summary.error ? (
        <Card>
          <ErrorState error={summary.error} retry={() => summary.refetch()} />
        </Card>
      ) : !summary.data ? (
        <Skeleton className="h-40" />
      ) : summary.data.length === 0 ? (
        <Card>
          <EmptyState icon={<Inbox className="size-4" />} title="Nothing in the dead letter queue" description="Jobs land here after their last retry fails." />
        </Card>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[300px_minmax(0,1fr)]">
          <Card title={`${num(total)} failed for good`} padded={false}>
            <ul>
              <li>
                <button onClick={() => setGroup(null)} className={cn("flex w-full items-center justify-between border-b border-line px-5 py-3.5 text-left text-[16px] font-bold hover:bg-surface-2", !group && "bg-surface-2 shadow-[inset_4px_0_0_var(--fg)]")}>
                  All groups <span className="font-mono text-[13px] text-muted">{num(total)}</span>
                </button>
              </li>
              {summary.data.map((g) => {
                const active = group?.name === g.name && group.code === g.code;
                return (
                  <li key={`${g.name}:${g.code}`}>
                    <button onClick={() => setGroup({ name: g.name, code: g.code })} className={cn("block w-full border-b border-line px-5 py-3.5 text-left last:border-0 hover:bg-surface-2", active && "bg-surface-2 shadow-[inset_4px_0_0_var(--fg)]")}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-3">
                          <StockChip name={g.name} />
                          <span className="display-narrow truncate text-[19px]">{g.name}</span>
                        </span>
                        <span className="display text-[22px] text-err tabular-nums">{num(g.count)}</span>
                      </div>
                      <p className="mt-2 truncate text-[13px] text-muted">
                        <span className="font-mono">{g.code ?? "UNKNOWN"}</span> · {g.sampleMessage ?? "no message"}
                      </p>
                      <p className="text-[12.5px] text-muted">last {timeAgo(g.lastFailedAt)}</p>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card
            title={group ? `${group.name} · ${group.code ?? "UNKNOWN"}` : "All dead-lettered jobs"}
            padded={false}
            actions={
              rows.length > 0 && (
                <>
                  <Button size="sm" icon={<RotateCcw className="size-3.5" />} loading={bulk.isPending && bulk.variables?.action === "retry"} onClick={() => act("retry")}>
                    Retry {rows.length}
                  </Button>
                  <Button size="sm" variant="ghost" icon={<Archive className="size-3.5" />} loading={bulk.isPending && bulk.variables?.action === "archive"} onClick={() => act("archive")}>
                    Archive
                  </Button>
                </>
              )
            }
          >
            {jobs.error ? (
              <ErrorState error={jobs.error} />
            ) : jobs.isLoading ? (
              <Skeleton className="m-4 h-32" />
            ) : rows.length === 0 ? (
              <p className="px-4 py-10 text-center text-[14px] text-muted">No jobs in this group.</p>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Job</Th>
                    <Th>Error</Th>
                    <Th className="text-right">Attempts</Th>
                    <Th>Failed</Th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((j) => (
                    <Tr key={j.id}>
                      <Td>
                        <StockChip name={j.name} className="mr-3 size-8 align-middle" />
                        <Link to={`/app/jobs/${j.id}`} className="font-semibold hover:text-accent-text">
                          {j.name}
                        </Link>
                        <span className="ml-2 font-mono text-[12.5px] text-muted">{shortId(j.id)}</span>
                      </Td>
                      <Td className="max-w-[360px] truncate text-[13.5px]">
                        <span className="font-mono text-err">{j.error?.code}</span> <span className="text-fg-2">{j.error?.message}</span>
                      </Td>
                      <Td className="text-right font-mono text-[13.5px]">{j.attempts}</Td>
                      <Td className="text-fg-2">{timeAgo(j.finishedAt)}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            )}
            {(jobs.data?.meta?.nextCursor as string | null) && <p className="border-t border-line px-4 py-2 text-[13px] text-muted">Showing the 100 most recent. Retry these, then the next batch appears.</p>}
          </Card>
        </div>
      )}
    </>
  );
}
