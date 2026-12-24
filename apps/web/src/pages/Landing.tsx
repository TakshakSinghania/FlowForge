import { ArrowRight } from "lucide-react";
import { Link } from "react-router";
import { SAMPLES, TicketPile } from "@/components/sample-tickets";
import { JobTicket } from "@/components/ticket";
import { Logo } from "@/components/layout/Logo";
import { CodeBlock } from "@/components/ui/code";
import { cn } from "@/components/ui/cn";
import { useMe } from "@/lib/queries";

const READING = [
  { title: "The colour is the job type", body: "Emails are pink, reports yellow, images blue. You can tell what a busy queue is full of from across the room." },
  { title: "Each hole is an attempt", body: "Pick exponential, linear or fixed backoff per job. Errors marked non-retryable skip the remaining attempts." },
  { title: "The stamp is the outcome", body: "It is recorded once, by the worker holding the job’s lease. A worker that loses its lease can’t overwrite the result." },
  { title: "A torn edge is a dead letter", body: "Jobs that use every attempt go to the dead letter queue with their error, ready to retry once you’ve fixed the cause." },
];

const FEATURES = [
  { stock: "notification", span: "lg:col-span-3", title: "Workflows", body: "Independent steps run in parallel, children receive their parents’ results, and one permanent failure cancels the rest." },
  { stock: "image", span: "lg:col-span-2", title: "Cron in any timezone", body: "Each slot fires once across scheduler replicas, with a policy for runs missed while the scheduler was down." },
  { stock: "email", span: "lg:col-span-2", title: "Live updates", body: "Status changes stream to the dashboard over WebSockets and reconcile after a reconnect." },
  { stock: "data", span: "lg:col-span-3", title: "Nothing gets lost", body: "Jobs are committed with an outbox row in one transaction. Redis is an index that can be rebuilt from Postgres at any time." },
];

export function Landing() {
  const me = useMe();
  const signedIn = !!me.data;
  return (
    <div className="min-h-screen overflow-x-clip bg-bg">
      {/* the poster: claret in both themes */}
      <div className="floor [--floor:var(--claret)]">
        <header className="mx-auto flex h-20 max-w-[1240px] items-center justify-between gap-4 px-5 sm:px-8">
          <Logo />
          <nav className="flex items-center gap-1 text-[16px] font-semibold sm:gap-3">
            <Link to="/docs" className="px-2 py-2 hover:underline max-sm:hidden">
              Docs
            </Link>
            {signedIn ? (
              <Link to="/app" className={POSTER_BUTTON}>
                Open dashboard
              </Link>
            ) : (
              <>
                <Link to="/login" className="px-2 py-2 whitespace-nowrap hover:underline">
                  Sign in
                </Link>
                <Link to="/register" className={cn(POSTER_BUTTON, "max-sm:hidden")}>
                  Get started
                </Link>
              </>
            )}
          </nav>
        </header>
        <section className="mx-auto grid max-w-[1240px] items-center gap-x-10 gap-y-14 px-5 pt-10 pb-20 sm:px-8 lg:grid-cols-[1.7fr_1fr] lg:pt-14 lg:pb-28">
          <div>
            <h1 className="display text-[clamp(42px,5.1vw,73px)] text-wrap! leading-[0.94]!">Move slow work off your request path.</h1>
            <p className="mt-7 max-w-[52ch] text-[19px] leading-relaxed">
              FlowForge queues, runs, retries and tracks the jobs your product depends on: emails, reports, media processing, syncs. Postgres keeps the record and Redis keeps it fast.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to={signedIn ? "/app" : "/register"} className={cn(POSTER_BUTTON, "h-13 px-6 text-[18px]")}>
                {signedIn ? "Open dashboard" : "Create an account"} <ArrowRight className="size-5" />
              </Link>
              <Link to="/docs" className="inline-flex h-13 items-center rounded-[5px] border-2 border-current px-6 text-[18px] font-bold transition-colors hover:bg-fg hover:text-ink">
                Read the docs
              </Link>
            </div>
          </div>
          <TicketPile className="mx-auto max-lg:max-w-[380px] max-sm:max-w-[318px]" />
        </section>
      </div>

      <main>
        <section className="bg-surface">
          <div className="mx-auto max-w-[1240px] px-5 py-20 sm:px-8 lg:py-28">
            <h2 className="display max-w-[16ch] text-[clamp(34px,5vw,64px)]">Every job gets a ticket.</h2>
            <div className="mt-12 grid items-center gap-x-16 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
              <div role="img" aria-label="Two example tickets: a completed report and a dead-lettered job">
                <div inert className="space-y-5">
                  <JobTicket job={SAMPLES.report} />
                  <JobTicket job={SAMPLES.flaky} />
                </div>
              </div>
              <dl className="grid gap-x-10 gap-y-8 sm:grid-cols-2">
                {READING.map((r) => (
                  <div key={r.title}>
                    <dt className="subhead text-[23px]">{r.title}</dt>
                    <dd className="mt-2 text-[16px] leading-relaxed text-fg-2">{r.body}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </section>

        <section className="mx-auto grid max-w-[1240px] gap-3 px-5 py-20 sm:px-8 lg:grid-cols-5 lg:py-28">
          {FEATURES.map((f) => (
            <div key={f.title} data-stock={f.stock} className={cn("on-stock flex min-h-[230px] flex-col justify-between gap-8 rounded-[8px] p-7", f.span)}>
              <h2 className="display text-[clamp(28px,3.4vw,42px)]">{f.title}</h2>
              <p className="max-w-[48ch] text-[17px] leading-relaxed">{f.body}</p>
            </div>
          ))}
        </section>

        <section className="floor">
          <div className="mx-auto grid max-w-[1240px] items-center gap-x-16 gap-y-10 px-5 py-20 sm:px-8 lg:grid-cols-[1fr_1.2fr] lg:py-24">
            <div>
              <h2 className="display text-[clamp(34px,5vw,60px)]">Send one in ten lines.</h2>
              <p className="mt-5 max-w-[44ch] text-[17px] leading-relaxed text-fg-2">Use the TypeScript SDK or plain HTTP. An idempotency key makes a repeated request return the original job instead of running it twice.</p>
            </div>
            <CodeBlock
              lang="ts"
              className="min-w-0"
              code={`const job = await flowforge.jobs.create({
  name: "report.generate",
  payload: { reportType: "revenue" },
  priority: "high",
  maxAttempts: 5,
  idempotencyKey: "report:q3-revenue",
});

const done = await flowforge.jobs.waitFor(job.id);
console.log(done.result);`}
            />
          </div>
          <footer className="mx-auto flex max-w-[1240px] items-center justify-between px-5 pb-10 text-[16px] sm:px-8">
            <Logo />
            <Link to="/docs" className="text-fg-2 hover:text-fg hover:underline">
              Documentation
            </Link>
          </footer>
        </section>
      </main>
    </div>
  );
}

const POSTER_BUTTON = "inline-flex h-11 items-center gap-2 rounded-[5px] bg-butter px-4 text-[16px] font-bold whitespace-nowrap text-ink transition-colors hover:bg-white";
