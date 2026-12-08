// Runs API, worker, scheduler and web together with prefixed output. Ctrl+C stops all of them.
import { spawn } from "node:child_process";

const apps = [
  ["api", "\x1b[36m"],
  ["worker", "\x1b[33m"],
  ["scheduler", "\x1b[35m"],
  ["web", "\x1b[32m"],
];
const only = process.argv.slice(2);
const children = [];

for (const [name, color] of apps.filter(([n]) => !only.length || only.includes(n))) {
  const child = spawn("npm", ["run", "dev", "-w", `@flowforge/${name}`, "--silent"], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FORCE_COLOR: "1" } });
  const prefix = `${color}${name.padEnd(9)}\x1b[0m│ `;
  const pipe = (stream, out) => {
    let buf = "";
    stream.on("data", (d) => {
      buf += d;
      const lines = buf.split("\n");
      buf = lines.pop();
      for (const l of lines) out.write(prefix + l + "\n");
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on("exit", (code) => {
    process.stdout.write(`${prefix}exited with code ${code}\n`);
    shutdown(code ?? 1);
  });
  children.push(child);
}

let stopping = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const c of children) if (c.exitCode === null) c.kill("SIGTERM");
  setTimeout(() => process.exit(code), 3000).unref();
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
