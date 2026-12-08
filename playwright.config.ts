import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end: drives the real stack (API, worker, scheduler, web) against the development database.
 * Uses the locally installed Chrome (channel "chrome"), so no Playwright browser download is needed;
 * set PW_CHANNEL= (empty) to use Playwright's bundled Chromium instead after `npx playwright install chromium`.
 */
export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:5173",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chrome", use: { ...devices["Desktop Chrome"], channel: process.env.PW_CHANNEL ?? "chrome" } }],
  webServer: {
    command: "npm run dev",
    url: "http://localhost:5173",
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
