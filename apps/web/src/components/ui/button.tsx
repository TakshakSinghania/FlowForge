import { Loader2 } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";

type Variant = "primary" | "secondary" | "ghost" | "danger";
const variants: Record<Variant, string> = {
  primary: "bg-accent text-accent-fg border-transparent hover:bg-[color-mix(in_srgb,var(--accent)_82%,white)]",
  secondary: "bg-surface text-fg border-line-strong hover:border-fg",
  ghost: "bg-transparent text-fg-2 border-transparent hover:bg-fg/8 hover:text-fg",
  danger: "bg-surface text-err border-err/45 hover:bg-err hover:border-err hover:text-surface",
};
const sizes = { sm: "h-8 px-2.5 text-[14px]", md: "h-9 px-3.5 text-[15px] max-sm:h-10" };

/** Button look for elements that must stay links (navigation), so we don't nest <button> inside <a>. */
export const buttonClass = (variant: Variant = "secondary", size: "sm" | "md" = "md", className?: string) =>
  cn(
    "inline-flex select-none items-center justify-center gap-1.5 rounded-[5px] border font-semibold whitespace-nowrap transition-[background-color,border-color,color,transform] duration-150 active:translate-y-px disabled:pointer-events-none disabled:opacity-50",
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
