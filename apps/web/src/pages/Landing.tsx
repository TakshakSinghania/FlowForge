import { ArrowRight, CalendarClock, GitBranch, Inbox, Radio, RotateCcw, ShieldCheck } from "lucide-react";
import { Link } from "react-router";
import { Logo } from "@/components/layout/Logo";
import { buttonClass } from "@/components/ui/button";
import { CodeBlock } from "@/components/ui/code";
import { useMe } from "@/lib/queries";
import { StatusBadge } from "@/components/ui/status";

const FEATURES = [
  { icon: ShieldCheck, title: "Exactly one owner per job", body: "Claims are compare-and-set in Postgres with a lease and a fencing token. A worker that loses its lease can’t overwrite the result." },
  { icon: RotateCcw, title: "Retries that make sense", body: "Exponential, linear or fixed backoff per job. Non-retryable errors fail fast; exhausted ones go to the dead letter queue." },
  { icon: GitBranch, title: "Workflows as DAGs", body: "Independent steps run in parallel, children receive their parents’ results, and one permanent failure cancels the rest." },
  { icon: CalendarClock, title: "Cron in any timezone", body: "Schedules fire once per slot across scheduler replicas, with a policy for runs missed while the scheduler was down." },
  { icon: Radio, title: "Live, not polled", body: "Status changes stream to the dashboard over WebSockets and reconcile automatically after a reconnect." },
  { icon: Inbox, title: "Nothing gets lost", body: "Jobs are committed with an outbox row in one transaction. Redis is an index that can be rebuilt from Postgres at any time." },
];

export function Landing() {
  const me = useMe();
  const signedIn = !!me.data;
  return (
    <div className="min-h-screen bg-bg">
      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Logo />
        <nav className="flex items-center gap-2 text-[13px]">
          <Link to="/docs" className="px-2 text-fg-2 hover:text-fg">
            Docs
          </Link>
          {signedIn ? (
            <Link to="/app" className={buttonClass("primary")}>
              Open dashboard
            </Link>
          ) : (
            <>
              <Link to="/login" className="px-2 text-fg-2 hover:text-fg">
                Sign in
              </Link>
              <Link to="/register" className={buttonClass("primary")}>
                Get started
              </Link>
            </>
          )}
        </nav>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-12 px-6 pt-16 pb-20 lg:grid-cols-[1.05fr_1fr]">
          <div>
            <p className="mb-4 font-mono text-[12px] tracking-wide text-accent-text uppercase">Background jobs · workflows · cron</p>
            <h1 className="text-[36px] leading-[1.06] font-semibold tracking-[-0.03em] sm:text-[52px]">Move slow work off your request path.</h1>
            <p className="mt-5 max-w-lg text-[16px] leading-relaxed text-fg-2">
              FlowForge queues, runs, retries and tracks the jobs your product depends on: emails, reports, media processing, syncs. Postgres keeps the record; Redis keeps it fast.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to={signedIn ? "/app" : "/register"} className={buttonClass("primary", "md", "h-10 px-4 text-[14px]")}>
                {signedIn ? "Open dashboard" : "Create an account"} <ArrowRight className="size-4" />
              </Link>
              <Link to="/docs" className={buttonClass("secondary", "md", "h-10 px-4 text-[14px]")}>
                Read the docs
              </Link>
            </div>
            <div className="mt-10 flex flex-wrap items-center gap-1.5 text-muted" aria-label="Job lifecycle: queued, running, then completed, or retrying and finally dead-lettered">
              <StatusBadge status="QUEUED" />
              <ArrowRight className="size-3.5" aria-hidden />
              <StatusBadge status="RUNNING" />
              <ArrowRight className="size-3.5" aria-hidden />
              <StatusBadge status="COMPLETED" />
              <span className="mx-1 text-[12px]">or</span>
              <StatusBadge status="RETRYING" />
              <ArrowRight className="size-3.5" aria-hidden />
              <StatusBadge status="DEAD_LETTERED" />
            </div>
          </div>
          <CodeBlock
            lang="ts"
            code={`const job = await flowforge.jobs.create({
  name: "report.generate",
  payload: { reportId: "q3-sales" },
  priority: "high",
  maxAttempts: 5,
  idempotencyKey: "report:q3-sales",
});

// queued → running → completed, streamed live
const done = await flowforge.jobs.waitFor(job.id);
console.log(done.result.url);`}
          />
        </section>

        <section className="border-t border-line bg-surface">
          <div className="mx-auto grid max-w-6xl gap-px overflow-hidden px-6 py-16 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <div key={f.title} className="p-5">
                <f.icon className="size-5 text-accent-text" aria-hidden />
                <h2 className="mt-3 text-[15px] font-semibold">{f.title}</h2>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-fg-2">{f.body}</p>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="mx-auto flex max-w-6xl items-center justify-between px-6 py-8 text-[12.5px] text-muted">
        <span>FlowForge</span>
        <Link to="/docs" className="hover:text-fg">
          Documentation
        </Link>
      </footer>
    </div>
  );
}
