import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { cn } from "./cn";

export function CopyButton({ value, label = "Copy", className, showLabel }: { value: string; label?: string; className?: string; showLabel?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn("inline-flex h-6 min-w-6 items-center justify-center gap-1 rounded-md px-1 text-[12px] text-muted transition-colors hover:bg-surface-2 hover:text-fg", className)}
      onClick={async () => {
        await navigator.clipboard?.writeText(value);
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
    >
      {done ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
      {showLabel && <span>{done ? "Copied" : "Copy"}</span>}
      <span className="sr-only" aria-live="polite">
        {done ? "Copied" : ""}
      </span>
    </button>
  );
}

export function CodeBlock({ code, lang, className }: { code: string; lang?: string; className?: string }) {
  return (
    <div className={cn("group relative overflow-hidden rounded-lg border border-line bg-surface-2/60", className)}>
      {lang && <div className="border-b border-line px-3 py-1.5 font-mono text-[11px] text-muted">{lang}</div>}
      <CopyButton value={code} label="Copy code" className="absolute top-1.5 right-1.5 bg-surface opacity-0 shadow-[0_0_0_1px_var(--line)] group-hover:opacity-100 focus:opacity-100" />
      <pre className="overflow-x-auto p-3 font-mono text-[12.5px] leading-relaxed text-fg-2">
        <code>{code}</code>
      </pre>
    </div>
  );
}

const TOKEN = /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;

/** Minimal JSON highlighting: keys, strings, numbers, literals. React escapes every token. */
function highlight(text: string) {
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const [all, str, colon, lit, n] = m;
    if (str && colon) out.push(<span key={m.index} className="text-accent-text">{str}</span>, colon);
    else if (str) out.push(<span key={m.index} className="text-ok">{str}</span>);
    else if (lit) out.push(<span key={m.index} className="text-sched">{lit}</span>);
    else if (n) out.push(<span key={m.index} className="text-warn">{n}</span>);
    else out.push(all);
    last = m.index + all.length;
  }
  out.push(text.slice(last));
  return out;
}

export function JsonView({ value, empty = "null", className }: { value: unknown; empty?: string; className?: string }) {
  if (value === null || value === undefined) return <p className="text-[13px] text-muted">{empty}</p>;
  const text = JSON.stringify(value, null, 2);
  return (
    <div className={cn("group relative", className)}>
      <CopyButton value={text} label="Copy JSON" className="absolute top-1.5 right-1.5 bg-surface opacity-0 shadow-[0_0_0_1px_var(--line)] group-hover:opacity-100 focus:opacity-100" />
      <pre className="max-h-96 overflow-auto rounded-md border border-line bg-surface-2/60 p-3 font-mono text-[12px] leading-relaxed text-fg-2">{highlight(text)}</pre>
    </div>
  );
}

export const Mono = ({ children, className }: { children: React.ReactNode; className?: string }) => <span className={cn("font-mono text-[12.5px]", className)}>{children}</span>;
