import { forwardRef, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cn } from "./cn";

// cn() is a plain join (no tailwind-merge), so a caller-supplied width must replace the default rather than compete with it
const width = (className?: string) => (/(^|\s)w-/.test(className ?? "") ? "" : "w-full");

const control =
  "rounded-[5px] border border-line-strong bg-surface px-3 text-[15px] text-fg placeholder:text-muted transition-[border-color,box-shadow] duration-150 hover:border-fg-2 focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-[color-mix(in_srgb,var(--accent)_18%,transparent)] disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-err aria-[invalid=true]:focus:ring-[color-mix(in_srgb,var(--err)_18%,transparent)]";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...p }, ref) {
  return <input ref={ref} {...p} className={cn(control, width(className), "h-9 max-sm:h-10 max-sm:text-[16px]", className)} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...p }, ref) {
  return <textarea ref={ref} {...p} className={cn(control, width(className), "py-2 font-mono text-[13.5px] leading-relaxed", className)} />;
});

export function Select({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...p} className={cn(control, width(className), "h-9 max-sm:h-10 pr-7 appearance-none bg-[length:12px] bg-[right_8px_center] bg-no-repeat", className)} style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='%239a7f88' stroke-width='2'%3E%3Cpath d='M4 6l4 4 4-4'/%3E%3C/svg%3E")` }}>
      {children}
    </select>
  );
}

export function Field({ label, hint, error, children, htmlFor }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-[13.5px] font-semibold text-fg">
        {label}
      </label>
      {children}
      {error ? (
        <p className="flex items-center gap-1 text-[13px] text-err" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[13px] text-muted">{hint}</p>
      ) : null}
    </div>
  );
}

/** A strip of coupons for small option sets (time ranges, filters). */
export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full flex-wrap overflow-hidden font-sans tracking-normal rounded-[4px] bg-surface shadow-[inset_0_0_0_1.5px_var(--fg)]">
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn("h-9 px-3.5 text-[15px] font-semibold transition-colors not-first:border-l-2 not-first:border-dotted not-first:border-line-strong focus-visible:outline-offset-[-4px] max-sm:h-10 max-sm:px-3", value === o.value ? "bg-accent text-accent-fg" : "hover:bg-surface-2")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
