import { confirmAction } from "@/store/ui";
import {
  AlertOctagon,
  Archive,
  Ban,
  ChevronRight,
  GitBranch,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Glyph, Punches, Rosette, Stamp, stockOf, ticketState } from "@/components/ticket";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { CopyButton, JsonView, Mono } from "@/components/ui/code";
import {
  Card,
  EmptyState,
  ErrorState,
  Skeleton,
} from "@/components/ui/feedback";
import { Segmented, Select } from "@/components/ui/form";
import {
  PriorityBadge,
  StatusBadge,
  TONE_BG,
  statusInfo,
} from "@/components/ui/status";
import { ApiError } from "@/lib/api";
import { dateTime, duration, shortId, timeAgo } from "@/lib/format";
import { useJob, useJobAction, useJobLogs } from "@/lib/queries";
import type { Execution, JobDetail as Detail } from "@/lib/types";

const CANCELLABLE = ["CREATED", "QUEUED", "RUNNING", "RETRYING"];
const RETRYABLE = ["FAILED", "DEAD_LETTERED", "CANCELLED"];
const TERMINAL = ["COMPLETED", "FAILED", "CANCELLED", "DEAD_LETTERED"];

export default function JobDetail() {
  const { id = "" } = useParams();
  const job = useJob(id);
  const action = useJobAction();
  const navigate = useNavigate();
  const act = async (a: "cancel" | "retry" | "archive" | "delete") => {
    if (
      a === "delete" &&
      !(await confirmAction({
        title: "Delete this job?",
        description: "The job, its executions and its logs are removed permanently. This cannot be undone.",
        confirmLabel: "Delete job",
        tone: "danger",
      }))
    )
      return;
    action.mutate({ id, action: a }, { onSuccess: () => a === "delete" && navigate("/app/jobs") });
  };

  if (job.error)
    return (
      <Card>
        {job.error instanceof ApiError && job.error.status === 404 ? (
          <EmptyState
            title="Job not found"
            description="It may have been deleted, or it belongs to another project."
            action={
              <Link
                to="/app/jobs"
                className="text-[14px] text-accent-text hover:underline"
              >
                Back to jobs
              </Link>
            }
          />
        ) : (
          <ErrorState error={job.error} retry={() => job.refetch()} />
        )}
      </Card>
    );
  if (!job.data)
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-40" />
        <Skeleton className="h-64" />
      </div>
    );

  const j = job.data;
  const busy = (a: string) =>
    action.isPending && action.variables?.action === a;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Breadcrumb" className="flex min-w-0 flex-wrap items-center gap-1 text-[15px] text-fg-2">
          <Link to="/app/jobs" className="hover:text-fg hover:underline">
            Jobs
          </Link>
          <ChevronRight className="size-4" aria-hidden />
          <Link to={`/app/jobs?name=${encodeURIComponent(j.name)}`} className="hover:text-fg hover:underline">
            {j.name}
          </Link>
          <ChevronRight className="size-4" aria-hidden />
          <span className="font-mono" aria-current="page">
            {shortId(j.id)}
          </span>
        </nav>
        <div className="flex flex-wrap gap-2">
          {RETRYABLE.includes(j.status) && (
            <Button
              variant="primary"
              icon={<RotateCcw className="size-3.5" />}
              loading={busy("retry")}
              onClick={() => act("retry")}
            >
              Retry
            </Button>
          )}
          {CANCELLABLE.includes(j.status) && (
            <Button
              icon={<Ban className="size-3.5" />}
              loading={busy("cancel")}
              onClick={() => act("cancel")}
            >
              Cancel
            </Button>
          )}
          {TERMINAL.includes(j.status) && !j.archivedAt && (
            <Button
              variant="ghost"
              icon={<Archive className="size-3.5" />}
              loading={busy("archive")}
              onClick={() => act("archive")}
            >
              Archive
            </Button>
          )}
          {TERMINAL.includes(j.status) && (
            <Button
              variant="danger"
              icon={<Trash2 className="size-3.5" />}
              loading={busy("delete")}
              onClick={() => act("delete")}
            >
              Delete
            </Button>
          )}
        </div>
      </div>

      <header
        data-stock={stockOf(j.name)}
        {...ticketState(j.status)}
        className="ticket ticket-hero animate-enter mb-6 flex"
      >
        <Rosette id={j.id} className="pointer-events-none absolute -top-24 -right-20 size-[280px] opacity-[0.28] sm:size-[440px] [&_path]:[stroke-width:0.28]" />
        <div className="flex w-(--stub) shrink-0 flex-col items-center py-6">
          <Glyph name={j.name} className="size-9 sm:size-16" />
        </div>
        <div className="relative min-w-0 flex-1 py-6 pr-6 pl-5 sm:pr-9 sm:pl-8">
          <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
            <div className="min-w-0">
              <h1 className="display text-[clamp(26px,4.4vw,52px)] [overflow-wrap:anywhere]">{j.name}</h1>
              <p className="mt-2 flex flex-wrap items-center gap-x-1 text-[14px] text-fg-2">
                <span className="font-mono break-all">{j.id}</span>
                <CopyButton value={j.id} label="Copy job ID" />
              </p>
            </div>
            <Stamp status={j.status} className="mt-1 mr-2 border-[3px]! px-3! pt-2! pb-1.5! text-[clamp(18px,2.4vw,28px)]!" />
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-x-7 gap-y-2 text-[15px]">
            <Punches used={j.attempts} max={j.maxAttempts} className="[&_.sr-only]:not-sr-only [&_*]:text-[15px]" />
            <span className="flex items-center gap-1.5">
              <PriorityBadge priority={j.priority} /> priority
            </span>
            {j.durationMs != null && <span className="font-bold">ran {duration(j.durationMs)}</span>}
          </div>
          <Lifecycle job={j} />
        </div>
      </header>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-4">
          {j.error && (
            <section
              role="alert"
              className="overflow-hidden rounded-[6px] bg-surface shadow-[inset_0_0_0_2px_var(--err)]"
            >
              <div className="flex gap-3 bg-err/10 px-5 py-4">
                <AlertOctagon
                  className="mt-0.5 size-5 shrink-0 text-err"
                  aria-hidden
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[16px] font-bold break-words">
                    <span className="mr-2 font-mono text-[14px] text-err">
                      {j.error.code}
                    </span>{" "}
                    {j.error.message}
                  </p>
                  <p className="mt-1 text-[13px] text-muted">
                    {j.status === "DEAD_LETTERED"
                      ? `Retries exhausted after ${j.attempts} attempts.`
                      : j.error.retryable
                        ? "Retryable error."
                        : "Non-retryable: the handler marked this failure as permanent."}
                  </p>
                </div>
                <CopyButton
                  value={[`${j.error.code}: ${j.error.message}`, j.error.stack]
                    .filter(Boolean)
                    .join("\n")}
                  label="Copy error"
                />
              </div>
              {j.error.stack && (
                <details className="group px-4 py-2">
                  <summary className="cursor-pointer py-1 text-[13px] text-muted select-none hover:text-fg">
                    Stack trace
                  </summary>
                  <pre className="mt-1 mb-2 max-h-64 overflow-auto rounded-md bg-surface-2/60 p-3 font-mono text-[12.5px] leading-relaxed text-fg-2">
                    {j.error.stack}
                  </pre>
                </details>
              )}
            </section>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card
              title="Payload"
              actions={
                <CopyButton
                  value={JSON.stringify(j.payload, null, 2)}
                  label="Copy payload"
                  showLabel
                />
              }
            >
              <JsonView value={j.payload} />
            </Card>
            <Card
              title="Result"
              actions={
                j.result != null && (
                  <CopyButton
                    value={JSON.stringify(j.result, null, 2)}
                    label="Copy result"
                    showLabel
                  />
                )
              }
            >
              <JsonView
                value={j.result}
                empty={
                  j.status === "COMPLETED"
                    ? "Handler returned nothing."
                    : "No result yet."
                }
              />
            </Card>
          </div>

          <Timeline executions={j.executions} job={j} />
          <Logs job={j} />
        </div>

        <aside className="space-y-4">
          <Card title="Details">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2.5 text-[13.5px]">
              <Meta label="Attempts">
                {j.attempts} of {j.maxAttempts}{" "}
                <span className="text-muted">({j.attemptsRemaining} left)</span>
              </Meta>
              <Meta label="Backoff">
                {j.backoff.strategy}, {duration(j.backoff.initialDelayMs)} → max{" "}
                {duration(j.backoff.maxDelayMs)}
              </Meta>
              <Meta label="Timeout">{duration(j.timeoutMs)}</Meta>
              <Meta label="Created">{dateTime(j.createdAt)}</Meta>
              {new Date(j.availableAt).getTime() -
                new Date(j.createdAt).getTime() >
                1000 && (
                <Meta label="Available at">{dateTime(j.availableAt)}</Meta>
              )}
              <Meta label="Queued">{dateTime(j.queuedAt)}</Meta>
              <Meta label="Started">{dateTime(j.startedAt)}</Meta>
              <Meta label="Finished">{dateTime(j.finishedAt)}</Meta>
              <Meta label="Duration">{duration(j.durationMs)}</Meta>
              {j.idempotencyKey && (
                <Meta label="Idempotency">
                  <Mono className="break-all">{j.idempotencyKey}</Mono>
                </Meta>
              )}
              {j.workerId && (
                <Meta label="Worker">
                  <Link
                    to={`/app/workers/${j.workerId}`}
                    className="font-mono hover:text-accent-text"
                  >
                    {shortId(j.workerId)}
                  </Link>
                </Meta>
              )}
              {j.scheduleId && (
                <Meta label="Schedule">
                  <Link
                    to="/app/schedules"
                    className="font-mono hover:text-accent-text"
                  >
                    {shortId(j.scheduleId)}
                  </Link>
                </Meta>
              )}
              {j.archivedAt && (
                <Meta label="Archived">{dateTime(j.archivedAt)}</Meta>
              )}
            </dl>
          </Card>
          {j.workflow && (
            <Link
              to={`/app/workflows/${j.workflow.id}`}
              className="flex items-center gap-3 rounded-[6px] bg-surface p-5 transition-colors hover:bg-surface-2"
            >
              <GitBranch className="size-4 text-muted" />
              <div className="text-[13.5px]">
                <p className="font-medium">Part of a workflow</p>
                <p className="text-muted">
                  step <span className="font-mono">{j.workflow.stepKey}</span> ·{" "}
                  {shortId(j.workflow.id)}
                </p>
              </div>
            </Link>
          )}
        </aside>
      </div>
    </>
  );
}

const Meta = ({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) => (
  <>
    <dt className="text-muted">{label}</dt>
    <dd className="min-w-0 text-fg-2">{children}</dd>
  </>
);

function Timeline({
  executions,
  job,
}: {
  executions: Execution[];
  job: Detail;
}) {
  return (
    <Card
      title="Execution history"
      actions={
        <span className="text-[13px] text-muted">
          {executions.length} attempt{executions.length === 1 ? "" : "s"}
        </span>
      }
    >
      {executions.length === 0 ? (
        <p className="py-4 text-center text-[14px] text-muted">
          {job.status === "QUEUED" || job.status === "CREATED"
            ? "Waiting for a worker."
            : "No attempts recorded."}
        </p>
      ) : (
        <ol className="relative space-y-5 pl-6 before:absolute before:top-1.5 before:bottom-1.5 before:left-[8px] before:w-0.5 before:bg-line">
          {executions.map((e) => (
            <li key={e.id} className="relative">
              <span
                className={cn(
                  "absolute top-1.5 -left-[22px] size-[15px] rounded-full border-[3px] border-surface",
                  TONE_BG[statusInfo(e.status).tone],
                )}
              />
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-[16px] font-bold">
                  Attempt {e.attempt}
                </span>
                <StatusBadge status={e.status} />
                <span className="text-[13px] text-muted">
                  {dateTime(e.startedAt)} ·{" "}
                  {e.durationMs != null ? duration(e.durationMs) : "running"}
                  {e.queueLatencyMs != null &&
                    ` · waited ${duration(e.queueLatencyMs)}`}
                  {e.workerName && (
                    <>
                      {" · on "}
                      <Link
                        to={`/app/workers/${e.workerId}`}
                        className="font-mono hover:text-accent-text"
                      >
                        {e.workerName}
                      </Link>
                    </>
                  )}
                </span>
              </div>
              {e.error && (
                <p className="mt-1 text-[13.5px]">
                  <span className="font-mono text-err">{e.error.code}</span>{" "}
                  <span className="text-fg-2">{e.error.message}</span>
                </p>
              )}
              {e.retryReason && !e.error && (
                <p className="mt-0.5 text-[13px] text-muted">{e.retryReason}</p>
              )}
              {e.nextRetryAt &&
                (new Date(e.nextRetryAt) > new Date() ? (
                  <p className="mt-0.5 text-[13px] text-warn">
                    Next attempt {timeAgo(e.nextRetryAt)} (
                    {dateTime(e.nextRetryAt)})
                  </p>
                ) : (
                  <p className="mt-0.5 text-[13px] text-muted">
                    Retry scheduled after backoff for {dateTime(e.nextRetryAt)}
                  </p>
                ))}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

const LEVEL_COLOR: Record<string, string> = {
  debug: "text-muted",
  info: "text-run",
  warn: "text-warn",
  error: "text-err",
};

function Logs({ job }: { job: Detail }) {
  const [executionId, setExecutionId] = useState("");
  const [level, setLevel] = useState<
    "all" | "debug" | "info" | "warn" | "error"
  >("all");
  const logs = useJobLogs(
    job.id,
    executionId || undefined,
    level === "all" ? undefined : level,
  );
  const attemptOf = new Map(job.executions.map((e) => [e.id, e.attempt]));
  return (
    <Card
      title="Logs"
      padded={false}
      actions={
        <>
          <Select
            aria-label="Attempt"
            className="w-36"
            value={executionId}
            onChange={(e) => setExecutionId(e.target.value)}
          >
            <option value="">All attempts</option>
            {job.executions.map((e) => (
              <option key={e.id} value={e.id}>
                Attempt {e.attempt}
              </option>
            ))}
          </Select>
          <Segmented
            label="Log level"
            value={level}
            onChange={setLevel}
            options={[
              { value: "all", label: "All" },
              { value: "debug", label: "Debug" },
              { value: "info", label: "Info" },
              { value: "warn", label: "Warn" },
              { value: "error", label: "Error" },
            ]}
          />
        </>
      }
    >
      {logs.error ? (
        <ErrorState error={logs.error} retry={() => logs.refetch()} />
      ) : !logs.data ? (
        <Skeleton className="m-4 h-24" />
      ) : logs.data.length === 0 ? (
        <p className="px-4 py-8 text-center text-[14px] text-muted">
          No log lines
          {level !== "all" || executionId ? " match this filter" : " yet"}.
        </p>
      ) : (
        <div className="max-h-[420px] overflow-auto bg-surface-2 py-2 font-mono text-[13px] leading-[1.7]">
          {logs.data.map((l) => (
            <div key={l.id} className="flex gap-3 px-5 hover:bg-line">
              <span className="shrink-0 text-muted">
                {new Date(l.createdAt).toLocaleTimeString("en", {
                  hour12: false,
                })}
                .
                {String(new Date(l.createdAt).getMilliseconds()).padStart(
                  3,
                  "0",
                )}
              </span>
              <span className="w-6 shrink-0 text-muted">
                #{attemptOf.get(l.executionId) ?? "?"}
              </span>
              <span
                className={cn("w-10 shrink-0 uppercase", LEVEL_COLOR[l.level])}
              >
                {l.level}
              </span>
              <span className="min-w-0 break-words whitespace-pre-wrap text-fg-2">
                {l.message}
                {l.data != null && (
                  <span className="text-muted"> {JSON.stringify(l.data)}</span>
                )}
              </span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

/** Created → queued → started → finished, from the job's own timestamps. */
function Lifecycle({ job: j }: { job: Detail }) {
  // started/finished are overwritten on each claim, so pair them with the latest execution
  const latest = j.executions.at(-1);
  const steps = [
    { label: "Created", at: j.createdAt },
    {
      label: "Queued",
      at: j.queuedAt,
      gap: j.queuedAt
        ? new Date(j.queuedAt).getTime() - new Date(j.createdAt).getTime()
        : null,
    },
    {
      label: "Started",
      at: j.startedAt,
      gap: latest?.queueLatencyMs ?? null,
      gapLabel: "waited",
    },
    {
      label:
        j.status === "CANCELLED"
          ? "Cancelled"
          : j.status === "COMPLETED"
            ? "Completed"
            : TERMINAL.includes(j.status)
              ? "Failed"
              : "Finished",
      at: j.finishedAt,
      gap: j.durationMs,
      gapLabel: "ran",
    },
  ];
  return (
    <div className="mt-7">
      <ol aria-label="Lifecycle" className="grid grid-cols-1 gap-y-4 sm:grid-cols-4">
        {steps.map((st, i) => {
          const done = !!st.at;
          const last = i === steps.length - 1;
          return (
            <li key={st.label} className="relative max-sm:pl-6">
              {/* the line to the next stop: solid once travelled */}
              {!last && (
                <span
                  aria-hidden
                  className={cn("absolute border-ink max-sm:top-3 max-sm:-bottom-7 max-sm:left-[6px] max-sm:border-l-2 sm:top-[6px] sm:right-0 sm:left-0 sm:border-t-2", !steps[i + 1]!.at && "border-dashed opacity-50")}
                />
              )}
              <span aria-hidden className={cn("size-[14px] rounded-full border-2 border-ink max-sm:absolute max-sm:top-1 max-sm:left-0 sm:relative sm:block", done ? "bg-ink" : "bg-stock")} />
              <p className="text-[16px] font-bold sm:mt-2.5">{st.label}</p>
              <p className="text-[14px] text-fg-2 tabular-nums" title={st.at ? new Date(st.at).toLocaleString() : undefined}>
                {st.at ? dateTime(st.at) : last && CANCELLABLE.includes(j.status) ? "in progress" : "—"}
              </p>
              {st.gap != null && done && i > 0 && (
                <p className="text-[14px] text-fg-2 tabular-nums">
                  {st.gapLabel ? `${st.gapLabel} ` : "+"}
                  {duration(st.gap)}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      {j.executions.length > 1 && <p className="mt-3 text-[14px] text-fg-2">Start and finish times are for attempt {latest?.attempt}.</p>}
    </div>
  );
}
