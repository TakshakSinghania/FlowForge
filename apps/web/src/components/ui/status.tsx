import { cn } from "./cn";

/** One status palette for the whole app (see the tokens in styles.css). */
export type Tone = "ok" | "warn" | "err" | "run" | "sched" | "muted";

export const TONE_TEXT: Record<Tone, string> = { ok: "text-ok", warn: "text-warn", err: "text-err", run: "text-run", sched: "text-sched", muted: "text-muted" };
export const TONE_BG: Record<Tone, string> = { ok: "bg-ok", warn: "bg-warn", err: "bg-err", run: "bg-run", sched: "bg-sched", muted: "bg-muted" };
const TONE_PILL: Record<Tone, string> = {
  ok: "bg-ok/10 text-ok",
  warn: "bg-warn/10 text-warn",
  err: "bg-err/10 text-err",
  run: "bg-run/10 text-run",
  sched: "bg-sched/10 text-sched",
  muted: "bg-surface-2 text-muted",
};

const STATUS: Record<string, { label: string; tone: Tone; live?: boolean }> = {
  // jobs and workflows
  CREATED: { label: "Created", tone: "muted" },
  QUEUED: { label: "Queued", tone: "warn" },
  RUNNING: { label: "Running", tone: "run", live: true },
  RETRYING: { label: "Retrying", tone: "sched" },
  COMPLETED: { label: "Completed", tone: "ok" },
  FAILED: { label: "Failed", tone: "err" },
  CANCELLED: { label: "Cancelled", tone: "muted" },
  DEAD_LETTERED: { label: "Dead-lettered", tone: "err" },
  // workers
  ONLINE: { label: "Online", tone: "ok" },
  BUSY: { label: "Busy", tone: "run", live: true },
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

export function StatusDot({ status, className }: { status: string; className?: string }) {
  const s = statusInfo(status);
  return (
    <span className={cn("relative inline-flex size-1.5 shrink-0", className)} aria-hidden>
      {s.live && <span className={cn("animate-ping-dot absolute inset-0 rounded-full", TONE_BG[s.tone])} />}
      <span className={cn("relative size-1.5 rounded-full", TONE_BG[s.tone])} />
    </span>
  );
}

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const s = statusInfo(status);
  return (
    <span className={cn("inline-flex h-[22px] items-center gap-1.5 rounded-full px-2 text-[12px] font-medium whitespace-nowrap transition-colors", TONE_PILL[s.tone], className)}>
      <StatusDot status={status} />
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
    <span className={cn("inline-flex items-center gap-1.5 text-[12px] font-medium", PRIO[p])}>
      <span className="flex h-2.5 items-end gap-[2px]" aria-hidden>
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={cn("w-[3px] rounded-[1px]", i <= level ? "bg-current" : "bg-line-strong")} style={{ height: `${25 * i}%` }} />
        ))}
      </span>
      <span className="capitalize">{p.toLowerCase()}</span>
    </span>
  );
}
