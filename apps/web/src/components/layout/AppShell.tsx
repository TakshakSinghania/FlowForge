import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { post } from "@/lib/api";
import { num } from "@/lib/format";
import { useJobCounts, useMe, useProjects } from "@/lib/queries";
import { useRealtime } from "@/lib/realtime";
import { useUi } from "@/store/ui";
import { Rosette } from "../ticket";
import { cn } from "../ui/cn";
import { Logo } from "./Logo";
import { Lamp, PanelBody, SidePanel } from "./SidePanel";

function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);
  return ref;
}

const ROLE: Record<string, string> = { OWNER: "You own this project", ADMIN: "You’re an admin here", MEMBER: "You’re a member here" };

function ProjectSwitcher() {
  const { data: projects } = useProjects();
  const { projectId, setProject } = useUi();
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const navigate = useNavigate();
  const qc = useQueryClient();
  const current = projects?.find((p) => p.id === projectId);
  return (
    <div ref={ref} className="relative mt-5">
      <button onClick={() => setOpen((o) => !o)} aria-haspopup="listbox" aria-expanded={open} aria-label={`Project: ${current?.name ?? "none"}. Switch project`} className="group block w-full rounded-[4px] text-left">
        <span className="flex items-baseline gap-2">
          <span className="subhead min-w-0 truncate pb-0.5 text-[25px]">{current?.name ?? "Pick a project"}</span>
          <svg viewBox="0 0 10 7" className={cn("w-2.5 shrink-0 -translate-y-0.5 transition-transform", open && "rotate-180")} fill="currentColor" aria-hidden>
            <path d="M0 0h10L5 7z" />
          </svg>
        </span>
        <span className="block text-[14px] text-muted group-hover:underline">{current ? ROLE[current.role] : "Nothing selected"}</span>
      </button>
      {open && (
        <div role="listbox" aria-label="Projects" className="animate-enter absolute top-full right-0 left-0 z-30 mt-2 max-h-[60vh] overflow-y-auto rounded-[4px] bg-surface py-2 text-fg shadow-pop [--ring:var(--accent)]">
          {projects?.map((p) => (
            <button
              key={p.id}
              role="option"
              aria-selected={p.id === projectId}
              onClick={() => {
                setProject(p.id);
                setOpen(false);
                void qc.invalidateQueries();
                navigate("/app");
              }}
              className={cn("block w-full truncate px-3.5 py-2 text-left text-[16px]", p.id === projectId ? "bg-accent font-bold text-accent-fg" : "hover:bg-surface-2")}
            >
              {p.name}
            </button>
          ))}
          <button onClick={() => (setOpen(false), navigate("/app/projects/new"))} className="mt-2 block w-full border-t-2 border-dotted border-line-strong px-3.5 pt-3 pb-1.5 text-left text-[15px] text-accent-text hover:underline">
            Start a new project
          </button>
        </div>
      )}
    </div>
  );
}

/** The signed-in person's time card. The engraving is drawn from their account ID, the way a ticket's is from its job ID. */
function TimeCard() {
  const { data: me } = useMe();
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const navigate = useNavigate();
  const qc = useQueryClient();
  return (
    <div ref={ref} className="relative h-[60px]">
      <div className="time-card absolute inset-x-0 bottom-0">
        {me && <Rosette id={me.id} className="pointer-events-none absolute -top-8 -right-14 size-36 opacity-25" />}
        <button onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="time-card" aria-label={`Account: ${me?.name ?? ""}`} className="relative flex h-[60px] w-full items-center px-4 text-left focus-visible:outline-offset-[-5px]">
          <span className="subhead truncate pr-10 text-[18px]">{me?.name}</span>
        </button>
        <div id="time-card" className="rise relative -mt-3" data-open={open || undefined} inert={!open}>
          <div>
            <p className="px-4 text-[14px] [overflow-wrap:anywhere] text-[#5a2f3c]">{me?.email}</p>
            <button
              onClick={async () => {
                await post("/auth/logout").catch(() => undefined);
                qc.clear();
                navigate("/login");
              }}
              className="mx-4 mt-4 mb-5 h-9 rounded-[3px] bg-ink px-4 text-[15px] font-bold text-white hover:bg-ink/80"
            >
              Log out
            </button>
          </div>
        </div>
      </div>
      {/* lip of the slot the card stands in */}
      <div aria-hidden className="absolute -inset-x-1.5 -bottom-1 h-2.5 bg-bg shadow-[0_-2px_0_var(--line-strong)]" />
    </div>
  );
}

function AppNav({ corner }: { corner?: React.ReactNode }) {
  const c = useJobCounts().data;
  const pages: { to: string; label: string; note?: string | false }[] = [
    { to: "/app", label: "Overview" },
    { to: "/app/queues", label: "Queues", note: !!c?.QUEUED && `${num(c.QUEUED)} waiting` },
    { to: "/app/jobs", label: "Jobs", note: !!c?.RUNNING && `${num(c.RUNNING)} running` },
    { to: "/app/workflows", label: "Workflows" },
    { to: "/app/schedules", label: "Schedules" },
    { to: "/app/workers", label: "Workers" },
    { to: "/app/dead-letter", label: "Dead letter", note: !!c?.DEAD_LETTERED && `${num(c.DEAD_LETTERED)} stuck` },
  ];
  return (
    <PanelBody
      corner={corner}
      top={<ProjectSwitcher />}
      foot={
        <div className="pb-1">
          <nav aria-label="Help and settings" className="mb-5 flex gap-5 text-[16px]">
            {[
              ["/docs", "Docs"],
              ["/app/settings", "Settings"],
            ].map(([to, label]) => (
              <NavLink key={to} to={to!} className={({ isActive }) => cn("underline-offset-[6px] hover:underline", isActive && "font-bold underline decoration-butter decoration-[3px]")}>
                {label}
              </NavLink>
            ))}
          </nav>
          <TimeCard />
        </div>
      }
    >
      <nav aria-label="Main">
        <ul className="strip">
          {pages.map((p) => (
            <li key={p.to}>
              <NavLink to={p.to} end={p.to === "/app"} aria-describedby={p.note ? `note-${p.label}` : undefined}>
                {p.label}
              </NavLink>
              {p.note && (
                <span id={`note-${p.label}`} className="strip-note">
                  {p.note}
                </span>
              )}
            </li>
          ))}
        </ul>
      </nav>
    </PanelBody>
  );
}

function MobileNav() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const location = useLocation();
  useEffect(() => setOpen(false), [location.pathname, location.search]);
  useEffect(() => {
    const d = ref.current;
    if (open && d && !d.open) d.showModal();
    if (!open && d?.open) d.close();
  }, [open]);
  return (
    <>
      <header className="side-panel sticky top-0 z-20 flex h-14 items-start justify-between pr-2 pl-3.5 [--overhang:0px] md:hidden">
        <Logo className="mt-3" />
        <div className="flex items-start gap-2">
          <Lamp className="w-9" />
          <button onClick={() => setOpen(true)} aria-expanded={open} className="subhead mt-2 h-10 rounded-[4px] px-2.5 text-[17px]">
            Menu
          </button>
        </div>
      </header>
      <dialog
        ref={ref}
        onClose={() => setOpen(false)}
        onClick={(e) => e.target === ref.current && setOpen(false)}
        aria-label="Navigation"
        className="drawer side-panel m-0 h-dvh max-h-dvh w-[288px] max-w-[85vw] p-0 [--overhang:0px] backdrop:bg-[rgb(59_13_28/0.62)]"
      >
        {open && (
          <AppNav
            corner={
              <button onClick={() => setOpen(false)} className="subhead -mr-2 mt-3 h-10 rounded-[4px] px-2.5 text-[17px]">
                Close
              </button>
            }
          />
        )}
      </dialog>
    </>
  );
}

/** Says something only when live updates have stopped; while they work, the moving numbers are the sign. */
export function ConnectionNotice() {
  const c = useUi((s) => s.connection);
  const text = c === "reconnecting" ? "Reconnecting. What you see may be a little behind." : c === "offline" ? "Live updates are off, so these numbers may be out of date." : "";
  return (
    <div role="status" className={cn(text && "animate-enter sticky top-0 z-10 mb-5 bg-butter px-4 py-2.5 text-[15px] font-semibold text-ink max-md:top-14")}>
      {text}
    </div>
  );
}

export function AppShell() {
  const projectId = useUi((s) => s.projectId);
  useRealtime(projectId);
  return (
    <div className="flex min-h-screen">
      <a href="#main" className="sr-only z-50 rounded-md bg-surface px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to content
      </a>
      <SidePanel>
        <AppNav />
      </SidePanel>
      <div className="flex min-w-0 flex-1 flex-col">
        <MobileNav />
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1360px] flex-1 px-4 py-6 outline-none sm:px-6 md:py-9 md:pl-10 lg:pr-10 lg:pl-14">
          <ConnectionNotice />
          <Outlet />
        </main>
      </div>
    </div>
  );
}

export function PageHeader({ title, description, actions, eyebrow }: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; eyebrow?: React.ReactNode }) {
  return (
    <div className="animate-enter mb-7 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0">
        {eyebrow && <div className="mb-1.5">{eyebrow}</div>}
        <h1 className="display text-[34px] sm:text-[42px]">{title}</h1>
        {description && <p className="mt-2.5 max-w-[62ch] text-[16px] text-fg-2">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
