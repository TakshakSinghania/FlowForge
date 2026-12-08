import { Link } from "react-router";

export function LogoMark({ className = "size-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="8" fill="#0e1116" />
      <rect x="0.5" y="0.5" width="31" height="31" rx="7.5" fill="none" stroke="white" strokeOpacity="0.08" />
      <path d="M9 22V10h12M9 16h7" stroke="#e9ebf0" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <circle cx="22.5" cy="21.5" r="3" fill="#6f88ff" />
    </svg>
  );
}

export function Logo({ compact }: { compact?: boolean }) {
  return (
    <Link to="/" className="inline-flex items-center gap-2 rounded-md" aria-label="FlowForge home">
      <LogoMark />
      {!compact && <span className="text-[15px] font-semibold tracking-[-0.01em]">FlowForge</span>}
    </Link>
  );
}
