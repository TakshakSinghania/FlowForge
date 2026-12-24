import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { job } from "@/test/utils";
import type { Job } from "@/lib/types";
import { JobTicket, rosettePath, stockOf } from "./ticket";

const show = (over: Record<string, unknown>) =>
  render(
    <MemoryRouter>
      <JobTicket job={job(over) as unknown as Job} />
    </MemoryRouter>,
  ).container.querySelector("article")!;

describe("job ticket", () => {
  it("picks stock by job family and falls back for unknown ones", () => {
    expect(stockOf("email.send")).toBe("email");
    expect(stockOf("invoice.print")).toBe("plain");
    expect(stockOf("constructor")).toBe("plain");
  });

  it("draws the same engraving for the same ID and a valid path for any ID", () => {
    const id = "f5bd3527-5db1-40af-9a5b-0f11f28f55ec";
    expect(rosettePath(id)).toBe(rosettePath(id));
    expect(rosettePath(id)).not.toBe(rosettePath("aa468e97-0000-4000-8000-000000000000"));
    expect(rosettePath("zz")).not.toContain("NaN");
  });

  it("stamps and tears a dead-lettered job, and says how many attempts it used", () => {
    const el = show({ status: "DEAD_LETTERED", attempts: 3, maxAttempts: 3 });
    expect(el).toHaveAttribute("data-torn");
    expect(screen.getByText("Dead-lettered")).toHaveClass("stamp");
    expect(el).toHaveTextContent("3/3 attempts");
  });

  it("shows when a delayed job will run instead of calling it queued", () => {
    const el = show({ status: "QUEUED", availableAt: new Date(Date.now() + 600_000).toISOString() });
    expect(el).toHaveTextContent("Runs in 10 min");
    expect(screen.queryByText("Queued")).not.toBeInTheDocument();
  });
});
