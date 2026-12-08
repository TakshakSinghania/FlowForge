/**
 * Seeds a demo account through the real HTTP API (so it exercises the same code paths as users):
 * user + workspace, a "Demo" project, an API key, schedules, a workflow and a first batch of jobs.
 *
 *   npm run dev            # API must be running
 *   npm run seed           # SEED_EMAIL / SEED_PASSWORD optional; a password is generated if unset
 *
 * Re-running logs in to the existing account and adds a new API key and more jobs; it never deletes anything.
 */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { FlowForge } from "flowforge-sdk";
import { submitBatch, submitImageWorkflow } from "./workload.js";

if (existsSync(".env")) process.loadEnvFile(".env");
const API = process.env.FLOWFORGE_URL ?? `http://localhost:${process.env.API_PORT ?? 4000}`;
const email = process.env.SEED_EMAIL ?? "demo@flowforge.test";
const generated = !process.env.SEED_PASSWORD;
const password = process.env.SEED_PASSWORD ?? `demo-${randomBytes(9).toString("base64url")}`;

let cookie = "";
async function call<T>(method: string, path: string, body?: unknown, projectId?: string): Promise<{ status: number; data: T }> {
  const res = await fetch(`${API}/api/v1${path}`, {
    method,
    headers: { "content-type": "application/json", origin: "http://localhost:5173", cookie, ...(projectId ? { "x-project-id": projectId } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0]!;
  const json = res.status === 204 ? {} : await res.json();
  return { status: res.status, data: json.data ?? json };
}

try {
  await fetch(`${API}/healthz`);
} catch {
  console.error(`Cannot reach the API at ${API}. Start it first: npm run dev`);
  process.exit(1);
}

const reg = await call("POST", "/auth/register", { email, name: "Demo User", password });
let existing = false;
if (reg.status === 409) {
  existing = true;
  if (generated) {
    console.error(`${email} already exists. Re-run with SEED_PASSWORD=<its password>, or SEED_EMAIL=<new email>.`);
    process.exit(1);
  }
  const login = await call("POST", "/auth/login", { email, password });
  if (login.status !== 200) throw new Error(`login failed: ${JSON.stringify(login.data)}`);
} else if (reg.status !== 201) throw new Error(`register failed: ${JSON.stringify(reg.data)}`);

const projects = await call<{ id: string; name: string }[]>("GET", "/projects");
const project = projects.data.find((p) => p.name === "Demo") ?? (await call<{ id: string; name: string }>("POST", "/projects", { name: "Demo" })).data;
const key = await call<{ secret: string }>("POST", `/projects/${project.id}/keys`, { name: `seed ${new Date().toISOString().slice(0, 16)}` });
if (key.status !== 201) throw new Error(`key creation failed: ${JSON.stringify(key.data)}`);

const ff = new FlowForge({ apiKey: key.data.secret, baseURL: API });
const schedules = await ff.schedules.list();
if (!schedules.some((s) => s.name === "Nightly revenue report")) {
  await ff.schedules.create({ name: "Nightly revenue report", cronExpression: "0 2 * * *", timezone: "Europe/London", jobName: "report.generate", payload: { reportType: "revenue", rows: 25000 }, priority: "low" });
  await ff.schedules.create({ name: "CRM sync", cronExpression: "*/5 * * * *", timezone: "UTC", jobName: "data.sync", payload: { source: "hubspot.contacts", records: 400, failureRate: 0.1 }, maxAttempts: 4 });
  await ff.schedules.create({ name: "Weekly digest", cronExpression: "0 9 * * 1", timezone: "America/New_York", jobName: "email.send", payload: { to: "team@example.com", subject: "Weekly digest", template: "digest" }, paused: true });
}
const created = await submitBatch(ff, 150);
const wf = await submitImageWorkflow(ff);
await submitImageWorkflow(ff);

console.log(`
Seeded ${existing ? "existing" : "new"} account
  dashboard  http://localhost:5173  (project "Demo")
  email      ${email}${generated ? `\n  password   ${password}   (generated; shown once)` : ""}
  API key    ${key.data.secret}   (shown once; only a hash is stored)
  submitted  ${created} jobs, 2 workflows (e.g. ${wf.id}), 3 schedules

Keep traffic flowing:  FLOWFORGE_API_KEY=<key> npm run demo:load
`);
