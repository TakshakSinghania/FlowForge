import { confirmAction } from "@/store/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Ban, RotateCcw } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { StockChip } from "@/components/ticket";
import { DagGraph } from "@/components/DagGraph";
import { Button } from "@/components/ui/button";
import { JsonView } from "@/components/ui/code";
import { Card, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { StatusBadge } from "@/components/ui/status";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { ApiError, errorMessage, post } from "@/lib/api";
import { dateTime, duration } from "@/lib/format";
import { useWorkflow } from "@/lib/queries";
import type { Workflow } from "@/lib/types";
import { toast, useUi } from "@/store/ui";

export default function WorkflowDetail() {
  const { id = "" } = useParams();
  const wf = useWorkflow(id);
  const [selected, setSelected] = useState<string | null>(null);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const projectId = useUi((s) => s.projectId);

  const cancel = useMutation({
    mutationFn: () => post<Workflow>(`/workflows/${id}/cancel`),
    onSuccess: () => {
      toast.success("Workflow cancelled", "Pending steps were cancelled; running steps are being stopped.");
      void qc.invalidateQueries({ queryKey: ["workflow", id] });
      void qc.invalidateQueries({ queryKey: ["workflows", projectId] });
    },
    onError: (e) => toast.error("Could not cancel", errorMessage(e)),
  });
  const rerun = useMutation({
    mutationFn: () => post<Workflow>(`/workflows/${id}/rerun`),
    onSuccess: (next) => {
      toast.success("New run started");
      void qc.invalidateQueries({ queryKey: ["workflows", projectId] });
      navigate(`/app/workflows/${next.id}`);
    },
    onError: (e) => toast.error("Could not re-run", errorMessage(e)),
  });

  if (wf.error)
    return (
      <Card>
        {wf.error instanceof ApiError && wf.error.status === 404 ? <EmptyState title="Workflow not found" /> : <ErrorState error={wf.error} retry={() => wf.refetch()} />}
      </Card>
    );
  if (!wf.data) return <Skeleton className="h-96" />;

  const w = wf.data;
  const sel = w.steps.find((s) => s.key === selected);
  return (
    <>
      <Link to="/app/workflows" className="mb-3 inline-flex items-center gap-1 text-[13.5px] text-muted hover:text-fg">
        <ArrowLeft className="size-3.5" /> Workflows
      </Link>
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="display text-[clamp(28px,4vw,42px)] [overflow-wrap:anywhere]">{w.name}</h1>
            <StatusBadge status={w.status} className="text-[14px]" />
          </div>
          <p className="mt-1 text-[13.5px] text-muted">
            {w.completedSteps} of {w.totalSteps} steps complete · started {dateTime(w.createdAt)}
            {w.finishedAt && ` · took ${duration(new Date(w.finishedAt).getTime() - new Date(w.createdAt).getTime())}`}
          </p>
        </div>
        <div className="flex gap-2">
          {w.status === "RUNNING" && (
            <Button icon={<Ban className="size-3.5" />} loading={cancel.isPending} onClick={async () => (await confirmAction({ title: "Cancel this workflow?", description: "Running steps are aborted and pending steps never start. Completed steps keep their results.", confirmLabel: "Cancel workflow", tone: "danger" })) && cancel.mutate()}>
              Cancel workflow
            </Button>
          )}
          {w.status !== "RUNNING" && (
            <Button variant="primary" icon={<RotateCcw className="size-3.5" />} loading={rerun.isPending} onClick={() => rerun.mutate()}>
              Run again
            </Button>
          )}
        </div>
      </header>

      {w.error && (
        <div role="alert" className="mb-4 rounded-[6px] bg-err/12 p-3 text-[14px]">
          <span className="font-medium text-err">Workflow failed.</span> <span className="text-fg-2">{String((w.error as { message?: string }).message ?? JSON.stringify(w.error))}</span>
        </div>
      )}

      <Card title="Graph" actions={<span className="text-[13px] text-muted">Click a step for details</span>}>
        <DagGraph
          nodes={w.steps.map((s) => ({ key: s.key, dependsOn: s.dependsOn, title: s.job.name, status: s.job.status }))}
          selected={selected}
          onSelect={(k) => setSelected(k === selected ? null : k)}
        />
      </Card>

      {sel && (
        <Card
          className="mt-4"
          title={
            <span>
              Step <span className="font-mono">{sel.key}</span>
            </span>
          }
          actions={
            <Link to={`/app/jobs/${sel.job.id}`} className="text-[13.5px] text-accent-text hover:underline">
              Open job →
            </Link>
          }
        >
          <dl className="grid grid-cols-2 gap-3 text-[13.5px] sm:grid-cols-4">
            <div>
              <dt className="text-muted">Status</dt>
              <dd>
                <StatusBadge status={sel.job.status} />
              </dd>
            </div>
            <div>
              <dt className="text-muted">Depends on</dt>
              <dd className="font-mono">{sel.dependsOn.join(", ") || "—"}</dd>
            </div>
            <div>
              <dt className="text-muted">Attempts</dt>
              <dd className="font-mono">{sel.job.attempts}</dd>
            </div>
            <div>
              <dt className="text-muted">Waiting on</dt>
              <dd className="font-mono">{sel.remainingDeps} step(s)</dd>
            </div>
          </dl>
          {sel.job.error && <JsonView className="mt-3" value={sel.job.error} />}
        </Card>
      )}

      <Card title="Steps" padded={false} className="mt-4">
        <Table>
          <thead>
            <tr>
              <Th>Step</Th>
              <Th>Job</Th>
              <Th>Status</Th>
              <Th>Depends on</Th>
              <Th className="text-right">Attempts</Th>
              <Th className="text-right">Duration</Th>
            </tr>
          </thead>
          <tbody>
            {w.steps.map((s) => (
              <Tr key={s.id}>
                <Td className="font-mono text-[13.5px] font-medium">{s.key}</Td>
                <Td>
                  <StockChip name={s.job.name} className="mr-3 size-8 align-middle" />
                  <Link to={`/app/jobs/${s.job.id}`} className="font-semibold hover:text-accent-text">
                    {s.job.name}
                  </Link>
                </Td>
                <Td>
                  <StatusBadge status={s.job.status} />
                </Td>
                <Td className="font-mono text-[13px] text-muted">{s.dependsOn.join(", ") || "—"}</Td>
                <Td className="text-right font-mono text-[13.5px]">{s.job.attempts}</Td>
                <Td className="text-right font-mono text-[13.5px] text-fg-2">{s.job.startedAt && s.job.finishedAt ? duration(new Date(s.job.finishedAt).getTime() - new Date(s.job.startedAt).getTime()) : "—"}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </>
  );
}
