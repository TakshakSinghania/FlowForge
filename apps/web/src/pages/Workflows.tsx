import { GitBranch, Plus } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { PageHeader } from "@/components/layout/AppShell";
import { cn } from "@/components/ui/cn";
import { buttonClass } from "@/components/ui/button";
import { Card, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Segmented } from "@/components/ui/form";
import { StatusBadge } from "@/components/ui/status";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { duration, shortId, timeAgo } from "@/lib/format";
import { useWorkflows } from "@/lib/queries";

type Filter = "all" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED";

export default function Workflows() {
  const [status, setStatus] = useState<Filter>("all");
  const workflows = useWorkflows(status === "all" ? undefined : status);
  const navigate = useNavigate();
  const rows = workflows.data?.data ?? [];
  const newBtn = (
    <Link to="/app/workflows/new" className={buttonClass("primary")}>
      <Plus className="size-3.5" /> New workflow
    </Link>
  );

  return (
    <>
      <PageHeader title="Workflows" description="Multi-step jobs with dependencies. Independent steps run in parallel." actions={newBtn} />
      <Card
        padded={false}
        title={
          <Segmented
            label="Filter by status"
            value={status}
            onChange={setStatus}
            options={[
              { value: "all", label: "All" },
              { value: "RUNNING", label: "Running" },
              { value: "COMPLETED", label: "Completed" },
              { value: "FAILED", label: "Failed" },
              { value: "CANCELLED", label: "Cancelled" },
            ]}
          />
        }
      >
        {workflows.error ? (
          <ErrorState error={workflows.error} retry={() => workflows.refetch()} />
        ) : workflows.isLoading ? (
          <div className="space-y-2 p-4">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-9" />)}</div>
        ) : rows.length === 0 ? (
          <EmptyState icon={<GitBranch className="size-4" />} title={status === "all" ? "No workflows yet" : "No workflows with this status"} description="Build one visually, start from a template, or POST /api/v1/workflows." action={status === "all" ? newBtn : undefined} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Workflow</Th>
                <Th>Status</Th>
                <Th className="w-[30%]">Progress</Th>
                <Th className="text-right">Duration</Th>
                <Th>Started</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((w) => (
                <Tr key={w.id} className="cursor-pointer" onClick={() => navigate(`/app/workflows/${w.id}`)}>
                  <Td>
                    <Link to={`/app/workflows/${w.id}`} className="subhead text-[19px] hover:text-accent-text" onClick={(e) => e.stopPropagation()}>
                      {w.name}
                    </Link>
                    <span className="ml-2 font-mono text-[12.5px] text-muted">{shortId(w.id)}</span>
                  </Td>
                  <Td>
                    <StatusBadge status={w.status} />
                  </Td>
                  <Td>
                    <div className="flex items-center gap-2">
                      <div className="flex h-5 flex-1 gap-[3px]" aria-hidden>
                        {Array.from({ length: Math.min(w.totalSteps, 24) }, (_, i) => (
                          <span key={i} className={cn("max-w-9 flex-1 rounded-[2px]", i < Math.round((w.completedSteps / w.totalSteps) * Math.min(w.totalSteps, 24)) ? (w.status === "FAILED" ? "bg-[var(--chart-err)]" : w.status === "RUNNING" ? "bg-[var(--chart-run)]" : "bg-[var(--chart-ok)]") : "bg-line")} />
                        ))}
                      </div>
                      <span className="w-12 text-right text-[12.5px] text-muted tabular-nums">
                        {w.completedSteps}/{w.totalSteps}
                      </span>
                    </div>
                  </Td>
                  <Td className="text-right text-[13.5px] text-fg-2">{w.finishedAt ? duration(new Date(w.finishedAt).getTime() - new Date(w.createdAt).getTime()) : "—"}</Td>
                  <Td className="text-fg-2">{timeAgo(w.createdAt)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
