import { Activity, CalendarClock, Check, ChevronsUpDown, Cpu, FileText, GitBranch, Inbox, Layers, LayoutDashboard, ListTree, LogOut, Menu, Monitor, Moon, Plus, Settings, Sun, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { post } from "@/lib/api";
import { useJobCounts, useMe, useProjects } from "@/lib/queries";
import { useRealtime } from "@/lib/realtime";
import { useUi, type Theme } from "@/store/ui";
import { cn } from "../ui/cn";
import { Logo } from "./Logo";

const GROUPS = [
  {
    label: "Monitor",
    items: [
      { to: "/app", label: "Overview", icon: LayoutDashboard },
      { to: "/app/queues", label: "Queues", icon: Layers },
      { to: "/app/workers", label: "Workers", icon: Cpu },
    ],
  },
  {
    label: "Operate",
    items: [
      { to: "/app/jobs", label: "Jobs", icon: ListTree },
      { to: "/app/workflows", label: "Workflows", icon: GitBranch },
      { to: "/app/schedules", label: "Schedules", icon: CalendarClock },
      { to: "/app/dead-letter", label: "Dead letter", icon: Inbox, badge: "dlq" as const },
    ],
  },
];
const FOOTER_NAV = [
  { to: "/docs", label: "Docs", icon: FileText },
  { to: "/app/settings", label: "Settings", icon: Settings },
];

const CONNECTION = {
  live: { label: "Live", dot: "bg-ok", hint: "Receiving real-time updates" },
  connecting: { label: "Connecting", dot: "bg-warn animate-soft-pulse", hint: "Opening the real-time connection" },
  reconnecting: { label: "Reconnecting", dot: "bg-warn animate-soft-pulse", hint: "Connection lost; data refreshes on reconnect" },
  offline: { label: "Offline", dot: "bg-err", hint: "No real-time updates; pages poll instead" },
};

export function ConnectionStatus({ className }: { className?: string }) {
  const c = useUi((s) => s.connection);
  const s = CONNECTION[c];
  return (
    <span role="status" title={s.hint} className={cn("inline-flex items-center gap-1.5 text-[12px] text-muted", className)}>
      <span className="relative inline-flex size-1.5">
        {c === "live" && <span className="animate-ping-dot absolute inset-0 rounded-full bg-ok" />}
        <span className={cn("relative size-1.5 rounded-full", s.dot)} />
      </span>
      <span>{s.label}</span>
      <span className="sr-only">: {s.hint}</span>
    </span>
  );
}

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

function ProjectSwitcher() {
  const { data: projects } = useProjects();
  const { projectId, setProject } = useUi();
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const navigate = useNavigate();
  const qc = useQueryClient();
  const current = projects?.find((p) => p.id === projectId);
  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Project: ${current?.name ?? "none"}. Switch project`}
        className="flex w-full items-center gap-2.5 rounded-lg border border-line bg-surface px-2 py-1.5 text-left shadow-[0_1px_0_rgb(0_0_0/0.03)] transition-colors hover:border-line-strong"
      >
        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-accent text-[11px] font-semibold text-accent-fg">{current?.name[0]?.toUpperCase() ?? "?"}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] leading-tight font-medium">{current?.name ?? "Select project"}</span>
          <span className="block text-[11px] leading-tight text-muted">{current ? current.role.toLowerCase() : "project"}</span>
        </span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-muted" />
      </button>
      {open && (
        <div role="listbox" aria-label="Projects" className="animate-enter absolute top-full right-0 left-0 z-30 mt-1 rounded-lg border border-line bg-surface p-1 shadow-pop">
          <p className="eyebrow px-2 pt-1.5 pb-1">Projects</p>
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
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-surface-2"
            >
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              <span className="text-[11px] text-muted">{p.role.toLowerCase()}</span>
              <Check className={cn("size-3.5 text-accent-text", p.id !== projectId && "invisible")} />
            </button>
          ))}
          <div className="my-1 border-t border-line" />
          <button onClick={() => (setOpen(false), navigate("/app/projects/new"))} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-fg-2 hover:bg-surface-2">
            <Plus className="size-3.5" /> New project
          </button>
        </div>
      )}
    </div>
  );
}

const THEMES: { value: Theme; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

function UserMenu() {
  const { data: me } = useMe();
  const { theme, setTheme } = useUi();
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const navigate = useNavigate();
  const qc = useQueryClient();
  return (
    <div ref={ref} className="relative">
      {open && (
        <div role="menu" aria-label="Account" className="animate-enter absolute right-0 bottom-full left-0 z-30 mb-1 rounded-lg border border-line bg-surface p-1 shadow-pop">
          <div className="px-2 py-1.5">
            <p className="truncate text-[13px] font-medium">{me?.name}</p>
            <p className="truncate text-[12px] text-muted">{me?.email}</p>
          </div>
          <div className="my-1 border-t border-line" />
          <div className="px-2 py-1">
            <p className="eyebrow mb-1.5">Theme</p>
            <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-0.5 rounded-md bg-surface-2 p-0.5">
              {THEMES.map((t) => (
                <button
                  key={t.value}
                  role="radio"
                  aria-checked={theme === t.value}
                  onClick={() => setTheme(t.value)}
                  className={cn("flex h-7 items-center justify-center gap-1 rounded-[5px] text-[12px] transition-colors", theme === t.value ? "bg-surface text-fg shadow-[0_1px_2px_rgb(0_0_0/0.08)]" : "text-muted hover:text-fg")}
                >
                  <t.icon className="size-3.5" aria-hidden />
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <div className="my-1 border-t border-line" />
          <button role="menuitem" onClick={() => (setOpen(false), navigate("/app/settings"))} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-fg-2 hover:bg-surface-2">
            <Settings className="size-3.5" /> Settings
          </button>
          <button
            role="menuitem"
            onClick={async () => {
              await post("/auth/logout").catch(() => undefined);
              qc.clear();
              navigate("/login");
            }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-fg-2 hover:bg-surface-2"
          >
            <LogOut className="size-3.5" /> Log out
          </button>
        </div>
      )}
      <button onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label="Account menu" className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-surface-2">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-fg text-[12px] font-semibold text-bg">{me?.name?.[0]?.toUpperCase()}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12.5px] leading-tight font-medium">{me?.name}</span>
          <span className="block truncate text-[11.5px] leading-tight text-muted">{me?.email}</span>
        </span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-muted" />
      </button>
    </div>
  );
}

function NavItem({ to, label, icon: Icon, badge }: { to: string; label: string; icon: typeof Sun; badge?: number }) {
  return (
    <NavLink
      to={to}
      end={to === "/app"}
      className={({ isActive }) =>
        cn(
          "group relative flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] transition-colors max-md:h-10",
          isActive ? "bg-surface font-medium text-fg shadow-[0_1px_2px_rgb(0_0_0/0.05),inset_0_0_0_1px_var(--line)]" : "text-fg-2 hover:bg-surface-2 hover:text-fg",
        )
      }
    >
      {({ isActive }) => (
        <>
          <Icon className={cn("size-4 shrink-0", isActive ? "text-accent-text" : "text-muted group-hover:text-fg-2")} aria-hidden />
          <span className="flex-1">{label}</span>
          {!!badge && (
            <span className="rounded-full bg-err/10 px-1.5 text-[11px] leading-[18px] font-medium text-err tabular-nums">
              {badge > 999 ? "999+" : badge}
              <span className="sr-only"> jobs</span>
            </span>
          )}
        </>
      )}
    </NavLink>
  );
}

function SidebarContent() {
  const counts = useJobCounts();
  const dlq = counts.data?.DEAD_LETTERED ?? 0;
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-12 items-center px-1">
        <Logo />
      </div>
      <ProjectSwitcher />
      <nav aria-label="Main" className="mt-5 flex-1 space-y-5 overflow-y-auto">
        {GROUPS.map((g) => (
          <div key={g.label}>
            <p className="eyebrow mb-1 px-2">{g.label}</p>
            <div className="flex flex-col gap-px">
              {g.items.map((n) => (
                <NavItem key={n.to} {...n} badge={"badge" in n ? dlq : undefined} />
              ))}
            </div>
          </div>
        ))}
      </nav>
      <div className="space-y-1 border-t border-line pt-3">
        <nav aria-label="Secondary" className="flex flex-col gap-px">
          {FOOTER_NAV.map((n) => (
            <NavItem key={n.to} {...n} />
          ))}
        </nav>
        <div className="flex items-center gap-2 px-2 py-1.5">
          <Activity className="size-4 text-muted" aria-hidden />
          <ConnectionStatus />
        </div>
        <UserMenu />
      </div>
    </div>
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
      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-bg/90 px-3 backdrop-blur-md md:hidden">
        <button onClick={() => setOpen(true)} aria-label="Open navigation" aria-expanded={open} className="grid size-10 place-items-center rounded-md text-fg-2 hover:bg-surface-2">
          <Menu className="size-5" />
        </button>
        <Logo />
        <ConnectionStatus className="ml-auto" />
      </header>
      <dialog
        ref={ref}
        onClose={() => setOpen(false)}
        onClick={(e) => e.target === ref.current && setOpen(false)}
        aria-label="Navigation"
        className="drawer m-0 h-dvh max-h-dvh w-[288px] max-w-[85vw] border-r border-line bg-bg p-0 text-fg backdrop:bg-[rgb(10_12_16/0.45)]"
      >
        {open && (
          <div className="relative h-full px-3 pb-3">
            <button onClick={() => setOpen(false)} aria-label="Close navigation" className="absolute top-2 right-2 grid size-9 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg">
              <X className="size-4" />
            </button>
            <SidebarContent />
          </div>
        )}
      </dialog>
    </>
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
      <aside className="sticky top-0 hidden h-screen w-[240px] shrink-0 border-r border-line bg-bg px-3 pb-3 md:block">
        <SidebarContent />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <MobileNav />
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1360px] flex-1 px-4 py-5 outline-none sm:px-6 md:py-7 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

export function PageHeader({ title, description, actions, eyebrow }: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; eyebrow?: React.ReactNode }) {
  return (
    <div className="animate-enter mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        {eyebrow && <div className="mb-1.5">{eyebrow}</div>}
        <h1 className="text-[20px] leading-tight font-semibold tracking-[-0.015em]">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-[13px] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
