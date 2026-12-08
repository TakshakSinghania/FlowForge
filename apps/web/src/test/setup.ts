import "@testing-library/jest-dom/vitest";

// Node 22+ ships an experimental global localStorage that shadows jsdom's and is unusable without
// --localstorage-file; put jsdom's working Storage back so persisted stores behave like a browser.
const dom = (globalThis as unknown as { jsdom?: { window: Window } }).jsdom;
if (dom) for (const k of ["localStorage", "sessionStorage"] as const) Object.defineProperty(globalThis, k, { configurable: true, value: dom.window[k] });

// RTL only auto-cleans when vitest globals are on; they're off here.
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
afterEach(cleanup);
