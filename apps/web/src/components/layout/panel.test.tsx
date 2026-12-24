import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useUi } from "@/store/ui";
import { ConnectionNotice } from "./AppShell";
import { Lamp } from "./SidePanel";

afterEach(() => {
  document.documentElement.classList.remove("dark");
  useUi.setState({ theme: "system", connection: "connecting" });
});

describe("side panel", () => {
  it("switches to dark and back to light with the lamp", () => {
    render(<Lamp />);
    const lamp = screen.getByRole("button", { name: /light and dark/ });
    fireEvent.click(lamp);
    expect(useUi.getState().theme).toBe("dark");
    expect(document.documentElement).toHaveClass("dark");
    fireEvent.click(lamp);
    expect(useUi.getState().theme).toBe("light");
    expect(document.documentElement).not.toHaveClass("dark");
  });

  it("mentions the live connection only when it is lost", () => {
    act(() => useUi.setState({ connection: "live" }));
    render(<ConnectionNotice />);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    act(() => useUi.setState({ connection: "reconnecting" }));
    expect(screen.getByRole("status")).toHaveTextContent("may be a little behind");
  });
});
