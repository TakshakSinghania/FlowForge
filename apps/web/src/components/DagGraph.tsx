import { validateDag } from "@flowforge/shared/src/dag";
import { useRef, useState } from "react";
import { GLYPHS, stockOf } from "./ticket";
import { cn } from "./ui/cn";
import { statusInfo } from "./ui/status";

export interface GraphNode {
  key: string;
  dependsOn: string[];
  title: string;
  subtitle?: string;
  status?: string;
}

const W = 212;
const H = 78;
const STUB = 46;
const GX = 72;
const GY = 20;
const PAD = 16;

/** Layered layout: column = topological level (from validateDag), rows stacked within a column. */
function layout(nodes: GraphNode[]) {
  const res = validateDag(nodes);
  const levels = res.ok ? res.levels : [nodes.map((n) => n.key)];
  const pos = new Map<string, { x: number; y: number }>();
  const tallest = Math.max(1, ...levels.map((l) => l.length));
  const height = tallest * H + (tallest - 1) * GY;
  levels.forEach((col, ci) => {
    const colH = col.length * H + (col.length - 1) * GY;
    col.forEach((k, ri) => pos.set(k, { x: PAD + ci * (W + GX), y: PAD + (height - colH) / 2 + ri * (H + GY) }));
  });
  return { pos, width: PAD * 2 + levels.length * W + (levels.length - 1) * GX, height: PAD * 2 + height };
}

const edgePath = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  const x1 = a.x + W;
  const y1 = a.y + H / 2;
  const x2 = b.x;
  const y2 = b.y + H / 2;
  const c = Math.max(30, (x2 - x1) / 2);
  return `M${x1},${y1} C${x1 + c},${y1} ${x2 - c},${y2} ${x2},${y2}`;
};

/**
 * SVG DAG. Read-only for workflow runs; in the builder, dragging from a node's right handle onto another
 * node calls onConnect(from, to) and the parent decides whether the edge is allowed.
 */
export function DagGraph({
  nodes,
  selected,
  onSelect,
  onConnect,
  onRemoveEdge,
}: {
  nodes: GraphNode[];
  selected?: string | null;
  onSelect?: (key: string) => void;
  onConnect?: (from: string, to: string) => void;
  onRemoveEdge?: (from: string, to: string) => void;
}) {
  const { pos, width, height } = layout(nodes);
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ from: string; x: number; y: number } | null>(null);
  const [hover, setHover] = useState<string | null>(null);

  const toLocal = (e: React.PointerEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const nodeAt = (p: { x: number; y: number }) => [...pos].find(([, v]) => p.x >= v.x && p.x <= v.x + W && p.y >= v.y && p.y <= v.y + H)?.[0];

  return (
    <div className="overflow-auto">
      <svg
        ref={svgRef}
        width={Math.max(width, 200)}
        height={height}
        role="img"
        aria-label={`Workflow graph with ${nodes.length} steps`}
        className="touch-none select-none"
        onPointerMove={(e) => drag && setDrag({ ...drag, ...toLocal(e) })}
        onPointerUp={(e) => {
          if (!drag) return;
          const target = nodeAt(toLocal(e));
          if (target && target !== drag.from) onConnect?.(drag.from, target);
          setDrag(null);
        }}
        onPointerLeave={() => setDrag(null)}
      >
        <defs>
          {(["line-strong", "ok"] as const).map((c) => (
            <marker key={c} id={`arrow-${c}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M0,0 L8,4 L0,8 z" fill={`var(--${c})`} />
            </marker>
          ))}
        </defs>
        {nodes.flatMap((n) =>
          n.dependsOn
            .filter((d) => pos.has(d))
            .map((d) => {
              const key = `${d}->${n.key}`;
              const done = nodes.find((x) => x.key === d)?.status === "COMPLETED";
              return (
                <g key={key}>
                  <path d={edgePath(pos.get(d)!, pos.get(n.key)!)} fill="none" stroke={done ? "var(--ok)" : "var(--line-strong)"} strokeWidth={2.5} markerEnd={`url(#arrow-${done ? "ok" : "line-strong"})`} />
                  {onRemoveEdge && (
                    <path d={edgePath(pos.get(d)!, pos.get(n.key)!)} fill="none" stroke="transparent" strokeWidth={12} className="cursor-pointer" onClick={() => onRemoveEdge(d, n.key)}>
                      <title>{`Remove dependency ${d} → ${n.key}`}</title>
                    </path>
                  )}
                </g>
              );
            }),
        )}
        {drag && <path d={edgePath(pos.get(drag.from)!, { x: drag.x, y: drag.y - H / 2 })} fill="none" stroke="var(--accent)" strokeWidth={1.5} strokeDasharray="4 3" />}
        {nodes.map((n) => {
          const p = pos.get(n.key)!;
          const isSel = selected === n.key;
          return (
            <g
              key={n.key}
              transform={`translate(${p.x},${p.y})`}
              onClick={() => onSelect?.(n.key)}
              onPointerEnter={() => setHover(n.key)}
              onPointerLeave={() => setHover(null)}
              className={cn(onSelect && "cursor-pointer")}
              role={onSelect ? "button" : undefined}
              tabIndex={onSelect ? 0 : undefined}
              aria-label={`${n.key}: ${n.title}${n.status ? `, ${n.status.toLowerCase()}` : ""}`}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onSelect?.(n.key)}
            >
              <g className="ticket-ink" data-stock={stockOf(n.title)} data-void={n.status === "CANCELLED" || undefined}>
                <rect width={W} height={H} rx={4} fill="var(--stock)" />
                <path d={`M4 0H${STUB}V${H}H4a4 4 0 0 1-4-4V4a4 4 0 0 1 4-4`} fill="var(--stock-deep)" />
                <line x1={STUB} y1={9} x2={STUB} y2={H - 9} stroke="var(--ink)" strokeOpacity={0.45} strokeWidth={2} strokeDasharray="3 4" className={cn(n.status === "RUNNING" && "edge-active")} />
                <g transform={`translate(${STUB / 2 - 12},${H / 2 - 12})`} fill="var(--ink)">
                  {GLYPHS[stockOf(n.title)]}
                </g>
                <text x={STUB + 12} y={24} fontSize={16} className="display-narrow" fill="var(--ink)">
                  {clip(n.key, 20)}
                </text>
                <text x={STUB + 12} y={42} fontSize={13} fill="var(--ink)" fillOpacity={0.8}>
                  {clip(n.subtitle ?? n.title, 22)}
                </text>
                {n.status && (
                  <text x={STUB + 12} y={63} fontSize={13.5} fontWeight={700} fill={`var(--${statusInfo(n.status).tone})`}>
                    {statusInfo(n.status).label}
                  </text>
                )}
              </g>
              <circle cx={STUB} cy={0} r={6} fill="var(--surface)" />
              <circle cx={STUB} cy={H} r={6} fill="var(--surface)" />
              {(isSel || (drag && hover === n.key && drag.from !== n.key)) && <rect x={-4} y={-4} width={W + 8} height={H + 8} rx={7} fill="none" stroke="var(--fg)" strokeWidth={2.5} />}
              {onConnect && (
                <circle
                  cx={W}
                  cy={H / 2}
                  r={6}
                  fill="var(--surface)"
                  stroke="var(--accent)"
                  strokeWidth={1.5}
                  className="cursor-crosshair"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setDrag({ from: n.key, ...toLocal(e) });
                  }}
                >
                  <title>Drag onto another step to make it depend on this one</title>
                </circle>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
