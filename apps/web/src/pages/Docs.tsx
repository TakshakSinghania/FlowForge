import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Logo } from "@/components/layout/Logo";
import { Lamp, PanelBody, SidePanel } from "@/components/layout/SidePanel";
import { DagGraph } from "@/components/DagGraph";
import { SAMPLES } from "@/components/sample-tickets";
import { JobTicket, StockChip } from "@/components/ticket";
import { cn } from "@/components/ui/cn";
import { CodeBlock, CopyButton, JsonView } from "@/components/ui/code";
import { ErrorState, Skeleton } from "@/components/ui/feedback";
import { Segmented } from "@/components/ui/form";
import { PriorityBadge } from "@/components/ui/status";
import { API_URL } from "@/lib/api";

const base = API_URL || "http://localhost:4000";

const SECTIONS = [
  ["send", "Send a job"],
  ["run", "Run it yourself"],
  ["states", "Reading a ticket"],
  ["retries", "When a job fails"],
  ["priority", "Who goes first"],
  ["workflows", "Jobs in order"],
  ["sdk", "TypeScript SDK"],
  ["reference", "Every endpoint"],
] as const;

/** The section being read: the last one whose top has passed the upper part of the window. */
function useCurrentSection() {
  const [current, setCurrent] = useState<string>(SECTIONS[0][0]);
  useEffect(() => {
    const seen = new IntersectionObserver((entries) => entries.forEach((e) => e.isIntersecting && setCurrent(e.target.id)), { rootMargin: "-15% 0px -75% 0px" });
    SECTIONS.forEach(([id]) => seen.observe(document.getElementById(id)!));
    return () => seen.disconnect();
  }, []);
  return current;
}

function Contents({ current }: { current?: string }) {
  return (
    <nav aria-label="Docs sections">
      <ul className="strip">
        {SECTIONS.map(([id, label]) => (
          <li key={id}>
            <a href={`#${id}`} aria-current={current === id ? "location" : undefined}>
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export default function Docs() {
  const current = useCurrentSection();
  return (
    <div className="flex min-h-screen bg-bg">
      <SidePanel>
        <PanelBody
          top={<p className="subhead mt-5 text-[25px]">Docs</p>}
          foot={
            <Link to="/app" className="mb-6 inline-block text-[16px] font-bold underline decoration-butter decoration-[3px] underline-offset-[6px]">
              Open the dashboard
            </Link>
          }
        >
          <Contents current={current} />
        </PanelBody>
      </SidePanel>
      <div className="min-w-0 flex-1">
        <header className="side-panel sticky top-0 z-20 flex h-14 items-start justify-between pr-4 pl-3.5 [--overhang:0px] md:hidden">
          <Logo className="mt-3" />
          <div className="flex items-start gap-3">
            <Lamp className="w-9" />
            <Link to="/app" className="subhead mt-4 text-[17px]">
              Dashboard
            </Link>
          </div>
        </header>
        <details className="side-panel [--overhang:0px] md:hidden">
          <summary className="subhead cursor-pointer px-4 pt-4 pb-4 text-[17px]">What’s in here</summary>
          <div className="pb-5" onClick={(e) => (e.currentTarget.parentElement as HTMLDetailsElement).removeAttribute("open")}>
            <Contents />
          </div>
        </details>
        <main className="mx-auto max-w-[1040px] space-y-24 px-4 py-9 sm:px-8 md:pl-16 lg:pt-14 lg:pb-32">
          <Composer />

          <Section id="run" title="Run it yourself">
            <p>You need Node, Postgres and Redis. Then it is four commands, in this order.</p>
            <ol className="space-y-2.5">
              {(
                [
                  ["npm install", "Fetch the packages."],
                  ["npm run db:setup", "Create the databases and their tables."],
                  ["npm run dev", "Start the API, a worker, the scheduler and this site. Leave it running."],
                  ["npm run seed", "In a second terminal: make a demo account with jobs in it. It prints the password once."],
                ] as const
              ).map(([cmd, why], i) => (
                <li key={cmd} data-stock="report" className="ticket flex min-h-[84px] items-center gap-4 pr-6 text-ink [--notch:6px]">
                  <span className="display w-[58px] shrink-0 text-center text-[28px]" aria-hidden>
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1 py-3">
                    <code className="font-mono text-[17px] font-semibold [overflow-wrap:anywhere]">{cmd}</code>
                    <p className="text-[15px] text-fg-2">{why}</p>
                  </div>
                  <CopyButton value={cmd} label={`Copy ${cmd}`} showLabel className="h-9! px-2! text-[14px]! font-semibold text-ink! hover:bg-stock-deep!" />
                </li>
              ))}
            </ol>
          </Section>

          <Section id="states" title="Reading a ticket">
            <p>Every job in the dashboard is a ticket, and its state shows on the paper. A finished ticket is stamped once and never restamped, unless you retry the job yourself.</p>
            <ul className="grid gap-x-8 gap-y-9 sm:grid-cols-2">
              {STATES.map(([job, text]) => (
                <li key={job.status}>
                  <div inert>
                    <JobTicket job={job} />
                  </div>
                  <p className="mt-3">{text}</p>
                </li>
              ))}
            </ul>
          </Section>

          <Section id="retries" title="When a job fails">
            <p>
              It waits, then tries again, until it runs out of attempts. You choose how the wait grows with <code>backoff.strategy</code>. Here are five attempts, each punched at the second it would start, with a first wait of one second.
            </p>
            <div className="space-y-6">
              {PLANS.map((p) => (
                <Waits key={p.name} {...p} />
              ))}
            </div>
            <p>
              No wait is longer than <code>maxDelayMs</code>. If a worker dies in the middle of a job, the attempt is marked as lost and the job follows the same path. An error that a retry can’t fix, such as a bad payload, skips the remaining attempts.
            </p>
          </Section>

          <Section id="priority" title="Who goes first">
            <p>Each priority adds a handicap to the time a job became ready, and the earliest total goes first. Urgent jobs jump ahead, but a low one that has waited more than two minutes beats a critical one that has just arrived, so nothing stays at the back for ever.</p>
            <dl className="space-y-3">
              {(
                [
                  ["CRITICAL", 0],
                  ["HIGH", 5],
                  ["NORMAL", 30],
                  ["LOW", 120],
                ] as const
              ).map(([p, s]) => (
                <div key={p} className="grid grid-cols-[92px_1fr] items-center gap-3">
                  <dt className="[&_span]:text-[15px]">
                    <PriorityBadge priority={p} />
                  </dt>
                  <dd className="flex items-center gap-3">
                    <span aria-hidden className="h-8 min-w-1 bg-fg" style={{ width: `${(s / 120) * 78}%` }} />
                    <span className="display-narrow shrink-0 text-[20px] text-fg tabular-nums">{s}s</span>
                  </dd>
                </div>
              ))}
            </dl>
          </Section>

          <Section id="workflows" title="Jobs in order">
            <p>A workflow is a set of jobs that depend on each other. Steps with nothing to wait for start at once, side by side. The rest start when every step before them is done, and receive those results. If one fails for good, the steps after it are cancelled.</p>
            <div className="overflow-x-auto">
              <DagGraph
                nodes={[
                  { key: "download", title: "image.download", dependsOn: [] },
                  { key: "resize", title: "image.resize", dependsOn: ["download"] },
                  { key: "thumb", title: "image.thumbnail", dependsOn: ["download"] },
                  { key: "upload", title: "image.upload", dependsOn: ["resize", "thumb"] },
                ]}
              />
            </div>
            <Code
              code={`await ff.workflows.create({
  name: "Process upload",
  steps: [
    { key: "download", name: "image.download", payload: { imageUrl } },
    { key: "resize", name: "image.resize", payload: { width: 1600, height: 900 }, dependsOn: ["download"] },
    { key: "thumb", name: "image.thumbnail", payload: { size: 256 }, dependsOn: ["download"] },
    { key: "upload", name: "image.upload", payload: { bucket: "media" }, dependsOn: ["resize", "thumb"] },
  ],
});`}
            />
          </Section>

          <Section id="sdk" title="TypeScript SDK">
            <p>
              The package is <code>flowforge-sdk</code>. It retries network errors and busy responses for you when that is safe: reads, and jobs sent with an idempotency key. Anything else throws a <code>FlowForgeError</code> with the server’s <code>code</code>, <code>status</code> and <code>requestId</code>. A complete example is in <code>examples/integration</code>.
            </p>
            <Code
              code={`// wait for the result
const done = await ff.jobs.waitFor(job.id, { timeoutMs: 60_000 });
console.log(done.status, done.result);

// send one every night at two
await ff.schedules.create({
  name: "Nightly sync",
  cronExpression: "0 2 * * *",
  timezone: "Europe/Berlin",
  jobName: "data.sync",
  payload: { source: "crm" },
});`}
            />
          </Section>

          <Section id="reference" title="Every endpoint">
            <p>
              All paths start with <code>/api/v1</code>. Answers come back as <code>{"{ data, meta? }"}</code> and problems as <code>{"{ error: { code, message, details?, requestId } }"}</code>. This list is read from the running server’s <a href={`${API_URL}/api/v1/openapi.json`}>OpenAPI file</a>; open a line for its fields.
            </p>
            <Reference />
          </Section>
        </main>
      </div>
    </div>
  );
}

const prose = "max-w-[66ch] text-[17px] leading-relaxed text-fg-2 [&_a]:text-accent-text [&_a]:underline [&_a]:underline-offset-4";

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 space-y-7 text-[16px] leading-relaxed text-fg-2 md:scroll-mt-12 [&>p]:max-w-[66ch] [&>p]:text-[17px] [&>p_a]:text-accent-text [&>p_a]:underline [&>p_a]:underline-offset-4 [&>p_code]:text-[15px] [&>p_code]:font-medium [&>p_code]:text-fg">
      <h2 className="display text-[clamp(30px,4vw,44px)] text-fg">{title}</h2>
      {children}
    </section>
  );
}

const Code = ({ code }: { code: string }) => <CodeBlock code={code} className="floor rounded-[4px]! bg-floor! p-3" />;

/* ---------- the ticket you fill in ---------- */

const KINDS: Record<string, { payload: object; key: string }> = {
  "email.send": { payload: { to: "ada@example.com", subject: "Welcome" }, key: "welcome-ada" },
  "report.generate": { payload: { reportType: "revenue", rows: 5000 }, key: "revenue-q3" },
  "image.process": { payload: { imageUrl: "https://example.com/beach.jpg", width: 512, height: 512 }, key: "beach-512" },
  "data.sync": { payload: { source: "crm", records: 500 }, key: "crm-monday" },
};
type Lang = "ts" | "curl";
type Priority = "low" | "normal" | "high" | "critical";

/** The page opens on a real request: change the ticket and the code below changes with it. */
function Composer() {
  const [name, setName] = useState("email.send");
  const [priority, setPriority] = useState<Priority>("high");
  const [attempts, setAttempts] = useState("3");
  const [lang, setLang] = useState<Lang>("ts");
  const { payload, key } = KINDS[name]!;
  const body = { name, payload, priority, maxAttempts: Number(attempts) };
  const code =
    lang === "ts"
      ? `import { FlowForge } from "flowforge-sdk";

const ff = new FlowForge({ apiKey: process.env.FLOWFORGE_API_KEY, baseURL: "${base}" });

const job = await ff.jobs.create(${JSON.stringify({ ...body, idempotencyKey: key }, null, 2).replace(/"(\w+)":/g, "$1:")});`
      : `curl -X POST ${base}/api/v1/jobs \\
  -H "Authorization: Bearer $FLOWFORGE_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: ${key}" \\
  -d '${JSON.stringify(body, null, 2)}'`;
  return (
    <section id="send" className="scroll-mt-20 md:scroll-mt-12">
      <h1 className="display text-[clamp(38px,6vw,68px)]">Fill in a ticket, get a job done.</h1>
      <p className={cn(prose, "mt-5")}>
        FlowForge runs slow work in the background. You describe a job, and a worker picks it up. Change this ticket and the request underneath follows. To send it, you need a key from <Link to="/app/settings">Settings</Link>.
      </p>
      <div className="mt-10 grid items-center gap-x-12 gap-y-8 lg:grid-cols-[1.05fr_1fr]">
        <div inert className="-rotate-2 drop-shadow-[0_4px_0_rgb(59_13_28/0.2)]">
          <JobTicket job={{ ...SAMPLES.email, name, status: "QUEUED", priority: priority.toUpperCase() as "HIGH", attempts: 0, maxAttempts: Number(attempts), durationMs: null }} />
        </div>
        <div className="space-y-5">
          <fieldset>
            <legend className="subhead mb-2 text-[18px]">What kind of work?</legend>
            <div className="flex flex-wrap gap-2">
              {Object.keys(KINDS).map((k) => (
                <label key={k} className="cursor-pointer rounded-[5px] has-checked:outline-[3px] has-checked:outline-offset-[3px] has-checked:outline-fg has-focus-visible:outline-[3px] has-focus-visible:outline-offset-[3px] has-focus-visible:outline-ring" title={k}>
                  <input type="radio" name="kind" className="sr-only" checked={name === k} onChange={() => setName(k)} aria-label={k} />
                  <StockChip name={k} className="size-12" />
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <p className="subhead mb-2 text-[18px]">How urgent?</p>
            <Segmented label="Priority" value={priority} onChange={setPriority} options={(["low", "normal", "high", "critical"] as const).map((v) => ({ value: v, label: v[0]!.toUpperCase() + v.slice(1) }))} />
          </div>
          <div>
            <p className="subhead mb-2 text-[18px]">How many tries?</p>
            <Segmented label="Attempts" value={attempts} onChange={setAttempts} options={["1", "2", "3", "4", "5"].map((v) => ({ value: v, label: v }))} />
          </div>
        </div>
      </div>
      <div className="mt-10">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="subhead text-[22px]">The request</h2>
          <Segmented
            label="Language"
            value={lang}
            onChange={setLang}
            options={[
              { value: "ts", label: "TypeScript" },
              { value: "curl", label: "cURL" },
            ]}
          />
        </div>
        <Code code={code} />
        <p className={cn(prose, "mt-4")}>
          The idempotency key names this request. Send it twice, after a timeout for instance, and you get the first job back instead of a second one.
        </p>
      </div>
    </section>
  );
}

/* ---------- pictures ---------- */

const state = (status: string, from: (typeof SAMPLES)[keyof typeof SAMPLES], over = {}) => ({ ...from, priority: "NORMAL", status, durationMs: null, ...over }) as (typeof SAMPLES)["email"];
const STATES = [
  [state("CREATED", SAMPLES.report, { attempts: 0 }), "Saved, and about to join the queue. This usually lasts a moment."],
  [state("QUEUED", SAMPLES.report, { attempts: 0 }), "In line for a free worker, or waiting for the time you set."],
  [state("RUNNING", SAMPLES.image), "One worker has it. The perforation moves while the work goes on, and the first hole is punched."],
  [state("RETRYING", SAMPLES.data), "The last attempt failed. It is waiting before the next one."],
  [state("COMPLETED", SAMPLES.email, { durationMs: 184 }), "Done. The result is saved with the job."],
  [state("FAILED", SAMPLES.data, { durationMs: 12 }), "Torn: the error was one that trying again can’t fix."],
  [state("DEAD_LETTERED", SAMPLES.flaky, { durationMs: 31 }), "Also torn: every attempt is used. It waits in Dead letter until you retry or delete it."],
  [state("CANCELLED", SAMPLES.image, { attempts: 0 }), "Someone stopped it, and the colour has gone out of the paper."],
] as const;

/** Start time of each of five attempts, in seconds, for a first wait of one second. */
const starts = (wait: (n: number) => number) => [1, 2, 3, 4].reduce((t, n) => [...t, t.at(-1)! + wait(n)], [0]);
const PLANS = [
  { name: "exponential", note: "Each wait is twice the last. Kind to a service that is struggling.", at: starts((n) => 2 ** (n - 1)) },
  { name: "linear", note: "Each wait is one step longer.", at: starts((n) => n) },
  { name: "fixed", note: "The same wait every time.", at: starts(() => 1) },
];
const SPAN = 15;

function Waits({ name, note, at }: (typeof PLANS)[number]) {
  return (
    <figure>
      <figcaption className="mb-2 flex flex-wrap items-baseline gap-x-3">
        <span className="subhead text-[19px] text-fg">{name}</span>
        <span className="text-[15px]">{note}</span>
      </figcaption>
      <div role="img" aria-label={`Attempts start at ${at.join(", ")} seconds`} data-stock="demo" className="on-stock relative h-[62px] rounded-[3px]">
        {at.map((t) => (
          <span key={t} className="absolute top-2.5 w-0 text-center" style={{ left: `calc(20px + (100% - 44px) * ${t / SPAN})` }}>
            <span className="absolute -left-[8px] size-4 rounded-full bg-bg shadow-[inset_0_2px_0_rgb(59_13_28/0.35)]" />
            <span className="absolute top-5 -left-5 w-10 text-[14px] font-bold tabular-nums">{t ? `${t}s` : "0"}</span>
          </span>
        ))}
      </div>
    </figure>
  );
}

/* ---------- reference ---------- */

interface OpenApi {
  paths: Record<string, Record<string, { summary: string; tags: string[]; requestBody?: { content: { "application/json": { schema: unknown } } }; parameters: { name: string; in: string; description?: string }[] }>>;
}

/** Set like a printed index: what it does, a dotted leader, then the path. */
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
    <div className="space-y-12">
      {[...byTag].map(([tag, ops]) => (
        <div key={tag}>
          <h3 className="subhead mb-2 border-b-[3px] border-fg pb-2 text-[24px] text-fg">{tag}</h3>
          {ops.map(({ method, path, op }) => (
            <details key={method + path} className="group">
              <summary className="flex cursor-pointer list-none items-baseline gap-x-2 py-2 max-md:flex-col [&::-webkit-details-marker]:hidden">
                <span className="text-[16px] text-fg group-open:font-bold group-hover:underline">{op.summary}</span>
                <span aria-hidden className="min-w-6 flex-1 border-b-2 border-dotted border-line-strong max-md:hidden" />
                <span className="font-mono text-[14.5px] [overflow-wrap:anywhere]">
                  <span className="font-bold text-fg uppercase">{method}</span> {path}
                </span>
              </summary>
              <div className="mt-1 mb-5 space-y-3 border-l-[3px] border-fg pl-5">
                {op.parameters.length > 0 && (
                  <ul className="space-y-1 text-[15px]">
                    {op.parameters.map((p) => (
                      <li key={p.in + p.name}>
                        <code className="font-mono font-semibold text-fg">{p.name}</code> in the {p.in}
                        {p.description && `: ${p.description}`}
                      </li>
                    ))}
                  </ul>
                )}
                {op.requestBody ? <JsonView value={op.requestBody.content["application/json"].schema} /> : op.parameters.length === 0 && <p className="text-[15px]">Nothing to fill in.</p>}
              </div>
            </details>
          ))}
        </div>
      ))}
    </div>
  );
}
