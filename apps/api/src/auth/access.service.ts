import { Inject, Injectable } from "@nestjs/common";
import { type DatabaseHandle, withTenant } from "@engage/database";
import { sql } from "drizzle-orm";
import { DATABASE } from "../database/database.tokens.js";
import type { BusinessRole, TenantAccess } from "./auth.types.js";

/** Loads a user's roles and permissions in one organization. */
@Injectable()
export class AccessService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  /** Returns null when the user has no active relationship with the organization. */
  async load(userId: string, organizationId: string): Promise<TenantAccess | null> {
    return withTenant(this.database.db, { userId, organizationId }, async (tx) => {
      const orgRows = await tx.execute<{ role: string; permission: string | null }>(sql`
        select m.role, rp.permission
        from public.org_members m
        left join public.role_permissions rp on rp.role = m.role
        where m.organization_id = ${organizationId}
          and m.user_id = ${userId}
          and m.status = 'active'
      `);
      const businessRows = await tx.execute<{ business_id: string; role: BusinessRole }>(sql`
        select bm.business_id, bm.role
        from public.business_members bm
        join public.businesses b on b.organization_id = bm.organization_id and b.id = bm.business_id
        where bm.organization_id = ${organizationId}
          and bm.user_id = ${userId}
          and bm.status = 'active'
          and b.status <> 'archived'
      `);
      if (orgRows.rows.length === 0 && businessRows.rows.length === 0) return null;
      return {
        organizationId,
        orgRole: orgRows.rows[0]?.role ?? null,
        permissions: new Set(
          orgRows.rows.map((r) => r.permission).filter((p): p is string => p !== null),
        ),
        businessRoles: new Map(businessRows.rows.map((r) => [r.business_id, r.role])),
      };
    });
  }
}
