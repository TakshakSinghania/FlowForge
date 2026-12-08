import { Loader2 } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";

type Variant = "primary" | "secondary" | "ghost" | "danger";
const variants: Record<Variant, string> = {
  primary: "bg-accent text-accent-fg border-transparent shadow-[inset_0_1px_0_rgb(255_255_255/0.12)] hover:bg-[color-mix(in_srgb,var(--accent)_88%,var(--fg))] dark:hover:bg-[color-mix(in_srgb,var(--accent)_85%,white)]",
  secondary: "bg-surface text-fg border-line shadow-[0_1px_0_rgb(0_0_0/0.03)] hover:bg-surface-2 hover:border-line-strong",
  ghost: "bg-transparent text-fg-2 border-transparent hover:bg-surface-2 hover:text-fg",
  danger: "bg-surface text-err border-line hover:bg-err/8 hover:border-err/40",
};
const sizes = { sm: "h-7 px-2.5 text-[12.5px]", md: "h-8 px-3 text-[13px] max-sm:h-9" };

/** Button look for elements that must stay links (navigation), so we don't nest <button> inside <a>. */
export const buttonClass = (variant: Variant = "secondary", size: "sm" | "md" = "md", className?: string) =>
  cn(
    "inline-flex select-none items-center justify-center gap-1.5 rounded-md border font-medium whitespace-nowrap transition-[background-color,border-color,color,transform] duration-150 active:translate-y-px disabled:pointer-events-none disabled:opacity-50",
    sizes[size],
    variants[variant],
    className,
  );

export function Button({
  variant = "secondary",
  size = "md",
  loading,
  icon,
  className,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md"; loading?: boolean; icon?: ReactNode }) {
  return (
    <button {...rest} disabled={disabled || loading} aria-busy={loading || undefined} className={buttonClass(variant, size, className)}>
      {loading ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
}
