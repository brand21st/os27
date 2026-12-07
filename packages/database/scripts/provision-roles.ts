// Creates the Engage OS database roles (see sql/provision-roles.sql) and sets the
// engage_api password. Needs a superuser connection, which InsForge provides via
// `npx -y @insforge/cli db connection-string` (run from the insforge/ folder).
//
//   DATABASE_ADMIN_URL=postgresql://postgres:...@host:5432/insforge?sslmode=require \
//   ENGAGE_API_DB_PASSWORD=<long random secret> \
//   pnpm db:provision
import { readFileSync } from "node:fs";
import pg from "pg";

const adminUrl = process.env.DATABASE_ADMIN_URL;
const password = process.env.ENGAGE_API_DB_PASSWORD;
if (!adminUrl) throw new Error("DATABASE_ADMIN_URL is required (superuser connection).");
if (!password || password.length < 24) {
  throw new Error("ENGAGE_API_DB_PASSWORD is required and must be at least 24 characters.");
}

const sql = readFileSync(new URL("../sql/provision-roles.sql", import.meta.url), "utf8");
const client = new pg.Client({ connectionString: adminUrl });
await client.connect();
try {
  await client.query("begin");
  await client.query(sql);
  const { rows } = await client.query<{ stmt: string }>(
    "select format('alter role engage_api password %L', $1::text) as stmt",
    [password],
  );
  await client.query(rows[0]!.stmt);
  await client.query("commit");
  console.log("Provisioned roles engage_app and engage_api.");
} catch (error) {
  await client.query("rollback");
  throw error;
} finally {
  await client.end();
}
