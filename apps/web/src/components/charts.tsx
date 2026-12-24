import { useEffect, useState } from "react";
import { Area, AreaChart, Bar, CartesianGrid, ComposedChart, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Range } from "@/lib/types";
import { duration, num } from "@/lib/format";

const tick = { fontSize: 13, fill: "var(--muted)" };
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
    <div className="min-w-40 rounded-[6px] bg-surface px-3.5 py-2.5 text-[14px] shadow-pop">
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
    <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px] text-fg-2">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          <span className="h-1 w-4 rounded-full" style={i.dashed ? { backgroundImage: `linear-gradient(90deg, ${i.color} 50%, transparent 50%)`, backgroundSize: "6px 4px" } : { background: i.color }} />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

export const THROUGHPUT_LEGEND = [
  { label: "Succeeded", color: "var(--chart-ok)" },
  { label: "Failed attempts", color: "var(--chart-err)" },
  { label: "Submitted", color: "var(--chart-neutral)", dashed: true },
];

export function ThroughputChart({ data, range, height = 232 }: { data: { t: string; succeeded: number; failed: number; created: number }[]; range: Range; height?: number }) {
  const anim = useEntrance();
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={data} margin={{ top: 8, right: 4, left: -18, bottom: 0 }} barCategoryGap="22%">
        <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
        <XAxis dataKey="t" tickFormatter={timeLabel(range)} tick={tick} axisLine={false} tickLine={false} minTickGap={40} />
        <YAxis tick={tick} axisLine={false} tickLine={false} allowDecimals={false} />
        <Tooltip content={<ChartTooltip format={(v) => num(v)} />} cursor={{ fill: "var(--surface-2)" }} />
        <Bar dataKey="succeeded" name="Succeeded" stackId="runs" fill="var(--chart-ok)" stroke="var(--surface)" strokeWidth={1} radius={2} maxBarSize={26} {...anim} />
        <Bar dataKey="failed" name="Failed attempts" stackId="runs" fill="var(--chart-err)" stroke="var(--surface)" strokeWidth={1} radius={2} maxBarSize={26} {...anim} />
        <Line type="monotone" dataKey="created" name="Submitted" stroke="var(--chart-neutral)" strokeDasharray="4 4" strokeWidth={2} dot={false} {...anim} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export const LATENCY_LEGEND = [
  { label: "Execution time", color: "var(--chart-run)" },
  { label: "Queue wait", color: "var(--chart-sched)" },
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
        <Line type="monotone" dataKey="avgDurationMs" name="Execution time" stroke="var(--chart-run)" strokeWidth={2} dot={false} {...anim} />
        <Line type="monotone" dataKey="avgQueueLatencyMs" name="Queue wait" stroke="var(--chart-sched)" strokeWidth={2} dot={false} {...anim} />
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
            <stop offset="0%" stopColor="var(--chart-run)" stopOpacity={0.28} />
            <stop offset="100%" stopColor="var(--chart-run)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
        <XAxis dataKey="t" tickFormatter={timeLabel(range)} tick={tick} axisLine={false} tickLine={false} minTickGap={40} />
        <YAxis tick={tick} axisLine={false} tickLine={false} domain={[0, 1]} tickFormatter={(v) => `${Math.round(v * 100)}%`} />
        <Tooltip content={<ChartTooltip format={(v) => `${(v * 100).toFixed(0)}%`} />} cursor={{ stroke: "var(--line-strong)" }} />
        <Area type="stepAfter" dataKey="utilization" name="Slot utilization" stroke="var(--chart-run)" fill="url(#gUtil)" strokeWidth={2} {...anim} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

/** Tiny inline series for metric tiles and worker rows. */
export function Sparkline({ values, max, color = "var(--accent)", width = 96, height = 22, label, fluid }: { values: number[]; max?: number; color?: string; width?: number; height?: number; label?: string; fluid?: boolean }) {
  if (values.length < 2) return <span className="text-[13px] text-muted">—</span>;
  const top = Math.max(1, max ?? Math.max(...values));
  const pts = values.map((v, i) => [(i / (values.length - 1)) * width, height - (Math.min(v, top) / top) * (height - 2) - 1] as const);
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  return (
    <svg width={fluid ? "100%" : width} height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="overflow-visible" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <polygon points={`0,${height} ${line} ${width},${height}`} fill={color} opacity={0.16} />
      <polyline points={line} fill="none" stroke={color} strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
