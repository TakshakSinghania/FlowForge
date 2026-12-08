// Creates the development and test databases if they don't exist, then applies migrations to both.
// Non-destructive: never drops or resets anything (`prisma migrate deploy` only applies pending migrations).
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import pg from "pg";

if (existsSync(".env")) process.loadEnvFile(".env");
const devUrl = process.env.DATABASE_URL;
if (!devUrl) {
  console.error("DATABASE_URL is not set. Copy .env.example to .env and fill it in.");
  process.exit(1);
}
const testUrl = process.env.TEST_DATABASE_URL ?? devUrl.replace(/\/([^/?]+)(\?|$)/, "/$1_test$2");

async function ensureDatabase(url) {
  const name = decodeURIComponent(new URL(url).pathname.slice(1));
  if (!/^[a-zA-Z0-9_]+$/.test(name)) throw new Error(`Unexpected database name: ${name}`);
  const admin = new URL(url);
  admin.pathname = "/postgres";
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
    if (rowCount) console.log(`✓ database ${name} exists`);
    else {
      await client.query(`CREATE DATABASE "${name}"`);
      console.log(`+ created database ${name}`);
    }
  } finally {
    await client.end();
  }
}

for (const url of [devUrl, testUrl]) {
  await ensureDatabase(url);
  execFileSync("npx", ["prisma", "migrate", "deploy"], { cwd: "packages/db", stdio: "inherit", env: { ...process.env, DATABASE_URL: url } });
}
console.log("Databases ready.");
