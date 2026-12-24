import { useId, type ReactNode } from "react";
import { useUi } from "@/store/ui";
import { cn } from "../ui/cn";
import { Logo } from "./Logo";

/** The shop lamp: lit in the dark theme, off in the light one. Pulling the cord switches; following the computer is an option in Settings. */
export function Lamp({ className }: { className?: string }) {
  const setTheme = useUi((s) => s.setTheme);
  const glow = useId(); // a page can hold two lamps, and a gradient inside the hidden one doesn't paint
  return (
    <button
      type="button"
      onClick={() => setTheme(document.documentElement.classList.contains("dark") ? "light" : "dark")}
      aria-label="Switch between light and dark"
      title="Pull the cord for light or dark"
      className={cn("lamp group block w-10 shrink-0 rounded-b-md", className)}
    >
      <svg viewBox="0 0 44 76" className="block w-full overflow-visible" aria-hidden>
        <linearGradient id={glow} x2="0" y2="1">
          <stop stopColor="#f0b93c" stopOpacity={0.5} />
          <stop offset="1" stopColor="#f0b93c" stopOpacity={0} />
        </linearGradient>
        <path className="lamp-on" d="M8 35h28l12 46H-4z" fill={`url(#${glow})`} />
        <path d="M22 0v17" stroke="currentColor" strokeWidth={1.8} />
        <g className="lamp-cord transition-[translate] group-hover:translate-y-0.5">
          <path d="M31 33v20" stroke="currentColor" strokeWidth={1.4} />
          <circle cx={31} cy={55} r={2.8} fill="currentColor" />
        </g>
        <circle cx={22} cy={35.500} r={5.500} fill="none" stroke="currentColor" strokeWidth={1.6} />
        <circle className="lamp-on" cx={22} cy={35.500} r={6.200} fill="var(--butter)" />
        <path d="M18 15h8v4c7 1.800 11.500 7.600 12 16H6c.5-8.400 5-14.200 12-16z" fill="currentColor" />
      </svg>
    </button>
  );
}

/** Frame shared by the app and the docs: logo and lamp on top, a strip of pages, whatever belongs at the foot. */
export function PanelBody({ corner = <Lamp className="-mt-px" />, top, foot, children }: { corner?: ReactNode; top?: ReactNode; foot?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-[68px] items-start justify-between pr-[calc(14px+var(--overhang))] pl-3.5">
        <Logo className="mt-4" />
        {corner}
      </div>
      <div className="pr-[calc(14px+var(--overhang))] pl-3.5">{top}</div>
      <div className="mt-5 min-h-0 flex-1 overflow-y-auto pb-4">{children}</div>
      <div className="pr-[calc(14px+var(--overhang))] pl-3.5">{foot}</div>
    </div>
  );
}

/** Desktop panel. The negative margin gives back the strip's overhang, so page content keeps its own gutter. */
export const SidePanel = ({ children }: { children: ReactNode }) => <aside className="side-panel sticky top-0 z-10 -mr-3.5 hidden h-screen w-[270px] shrink-0 md:block">{children}</aside>;
