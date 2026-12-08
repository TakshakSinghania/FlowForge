import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useToasts, useUi } from "@/store/ui";
import { useRealtime } from "./realtime";

// Minimal stand-in for a socket.io client: records handlers so the test can play server events.
const handlers = new Map<string, ((...a: unknown[]) => void)[]>();
const emitted: unknown[][] = [];
const fire = (ev: string, ...args: unknown[]) => handlers.get(ev)?.forEach((h) => h(...args));
vi.mock("socket.io-client", () => ({
  io: () => {
    const on = (ev: string, h: (...a: unknown[]) => void) => handlers.set(ev, [...(handlers.get(ev) ?? []), h]);
    return { on, emit: (...a: unknown[]) => emitted.push(a), close: vi.fn(), io: { on } };
  },
}));

const PROJECT = "11111111-1111-4111-8111-111111111111";

function Probe({ fetchJob }: { fetchJob: () => Promise<string> }) {
  useRealtime(PROJECT);
  const q = useQuery({ queryKey: ["job", "j1"], queryFn: fetchJob });
  const status = useUi((s) => s.connection);
  return (
    <p>
      {status}:{q.data}
    </p>
  );
}

afterEach(() => {
  handlers.clear();
  emitted.length = 0;
  useToasts.setState({ toasts: [] });
});

describe("useRealtime", () => {
  it("subscribes, refetches on events, and reconciles after a reconnect", async () => {
    let n = 0;
    const fetchJob = vi.fn(async () => `v${++n}`);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Probe fetchJob={fetchJob} />
      </QueryClientProvider>,
    );
    await screen.findByText("connecting:v1");

    act(() => fire("connect"));
    expect(emitted[0]?.[0]).toBe("subscribe");
    expect(emitted[0]?.[1]).toEqual({ projectId: PROJECT });
    await screen.findByText("live:v1");

    // a job event invalidates that job's query (debounced ~300ms)
    act(() => fire("events", [{ type: "job.updated", jobId: "j1", projectId: PROJECT, status: "RUNNING" }]));
    await waitFor(() => expect(screen.getByText("live:v2")).toBeInTheDocument(), { timeout: 2000 });

    // events for other jobs leave it alone
    act(() => fire("events", [{ type: "job.updated", jobId: "other", projectId: PROJECT, status: "RUNNING" }]));
    await new Promise((r) => setTimeout(r, 450));
    expect(fetchJob).toHaveBeenCalledTimes(2);

    // connection drops: status reflects it; on reconnect everything is refetched (events may have been missed)
    act(() => fire("disconnect"));
    await screen.findByText("reconnecting:v2");
    act(() => fire("connect"));
    await screen.findByText("live:v3");
    expect(emitted.filter((e) => e[0] === "subscribe")).toHaveLength(2);
  });
});
