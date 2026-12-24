import { AlertTriangle, CheckCircle2, Info, Loader2, RefreshCw, X } from "lucide-react";
import type { ReactNode } from "react";
import { errorMessage } from "@/lib/api";
import { useToasts } from "@/store/ui";
import { Button } from "./button";
import { cn } from "./cn";

export const Spinner = ({ className }: { className?: string }) => <Loader2 className={cn("size-4 animate-spin text-muted", className)} aria-label="Loading" />;

export const Skeleton = ({ className }: { className?: string }) => <div className={cn("skeleton rounded", className)} aria-hidden />;

export function EmptyState({ icon, title, description, action }: { icon?: ReactNode; title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      {icon && <div className="mb-4 grid size-14 -rotate-3 place-items-center border-2 border-dashed border-line-strong text-muted [&_svg]:size-6">{icon}</div>}
      <h3 className="subhead text-[21px]">{title}</h3>
      {description && <p className="mt-2 max-w-sm text-[15px] text-muted">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center px-6 py-12 text-center">
      <div className="mb-3 grid size-10 place-items-center rounded-full bg-err/12 text-err">
        <AlertTriangle className="size-4" />
      </div>
      <h3 className="subhead text-[19px]">Couldn’t load this</h3>
      <p className="mt-1 max-w-md text-[14px] text-muted">{errorMessage(error)}</p>
      {retry && (
        <Button className="mt-4" size="sm" icon={<RefreshCw className="size-3.5" />} onClick={retry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function Card({ title, actions, children, className, padded = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; padded?: boolean }) {
  return (
    <section className={cn("min-w-0 rounded-[6px] bg-surface", className)}>
      {(title || actions) && (
        <header className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-5 pt-4 pb-1">
          <h2 className="subhead text-[21px] text-fg">{title}</h2>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={padded ? "px-5 pt-3 pb-5" : "pt-2"}>{children}</div>
    </section>
  );
}

export function Toaster() {
  const { toasts, dismiss } = useToasts();
  return (
    <div aria-live="polite" className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-[min(360px,calc(100vw-2rem))] flex-col gap-2">
      {toasts.map((t) => (
        <div key={t.id} role={t.kind === "error" ? "alert" : "status"} className="animate-toast pointer-events-auto flex gap-2.5 rounded-[6px] bg-surface p-3.5 shadow-pop">
          {t.kind === "success" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" /> : t.kind === "error" ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-err" /> : <Info className="mt-0.5 size-4 shrink-0 text-run" />}
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-bold">{t.title}</p>
            {t.detail && <p className="mt-0.5 text-[13.5px] break-words text-muted">{t.detail}</p>}
          </div>
          <button onClick={() => dismiss(t.id)} className="self-start rounded p-0.5 text-muted hover:bg-surface-2 hover:text-fg" aria-label="Dismiss notification">
            <X className="size-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
