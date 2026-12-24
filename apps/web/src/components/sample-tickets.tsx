import { cn } from "./ui/cn";
import { JobTicket } from "./ticket";

type Sample = React.ComponentProps<typeof JobTicket>["job"];

/** Made-up jobs for the signed-out pages only; the app itself always shows real ones. */
const sample = (id: string, name: string, over: Partial<Sample>): Sample => ({
  id: `${id}-0000-4000-8000-000000000000`,
  name,
  status: "COMPLETED",
  priority: "NORMAL",
  attempts: 1,
  maxAttempts: 3,
  createdAt: new Date().toISOString(),
  ...over,
});
export const SAMPLES = {
  report: sample("4c1e97b2", "report.generate", { durationMs: 2140, priority: "HIGH" }),
  email: sample("b83a50d6", "email.send", { durationMs: 184 }),
  image: sample("91f6d27a", "image.process", { status: "RUNNING" }),
  data: sample("2d7b84e1", "data.sync", { status: "RETRYING", attempts: 2 }),
  flaky: sample("e605c93f", "demo.flaky", { status: "DEAD_LETTERED", attempts: 3, durationMs: 31 }),
};

const PILE = [
  [SAMPLES.data, "-rotate-[4deg] translate-x-[2%]"],
  [SAMPLES.flaky, "rotate-2 translate-x-[9%]"],
  [SAMPLES.image, "-rotate-2 -translate-x-[3%]"],
  [SAMPLES.report, "rotate-[3deg] translate-x-[8%]"],
  [SAMPLES.email, "-rotate-[3deg] translate-x-[1%]"],
] as const;

export function TicketPile({ count = PILE.length, className }: { count?: number; className?: string }) {
  return (
    <div role="img" aria-label="A pile of example job tickets in different colours, stamped completed or dead-lettered" className={cn("w-full max-w-[420px]", className)}>
      <div inert>
        {PILE.slice(-count).map(([job, tilt], i) => (
          <div key={job.id} className={cn("animate-deal drop-shadow-[0_3px_0_rgb(59_13_28/0.28)]", i > 0 && "-mt-3")} style={{ animationDelay: `${i * 70}ms` }}>
            <div className={tilt}>
              <JobTicket job={job} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
