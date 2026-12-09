import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    adminUrl: string;
    apiUrl: string;
    workerUrl: string;
  }
}

const API_PASSWORD = "test-only-engage-api-password";
const WORKER_PASSWORD = "test-only-engage-worker-password";

/**
 * Mirrors InsForge's migration guard (backend/src/utils/sql-parser.ts) so a
 * migration that InsForge would reject also fails here, before it reaches InsForge.
 */
function insforgeGuardError(sql: string): string | null {
  if (/set_config/i.test(sql)) return "contains `set_config` (blocked anywhere, even in comments)";
  if (/^\s*(begin|commit|rollback|start\s+transaction)/im.test(sql)) {
    return "contains transaction control statements";
  }
  if (
    /^\s*(create|alter|drop)\s+role/im.test(sql) ||
    /^\s*grant\s+\w+\s+to\s+\w+\s*;/im.test(sql)
  ) {
    return "manages database roles (use packages/database/sql/provision-roles.sql)";
  }
  if (
    /^\s*(set|reset)\s+(local\s+|session\s+)?(role|session\s+authorization|search_path|statement_timeout)/im.test(
      sql,
    )
  ) {
    return "changes role, search_path or statement_timeout at top level";
  }
  return null;
}
const migrationsDir = new URL("../../../insforge/migrations/", import.meta.url);

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, () => {
      const address = server.address();
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0));
    });
  });
}

export default async function setup(project: TestProject) {
  const dataDir = mkdtempSync(join(tmpdir(), "engage-pg-"));
  const port = await freePort();
  const server = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: "postgres",
    password: "postgres",
    port,
    persistent: false,
    // Match InsForge (UTF8). On Windows initdb otherwise picks the code page, e.g. WIN1252.
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    onLog: () => {},
  });
  await server.initialise();
  await server.start();
  await server.createDatabase("engage_test");

  const adminUrl = `postgresql://postgres:postgres@127.0.0.1:${port}/engage_test`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(
      readFileSync(new URL("./fixtures/insforge-shim.sql", import.meta.url), "utf8"),
    );
    await admin.query(readFileSync(new URL("../sql/provision-roles.sql", import.meta.url), "utf8"));
    await admin.query(`alter role engage_api password '${API_PASSWORD}'`);
    await admin.query(`alter role engage_worker password '${WORKER_PASSWORD}'`);

    // Apply migrations exactly as InsForge does: as project_admin, in filename order.
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    for (const file of files) {
      const sql = readFileSync(new URL(file, migrationsDir), "utf8");
      const guardError = insforgeGuardError(sql);
      if (guardError)
        throw new Error(`Migration ${file} would be rejected by InsForge: ${guardError}`);
      await admin.query("begin");
      try {
        await admin.query("set local role project_admin");
        await admin.query(sql);
        await admin.query("commit");
      } catch (error) {
        await admin.query("rollback");
        throw new Error(`Migration ${file} failed: ${(error as Error).message}`);
      }
    }
  } finally {
    await admin.end();
  }

  project.provide("adminUrl", adminUrl);
  project.provide(
    "apiUrl",
    `postgresql://engage_api:${API_PASSWORD}@127.0.0.1:${port}/engage_test`,
  );

  project.provide(
    "workerUrl",
    `postgresql://engage_worker:${WORKER_PASSWORD}@127.0.0.1:${port}/engage_test`,
  );

  return async () => {
    await server.stop();
    rmSync(dataDir, { recursive: true, force: true });
  };
}
