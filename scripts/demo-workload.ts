/**
 * Continuous, realistic traffic for demos: a mixed batch of jobs every interval plus an occasional workflow.
 *
 *   FLOWFORGE_API_KEY=ff_live_... npm run demo:load -- --rate 20 --duration 300
 *
 * --rate      jobs per second (default 10)
 * --duration  seconds to run (default: until Ctrl+C)
 */
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { FlowForge } from "flowforge-sdk";
import { submitBatch, submitImageWorkflow } from "./workload.js";

if (existsSync(".env")) process.loadEnvFile(".env");
const { values } = parseArgs({ options: { rate: { type: "string", default: "10" }, duration: { type: "string" } } });
const rate = Math.max(1, Number(values.rate));
const until = values.duration ? Date.now() + Number(values.duration) * 1000 : Infinity;
if (!process.env.FLOWFORGE_API_KEY) {
  console.error("Set FLOWFORGE_API_KEY (create one in Settings → API keys, or run npm run seed).");
  process.exit(1);
}
const ff = new FlowForge({ apiKey: process.env.FLOWFORGE_API_KEY, baseURL: process.env.FLOWFORGE_URL ?? `http://localhost:${process.env.API_PORT ?? 4000}` });

let stop = false;
process.on("SIGINT", () => (stop = true));
let total = 0;
let tick = 0;
console.log(`Submitting ~${rate} jobs/s${values.duration ? ` for ${values.duration}s` : ""}. Ctrl+C to stop.`);
while (!stop && Date.now() < until) {
  const started = Date.now();
  try {
    total += await submitBatch(ff, rate);
    if (++tick % 15 === 0) await submitImageWorkflow(ff);
    if (tick % 10 === 0) console.log(`${new Date().toLocaleTimeString()}  ${total} jobs submitted`);
  } catch (err) {
    console.error(`submit failed: ${(err as Error).message}`);
  }
  await new Promise((r) => setTimeout(r, Math.max(0, 1000 - (Date.now() - started))));
}
console.log(`Done: ${total} jobs submitted.`);
