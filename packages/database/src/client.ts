import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema/index.js";

export type Database = NodePgDatabase<typeof schema>;

export interface DatabaseOptions {
  /** Connection URL for the restricted `engage_api` role. Never the superuser URL. */
  url: string;
  /** Maximum pooled connections. */
  max?: number;
  /** Application name shown in pg_stat_activity. */
  applicationName?: string;
}

export interface DatabaseHandle {
  db: Database;
  pool: pg.Pool;
  /** Cheap connectivity check for readiness probes. */
  ping(): Promise<void>;
  close(): Promise<void>;
}

/** Creates a pooled Drizzle client. */
export function createDatabase(options: DatabaseOptions): DatabaseHandle {
  const pool = new pg.Pool({
    connectionString: options.url,
    max: options.max ?? 10,
    application_name: options.applicationName ?? "engage-api",
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
  const db = drizzle({ client: pool, schema });
  return {
    db,
    pool,
    async ping() {
      await pool.query("select 1");
    },
    async close() {
      await pool.end();
    },
  };
}
