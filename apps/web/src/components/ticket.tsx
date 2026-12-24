import { useMemo, useRef } from "react";
import { Link } from "react-router";
import { duration, shortId, timeAgo } from "@/lib/format";
import type { Job } from "@/lib/types";
import { cn } from "./ui/cn";
import { PriorityBadge, StatusMark, TONE_TEXT, statusInfo } from "./ui/status";

/**
 * Jobs drawn as printed shop tickets. Everything on the ticket is data:
 * stock colour and glyph = job family, punched holes = attempts used, stamp = outcome,
 * torn edge = failed for good, moving perforation = running, rosette = generated from the job ID.
 */
export const GLYPHS: Record<string, React.ReactNode> = {
  email: <path d="M2 6.2 12 13 22 6.2V19H2zM2.6 4h18.8L12 10.4z" />,
  image: <path fillRule="evenodd" d="M2 4h20v16H2zm14.5 2.6a2.1 2.1 0 1 0 0 4.2 2.1 2.1 0 0 0 0-4.2M4.4 17.6h15.2l-4.3-5.2-2.6 2.7L8.900 9.700z" />,
  report: <path d="M3 13h4.500v8H3zM9.750 8h4.500v13h-4.500zM16.500 3H21v18h-4.500z" />,
  data: <path d="M3 7.200h11V3.500l7 5.600H3zM21 16.800H10v3.700l-7-5.600h18z" />,
  notification: <path d="M12 2a7 7 0 0 0-7 7v5l-2 4h18l-2-4V9a7 7 0 0 0-7-7M9.300 19.500a2.750 2.750 0 0 0 5.400 0z" />,
  demo: <path fillRule="evenodd" d="M8 2h8v2.200h-1.200v4.600L21 20.200V22H3v-1.800L9.200 8.800V4.200H8zm3.100 7.500L8.700 14h6.600l-2.400-4.500V4.200h-1.800z" />,
  bench: <path fillRule="evenodd" d="M9.500 1h5v2.400h-1.300v1.700a8.500 8.500 0 1 1-2.400 0V3.400H9.500zM11 9v5.200l4 2.400 1-1.700-2.900-1.800V9z" />,
  plain: <path d="M4 3h16v5.500h-4V21H8V8.500H4z" />,
};

/** Job family = the part before the first dot ("email.send" → "email"); unknown families get plain stock. */
export const stockOf = (name: string) => {
  const family = name.split(".")[0]!;
  return Object.hasOwn(GLYPHS, family) ? family : "plain";
};

export function Glyph({ name, className = "size-6" }: { name: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      {GLYPHS[stockOf(name)]}
    </svg>
  );
}

/** Glyph on a chip of the family's stock, for tables and lists. */
export function StockChip({ name, className = "size-8" }: { name: string; className?: string }) {
  return (
    <span data-stock={stockOf(name)} className={cn("inline-grid shrink-0 place-items-center rounded-[4px] bg-stock-deep text-ink", className)}>
      <Glyph name={name} className="size-[58%]" />
    </span>
  );
}

/** Banknote-style engraving: phase-shifted copies of one petal curve, with petals, depth and twist read from the ID's hex digits. */
export function rosettePath(id: string) {
  const hex = id.replace(/[^0-9a-f]/gi, "").padEnd(4, "7");
  const d = (i: number) => parseInt(hex[i]!, 16);
  const petals = 5 + (d(0) % 9);
  const depth = 0.16 + d(1) / 75;
  const copies = 4 + (d(2) % 3);
  const ripple = d(3) / 220;
  const N = 180;
  let out = "";
  for (let c = 0; c < copies; c++) {
    const phase = (c / copies) * Math.PI * 2;
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * Math.PI * 2;
      const r = 49 * (1 - depth - ripple + depth * Math.cos(petals * t + phase) + ripple * Math.cos(petals * 2 * t - phase));
      out += `${i ? "L" : "M"}${(50 + r * Math.cos(t)).toFixed(1)} ${(50 + r * Math.sin(t)).toFixed(1)}`;
    }
  }
  return out;
}

export function Rosette({ id, className }: { id: string; className?: string }) {
  const path = useMemo(() => rosettePath(id), [id]);
  return (
    <svg viewBox="0 0 100 100" className={className} fill="none" stroke="currentColor" strokeWidth={0.6} aria-hidden>
      <path d={path} />
    </svg>
  );
}

const TERMINAL = ["COMPLETED", "FAILED", "DEAD_LETTERED", "CANCELLED"];
const TORN = ["FAILED", "DEAD_LETTERED"];

/** Outcome stamp for finished jobs, a plain live label otherwise. Lands with a thump only when the status changes on screen. */
export function Stamp({ status, className }: { status: string; className?: string }) {
  const first = useRef(status);
  const s = statusInfo(status);
  if (!TERMINAL.includes(status))
    return (
      <span className={cn("inline-flex shrink-0 items-center gap-1.5 text-[15px] font-bold", TONE_TEXT[s.tone])}>
        <StatusMark status={status} />
        {s.label}
      </span>
    );
  return <span key={status} className={cn("stamp inline-block shrink-0 px-1.5 pt-[4px] pb-[3px] text-[14px]", TONE_TEXT[s.tone], first.current !== status && "animate-stamp", className)}>{s.label}</span>;
}

/** One hole per allowed attempt: filled when used. Large budgets are capped and read from the number instead. */
export function Punches({ used, max, className }: { used: number; max: number; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5", className)} title={`${used} of ${max} attempts used`}>
      <span className="flex gap-[3px]" aria-hidden>
        {Array.from({ length: Math.min(max, 5) }, (_, i) => (
          <span key={i} className={cn("size-[9px] rounded-full", i < used ? "bg-ink" : "shadow-[inset_0_0_0_1.5px_var(--line-strong)]")} />
        ))}
      </span>
      <span className="text-[14px] tabular-nums">
        {used}/{max}
        <span className="sr-only"> attempts</span>
      </span>
    </span>
  );
}

export const ticketState = (status: string) => ({
  "data-live": status === "RUNNING" || undefined,
  "data-torn": TORN.includes(status) || undefined,
  "data-void": status === "CANCELLED" || undefined,
});

type TicketJob = Pick<Job, "id" | "name" | "status" | "priority" | "attempts" | "maxAttempts" | "createdAt"> & Partial<Pick<Job, "durationMs" | "availableAt" | "workflow">>;

/** The standard ticket, used wherever a list of jobs is shown. */
export function JobTicket({ job: j, checked, onCheck, className }: { job: TicketJob; checked?: boolean; onCheck?: () => void; className?: string }) {
  const later = j.availableAt && (j.status === "QUEUED" || j.status === "RETRYING") && new Date(j.availableAt) > new Date();
  return (
    <article
      data-stock={stockOf(j.name)}
      {...ticketState(j.status)}
      className={cn("ticket group flex h-[124px] min-w-0 transition-transform duration-200 focus-within:-translate-y-0.5 hover:-translate-y-1 hover:-rotate-[0.6deg]", className)}
    >
      <Rosette id={j.id} className="pointer-events-none absolute -right-8 -bottom-12 size-40 opacity-[0.2]" />
      <div className="flex w-[58px] shrink-0 flex-col items-center justify-between py-3.5">
        <Glyph name={j.name} className="size-7" />
        {onCheck && <input type="checkbox" aria-label={`Select job ${shortId(j.id)}`} checked={!!checked} onChange={onCheck} className="relative z-10 size-[17px]! accent-ink" />}
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-between py-3 pr-5 pl-4">
        <div>
          <div className="flex items-start justify-between gap-2">
            <Link to={`/app/jobs/${j.id}`} className="ticket-link display-narrow min-w-0 truncate text-[20px]">
              {j.name}
            </Link>
            {j.priority !== "NORMAL" && <PriorityBadge priority={j.priority} />}
          </div>
          <p className="mt-0.5 truncate text-[14px] text-fg-2">
            <span className="font-mono">{shortId(j.id)}</span> · <span title={new Date(j.createdAt).toLocaleString()}>{timeAgo(j.createdAt)}</span>
            {j.workflow && <> · step {j.workflow.stepKey}</>}
          </p>
        </div>
        <div className="flex items-end justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5 overflow-hidden whitespace-nowrap">
            <Punches used={j.attempts} max={j.maxAttempts} />
            {j.durationMs != null && <span className="text-[14px] font-semibold tabular-nums">{duration(j.durationMs)}</span>}
          </div>
          {later ? <span className="shrink-0 text-[15px] font-bold text-sched">Runs {timeAgo(j.availableAt)}</span> : <Stamp status={j.status} />}
        </div>
      </div>
    </article>
  );
}

/** Upright ticket for racks and benches, where many stand side by side. The label carries what the size leaves out. */
export function RackTicket({ job: j, className, style }: { job: { id: string; name: string; status: string }; className?: string; style?: React.CSSProperties }) {
  const [family, ...rest] = j.name.split(".");
  return (
    <Link
      to={`/app/jobs/${j.id}`}
      aria-label={`${j.name} ${shortId(j.id)}, ${statusInfo(j.status).label.toLowerCase()}`}
      data-stock={stockOf(j.name)}
      {...ticketState(j.status)}
      style={style}
      className={cn("ticket ticket-tall flex h-[128px] w-[84px] shrink-0 flex-col transition-transform duration-200 hover:z-20 hover:-translate-y-3 focus-visible:z-20 focus-visible:-translate-y-3", className)}
    >
      <span className="grid h-[46px] place-items-center">
        <Glyph name={j.name} className="size-6" />
      </span>
      <span className="flex min-h-0 flex-1 flex-col justify-between overflow-hidden px-2 pt-2.5 pb-2">
        <span className="display-narrow text-[15px]">
          {family}
          <br />
          <span className="font-normal">{rest.join(".")}</span>
        </span>
        <span className="flex items-center justify-between font-mono text-[13px]">
          {j.id.slice(0, 4)}
          <StatusMark status={j.status} className="size-3.5" />
        </span>
      </span>
    </Link>
  );
}
