/**
 * Example: a SaaS backend offloading work to FlowForge.
 *
 *   FLOWFORGE_API_KEY=ff_live_... FLOWFORGE_URL=http://localhost:4000 npm start -w flowforge-example-integration
 */
import { FlowForge, FlowForgeError } from "flowforge-sdk";

const flowforge = new FlowForge({
  apiKey: process.env.FLOWFORGE_API_KEY,
  baseURL: process.env.FLOWFORGE_URL ?? "http://localhost:4000",
  timeoutMs: 5_000,
});

async function main() {
  // 1. Fire-and-forget job with an idempotency key (safe to call twice, e.g. from a webhook retry)
  const welcome = await flowforge.jobs.create({
    name: "email.send",
    payload: { to: "ada@example.com", subject: "Welcome to Acme", template: "welcome" },
    priority: "high",
    idempotencyKey: `welcome-email:user_42`,
  });
  console.log(`queued welcome email ${welcome.id} (${welcome.status})`);

  // 2. Bulk submission: nightly sync for many tenants
  const { created } = await flowforge.jobs.createMany(
    ["acme", "globex", "initech"].map((tenant) => ({
      name: "data.sync",
      payload: { source: `crm.${tenant}`, records: 800, failureRate: 0.15 },
      maxAttempts: 5,
      backoff: { strategy: "exponential", initialDelayMs: 1_000 },
    })),
  );
  console.log(`submitted ${created} sync jobs`);

  // 3. A job that fails twice and succeeds on the third attempt
  const flaky = await flowforge.jobs.create({ name: "demo.flaky", payload: { failTimes: 2 }, backoff: { initialDelayMs: 500 } });

  // 4. A workflow: download -> (resize || thumbnail) -> upload -> notify
  const wf = await flowforge.workflows.create({
    name: "Process avatar upload",
    steps: [
      { key: "download", name: "image.download", payload: { imageUrl: "https://cdn.example.com/raw/avatar.jpg" } },
      { key: "resize", name: "image.resize", payload: { width: 512, height: 512 }, dependsOn: ["download"] },
      { key: "thumbnail", name: "image.thumbnail", payload: { size: 96 }, dependsOn: ["download"] },
      { key: "upload", name: "image.upload", payload: { bucket: "avatars" }, dependsOn: ["resize", "thumbnail"] },
      { key: "notify", name: "notification.deliver", payload: { userId: "user_42", channel: "push", message: "Avatar updated" }, dependsOn: ["upload"] },
    ],
  });
  console.log(`started workflow ${wf.id}`);

  // 5. A recurring schedule (idempotent by name in this example)
  const existing = (await flowforge.schedules.list()).find((s) => s.name === "Weekly revenue report");
  const schedule =
    existing ??
    (await flowforge.schedules.create({
      name: "Weekly revenue report",
      cronExpression: "0 8 * * 1",
      timezone: "America/New_York",
      jobName: "report.generate",
      payload: { reportType: "revenue", rows: 50_000 },
    }));
  console.log(`schedule "${schedule.name}" next runs: ${schedule.upcoming.slice(0, 3).join(", ")}`);

  // wait for results
  const flakyDone = await flowforge.jobs.waitFor<{ succeededOnAttempt: number }>(flaky.id, { timeoutMs: 30_000 });
  console.log(`flaky job ${flakyDone.status} after ${flakyDone.attempts} attempts:`, flakyDone.executions.map((e) => e.status).join(" -> "));
  const wfDone = await flowforge.workflows.waitFor(wf.id, { timeoutMs: 60_000 });
  console.log(`workflow ${wfDone.status}: ${wfDone.steps.map((s) => `${s.key}=${s.job.status}`).join(", ")}`);

  // typed errors
  try {
    await flowforge.jobs.create({ name: "email.send", payload: { to: "not-an-email" } });
  } catch (err) {
    if (err instanceof FlowForgeError) console.log(`validation rejected as expected: ${err.code} (request ${err.requestId})`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
