import { Inject, Injectable } from "@nestjs/common";
import { type DatabaseHandle, type Transaction, withTenant } from "@engage/database";
import { sql } from "drizzle-orm";
import type { AuthUser, TenantAccess } from "../auth/auth.types.js";
import { DATABASE } from "../database/database.tokens.js";
import { iso } from "../organizations/organizations.service.js";
import type { CheckInBody } from "./counter.schemas.js";

type QueueRow = {
  id: string;
  short_code: string;
  customer_id: string;
  customer_label: string;
  campaign_id: string;
  campaign_name: string;
  checkpoint_name: string | null;
  location_id: string;
  location_name: string;
  requested_at: string;
  status: "pending" | "confirmed" | "rejected";
  decided_at: string | null;
  decided_by: string | null;
  reason: string | null;
};

type ActivityRow = {
  id: string;
  at: string;
  kind: "visit_confirmed" | "visit_rejected" | "check_in" | "redeemed";
  summary: string;
  by_name: string | null;
  location_id: string;
  location_name: string;
};

type MemberRow = {
  customer_id: string;
  label: string;
  member_code: string;
  points: number | null;
  verified_visits: number;
  last_active_at: string;
  checked_in_today: boolean;
};

@Injectable()
export class CounterService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  /** Visit requests waiting at the counter, and ones decided in the last 12 hours. */
  async visits(user: AuthUser, tenant: TenantAccess, locationId: string | undefined) {
    return this.run(user, tenant, async (tx) => {
      const r = await tx.execute<QueueRow>(
        sql`select * from public.engage_counter_visit_queue(${locationId ?? null}::uuid)`,
      );
      return {
        items: r.rows.map((v) => ({
          id: v.id,
          code: v.short_code,
          customer: { id: v.customer_id, label: v.customer_label },
          campaign: { id: v.campaign_id, name: v.campaign_name },
          checkpoint: v.checkpoint_name,
          location: { id: v.location_id, name: v.location_name },
          requestedAt: iso(v.requested_at),
          status: v.status,
          decidedAt: v.decided_at ? iso(v.decided_at) : null,
          decidedBy: v.decided_by,
          reason: v.reason,
        })),
      };
    });
  }

  /** Confirmations, check-ins and pickups in the last 24 hours. */
  async activity(user: AuthUser, tenant: TenantAccess, locationId: string | undefined) {
    return this.run(user, tenant, async (tx) => {
      const r = await tx.execute<ActivityRow>(
        sql`select * from public.engage_counter_activity(${locationId ?? null}::uuid)`,
      );
      return {
        items: r.rows.map((a) => ({
          id: a.id,
          at: iso(a.at),
          kind: a.kind,
          summary: a.summary,
          by: a.by_name ?? "A teammate",
          location: { id: a.location_id, name: a.location_name },
        })),
      };
    });
  }

  /** The customer behind a member code, for checking them in. */
  async member(user: AuthUser, tenant: TenantAccess, code: string, locationId: string) {
    return this.run(user, tenant, async (tx) => {
      const r = await tx.execute<MemberRow>(
        sql`select * from public.engage_counter_member(${locationId}::uuid, ${code})`,
      );
      const m = r.rows[0]!;
      const t = await tx.execute<{ tier: { name: string } | null }>(
        sql`select public.engage_loyalty_tier(${tenant.organizationId}::uuid, ${m.customer_id}::uuid) as tier`,
      );
      return {
        id: m.customer_id,
        label: m.label,
        memberCode: m.member_code,
        // The tier's name, or null without a loyalty programme.
        tier: t.rows[0]?.tier?.name ?? null,
        points: m.points,
        verifiedVisits: m.verified_visits,
        lastActiveAt: iso(m.last_active_at),
        checkedInToday: m.checked_in_today,
      };
    });
  }

  /** Records a check-in: once per customer, per location, per day. */
  async checkIn(user: AuthUser, tenant: TenantAccess, body: CheckInBody) {
    return this.run(user, tenant, async (tx) => {
      const r = await tx.execute<{ check_in_id: string; customer_id: string; label: string }>(
        sql`select * from public.engage_counter_check_in(${body.locationId}::uuid, ${body.code})`,
      );
      const row = r.rows[0]!;
      return {
        id: row.check_in_id,
        customer: { id: row.customer_id, label: row.label },
        label: row.label,
        locationId: body.locationId,
      };
    });
  }

  private run<T>(user: AuthUser, tenant: TenantAccess, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      fn,
    );
  }
}
