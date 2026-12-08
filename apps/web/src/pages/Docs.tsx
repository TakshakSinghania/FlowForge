import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { Link } from "react-router";
import { Logo } from "@/components/layout/Logo";
import { cn } from "@/components/ui/cn";
import { CodeBlock, JsonView } from "@/components/ui/code";
import { ErrorState, Skeleton } from "@/components/ui/feedback";
import { StatusBadge } from "@/components/ui/status";
import { API_URL } from "@/lib/api";

const base = API_URL || "http://localhost:4000";

const SECTIONS = [
  ["quickstart", "Quickstart"],
  ["curl", "REST with cURL"],
  ["sdk", "TypeScript SDK"],
  ["lifecycle", "Job lifecycle"],
  ["retries", "Retries & priorities"],
  ["workflows", "Workflows"],
  ["reference", "API reference"],
] as const;

interface OpenApi {
  paths: Record<string, Record<string, { summary: string; tags: string[]; requestBody?: { content: { "application/json": { schema: unknown } } }; parameters: { name: string; in: string; description?: string }[] }>>;
}

export default function Docs() {
  return (
    <div className="min-h-screen bg-bg">
      <header className="sticky top-0 z-10 border-b border-line bg-bg/85 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <div className="flex items-center gap-2">
            <Logo />
            <span className="text-[13px] text-muted">/ docs</span>
          </div>
          <Link to="/app" className="inline-flex items-center gap-1 text-[13px] text-fg-2 hover:text-fg">
            <ArrowLeft className="size-3.5" /> Dashboard
          </Link>
        </div>
      </header>
      <div className="mx-auto grid max-w-6xl gap-10 px-6 py-10 lg:grid-cols-[180px_1fr]">
        <nav aria-label="Docs sections" className="hidden lg:block">
          <ul className="sticky top-24 space-y-1 text-[13px]">
            {SECTIONS.map(([id, label]) => (
              <li key={id}>
                <a href={`#${id}`} className="block rounded px-2 py-1 text-fg-2 hover:bg-surface-2 hover:text-fg">
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <main className="prose-docs min-w-0 space-y-14">
          <Section id="quickstart" title="Quickstart">
            <p>FlowForge runs as four processes: the API, one or more workers, the scheduler (outbox dispatch, cron, lease recovery) and this dashboard. Postgres is the source of truth; Redis holds the ready queue.</p>
            <CodeBlock lang="shell" code={`npm install\nnpm run db:setup     # creates databases + applies migrations\nnpm run seed         # demo user, project and API key\nnpm run dev          # api :4000, worker, scheduler, web :5173`} />
            <p>
              Then create an API key under <Link to="/app/settings">Settings → API keys</Link>.
            </p>
          </Section>

          <Section id="curl" title="REST with cURL">
            <p>
              Every endpoint lives under <code>/api/v1</code>. Responses are <code>{"{ data, meta? }"}</code>; errors are <code>{"{ error: { code, message, details?, requestId } }"}</code>.
            </p>
            <CodeBlock
              lang="shell"
              code={`curl -X POST ${base}/api/v1/jobs \\
  -H "Authorization: Bearer $FLOWFORGE_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: welcome-user-42" \\
  -d '{
    "name": "email.send",
    "payload": { "to": "ada@example.com", "subject": "Welcome" },
    "priority": "high",
    "maxAttempts": 5,
    "backoff": { "strategy": "exponential", "initialDelayMs": 1000 }
  }'`}
            />
            <CodeBlock lang="shell" code={`curl ${base}/api/v1/jobs/$JOB_ID -H "Authorization: Bearer $FLOWFORGE_API_KEY"\ncurl -X POST ${base}/api/v1/jobs/$JOB_ID/retry -H "Authorization: Bearer $FLOWFORGE_API_KEY"`} />
          </Section>

          <Section id="sdk" title="TypeScript SDK">
            <CodeBlock
              lang="ts"
              code={`import { FlowForge } from "flowforge-sdk";

const ff = new FlowForge({ apiKey: process.env.FLOWFORGE_API_KEY, baseURL: "${base}" });

const job = await ff.jobs.create({
  name: "report.generate",
  payload: { reportId: "q3-sales", rows: 5000 },
  idempotencyKey: "report:q3-sales",
});

const done = await ff.jobs.waitFor(job.id, { timeoutMs: 60_000 });
console.log(done.status, done.result);

await ff.schedules.create({
  name: "Nightly sync",
  cronExpression: "0 2 * * *",
  timezone: "Europe/Berlin",
  jobName: "data.sync",
  payload: { source: "crm" },
});`}
            />
            <p>
              The SDK retries network errors and 5xx/429 responses for safe requests (GETs, and POSTs carrying an idempotency key), and throws <code>FlowForgeError</code> with the server’s <code>code</code>, <code>status</code> and <code>requestId</code>. A full runnable example lives in <code>examples/integration</code>.
            </p>
          </Section>

          <Section id="lifecycle" title="Job lifecycle">
            <p>Every status change is a compare-and-set in Postgres, and a database trigger rejects transitions the state machine doesn’t allow.</p>
            <div className="grid gap-2 rounded-lg border border-line bg-surface p-4 text-[13px] sm:grid-cols-2">
              {(
                [
                  ["CREATED", "Committed with its outbox row; not yet in Redis."],
                  ["QUEUED", "Pushed to the ready (or delayed) queue by the dispatcher."],
                  ["RUNNING", "Claimed by a worker holding a lease. Writes are fenced by lease version."],
                  ["RETRYING", "Last attempt failed with a retryable error; waits out its backoff."],
                  ["COMPLETED", "Handler returned; result stored."],
                  ["FAILED", "Non-retryable error (validation, NonRetryableError)."],
                  ["DEAD_LETTERED", "Retryable errors exhausted every attempt."],
                  ["CANCELLED", "Cancelled by a user; a running handler gets an abort signal."],
                ] as const
              ).map(([s, d]) => (
                <div key={s} className="flex gap-3">
                  <span className="w-28 shrink-0">
                    <StatusBadge status={s} />
                  </span>
                  <span className="text-fg-2">{d}</span>
                </div>
              ))}
            </div>
          </Section>

          <Section id="retries" title="Retries & priorities">
            <p>
              Retry delay is <code>initialDelayMs × 2^(attempt−1)</code> for exponential backoff (<code>linear</code> and <code>fixed</code> are also available), capped at <code>maxDelayMs</code>. If a worker crashes mid-job, its lease expires, the attempt is recorded as lost and the job goes through the same retry path. A manual retry from the dashboard starts a fresh attempt budget.
            </p>
            <p>
              Priorities are earliest-deadline-first rather than strict: a job’s queue score is its ready time plus a slack of 0s (critical), 5s (high), 30s (normal) or 120s (low). Higher priority jumps ahead, but a low-priority job waiting long enough always runs, so nothing starves.
            </p>
          </Section>

          <Section id="workflows" title="Workflows">
            <p>A workflow is a DAG of jobs. Steps without dependencies start immediately and in parallel; a step starts when all its parents complete, and receives their results. If any step fails permanently, pending steps are cancelled and the workflow fails.</p>
            <CodeBlock
              lang="ts"
              code={`await ff.workflows.create({
  name: "Process upload",
  steps: [
    { key: "download", name: "image.download", payload: { url } },
    { key: "resize", name: "image.resize", dependsOn: ["download"] },
    { key: "thumb", name: "image.thumbnail", dependsOn: ["download"] },
    { key: "upload", name: "image.upload", dependsOn: ["resize", "thumb"] },
  ],
});`}
            />
          </Section>

          <Section id="reference" title="API reference">
            <p>
              Generated from the live OpenAPI document at <a href={`${API_URL}/api/v1/openapi.json`}>/api/v1/openapi.json</a>. Request bodies use the same Zod schemas the server validates with.
            </p>
            <Reference />
          </Section>
        </main>
      </div>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 space-y-4 text-[14px] leading-relaxed text-fg-2 [&_a]:text-accent-text [&_a:hover]:underline [&_code]:rounded [&_code]:bg-surface-2 [&_code]:px-1 [&_code]:font-mono [&_code]:text-[12.5px] [&_pre_code]:bg-transparent [&_pre_code]:p-0">
      <h2 className="text-[20px] font-semibold tracking-tight text-fg">{title}</h2>
      {children}
    </section>
  );
}

const METHOD = { get: "text-run", post: "text-ok", patch: "text-warn", delete: "text-err" } as Record<string, string>;

function Reference() {
  const spec = useQuery({ queryKey: ["openapi"], queryFn: () => fetch(`${API_URL}/api/v1/openapi.json`).then((r) => (r.ok ? (r.json() as Promise<OpenApi>) : Promise.reject(new Error(`HTTP ${r.status}`)))), staleTime: Infinity });
  if (spec.error) return <ErrorState error={spec.error} retry={() => spec.refetch()} />;
  if (!spec.data) return <Skeleton className="h-64" />;
  const byTag = new Map<string, { method: string; path: string; op: OpenApi["paths"][string][string] }[]>();
  for (const [path, ops] of Object.entries(spec.data.paths))
    for (const [method, op] of Object.entries(ops)) {
      const tag = op.tags[0] ?? "Other";
      byTag.set(tag, [...(byTag.get(tag) ?? []), { method, path, op }]);
    }
  return (
    <div className="space-y-6">
      {[...byTag].map(([tag, ops]) => (
        <div key={tag}>
          <h3 className="mb-2 text-[14px] font-semibold text-fg">{tag}</h3>
          <div className="overflow-hidden rounded-lg border border-line bg-surface">
            {ops.map(({ method, path, op }) => (
              <details key={method + path} className="group border-b border-line last:border-0">
                <summary className="flex cursor-pointer items-center gap-3 px-4 py-2.5 hover:bg-surface-2">
                  <span className={cn("w-14 font-mono text-[11.5px] font-semibold uppercase", METHOD[method])}>{method}</span>
                  <span className="font-mono text-[12.5px] text-fg">{path}</span>
                  <span className="ml-auto truncate text-[12.5px] text-muted">{op.summary}</span>
                </summary>
                <div className="space-y-3 border-t border-line bg-surface-2/40 px-4 py-3">
                  {op.parameters.length > 0 && (
                    <ul className="space-y-0.5 text-[12.5px]">
                      {op.parameters.map((p) => (
                        <li key={p.in + p.name}>
                          <code>{p.name}</code> <span className="text-muted">({p.in})</span> {p.description}
                        </li>
                      ))}
                    </ul>
                  )}
                  {op.requestBody ? <JsonView value={op.requestBody.content["application/json"].schema} /> : op.parameters.length === 0 && <p className="text-[12.5px] text-muted">No parameters.</p>}
                </div>
              </details>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
