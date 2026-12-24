import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { job, mockApi, renderAt, reply } from "@/test/utils";
import { Login, Register } from "./Auth";
import Dashboard from "./Dashboard";
import JobDetail from "./JobDetail";
import Jobs from "./Jobs";
import Queues from "./Queues";

afterEach(() => vi.unstubAllGlobals());

describe("auth", () => {
  it("shows the server's error when login fails", async () => {
    mockApi({ "POST /auth/login": reply(401, { error: { code: "INVALID_CREDENTIALS", message: "Invalid email or password" } }) });
    renderAt("/login", [{ path: "/login", element: <Login /> }]);
    await userEvent.type(screen.getByLabelText("Email"), "ada@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "wrong-password");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email or password");
  });

  it("validates registration fields before calling the API", async () => {
    const calls = mockApi({});
    renderAt("/register", [{ path: "/register", element: <Register /> }]);
    await userEvent.type(screen.getByLabelText("Work email"), "not-an-email");
    await userEvent.type(screen.getByLabelText("Password"), "short");
    await userEvent.click(screen.getByRole("button", { name: /create account/i }));
    expect(screen.getByText("Enter your name")).toBeInTheDocument();
    expect(screen.getByText("Enter a valid email")).toBeInTheDocument();
    expect(screen.getByText("Use at least 10 characters")).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });
});

describe("dashboard", () => {
  it("renders metrics from the analytics API", async () => {
    mockApi({
      "GET /analytics/overview": {
        range: "24h",
        jobs: { total: 1234, byStatus: {}, completed: 1200, failed: 34, successRate: 0.9724 },
        active: { total: 7, running: 5, queued: 2, retrying: 0 },
        queue: { projectReady: 2, projectDelayed: 1, globalReady: 2, globalDelayed: 1 },
        executions: { succeeded: 1200, failed: 40, avgDurationMs: 412, p95DurationMs: 1500, avgQueueLatencyMs: 20, p95QueueLatencyMs: 80 },
        workers: { online: 3, unhealthy: 1, capacity: 24, busySlots: 5 },
      },
      "GET /analytics/jobs": { bucket: "30 minutes", series: [], byName: [{ name: "email.send", total: 1234, completed: 1200, failed: 34, avgDurationMs: 412, failureRate: 0.0276 }] },
      "GET /analytics/workers": { series: [] },
      "GET /catalog": [],
    });
    renderAt("/app", [{ path: "/app", element: <Dashboard /> }]);
    const metrics = await screen.findByRole("region", { name: "Key metrics" });
    await waitFor(() => expect(within(metrics).getByText("1,234")).toBeInTheDocument());
    expect(within(metrics).getByText("97.2%")).toBeInTheDocument();
    expect(within(metrics).getByText(/5\/24 slots busy · 1 unhealthy/)).toBeInTheDocument();
    expect(within(screen.getByLabelText("Execution statistics")).getByText("412ms")).toBeInTheDocument();
    // an unhealthy worker outranks everything else in the health banner
    expect(within(screen.getByRole("region", { name: "System health" })).getByText("Degraded")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "email.send" })).toHaveAttribute("href", "/app/jobs?name=email.send");
  });
});

describe("queues", () => {
  it("shows a retry in backoff under Delayed, where it is counted", async () => {
    const backoff = job({ name: "data.sync", status: "RETRYING", availableAt: new Date(Date.now() + 60_000).toISOString() });
    mockApi({
      "GET /analytics/overview": {
        range: "24h",
        jobs: { total: 1, byStatus: {}, completed: 0, failed: 0, successRate: null },
        active: { total: 1, running: 0, queued: 0, retrying: 1 },
        queue: { projectReady: 0, projectDelayed: 1, globalReady: 0, globalDelayed: 1 },
        executions: { succeeded: 0, failed: 1, avgDurationMs: null, p95DurationMs: null, avgQueueLatencyMs: null, p95QueueLatencyMs: null },
        workers: { online: 1, unhealthy: 0, capacity: 8, busySlots: 0 },
      },
      "GET /analytics/jobs": { bucket: "30 minutes", series: [], byName: [] },
      "GET /schedules/delayed-jobs": [],
      "GET /jobs": ({ url }: { url: URL }) => reply(200, { data: url.searchParams.get("status")?.includes("RETRYING") ? [backoff] : [], meta: { nextCursor: null } }),
      "GET /workers": [],
      "GET /catalog": [],
    });
    renderAt("/app/queues", [{ path: "/app/queues", element: <Queues /> }]);
    expect(await screen.findByRole("link", { name: /^data\.sync .*retrying$/ })).toBeInTheDocument();
    expect(screen.queryByText("Nothing set for later")).not.toBeInTheDocument();
    expect(screen.getByText("The line is empty")).toBeInTheDocument();
  });
});

describe("jobs list", () => {
  it("filters by status through the API and keeps the filter in the URL", async () => {
    const calls = mockApi({
      "GET /jobs": ({ url }: { url: URL }) => reply(200, { data: url.searchParams.get("status") === "FAILED" ? [job({ status: "FAILED", name: "report.generate" })] : [job()], meta: { nextCursor: null } }),
      "GET /jobs/counts": { QUEUED: 1, FAILED: 1 },
      "GET /catalog": [],
    });
    renderAt("/app/jobs", [{ path: "/app/jobs", element: <Jobs /> }]);
    expect(await screen.findByRole("link", { name: "email.send" })).toBeInTheDocument();

    await userEvent.click(within(screen.getByRole("group", { name: "Filter by status" })).getByRole("button", { name: /Failed/ }));
    expect(await screen.findByRole("link", { name: "report.generate" })).toBeInTheDocument();
    expect(calls.some((c) => c.url.pathname === "/api/v1/jobs" && c.url.searchParams.get("status") === "FAILED")).toBe(true);
    expect(screen.getByRole("button", { name: /Failed/, pressed: true })).toBeInTheDocument();
  });

  it("sends bulk actions for the selected jobs", async () => {
    const a = job({ id: "aaaaaaaa-0000-4000-8000-00000000000a", status: "FAILED" });
    const b = job({ id: "aaaaaaaa-0000-4000-8000-00000000000b", status: "FAILED" });
    const calls = mockApi({
      "GET /jobs": reply(200, { data: [a, b], meta: { nextCursor: null } }),
      "GET /jobs/counts": {},
      "GET /catalog": [],
      "POST /jobs/bulk-actions": ({ body }: { body: { ids: string[] } }) => body.ids.map((id) => ({ id, ok: true })),
    });
    renderAt("/app/jobs", [{ path: "/app/jobs", element: <Jobs /> }]);
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select all on this page" }));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(calls.find((c) => c.url.pathname.endsWith("/bulk-actions"))?.body).toEqual({ action: "retry", ids: [a.id, b.id] }));
  });
});

describe("job detail", () => {
  const detail = (over: Record<string, unknown>) => ({ ...job(over), executions: [] });

  it("retries a dead-lettered job and shows its error", async () => {
    const dead = detail({ status: "DEAD_LETTERED", attempts: 3, error: { code: "UPSTREAM_UNAVAILABLE", message: "Upstream returned 503", retryable: true } });
    const calls = mockApi({
      "GET /jobs/:id": dead,
      "GET /jobs/:id/logs": [],
      "POST /jobs/:id/retry": job({ status: "QUEUED" }),
    });
    renderAt(`/app/jobs/${dead.id}`, [{ path: "/app/jobs/:id", element: <JobDetail /> }]);
    expect(await screen.findByText(/Upstream returned 503/)).toBeInTheDocument();
    expect(screen.getByText("Retries exhausted after 3 attempts.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.pathname === `/api/v1/jobs/${dead.id}/retry`)).toBe(true));
  });

  it("offers cancel (not retry) for a running job", async () => {
    const running = detail({ status: "RUNNING", attempts: 1 });
    const calls = mockApi({ "GET /jobs/:id": running, "GET /jobs/:id/logs": [], "POST /jobs/:id/cancel": job({ status: "CANCELLED" }) });
    renderAt(`/app/jobs/${running.id}`, [{ path: "/app/jobs/:id", element: <JobDetail /> }]);
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.pathname.endsWith("/cancel"))).toBe(true));
  });

  it("filters logs by level", async () => {
    const d = detail({ status: "COMPLETED" });
    const calls = mockApi({
      "GET /jobs/:id": d,
      "GET /jobs/:id/logs": ({ url }: { url: URL }) =>
        url.searchParams.get("level") === "error"
          ? [{ id: "2", executionId: "e1", level: "error", message: "boom", data: null, createdAt: new Date().toISOString() }]
          : [{ id: "1", executionId: "e1", level: "info", message: "sending email", data: null, createdAt: new Date().toISOString() }],
    });
    renderAt(`/app/jobs/${d.id}`, [{ path: "/app/jobs/:id", element: <JobDetail /> }]);
    expect(await screen.findByText("sending email")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Error" }));
    expect(await screen.findByText("boom")).toBeInTheDocument();
    expect(calls.some((c) => c.url.searchParams.get("level") === "error")).toBe(true);
  });
});
