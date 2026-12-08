// Creates the Engage OS database roles (see sql/provision-roles.sql) and sets their passwords.
// Needs a superuser connection, which InsForge provides via
// `npx -y @insforge/cli db connection-string` (run from the insforge/ folder).
//
//   DATABASE_ADMIN_URL=postgresql://postgres:...@host:5432/insforge?sslmode=require \
//   ENGAGE_API_DB_PASSWORD=<long random secret> \
//   ENGAGE_WORKER_DB_PASSWORD=<long random secret> \
//   pnpm db:provision
//
// Each password is optional: a role whose variable is unset keeps its current password, so
// adding the worker role later doesn't rotate the API's.
import { readFileSync } from "node:fs";
import pg from "pg";

const adminUrl = process.env.DATABASE_ADMIN_URL;
if (!adminUrl) throw new Error("DATABASE_ADMIN_URL is required (superuser connection).");

const passwords: [role: string, variable: string][] = [
  ["engage_api", "ENGAGE_API_DB_PASSWORD"],
  ["engage_worker", "ENGAGE_WORKER_DB_PASSWORD"],
];
for (const [, variable] of passwords) {
  const value = process.env[variable];
  if (value !== undefined && value.length < 24) {
    throw new Error(`${variable} must be at least 24 characters.`);
  }
}

const sql = readFileSync(new URL("../sql/provision-roles.sql", import.meta.url), "utf8");
const client = new pg.Client({ connectionString: adminUrl });
await client.connect();
try {
  await client.query("begin");
  await client.query(sql);
  const updated: string[] = [];
  for (const [role, variable] of passwords) {
    const value = process.env[variable];
    if (!value) continue;
    const { rows } = await client.query<{ stmt: string }>(
      "select format('alter role %I password %L', $1::text, $2::text) as stmt",
      [role, value],
    );
    await client.query(rows[0]!.stmt);
    updated.push(role);
  }
  await client.query("commit");
  console.log(
    `Provisioned engage_app, engage_api and engage_worker. Passwords set: ${updated.join(", ") || "none"}.`,
  );
} catch (error) {
  await client.query("rollback");
  throw error;
} finally {
  await client.end();
}
