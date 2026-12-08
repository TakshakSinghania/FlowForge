import { useEffect, useState } from "react";
import { Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Range } from "@/lib/types";
import { duration, num } from "@/lib/format";

const tick = { fontSize: 11, fill: "var(--muted)" };
// short entrance only; off when the user asks for reduced motion
const animate = typeof window !== "undefined" && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
/** Animate the first draw only: live refetches must not replay the entrance on a monitoring page. */
function useEntrance() {
  const [on, setOn] = useState(animate);
  useEffect(() => {
    const t = setTimeout(() => setOn(false), 700);
    return () => clearTimeout(t);
  }, []);
  return { isAnimationActive: on, animationDuration: 450, animationEasing: "ease-out" as const };
}

function timeLabel(range: Range) {
  return (t: string) => {
    const d = new Date(t);
    if (range === "1h" || range === "24h") return d.toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", hour12: false });
    return d.toLocaleDateString("en", { month: "short", day: "numeric" });
  };
}

function ChartTooltip({ active, payload, label, format }: { active?: boolean; payload?: { name: string; value: number; color: string }[]; label?: string; format: (v: number) => string }) {
  if (!active || !payload?.length || !label) return null;
  return (
    <div className="min-w-40 rounded-lg border border-line bg-surface px-3 py-2 text-[12px] shadow-pop">
      <p className="mb-1.5 text-muted">{new Date(label).toLocaleString("en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}</p>
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-2 py-0.5">
          <span className="size-2 rounded-[2px]" style={{ background: p.color }} />
          <span className="text-fg-2">{p.name}</span>
          <span className="ml-auto pl-4 font-medium tabular-nums">{format(p.value)}</span>
        </p>
      ))}
    </div>
  );
}

export function ChartLegend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          <span className="h-0.5 w-3 rounded-full" style={i.dashed ? { backgroundImage: `linear-gradient(90deg, ${i.color} 50%, transparent 50%)`, backgroundSize: "4px 2px" } : { background: i.color }} />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

export const THROUGHPUT_LEGEND = [
  { label: "Succeeded", color: "var(--ok)" },
  { label: "Failed attempts", color: "var(--err)" },
  { label: "Submitted", color: "var(--chart-neutral)", dashed: true },
];

export function ThroughputChart({ data, range, height = 232 }: { data: { t: string; succeeded: number; failed: number; created: number }[]; range: Range; height?: number }) {
  const anim = useEntrance();
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 8, right: 4, left: -18, bottom: 0 }}>
        <defs>
          <linearGradient id="gOk" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--ok)" stopOpacity={0.2} />
            <stop offset="100%" stopColor="var(--ok)" stopOpacity={0} />
          </linearGradient>
          <linearGradient id="gErr" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--err)" stopOpacity={0.14} />
            <stop offset="100%" stopColor="var(--err)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
        <XAxis dataKey="t" tickFormatter={timeLabel(range)} tick={tick} axisLine={false} tickLine={false} minTickGap={40} />
        <YAxis tick={tick} axisLine={false} tickLine={false} allowDecimals={false} />
        <Tooltip content={<ChartTooltip format={(v) => num(v)} />} cursor={{ stroke: "var(--line-strong)" }} />
        <Area type="monotone" dataKey="failed" name="Failed attempts" stroke="var(--err)" strokeWidth={1.5} fill="url(#gErr)" {...anim} />
        <Area type="monotone" dataKey="succeeded" name="Succeeded" stroke="var(--ok)" strokeWidth={1.75} fill="url(#gOk)" {...anim} />
        <Area type="monotone" dataKey="created" name="Submitted" stroke="var(--chart-neutral)" strokeDasharray="3 3" strokeWidth={1.25} fill="transparent" {...anim} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export const LATENCY_LEGEND = [
  { label: "Execution time", color: "var(--accent)" },
  { label: "Queue wait", color: "var(--sched)" },
];

export function LatencyChart({ data, range, height = 200 }: { data: { t: string; avgDurationMs: number; avgQueueLatencyMs: number }[]; range: Range; height?: number }) {
  const anim = useEntrance();
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: 4, left: -8, bottom: 0 }}>
        <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
        <XAxis dataKey="t" tickFormatter={timeLabel(range)} tick={tick} axisLine={false} tickLine={false} minTickGap={40} />
        <YAxis tick={tick} axisLine={false} tickLine={false} tickFormatter={(v) => duration(v)} />
        <Tooltip content={<ChartTooltip format={(v) => duration(v)} />} cursor={{ stroke: "var(--line-strong)" }} />
        <Line type="monotone" dataKey="avgDurationMs" name="Execution time" stroke="var(--accent)" strokeWidth={1.75} dot={false} {...anim} />
        <Line type="monotone" dataKey="avgQueueLatencyMs" name="Queue wait" stroke="var(--sched)" strokeWidth={1.5} dot={false} {...anim} />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function UtilizationChart({ data, range, height = 160 }: { data: { t: string; utilization: number }[]; range: Range; height?: number }) {
  const anim = useEntrance();
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 8, right: 4, left: -18, bottom: 0 }}>
        <defs>
          <linearGradient id="gUtil" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.18} />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
        <XAxis dataKey="t" tickFormatter={timeLabel(range)} tick={tick} axisLine={false} tickLine={false} minTickGap={40} />
        <YAxis tick={tick} axisLine={false} tickLine={false} domain={[0, 1]} tickFormatter={(v) => `${Math.round(v * 100)}%`} />
        <Tooltip content={<ChartTooltip format={(v) => `${(v * 100).toFixed(0)}%`} />} cursor={{ stroke: "var(--line-strong)" }} />
        <Area type="stepAfter" dataKey="utilization" name="Slot utilization" stroke="var(--accent)" fill="url(#gUtil)" strokeWidth={1.5} {...anim} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

/** Tiny inline series for metric tiles and worker rows. */
export function Sparkline({ values, max, color = "var(--accent)", width = 96, height = 22, label, fluid }: { values: number[]; max?: number; color?: string; width?: number; height?: number; label?: string; fluid?: boolean }) {
  if (values.length < 2) return <span className="text-[12px] text-muted">—</span>;
  const top = Math.max(1, max ?? Math.max(...values));
  const pts = values.map((v, i) => [(i / (values.length - 1)) * width, height - (Math.min(v, top) / top) * (height - 2) - 1] as const);
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  return (
    <svg width={fluid ? "100%" : width} height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="overflow-visible" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <polygon points={`0,${height} ${line} ${width},${height}`} fill={color} opacity={0.1} />
      <polyline points={line} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
