import type { CreateJobInput, FlowForge } from "flowforge-sdk";

const pick = <T>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)]!;
const PRIORITIES = ["critical", "high", "normal", "normal", "normal", "low"] as const;

/** A realistic mix: mostly quick successes, some slow work, some retries, a few permanent failures. */
export function randomJob(): CreateJobInput {
  const r = Math.random();
  const priority = pick(PRIORITIES);
  if (r < 0.3) return { name: "email.send", priority, payload: { to: `user${Math.floor(Math.random() * 1e4)}@example.com`, subject: pick(["Welcome", "Your receipt", "Password reset", "Weekly digest"]), template: "welcome" } };
  if (r < 0.45) return { name: "notification.deliver", priority, payload: { userId: `usr_${Math.floor(Math.random() * 1e4)}`, channel: pick(["slack", "push", "sms"]), message: "Your export is ready" } };
  if (r < 0.6) return { name: "image.process", priority, payload: { imageUrl: "https://cdn.example.com/u/42/avatar.png", width: pick([256, 512, 1024]), height: 512, format: pick(["webp", "png"]) } };
  if (r < 0.72) return { name: "data.sync", priority, maxAttempts: 4, backoff: { initialDelayMs: 1000 }, payload: { source: pick(["stripe.invoices", "hubspot.contacts", "shopify.orders"]), records: 200 + Math.floor(Math.random() * 1500), failureRate: 0.25 } };
  if (r < 0.82) return { name: "report.generate", priority: "low", payload: { reportType: pick(["revenue", "churn", "usage"]), rows: 5000 + Math.floor(Math.random() * 30000) } };
  if (r < 0.92) return { name: "demo.flaky", priority, maxAttempts: 3, backoff: { initialDelayMs: 800 }, payload: { failTimes: pick([0, 1, 2, 3]), message: "Upstream returned 503" } };
  if (r < 0.96) return { name: "demo.flaky", priority, payload: { nonRetryable: true, message: "Invalid account id" } };
  return { name: "demo.long-running", priority: "low", payload: { durationMs: 8000 + Math.floor(Math.random() * 12000), steps: 8 } };
}

export async function submitBatch(ff: FlowForge, n: number) {
  const { created } = await ff.jobs.createMany(Array.from({ length: n }, randomJob));
  return created;
}

export async function submitImageWorkflow(ff: FlowForge) {
  return ff.workflows.create({
    name: `Process upload #${Math.floor(Math.random() * 1e5)}`,
    steps: [
      { key: "download", name: "image.download", payload: { imageUrl: "https://cdn.example.com/raw/beach.jpg" } },
      { key: "resize", name: "image.resize", payload: { width: 1600, height: 900 }, dependsOn: ["download"] },
      { key: "thumbnail", name: "image.thumbnail", payload: { size: 256 }, dependsOn: ["download"] },
      { key: "upload", name: "image.upload", payload: { bucket: "processed-media" }, dependsOn: ["resize", "thumbnail"] },
      { key: "notify", name: "notification.deliver", payload: { userId: "usr_42", channel: "push", message: "Your photo is live" }, dependsOn: ["upload"] },
    ],
  });
}
