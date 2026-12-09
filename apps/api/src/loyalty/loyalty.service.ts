import { Inject, Injectable, UnprocessableEntityException } from "@nestjs/common";
import {
  type DatabaseHandle,
  type LoyaltyRuleConfig,
  loyaltyPrograms,
  type Transaction,
  withTenant,
} from "@engage/database";
import { eq, sql } from "drizzle-orm";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { recordChange } from "../common/changes.js";
import { DATABASE } from "../database/database.tokens.js";
import { LIVE_EVENTS, type LoyaltyProgramBody } from "./loyalty.schemas.js";

/** Rules the dashboard always lists; checkpoint points are set on each checkpoint instead. */
const LISTED_EVENTS = ["verified_visit", "verified_purchase", "campaign_joined"] as const;

/** Points that count as earned in the stats (spending and expiry don't). */
const EARNING = sql`('checkpoint_verified', 'campaign_rule', 'points_reward', 'loyalty_rule', 'tier_bonus')`;

@Injectable()
export class LoyaltyService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  /** The programme with live member counts and 30-day points totals, or null if not set up. */
  async get(user: AuthUser, tenant: TenantAccess) {
    return this.tx(user, tenant, (tx) => this.view(tx, tenant));
  }

  async save(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, body: LoyaltyProgramBody) {
    for (const r of body.rules) {
      if (r.enabled && !LIVE_EVENTS.has(r.event)) {
        throw new UnprocessableEntityException(
          r.event === "verified_purchase"
            ? "Purchases aren't recorded yet, so points for purchases can't be switched on."
            : "Checkpoint points are set on each checkpoint, not here.",
          { errorCode: "RULE_NOT_AVAILABLE" },
        );
      }
    }
    return this.tx(user, tenant, async (tx) => {
      const values = {
        name: body.name,
        qualifyBy: body.qualifyBy,
        expiryEnabled: body.expiry.enabled,
        expiryMonths: body.expiry.months,
        tiers: body.tiers,
        rules: body.rules,
        updatedBy: user.id,
      };
      const [before] = await tx
        .select({ id: loyaltyPrograms.organizationId })
        .from(loyaltyPrograms)
        .where(eq(loyaltyPrograms.organizationId, tenant.organizationId));
      await tx
        .insert(loyaltyPrograms)
        .values({ organizationId: tenant.organizationId, ...values })
        .onConflictDoUpdate({ target: loyaltyPrograms.organizationId, set: values });
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: before ? "loyalty.updated" : "loyalty.created",
        targetType: "organization",
        targetId: tenant.organizationId,
        eventMetadata: {
          name: body.name,
          qualifyBy: body.qualifyBy,
          thresholds: body.tiers.map((t) => t.threshold),
          expiry: body.expiry.enabled ? body.expiry.months : null,
        },
      });
      return (await this.view(tx, tenant))!;
    });
  }

  private async view(tx: Transaction, tenant: TenantAccess) {
    const org = tenant.organizationId;
    const [p] = await tx
      .select()
      .from(loyaltyPrograms)
      .where(eq(loyaltyPrograms.organizationId, org));
    if (!p) return null;

    const counts = await tx.execute<{ tier_id: string; members: number }>(
      sql`select tier_id, members from public.engage_loyalty_tier_counts(${org}::uuid)`,
    );
    const membersOf = new Map(counts.rows.map((r) => [r.tier_id, r.members]));
    const totals = await tx.execute<{
      members: number;
      outstanding: number;
      issued: number;
      spent: number;
    }>(sql`
      select
        (select count(*)::int from public.point_wallets w where w.organization_id = ${org}) as members,
        (select coalesce(sum(w.balance), 0)::int from public.point_wallets w
          where w.organization_id = ${org}) as outstanding,
        (select coalesce(sum(l.delta), 0)::int from public.point_ledger l
          where l.organization_id = ${org} and l.reason in ${EARNING}
            and l.created_at > now() - interval '30 days') as issued,
        (select coalesce(-sum(l.delta), 0)::int from public.point_ledger l
          where l.organization_id = ${org} and l.reason in ('reward_claim', 'claim_refund')
            and l.created_at > now() - interval '30 days') as spent`);
    const t = totals.rows[0]!;

    // Always list the same rules, in the same order, whatever was saved.
    const rules = LISTED_EVENTS.map(
      (event): LoyaltyRuleConfig =>
        p.rules.find((r) => r.event === event) ?? {
          event,
          enabled: false,
          points: event === "verified_purchase" ? 5 : 25,
          dailyCap: null,
        },
    ).map((r) => ({ ...r, enabled: r.enabled && LIVE_EVENTS.has(r.event) }));

    return {
      name: p.name,
      qualifyBy: p.qualifyBy,
      expiry: { enabled: p.expiryEnabled, months: p.expiryMonths },
      tiers: p.tiers.map((tier) => ({ ...tier, members: membersOf.get(tier.id) ?? 0 })),
      rules,
      /** Earning rules the server pays out today; the others are shown as unavailable. */
      availableEvents: [...LIVE_EVENTS],
      stats: {
        members: t.members,
        pointsIssued30d: t.issued,
        pointsSpent30d: t.spent,
        outstanding: t.outstanding,
      },
      updatedAt: p.updatedAt.toISOString(),
    };
  }

  private tx<T>(user: AuthUser, tenant: TenantAccess, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      fn,
    );
  }
}
