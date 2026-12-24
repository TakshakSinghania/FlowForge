import { cn } from "./cn";

/** One status palette for the whole app (see the tokens in styles.css). */
export type Tone = "ok" | "warn" | "err" | "run" | "sched" | "muted";

export const TONE_TEXT: Record<Tone, string> = { ok: "text-ok", warn: "text-warn", err: "text-err", run: "text-run", sched: "text-sched", muted: "text-muted" };
export const TONE_BG: Record<Tone, string> = { ok: "bg-ok", warn: "bg-warn", err: "bg-err", run: "bg-run", sched: "bg-sched", muted: "bg-muted" };
const STATUS: Record<string, { label: string; tone: Tone }> = {
  // jobs and workflows
  CREATED: { label: "Created", tone: "muted" },
  QUEUED: { label: "Queued", tone: "warn" },
  RUNNING: { label: "Running", tone: "run" },
  RETRYING: { label: "Retrying", tone: "sched" },
  COMPLETED: { label: "Completed", tone: "ok" },
  FAILED: { label: "Failed", tone: "err" },
  CANCELLED: { label: "Cancelled", tone: "muted" },
  DEAD_LETTERED: { label: "Dead-lettered", tone: "err" },
  // workers
  ONLINE: { label: "Online", tone: "ok" },
  BUSY: { label: "Busy", tone: "run" },
  IDLE: { label: "Idle", tone: "ok" },
  UNHEALTHY: { label: "Unhealthy", tone: "warn" },
  OFFLINE: { label: "Offline", tone: "muted" },
  // executions
  SUCCEEDED: { label: "Succeeded", tone: "ok" },
  TIMED_OUT: { label: "Timed out", tone: "err" },
  LOST: { label: "Worker lost", tone: "warn" },
  RELEASED: { label: "Released", tone: "muted" },
};

export const statusInfo = (status: string) => STATUS[status] ?? { label: status, tone: "muted" as Tone };

/** One drawn mark per kind of state, so status reads without colour. */
const MARK: Record<Tone, React.ReactNode> = {
  ok: <path d="M1.500 6.500 4.700 9.700 10.500 2.500" />,
  err: <path d="M2.200 2.200l7.600 7.600M9.800 2.200 2.200 9.800" />,
  warn: <path d="M3.800 2v8M8.200 2v8" />,
  run: <path d="M3.200 2.200 9.600 6l-6.400 3.800z" fill="currentColor" strokeLinejoin="round" />,
  sched: <path d="M6 1.300a4.700 4.700 0 1 1-4.700 4.700M6 3.200V6l2.200 1.400" strokeWidth={1.7} />,
  muted: <path d="M2 6h8" />,
};

export function StatusMark({ status, className = "size-3" }: { status: string; className?: string }) {
  const { tone } = statusInfo(status);
  return (
    <svg viewBox="0 0 12 12" className={cn("shrink-0", TONE_TEXT[tone], className)} fill="none" stroke="currentColor" strokeWidth={2.300} aria-hidden>
      {MARK[tone]}
    </svg>
  );
}

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const s = statusInfo(status);
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-[14.5px] font-bold whitespace-nowrap", TONE_TEXT[s.tone], className)}>
      <StatusMark status={status} />
      {s.label}
    </span>
  );
}

const PRIO: Record<string, string> = {
  CRITICAL: "text-err",
  HIGH: "text-warn",
  NORMAL: "text-fg-2",
  LOW: "text-muted",
};
const PRIO_BARS: Record<string, number> = { CRITICAL: 4, HIGH: 3, NORMAL: 2, LOW: 1 };

/** Priority as a 4-step signal meter plus its name, so it reads without colour. */
export function PriorityBadge({ priority }: { priority: string }) {
  const p = priority.toUpperCase();
  const level = PRIO_BARS[p] ?? 0;
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-[13px] font-semibold", PRIO[p])}>
      <span className="flex h-2.5 items-end gap-[2px]" aria-hidden>
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={cn("w-[3px] rounded-[1px]", i <= level ? "bg-current" : "bg-line-strong")} style={{ height: `${25 * i}%` }} />
        ))}
      </span>
      <span className="capitalize">{p.toLowerCase()}</span>
    </span>
  );
}
