import { createHash, randomBytes } from "node:crypto";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { type DatabaseHandle, type Transaction, withTenant } from "@engage/database";
import { sql } from "drizzle-orm";
import type { AuthUser, TenantAccess } from "../auth/auth.types.js";
import { ENV, type Env } from "../config/env.js";
import { DATABASE } from "../database/database.tokens.js";
import type { LookupClaimQuery, RedeemBody } from "./rewards.schemas.js";

const iso = (v: string | null) => (v === null ? null : new Date(v).toISOString());

/** A fresh redemption token; only its SHA-256 is stored. */
function newToken() {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: createHash("sha256").update(token, "utf8").digest("hex") };
}

/**
 * Customer and staff side of rewards: wallets, claiming, the redemption token and the redeem
 * screen. All rules (eligibility, stock, balances, single use) live in the database functions.
 */
@Injectable()
export class WalletService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /* ---------- Customers (signed in, no organization header) ---------- */

  async wallets(user: AuthUser) {
    return this.asCustomer(user, async (tx) => {
      const r = await tx.execute<{
        organization_id: string;
        organization_name: string;
        balance: number;
        lifetime_earned: number;
      }>(sql`select * from public.engage_my_wallets()`);
      return {
        items: r.rows.map((row) => ({
          organizationId: row.organization_id,
          organizationName: row.organization_name,
          balance: row.balance,
          lifetimeEarned: row.lifetime_earned,
        })),
      };
    });
  }

  async ledger(user: AuthUser, organizationId: string, limit: number) {
    return this.asCustomer(user, async (tx) => {
      const r = await tx.execute<{
        id: string;
        delta: number;
        balance_after: number;
        reason: string;
        source: string;
        created_at: string;
      }>(sql`select id::text, delta, balance_after, reason, source, created_at
             from public.engage_my_ledger(${organizationId}::uuid, ${limit})`);
      return {
        items: r.rows.map((row) => ({
          id: row.id,
          delta: row.delta,
          balanceAfter: row.balance_after,
          reason: row.reason,
          source: row.source,
          createdAt: new Date(row.created_at).toISOString(),
        })),
      };
    });
  }

  /** Rewards a published campaign offers, with the caller's eligibility when signed in. */
  async campaignRewards(user: AuthUser | null, campaignId: string) {
    const run = async (tx: Pick<Transaction, "execute">) => {
      const r = await tx.execute<{ v: unknown[] }>(
        sql`select public.engage_campaign_rewards(${campaignId}::uuid) as v`,
      );
      return { items: r.rows[0]?.v ?? [] };
    };
    return user ? this.asCustomer(user, run) : run(this.database.db);
  }

  /**
   * Claims a reward. Returns the redemption token once; the customer shows it as a QR code
   * (`redeemUrl`) or reads out `staffCode`. Points rewards are fulfilled at once and have neither.
   */
  async claim(user: AuthUser, rewardId: string) {
    const { token, hash } = newToken();
    return this.asCustomer(user, async (tx) => {
      const r = await tx.execute<{
        claim_id: string;
        organization_id: string;
        status: string;
        staff_code: string | null;
        expires_at: string;
        points_spent: number;
        balance: number;
      }>(sql`select * from public.engage_claim_reward(${rewardId}::uuid, ${hash})`);
      const row = r.rows[0]!;
      const open = row.status === "claimed";
      return {
        claim: {
          id: row.claim_id,
          organizationId: row.organization_id,
          rewardId,
          status: row.status,
          pointsSpent: row.points_spent,
          expiresAt: new Date(row.expires_at).toISOString(),
        },
        balance: row.balance,
        redemptionToken: open ? token : null,
        redeemUrl: open ? this.redeemUrl(token) : null,
        staffCode: row.staff_code,
      };
    });
  }

  async myClaims(user: AuthUser) {
    return this.asCustomer(user, async (tx) => {
      const r = await tx.execute<{
        claim_id: string;
        organization_id: string;
        reward_id: string;
        reward_name: string;
        reward_type: string;
        fulfilment: string;
        status: string;
        staff_code: string | null;
        points_spent: number;
        claimed_at: string;
        expires_at: string;
        redeemed_at: string | null;
      }>(sql`select * from public.engage_my_reward_claims()`);
      return {
        items: r.rows.map((row) => ({
          id: row.claim_id,
          organizationId: row.organization_id,
          reward: { id: row.reward_id, name: row.reward_name, type: row.reward_type },
          fulfilment: row.fulfilment,
          status: row.status,
          staffCode: row.staff_code,
          pointsSpent: row.points_spent,
          claimedAt: new Date(row.claimed_at).toISOString(),
          expiresAt: new Date(row.expires_at).toISOString(),
          redeemedAt: iso(row.redeemed_at),
        })),
      };
    });
  }

  /** A new redemption token for an open claim; the previous one stops working. */
  async rotateToken(user: AuthUser, claimId: string) {
    const { token, hash } = newToken();
    return this.asCustomer(user, async (tx) => {
      await tx.execute(sql`select public.engage_rotate_claim_token(${claimId}::uuid, ${hash})`);
      return { redemptionToken: token, redeemUrl: this.redeemUrl(token) };
    });
  }

  /* ---------- Staff (organization header) ---------- */

  async lookup(user: AuthUser, tenant: TenantAccess, query: LookupClaimQuery) {
    return this.asStaff(user, tenant, async (tx) => {
      const r = await tx.execute<{
        claim_id: string;
        reward_id: string;
        reward_name: string;
        reward_type: string;
        fulfilment: string;
        customer_label: string;
        status: string;
        expires_at: string;
        points_spent: number;
        redeem_at: string[];
      }>(
        sql`select * from public.engage_lookup_reward_claim(${query.token ?? null}, ${query.code ?? null})`,
      );
      // A typed staff code is looked up in any state, so staff can be told why it can't be used.
      const row = r.rows[0];
      const claimId = row?.claim_id ?? null;
      if (!row && !query.code) throw new NotFoundException("No reward matches that code.");
      const d = await tx.execute<PickupRow>(
        sql`select * from public.engage_counter_pickup(${claimId}::uuid, ${claimId ? null : query.code})`,
      );
      const p = d.rows[0];
      if (!p) throw new NotFoundException("No reward matches that code.");
      const redeemAt = p.redeem_at;
      return {
        // The counter screen's PickupLookup.
        code: query.code ?? null,
        claim: {
          id: p.claim_id,
          reward: { id: p.reward_id, name: p.reward_name, type: p.reward_type },
          customer: { id: p.customer_id, label: p.customer_label },
          status: p.status,
          pointsSpent: p.points_spent,
          claimedAt: iso(p.claimed_at),
          expiresAt: iso(p.expires_at),
          redeemedAt: p.redeemed_at ? iso(p.redeemed_at) : null,
          location: p.location_id ? { id: p.location_id, name: p.location_name! } : null,
          verifiedBy: p.verified_by,
          method: p.method,
          cancelledReason: p.cancelled_reason,
        },
        redeemAt,
        problem: pickupProblem(p, query.locationId ?? null),
        // Earlier fields, kept for existing clients.
        id: p.claim_id,
        reward: { id: p.reward_id, name: p.reward_name, type: p.reward_type },
        fulfilment: row?.fulfilment ?? null,
        customerLabel: p.customer_label,
        status: p.status,
        expiresAt: iso(p.expires_at),
        pointsSpent: p.points_spent,
        redeemAtLocationIds: redeemAt.map((l) => l.id),
      };
    });
  }

  async redeem(user: AuthUser, tenant: TenantAccess, body: RedeemBody) {
    return this.asStaff(user, tenant, async (tx) => {
      const r = await tx.execute<{
        claim_id: string;
        reward_id: string;
        customer_id: string;
        redeemed_at: string;
        method: string;
      }>(sql`select * from public.engage_redeem_reward(
        ${body.token ?? null}, ${body.staffCode ?? null}, ${body.locationId ?? null}::uuid)`);
      const row = r.rows[0]!;
      return {
        claimId: row.claim_id,
        rewardId: row.reward_id,
        status: "redeemed" as const,
        redeemedAt: new Date(row.redeemed_at).toISOString(),
        method: row.method,
        locationId: body.locationId ?? null,
      };
    });
  }

  private redeemUrl(token: string) {
    return `${this.env.WEB_APP_URL}/r/${token}`;
  }

  private asCustomer<T>(user: AuthUser, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, { userId: user.id }, fn);
  }

  private asStaff<T>(user: AuthUser, tenant: TenantAccess, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      fn,
    );
  }
}

type PickupRow = {
  claim_id: string;
  reward_id: string;
  reward_name: string;
  reward_type: string;
  customer_id: string;
  customer_label: string;
  status: string;
  points_spent: number;
  claimed_at: string;
  expires_at: string;
  redeemed_at: string | null;
  location_id: string | null;
  location_name: string | null;
  verified_by: string | null;
  method: string | null;
  cancelled_reason: string | null;
  redeem_at: { id: string; name: string }[];
};

const day = (d: string) =>
  new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** Why a claim can't be handed over here, in words for the counter screen; null when it can. */
export function pickupProblem(p: PickupRow, locationId: string | null): string | null {
  switch (p.status) {
    case "redeemed":
      return `Already handed over${p.location_name ? ` at ${p.location_name}` : ""}${
        p.redeemed_at ? ` on ${day(p.redeemed_at)}` : ""
      }.`;
    case "cancelled":
      return `This claim was cancelled${p.cancelled_reason ? `: ${p.cancelled_reason}` : "."}`;
    case "expired":
      return `This code expired on ${day(p.expires_at)}.`;
    case "reserved":
      return "This reward isn't ready to collect yet.";
  }
  if (locationId && p.redeem_at.length > 0 && !p.redeem_at.some((l) => l.id === locationId)) {
    return `Collect this at ${p.redeem_at.map((l) => l.name).join(" or ")}.`;
  }
  return null;
}
