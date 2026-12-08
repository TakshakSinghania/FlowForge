import { expect, test } from "@playwright/test";
import { deleteTestAccount } from "./cleanup";

let email = "";
// leave no account or data behind in the dev database, pass or fail (one account per run, repeats included)
test.afterEach(async () => {
  if (email) await deleteTestAccount(email);
});

// One user journey through the real stack: sign up, create a project and API key, submit a job with the key,
// watch it fail into the dead letter queue, read its logs, retry it from the UI and watch it complete.
test("register → project → API key → submit → logs → retry → completed", async ({ page, request }) => {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  email = `e2e-${id}@flowforge.test`;
  await page.goto("/register");
  await page.getByLabel("Name").fill("E2E User");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(`e2e-password-${id}`);
  await page.getByRole("button", { name: /create account/i }).click();

  await expect(page).toHaveURL(/\/app\/projects\/new/);
  await page.getByLabel("Project name").fill(`e2e-${id}`);
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();

  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Create key" }).click();
  await page.getByLabel("Name", { exact: true }).fill("e2e");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  const secret = (await page.locator("dialog code").first().textContent())!.trim();
  expect(secret).toMatch(/^ff_live_/);
  await page.getByRole("button", { name: "I’ve stored it" }).click();

  // submit like an external service would: API key, no cookies. One attempt, which fails on purpose.
  const res = await request.post("/api/v1/jobs", {
    headers: { authorization: `Bearer ${secret}` },
    data: { name: "demo.flaky", payload: { failTimes: 1, message: "E2E planned failure" }, maxAttempts: 1 },
  });
  expect(res.status()).toBe(201);
  const job = (await res.json()).data as { id: string };

  await page.getByRole("link", { name: "Jobs", exact: true }).click();
  await page.getByRole("link", { name: "demo.flaky" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/jobs/${job.id}`));

  // realtime: the page moves to dead-lettered without a reload
  await expect(page.getByText("Dead-lettered").first()).toBeVisible();
  await expect(page.getByText("E2E planned failure").first()).toBeVisible();
  await expect(page.getByText(/Failing on purpose \(attempt 1/)).toBeVisible();

  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("Completed").first()).toBeVisible();
  await expect(page.getByRole("list").getByText("Attempt 2", { exact: true })).toBeVisible();
  await expect(page.getByText("Succeeded on attempt 2")).toBeVisible();
  await expect(page.getByText(/"succeededOnAttempt": 2/)).toBeVisible();

  // cancellation: a long job is cancelled from the UI while a worker is running it
  const long = await request.post("/api/v1/jobs", {
    headers: { authorization: `Bearer ${secret}` },
    data: { name: "demo.long-running", payload: { durationMs: 30_000, steps: 30 }, priority: "critical" },
  });
  expect(long.status()).toBe(201);
  const longJob = (await long.json()).data as { id: string };
  await page.goto(`/app/jobs/${longJob.id}`);
  await expect(page.getByText("Running").first()).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Cancelled").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();

  // queue monitoring: this project's job types appear with real counts
  await page.getByRole("link", { name: "Queues", exact: true }).click();
  await expect(page.getByRole("region", { name: "Dispatch pipeline" })).toBeVisible();
  await expect(page.getByRole("link", { name: "demo.long-running", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "demo.flaky", exact: true })).toBeVisible();

  // worker monitoring: the dev worker that ran these jobs is listed as live
  await page.getByRole("link", { name: "Workers", exact: true }).click();
  await expect(page.locator("tbody tr").first()).toBeVisible();
  await expect(page.locator("tbody").getByText(/Online|Busy|Idle/).first()).toBeVisible();
});
