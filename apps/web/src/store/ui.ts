import { create } from "zustand";
import { persist } from "zustand/middleware";

export type Theme = "light" | "dark" | "system";
export type Connection = "connecting" | "live" | "reconnecting" | "offline";

interface UiState {
  theme: Theme;
  projectId: string | null;
  connection: Connection;
  jobsView: "tickets" | "list";
  setJobsView: (v: "tickets" | "list") => void;
  setTheme: (t: Theme) => void;
  setProject: (id: string | null) => void;
  setConnection: (c: Connection) => void;
}

/** Client-only state: theme, selected project, jobs layout, socket status. Server state lives in TanStack Query. */
export const useUi = create<UiState>()(
  persist(
    (set) => ({
      theme: "system",
      projectId: null,
      connection: "connecting",
      jobsView: "tickets",
      setJobsView: (jobsView) => set({ jobsView }),
      setTheme: (theme) => {
        applyTheme(theme);
        set({ theme });
      },
      setProject: (projectId) => set({ projectId }),
      setConnection: (connection) => set({ connection }),
    }),
    { name: "ff-ui", partialize: (s) => ({ theme: s.theme, projectId: s.projectId, jobsView: s.jobsView }) },
  ),
);

export function applyTheme(theme: Theme) {
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

interface Toast {
  id: number;
  kind: "success" | "error" | "info";
  title: string;
  detail?: string;
}
interface ToastState {
  toasts: Toast[];
  push: (t: Omit<Toast, "id">) => void;
  dismiss: (id: number) => void;
}
let seq = 0;
export const useToasts = create<ToastState>((set, getState) => ({
  toasts: [],
  push: (t) => {
    const id = ++seq;
    set({ toasts: [...getState().toasts.slice(-3), { ...t, id }] });
    setTimeout(() => getState().dismiss(id), t.kind === "error" ? 7000 : 3500);
  },
  dismiss: (id) => set({ toasts: getState().toasts.filter((x) => x.id !== id) }),
}));
export const toast = {
  success: (title: string, detail?: string) => useToasts.getState().push({ kind: "success", title, detail }),
  error: (title: string, detail?: string) => useToasts.getState().push({ kind: "error", title, detail }),
  info: (title: string, detail?: string) => useToasts.getState().push({ kind: "info", title, detail }),
};

/** In-app confirmation (replaces window.confirm): `if (!(await confirmAction({...}))) return;` */
export interface ConfirmRequest {
  title: string;
  description?: string;
  confirmLabel?: string;
  tone?: "danger" | "default";
  /** require typing this exact text before the confirm button enables */
  typeToConfirm?: string;
}
interface ConfirmState {
  request: (ConfirmRequest & { resolve: (ok: boolean) => void }) | null;
}
export const useConfirmStore = create<ConfirmState>(() => ({ request: null }));
export const confirmAction = (req: ConfirmRequest) =>
  new Promise<boolean>((resolve) => {
    useConfirmStore.getState().request?.resolve(false);
    useConfirmStore.setState({ request: { ...req, resolve } });
  });
