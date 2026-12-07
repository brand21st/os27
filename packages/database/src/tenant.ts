import { sql } from "drizzle-orm";
import type { Database } from "./client.js";

export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export interface TenantContext {
  /** Authenticated InsForge user id (JWT `sub`). */
  userId: string;
  /** Organization the request acts on. Omit for user-level reads such as "my organizations". */
  organizationId?: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Runs `fn` in a transaction whose row-level security context is the given
 * user and organization. The settings are transaction-local (`set_config(..., true)`),
 * so they can never leak to another request that reuses the pooled connection.
 *
 * Every tenant-scoped query MUST go through this function: without it the
 * policies see no user and return no rows.
 */
export async function withTenant<T>(
  db: Database,
  context: TenantContext,
  fn: (tx: Transaction) => Promise<T>,
): Promise<T> {
  if (!UUID.test(context.userId)) throw new Error("withTenant: userId must be a UUID");
  const orgId = context.organizationId ?? "";
  if (orgId && !UUID.test(orgId)) throw new Error("withTenant: organizationId must be a UUID");

  const claims = JSON.stringify({ sub: context.userId, role: "authenticated" });
  return db.transaction(async (tx) => {
    await tx.execute(sql`
      select
        set_config('app.user_id', ${context.userId}, true),
        set_config('app.org_id', ${orgId}, true),
        set_config('request.jwt.claims', ${claims}, true)
    `);
    return fn(tx);
  });
}
