import { AlertTriangle, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useConfirmStore } from "@/store/ui";
import { Button } from "./button";
import { cn } from "./cn";
import { Input } from "./form";

/** Native <dialog>: focus trapping, Escape and inert background come from the browser. */
export function Dialog({ open, onClose, title, description, children, footer, wide, className }: { open: boolean; onClose: () => void; title: string; description?: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      // showModal focuses the close button; the first form field is the more useful start
      d.querySelector<HTMLElement>("input:not([type=checkbox]),textarea,select")?.focus();
    }
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className={cn("m-auto w-[calc(100vw-1.5rem)] rounded-xl border border-line bg-surface p-0 text-fg shadow-pop backdrop:bg-[rgb(10_12_16/0.45)]", wide ? "max-w-3xl" : "max-w-lg", className)}
    >
      {open && (
        <div className="flex max-h-[min(85vh,calc(100dvh-1.5rem))] flex-col">
          <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
              {description && <p className="mt-0.5 text-[13px] text-muted">{description}</p>}
            </div>
            <button onClick={onClose} aria-label="Close" className="-m-1 rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-fg">
              <X className="size-4" />
            </button>
          </header>
          <div className="overflow-y-auto px-5 py-4">{children}</div>
          {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-line bg-surface-2/40 px-5 py-3">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}

/** Renders the pending confirmAction() request. Mounted once in App. */
export function ConfirmHost() {
  const req = useConfirmStore((s) => s.request);
  const [typed, setTyped] = useState("");
  const close = (ok: boolean) => {
    req?.resolve(ok);
    useConfirmStore.setState({ request: null });
    setTyped("");
  };
  const blocked = !!req?.typeToConfirm && typed !== req.typeToConfirm;
  return (
    <Dialog
      open={!!req}
      onClose={() => close(false)}
      title={req?.title ?? ""}
      footer={
        <>
          <Button onClick={() => close(false)}>Cancel</Button>
          <Button variant={req?.tone === "danger" ? "danger" : "primary"} disabled={blocked} onClick={() => close(true)} autoFocus={!req?.typeToConfirm}>
            {req?.confirmLabel ?? "Confirm"}
          </Button>
        </>
      }
    >
      <div className="flex gap-3">
        {req?.tone === "danger" && (
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-err/10 text-err">
            <AlertTriangle className="size-4" />
          </span>
        )}
        <div className="min-w-0 flex-1 space-y-3">
          {req?.description && <p className="text-[13px] leading-relaxed text-fg-2">{req.description}</p>}
          {req?.typeToConfirm && (
            <label className="block space-y-1.5 text-[12.5px] text-fg-2">
              <span>
                Type <span className="font-mono font-medium text-fg">{req.typeToConfirm}</span> to confirm
              </span>
              <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
            </label>
          )}
        </div>
      </div>
    </Dialog>
  );
}
