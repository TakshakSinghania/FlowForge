/**
 * Captures README screenshots from the running stack (npm run dev): signs up a throwaway account,
 * generates real traffic through the API, then photographs the main pages into docs/screenshots/.
 *
 *   npm run dev   # in another terminal
 *   npx tsx scripts/screenshots.ts
 *
 * Options (env): SHOTS_OUT=dir (default docs/screenshots), SHOTS_THEME=light|dark (default light),
 * SHOTS_WIDTHS=1440,390 to also capture full-page shots at those widths and report horizontal overflow.
 */
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { hostname } from "node:os";
import { FlowForge } from "flowforge-sdk";
import { deleteTestAccount } from "../e2e/cleanup.js";
import { randomJob, submitBatch, submitImageWorkflow } from "./workload.js";

const WEB = process.env.E2E_BASE_URL ?? "http://localhost:5173";
const id = Date.now().toString(36);
const email = `shots-${id}@flowforge.test`;
const OUT = process.env.SHOTS_OUT ?? "docs/screenshots";
const THEME = process.env.SHOTS_THEME === "dark" ? "dark" : "light";
const WIDTHS = (process.env.SHOTS_WIDTHS ?? "").split(",").filter(Boolean).map(Number);
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome" });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: THEME, deviceScaleFactor: 2 });

await page.goto(`${WEB}/register`);
await page.getByLabel("Name").fill("Ada Lovelace");
await page.getByLabel("Work email").fill(email);
await page.getByLabel("Password", { exact: true }).fill(`shots-password-${id}`);
await page.getByRole("button", { name: /create account/i }).click();
await page.getByLabel("Project name").fill("Storefront");
await page.getByRole("button", { name: "Create project" }).click();
await page.getByRole("heading", { name: "Overview" }).waitFor();

await page.goto(`${WEB}/app/settings`);
await page.getByRole("button", { name: "Create key" }).click();
await page.getByLabel("Name", { exact: true }).fill("billing-service");
await page.getByRole("button", { name: "Create", exact: true }).click();
const secret = (await page.locator("dialog code").first().textContent())!.trim();
await page.getByRole("button", { name: "I’ve stored it" }).click();

const ff = new FlowForge({ apiKey: secret, baseURL: WEB });
// mostly healthy traffic first, so the failures in the mixed batches stay a minority, as in a normal project
const healthy = Array.from({ length: 500 }, randomJob).filter((j) => !["demo.flaky", "data.sync", "demo.long-running"].includes(j.name));
for (let i = 0; i < 300; i += 100) await ff.jobs.createMany(healthy.slice(i, i + 100));
for (let i = 0; i < 6; i++) {
  await submitBatch(ff, 60);
  await new Promise((r) => setTimeout(r, 1500));
}
const wf = await submitImageWorkflow(ff);
await ff.schedules.create({ name: "Nightly revenue report", cronExpression: "0 2 * * *", timezone: "Europe/London", jobName: "report.generate", payload: { reportType: "revenue", rows: 25000 }, priority: "low" });
await ff.schedules.create({ name: "CRM sync", cronExpression: "*/5 * * * *", timezone: "UTC", jobName: "data.sync", payload: { source: "hubspot.contacts", records: 400 } });
await new Promise((r) => setTimeout(r, 8000));
const flaky = (await ff.jobs.list({ name: "demo.flaky", limit: 50 })).data.find((j) => j.status === "DEAD_LETTERED") ?? (await ff.jobs.list({ limit: 1 })).data[0]!;

const shots: [string, string][] = [
  ["queues", "/app/queues"],
  ["jobs", "/app/jobs"],
  ["job-detail", `/app/jobs/${flaky.id}`],
  ["workflow", `/app/workflows/${wf.id}`],
  ["workflow-builder", "/app/workflows/new"],
  ["schedules", "/app/schedules"],
  ["dead-letter", "/app/dead-letter"],
  ["workers", "/app/workers"],
  ["dashboard", "/app"], // last of the busy pages, once most of the backlog has cleared
  ["settings", "/app/settings"],
];
// worker names and hostnames are this machine's name: swap it before it reaches the page, and never save an image that shows it
const host = hostname().split(".")[0]!;
await page.route("**/api/v1/**", async (route) => {
  const response = await route.fetch();
  await route.fulfill({ response, body: (await response.text()).replaceAll(host, "node-a") });
});
async function shoot(path: string, fullPage = false) {
  if (await page.getByText(host).count()) throw new Error(`${page.url()} shows this machine's name`);
  await page.screenshot({ path, fullPage });
}
for (const [name, path] of shots) {
  await page.goto(`${WEB}${path}`);
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(800);
  await shoot(`${OUT}/${name}.png`);
  console.log(`${OUT}/${name}.png`);
}
for (const width of WIDTHS) {
  await page.setViewportSize({ width, height: 900 });
  for (const [name, path] of shots) {
    await page.goto(`${WEB}${path}`);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(600);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await shoot(`${OUT}/${name}-${width}.png`, true);
    console.log(`${width}px ${name}: ${overflow > 0 ? `OVERFLOW ${overflow}px` : "no horizontal overflow"}`);
  }
}
await browser.close();
// remove the throwaway account and everything it created
await deleteTestAccount(email);
console.log(`removed ${email}`);
