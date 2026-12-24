import { Link } from "react-router";
import { cn } from "../ui/cn";

/** A torn-off job ticket with the F punched through it. Drawn in currentColor so it sits on any stock. */
export function LogoMark({ className = "size-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <path fill="currentColor" fillRule="evenodd" transform="rotate(-9 16 16)" d="M3 6h7.200a2.300 2.300 0 0 0 4.600 0H29v20H14.800a2.300 2.300 0 0 0-4.600 0H3zM16.300 10.500v11.200h3.100v-4.100h4.300v-2.500h-4.300v-2h5.400v-2.600zM6.900 14.200a1.800 1.800 0 1 0 0 3.600 1.800 1.800 0 0 0 0-3.600" />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <Link to="/" className={cn("inline-flex items-center gap-2 rounded-md", className)} aria-label="FlowForge home">
      <LogoMark />
      <span className="display text-[21px]">FlowForge</span>
    </Link>
  );
}
