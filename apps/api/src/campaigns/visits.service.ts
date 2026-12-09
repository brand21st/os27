import { randomBytes } from "node:crypto";
import { createHash } from "node:crypto";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { type DatabaseHandle, type Transaction, withTenant } from "@engage/database";
import { sql } from "drizzle-orm";
import type { AuthUser, TenantAccess } from "../auth/auth.types.js";
import { ENV, type Env } from "../config/env.js";
import { DATABASE } from "../database/database.tokens.js";
import type { JoinCampaignBody } from "./campaigns.schemas.js";

/** What a customer sees of a published campaign (`engage_public_campaign`). */
export interface PublicCampaignView {
  id: string;
  name: string;
  type: string;
  status: "scheduled" | "active" | "paused" | "completed";
  startsAt: string;
  endsAt: string;
  headline: string | null;
  accentColor: string | null;
  verification: "rotating_qr" | "merchant_confirm";
  requireMarketingConsent: boolean;
  maxVisitsPerCheckpoint: number;
  checkpoints: {
    id: string;
    name: string;
    points: number;
    location: { id: string; name: string; address: string | null };
    business: { id: string; name: string };
  }[];
  /** Signed-in callers only. */
  me: {
    joined: boolean;
    visits: { checkpointId: string; verifiedAt: string; points: number }[];
  } | null;
}

/**
 * Visit verification. The rules live in SECURITY DEFINER database functions (single-use tokens,
 * one visit per day, visit limits, row locks against races); this service only calls them.
 */
@Injectable()
export class VisitsService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /* ---------- Customers (signed in, no organization header) ---------- */

  async publicCampaign(user: AuthUser | null, id: string): Promise<PublicCampaignView> {
    const run = async (tx: Pick<Transaction, "execute">) => {
      const r = await tx.execute<{ c: PublicCampaignView | null }>(
        sql`select public.engage_public_campaign(${id}::uuid) as c`,
      );
      return r.rows[0]?.c ?? null;
    };
    const view = user
      ? await withTenant(this.database.db, { userId: user.id }, run)
      : await run(this.database.db);
    if (!view) throw new NotFoundException("Campaign not found.");
    return view;
  }

  async join(user: AuthUser, campaignId: string, body: JoinCampaignBody) {
    return this.asCustomer(user, async (tx) => {
      const r = await tx.execute<{ participation_id: string; joined: boolean }>(
        sql`select * from public.engage_join_campaign(
          ${campaignId}::uuid, ${`{${body.consents.join(",")}}`}::text[])`,
      );
      const row = r.rows[0]!;
      // A friend's invite link: credited once, and only for a first join (phase 13 flows).
      if (row.joined && body.ref) {
        await tx.execute(
          sql`select public.engage_flow_referral_credit(${campaignId}::uuid, ${body.ref})`,
        );
      }
      return { participationId: row.participation_id, campaignId, joined: row.joined };
    });
  }

  async verifyWithToken(user: AuthUser, token: string) {
    return this.asCustomer(user, async (tx) => {
      const r = await tx.execute<{
        visit_id: string;
        campaign_id: string;
        checkpoint_id: string;
        points: number;
      }>(sql`select * from public.engage_verify_visit_with_token(${token})`);
      const row = r.rows[0]!;
      return {
        visitId: row.visit_id,
        campaignId: row.campaign_id,
        checkpointId: row.checkpoint_id,
        points: row.points,
      };
    });
  }

  async createClaim(user: AuthUser, qrCode: string) {
    return this.asCustomer(user, async (tx) => {
      const r = await tx.execute<{
        claim_id: string;
        campaign_id: string;
        checkpoint_id: string;
        short_code: string;
        expires_at: string;
        created: boolean;
      }>(sql`select * from public.engage_create_visit_claim(${qrCode})`);
      const row = r.rows[0]!;
      return {
        id: row.claim_id,
        campaignId: row.campaign_id,
        checkpointId: row.checkpoint_id,
        status: "pending" as const,
        shortCode: row.short_code,
        expiresAt: new Date(row.expires_at).toISOString(),
        created: row.created,
      };
    });
  }

  async getClaim(user: AuthUser, id: string) {
    return this.asCustomer(user, async (tx) => {
      const r = await tx.execute<{
        claim_id: string;
        status: string;
        short_code: string;
        expires_at: string;
        visit_id: string | null;
      }>(sql`select * from public.engage_get_visit_claim(${id}::uuid)`);
      const row = r.rows[0];
      if (!row) throw new NotFoundException("Visit request not found.");
      return {
        id: row.claim_id,
        status: row.status,
        shortCode: row.short_code,
        expiresAt: new Date(row.expires_at).toISOString(),
        visitId: row.visit_id,
      };
    });
  }

  /* ---------- Staff at a location (organization header) ---------- */

  /**
   * A single-use token for the rotating code on the staff screen. Only its hash is stored; the
   * screen shows `verifyUrl` as a QR code and asks for a new token before `expiresAt`.
   */
  async issueToken(user: AuthUser, tenant: TenantAccess, checkpointId: string, ttlSeconds: number) {
    const token = randomBytes(32).toString("base64url");
    const hash = createHash("sha256").update(token, "utf8").digest("hex");
    return this.asStaff(user, tenant, async (tx) => {
      const r = await tx.execute<{ expires_at: string }>(
        sql`select public.engage_issue_visit_token(${checkpointId}::uuid, ${hash}, ${ttlSeconds}) as expires_at`,
      );
      return {
        token,
        expiresAt: new Date(r.rows[0]!.expires_at).toISOString(),
        verifyUrl: `${this.env.WEB_APP_URL}/v/${token}`,
      };
    });
  }

  async pendingClaims(user: AuthUser, tenant: TenantAccess, checkpointId: string) {
    return this.asStaff(user, tenant, async (tx) => {
      const r = await tx.execute<{
        claim_id: string;
        short_code: string;
        customer_label: string;
        created_at: string;
        expires_at: string;
      }>(sql`select * from public.engage_pending_visit_claims(${checkpointId}::uuid)`);
      return {
        items: r.rows.map((row) => ({
          id: row.claim_id,
          shortCode: row.short_code,
          customerLabel: row.customer_label,
          createdAt: new Date(row.created_at).toISOString(),
          expiresAt: new Date(row.expires_at).toISOString(),
        })),
      };
    });
  }

  async decideClaim(
    user: AuthUser,
    tenant: TenantAccess,
    claimId: string,
    confirm: boolean,
    reason: string | null = null,
  ) {
    return this.asStaff(user, tenant, async (tx) => {
      const r = await tx.execute<{
        claim_id: string;
        status: string;
        visit_id: string | null;
        campaign_id: string;
        checkpoint_id: string;
        points: number;
      }>(sql`select * from public.engage_decide_visit_claim(${claimId}::uuid, ${confirm})`);
      const row = r.rows[0]!;
      if (!confirm && reason) {
        await tx.execute(
          sql`select public.engage_set_visit_claim_reason(${claimId}::uuid, ${reason})`,
        );
      }
      return {
        id: row.claim_id,
        status: row.status,
        reason: confirm ? null : reason,
        visitId: row.visit_id,
        campaignId: row.campaign_id,
        checkpointId: row.checkpoint_id,
        points: row.visit_id ? row.points : 0,
      };
    });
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
