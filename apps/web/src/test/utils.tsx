import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { vi } from "vitest";
import { useUi } from "@/store/ui";

type Handler = (req: { url: URL; method: string; body: unknown }) => { status?: number; body?: unknown } | unknown;

/**
 * Stubs fetch with a route table: keys are "METHOD /path" (path after /api/v1). Returns the recorded calls.
 * A route returning reply(status, body) controls the raw response; anything else is sent as `{ data: value }`.
 */
export const reply = (status: number, body?: unknown) => ({ __reply: true as const, status, body });
export function mockApi(routes: Record<string, Handler | unknown>) {
  const calls: { method: string; url: URL; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init: RequestInit = {}) => {
      const url = new URL(String(input), "http://localhost");
      const method = init.method ?? "GET";
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });
      const path = url.pathname.replace(/^\/api\/v1/, "");
      const key = Object.keys(routes).find((k) => {
        const [m, p] = k.split(" ");
        return m === method && new RegExp(`^${p!.replace(/:[^/]+/g, "[^/]+")}$`).test(path);
      });
      if (!key) return new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: `no mock for ${method} ${path}` } }), { status: 404 });
      const route = routes[key];
      const out = typeof route === "function" ? (route as Handler)({ url, method, body }) : route;
      const explicit = out && typeof out === "object" && "__reply" in out ? (out as ReturnType<typeof reply>) : null;
      const status = explicit?.status ?? 200;
      if (status === 204) return new Response(null, { status });
      return new Response(JSON.stringify(explicit ? explicit.body : { data: out }), { status, headers: { "content-type": "application/json" } });
    }),
  );
  return calls;
}

export function renderAt(path: string, routes: { path: string; element: ReactNode }[]) {
  useUi.setState({ projectId: "11111111-1111-4111-8111-111111111111" });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return {
    qc,
    ...render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            {routes.map((r) => (
              <Route key={r.path} path={r.path} element={r.element} />
            ))}
            <Route path="*" element={<p>other page</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  };
}

export const job = (over: Record<string, unknown> = {}) => ({
  id: "aaaaaaaa-0000-4000-8000-000000000001",
  projectId: "11111111-1111-4111-8111-111111111111",
  name: "email.send",
  status: "QUEUED",
  priority: "NORMAL",
  payload: { to: "ada@example.com" },
  attempts: 0,
  maxAttempts: 3,
  attemptsRemaining: 3,
  backoff: { strategy: "exponential", initialDelayMs: 2000, maxDelayMs: 300000 },
  timeoutMs: 30000,
  idempotencyKey: null,
  result: null,
  error: null,
  workerId: null,
  scheduleId: null,
  workflow: null,
  createdAt: new Date().toISOString(),
  availableAt: new Date().toISOString(),
  queuedAt: null,
  startedAt: null,
  finishedAt: null,
  archivedAt: null,
  durationMs: null,
  ...over,
});
