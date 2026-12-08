import { existsSync } from "node:fs";
import pg from "pg";

/**
 * Removes one throwaway account created by a test run: its organizations (cascading to projects, jobs,
 * keys, workflows, schedules), their outbox and audit rows, and the user (cascading to sessions).
 * Refuses anything outside the reserved test domain so it can never touch a real account.
 */
export async function deleteTestAccount(email: string) {
  if (!/^[\w.+-]+@flowforge\.test$/.test(email)) throw new Error(`refusing to delete non-test account ${email}`);
  if (!process.env.DATABASE_URL && existsSync(".env")) process.loadEnvFile(".env");
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    const { rows: users } = await client.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [email]);
    if (!users.length) return await client.query("ROLLBACK");
    const userId = users[0]!.id;
    const { rows: orgs } = await client.query<{ org_id: string }>("SELECT org_id FROM organization_members WHERE user_id = $1 AND role = 'OWNER'", [userId]);
    const orgIds = orgs.map((o) => o.org_id);
    await client.query("DELETE FROM outbox_events WHERE aggregate_id IN (SELECT j.id FROM jobs j JOIN projects p ON p.id = j.project_id WHERE p.org_id = ANY($1::uuid[]))", [orgIds]);
    await client.query("DELETE FROM audit_logs WHERE org_id = ANY($1::uuid[]) OR actor_id = $2", [orgIds, userId]);
    await client.query("DELETE FROM organizations WHERE id = ANY($1::uuid[])", [orgIds]);
    await client.query("DELETE FROM users WHERE id = $1", [userId]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    await client.end();
  }
}
