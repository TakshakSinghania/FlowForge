# Benchmarks

Every number on this page was measured by [`scripts/bench.ts`](../scripts/bench.ts) on 2026-12-08. These are
single-machine numbers, meant to show behavior and bottlenecks. They aren't a capacity claim for a production
cluster.

> **Raw output isn't in this repository.** Each run writes its full results to `bench-results/<timestamp>.json`
> on the machine that ran it. That folder's JSON files are git-ignored, so they stay local. The tables below
> transcribe every run from the two 2026-12-08 result files in full, and [Reproduce](#reproduce) shows how to
> generate your own.

## Setup

| | |
|---|---|
| Machine | Apple M5, 10 cores, 16 GB RAM, macOS 27.2 (darwin 27.2.0) |
| Runtime | Node v26.14.0, PostgreSQL 16.15 and Redis 8.10 (Homebrew services, default config, same machine) |
| Topology | 1 scheduler process (outbox dispatcher) + N worker processes, all real `apps/*` code run via `tsx` |
| Isolation | Dedicated database `flowforge_bench` and Redis db 4; the dev stack was stopped during the runs |
| Job | `bench.noop`: returns immediately, or after `sleepMs` to simulate I/O. `maxAttempts: 1` |
| Submission | `createJobs` in chunks of 1,000: one transaction per chunk, inserting jobs and their outbox rows |

**What each column means**
* **submit/s**: jobs committed per second, measured while the workers are already draining.
* **throughput**: finished jobs ÷ wall time from the first insert to the last completion. It's measured
  by polling every 50 ms, so the 100-job runs are dominated by fixed overhead.
* **queue p50/p95/p99**: `started_at − created_at` (time spent waiting).
* **e2e p95**: `finished_at − created_at`.
* **dup / unfinished**: jobs with more than one successful execution, and jobs not finished before the
  deadline. Both are checked in SQL on every run.

## Results: CPU-trivial jobs (`sleepMs = 0`, 16 slots per worker)

Command: `npm run bench` (the default matrix). Source: local result file
`2026-12-08T11-21-06-349Z.json` (not committed).

| Jobs | Workers × slots | submit/s | Throughput (jobs/s) | Wall | Queue p50 / p95 / p99 | E2E p95 | Dup | Unfinished |
|---:|---|---:|---:|---:|---|---:|---:|---:|
| 100 | 1 × 16 | 1,934 | 386 | 0.26 s | 162 / 213 / 217 ms | 213 ms | 0 | 0 |
| 1,000 | 1 × 16 | 6,555 | 812 | 1.23 s | 606 / 1,041 / 1,079 ms | 1,042 ms | 0 | 0 |
| 10,000 | 1 × 16 | 6,758 | 1,034 | 9.68 s | 4,305 / 7,778 / 8,141 ms | 7,778 ms | 0 | 0 |
| 100 | 2 × 16 | 3,550 | 550 | 0.18 s | 115 / 144 / 148 ms | 145 ms | 0 | 0 |
| 1,000 | 2 × 16 | 6,627 | 803 | 1.25 s | 394 / 646 / 667 ms | 647 ms | 0 | 0 |
| 10,000 | 2 × 16 | 6,584 | 1,903 | 5.25 s | 2,118 / 3,561 / 3,743 ms | 3,561 ms | 0 | 0 |
| 100 | 4 × 16 | 4,601 | 565 | 0.18 s | 92 / 117 / 118 ms | 118 ms | 0 | 0 |
| 1,000 | 4 × 16 | 6,046 | 822 | 1.22 s | 355 / 539 / 1,119 ms | 541 ms | 0 | 0 |
| 10,000 | 4 × 16 | 5,758 | 2,328 | 4.30 s | 1,514 / 2,454 / 2,604 ms | 2,456 ms | 0 | 0 |

## Results: I/O-style jobs (`sleepMs = 20`, 32 slots per worker)

Command: `npm run bench -- --sizes 1000,5000 --workers 1,4 --concurrency 32 --sleep 20`. Source: local result
file `2026-12-08T11-21-51-337Z.json` (not committed).

| Jobs | Workers × slots | submit/s | Throughput (jobs/s) | Wall | Queue p50 / p95 / p99 | E2E p95 | Dup | Unfinished |
|---:|---|---:|---:|---:|---|---:|---:|---:|
| 1,000 | 1 × 32 | 2,428 | 308 | 3.25 s | 1,890 / 2,914 / 2,986 ms | 2,936 ms | 0 | 0 |
| 5,000 | 1 × 32 | 3,412 | 606 | 8.25 s | 3,839 / 6,556 / 6,858 ms | 6,577 ms | 0 | 0 |
| 1,000 | 4 × 32 | 3,200 | 428 | 2.33 s | 1,086 / 2,027 / 2,099 ms | 2,053 ms | 0 | 0 |
| 5,000 | 4 × 32 | 2,142 | 719 | 6.95 s | 2,820 / 4,539 / 4,789 ms | 4,562 ms | 0 | 0 |

## What the numbers say

1. **Correctness held under load.** All 45,300 jobs across 13 runs finished. None ran twice and none was
   left behind.
2. **More workers help until PostgreSQL is the bottleneck.** With trivial jobs, 10,000-job throughput went
   from 1,034/s with one worker to 1,903/s with two (1.84×) and 2,328/s with four (2.25×). Each job costs
   several PostgreSQL round trips:
   * the claim compare-and-set, plus the execution insert;
   * the completion transaction (job update, execution update, logs), plus a Redis publish for the realtime
     event;
   * the lease bookkeeping.

   On a single local PostgreSQL with default settings, those writes, not worker CPU, become the limit.
3. **I/O-bound jobs confirm it.** With 20 ms jobs and 32 slots, one worker could in theory do
   32 / 0.02 s = 1,600 jobs/s, but it reached 606/s. Four workers (128 slots) reached only 719/s. The slots
   spend most of their time waiting on database writes, not on the simulated I/O.
4. **Queue latency is backlog, not overhead.** In the large runs all jobs are inserted up front, so the
   queue p95 is roughly how long it takes to drain the backlog. The fixed per-job overhead shows up in the
   100-job runs: about 90–160 ms from insert to start. That includes the outbox dispatch and the 50 ms
   polling granularity of the measurement itself.
5. **Submission is cheap.** Inserting jobs together with their outbox rows ran at roughly 6,000–6,800
   jobs/s in batches of 1,000, even while workers were competing for the same database.

## How to make it faster (not done)

* **Batch the completion path.** Complete many jobs per transaction, and move execution logs to a
  side-channel or a COPY-based writer. This removes most per-job round trips.
* **Use a bigger or tuned PostgreSQL** (`synchronous_commit = off` for executions, more `max_wal_size`, a
  connection pooler) and put it on separate hardware from the workers.
* **Claim in batches.** Pop K entries and claim them with a single `UPDATE … WHERE id = ANY($1)`.

All three trade simplicity or per-job durability for throughput. At this project's scale the per-job
transactional design was kept on purpose. See [ENGINEERING_DECISIONS.md](ENGINEERING_DECISIONS.md).

## Reproduce

You need the local setup from the [README](../README.md#local-development--setup): dependencies installed, and
PostgreSQL and Redis running, with `DATABASE_URL` set in `.env`. Stop `npm run dev` first so the dev stack
doesn't compete for the same PostgreSQL and CPU.

```bash
npm run bench
```

This runs the default matrix (the first table above). The script creates the `flowforge_bench` database if it's
missing and applies migrations to it. It uses Redis db 4 with the `ffb:` key prefix, so it never touches dev
or test data.

To repeat the I/O-style runs (the second table):

```bash
npm run bench -- --sizes 1000,5000 --workers 1,4 --concurrency 32 --sleep 20
```

| Flag | Default | Meaning |
|---|---|---|
| `--sizes` | `100,1000,10000` | Comma-separated job counts; one run per size for each worker count |
| `--workers` | `1,2,4` | Comma-separated worker-process counts |
| `--concurrency` | `16` | Slots per worker process |
| `--sleep` | `0` | Milliseconds each `bench.noop` job sleeps, to simulate I/O |

| Environment variable | Default | Purpose |
|---|---|---|
| `BENCH_DATABASE_URL` | `DATABASE_URL` with the database name replaced by `flowforge_bench` | Where the benchmark runs |
| `BENCH_REDIS_URL` | `redis://localhost:6379/4` | Redis used by the benchmark |

Each run prints its results and writes them to `bench-results/<timestamp>.json` in the repository root. These
files are git-ignored. Expect different numbers on different hardware and PostgreSQL settings.
