import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockApi, renderAt } from "@/test/utils";
import { useToasts } from "@/store/ui";
import WorkflowBuilder from "./WorkflowBuilder";
import WorkflowDetail from "./WorkflowDetail";

afterEach(() => {
  vi.unstubAllGlobals();
  useToasts.setState({ toasts: [] });
});

const catalog = ["image.download", "image.resize", "image.thumbnail", "image.upload", "notification.deliver", "email.send", "data.sync", "report.generate"].map((name) => ({ name, description: name, example: { sample: name }, schema: {} }));

describe("workflow builder", () => {
  it("rejects a dependency that would create a cycle", async () => {
    const calls = mockApi({ "GET /catalog": catalog });
    renderAt("/app/workflows/new", [{ path: "/app/workflows/new", element: <WorkflowBuilder /> }]);
    // "download" is selected by default; making it depend on "upload" closes a loop
    const deps = await screen.findByRole("group", { name: "Depends on" });
    await userEvent.click(within(deps).getByRole("checkbox", { name: "upload" }));
    expect(useToasts.getState().toasts.at(-1)?.title).toBe("That would create a cycle");
    expect(within(deps).getByRole("checkbox", { name: "upload" })).not.toBeChecked();
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  it("submits the graph it shows", async () => {
    const calls = mockApi({ "GET /catalog": catalog, "POST /workflows": { id: "wf-1", name: "x", status: "RUNNING" } });
    renderAt("/app/workflows/new", [
      { path: "/app/workflows/new", element: <WorkflowBuilder /> },
      { path: "/app/workflows/:id", element: <p>workflow page</p> },
    ]);
    await userEvent.click(await screen.findByRole("button", { name: "Nightly report" }));
    expect(screen.getByRole("img", { name: "Workflow graph with 4 steps" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Run workflow" }));
    await screen.findByText("workflow page");
    const body = calls.find((c) => c.method === "POST")!.body as { name: string; steps: { key: string; dependsOn: string[] }[] };
    expect(body.name).toBe("Nightly sales report");
    expect(body.steps.map((s) => [s.key, s.dependsOn])).toEqual([
      ["sync-orders", []],
      ["sync-customers", []],
      ["report", ["sync-orders", "sync-customers"]],
      ["email", ["report"]],
    ]);
  });
});

describe("workflow detail", () => {
  it("shows step status and opens step details on click", async () => {
    const step = (key: string, status: string, dependsOn: string[] = []) => ({
      id: `s-${key}`,
      key,
      dependsOn,
      remainingDeps: status === "CREATED" ? dependsOn.length : 0,
      job: { id: `j-${key}`, name: `image.${key}`, status, attempts: status === "CREATED" ? 0 : 1, startedAt: null, finishedAt: null, error: null },
    });
    mockApi({
      "GET /workflows/:id": {
        id: "wf-1",
        name: "Photo",
        status: "RUNNING",
        totalSteps: 3,
        completedSteps: 1,
        error: null,
        createdAt: new Date().toISOString(),
        finishedAt: null,
        steps: [step("download", "COMPLETED"), step("resize", "RUNNING", ["download"]), step("upload", "CREATED", ["resize"])],
      },
    });
    renderAt("/app/workflows/wf-1", [{ path: "/app/workflows/:id", element: <WorkflowDetail /> }]);
    expect(await screen.findByText(/1 of 3 steps complete/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel workflow" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "upload: image.upload, created" }));
    expect(await screen.findByText("1 step(s)")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("link", { name: "Open job →" })).toHaveAttribute("href", "/app/jobs/j-upload"));
  });
});
