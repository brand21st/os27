import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { type DatabaseHandle, type Transaction, withTenant } from "@engage/database";
import { sql } from "drizzle-orm";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { recordChange } from "../common/changes.js";
import { DATABASE } from "../database/database.tokens.js";
import { INSTANT_WIN_TYPES, type SetPrizesBody } from "./campaigns.schemas.js";

export interface PrizeView {
  id: string;
  label: string;
  reward: { id: string; name: string; status: string };
  chancePercent: number;
  /** null = only the reward's own stock limits it. */
  quantity: number | null;
  awarded: number;
  /** null = unlimited. */
  remaining: number | null;
}

interface PrizeRow {
  id: string;
  label: string;
  reward_id: string;
  reward_name: string;
  reward_status: string;
  odds_bp: number;
  quantity: number | null;
  awarded: number;
  [key: string]: unknown;
}

const pgUuids = (ids: string[]) => `{${ids.join(",")}}`;

/**
 * Engines behind campaign types other than the checkpoint games: instant-win prizes and plays
 * (scan & win, spin & win) and coupon hand-outs (coupon campaigns). The draw and the hand-out
 * happen inside database functions so stock and single-use codes hold under concurrency.
 */
@Injectable()
export class EnginesService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  /* ---------- Dashboard: prizes ---------- */

  async prizes(user: AuthUser, tenant: TenantAccess, campaignId: string) {
    return this.asStaff(user, tenant, async (tx) => {
      await this.campaign(tx, tenant, campaignId, false);
      return { items: await this.prizeRows(tx, campaignId) };
    });
  }

  /**
   * Replaces the prize table. Prizes kept by `id` keep their awarded count; prizes left out are
   * taken off (kept for the history of past wins). Changes apply to the next play, also on live
   * campaigns.
   */
  async setPrizes(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    campaignId: string,
    body: SetPrizesBody,
  ) {
    return this.asStaff(user, tenant, async (tx) => {
      const campaign = await this.campaign(tx, tenant, campaignId, true);
      if (!INSTANT_WIN_TYPES.has(campaign.type)) {
        throw new UnprocessableEntityException(
          "Only scan & win and spin & win campaigns have prizes.",
          { errorCode: "WRONG_CAMPAIGN_TYPE" },
        );
      }
      if (campaign.lifecycle === "archived") {
        throw new ConflictException("Archived campaigns can't be edited.", {
          errorCode: "INVALID_STATUS_TRANSITION",
        });
      }

      const rewardIds = [...new Set(body.prizes.map((p) => p.rewardId))];
      if (rewardIds.length > 0) {
        const found = await tx.execute<{ n: number }>(sql`
          select count(*)::int as n from public.rewards r
          where r.organization_id = ${tenant.organizationId}::uuid and r.status <> 'archived'
            and r.id = any (${pgUuids(rewardIds)}::uuid[])`);
        if (found.rows[0]!.n !== rewardIds.length) {
          throw new UnprocessableEntityException(
            "One of the rewards doesn't exist or is archived.",
            { errorCode: "UNKNOWN_REWARD" },
          );
        }
      }

      const existing = await tx.execute<{ id: string; awarded: number; status: string }>(sql`
        select id, awarded, status from public.campaign_prizes
        where organization_id = ${tenant.organizationId}::uuid
          and campaign_id = ${campaignId}::uuid
        for update`);
      const byId = new Map(existing.rows.map((r) => [r.id, r]));
      const kept: string[] = [];

      for (const [position, prize] of body.prizes.entries()) {
        const odds = Math.round(prize.chancePercent * 100);
        const quantity = prize.quantity ?? null;
        if (prize.id) {
          const current = byId.get(prize.id);
          if (!current) {
            throw new UnprocessableEntityException("One of the prizes isn't on this campaign.", {
              errorCode: "UNKNOWN_PRIZE",
            });
          }
          if (quantity !== null && quantity < current.awarded) {
            throw new UnprocessableEntityException(
              `"${prize.label}" has already been won ${current.awarded} times. Set at least that many.`,
              { errorCode: "PRIZE_QUANTITY_TOO_LOW" },
            );
          }
          await tx.execute(sql`
            update public.campaign_prizes
            set reward_id = ${prize.rewardId}::uuid, label = ${prize.label}, odds_bp = ${odds},
                quantity = ${quantity}, position = ${position}, status = 'active'
            where id = ${prize.id}::uuid`);
          kept.push(prize.id);
        } else {
          const inserted = await tx.execute<{ id: string }>(sql`
            insert into public.campaign_prizes (
              organization_id, campaign_id, reward_id, label, odds_bp, quantity, position
            ) values (
              ${tenant.organizationId}::uuid, ${campaignId}::uuid, ${prize.rewardId}::uuid,
              ${prize.label}, ${odds}, ${quantity}, ${position}
            ) returning id`);
          kept.push(inserted.rows[0]!.id);
        }
      }
      await tx.execute(sql`
        update public.campaign_prizes set status = 'removed'
        where organization_id = ${tenant.organizationId}::uuid
          and campaign_id = ${campaignId}::uuid and status = 'active'
          and not (id = any (${pgUuids(kept)}::uuid[]))`);

      const items = await this.prizeRows(tx, campaignId);
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "campaign.prizes_updated",
        targetType: "campaign",
        targetId: campaignId,
        eventMetadata: {
          prizes: items.length,
          totalChancePercent: items.reduce((s, p) => s + p.chancePercent * 100, 0) / 100,
        },
      });
      return { items };
    });
  }

  /** Copies the active prizes to a duplicated campaign (nothing awarded yet). */
  async copyPrizes(tx: Transaction, organizationId: string, from: string, to: string) {
    await tx.execute(sql`
      insert into public.campaign_prizes (
        organization_id, campaign_id, reward_id, label, odds_bp, quantity, position
      )
      select organization_id, ${to}::uuid, reward_id, label, odds_bp, quantity, position
      from public.campaign_prizes
      where organization_id = ${organizationId}::uuid and campaign_id = ${from}::uuid
        and status = 'active'`);
  }

  /**
   * What a campaign of this type needs before it can go live. Called by the publish step.
   */
  async assertReady(tx: Transaction, tenant: TenantAccess, campaignId: string, type: string) {
    if (INSTANT_WIN_TYPES.has(type)) {
      const r = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from public.campaign_prizes p
        join public.rewards r on r.organization_id = p.organization_id and r.id = p.reward_id
        where p.organization_id = ${tenant.organizationId}::uuid
          and p.campaign_id = ${campaignId}::uuid and p.status = 'active'
          and r.status = 'active'`);
      if (r.rows[0]!.n === 0) {
        throw new UnprocessableEntityException(
          "Add at least one prize with an active reward before going live.",
          { errorCode: "PRIZES_REQUIRED" },
        );
      }
    }
    if (type === "coupon") {
      const r = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from public.coupons c
        where c.organization_id = ${tenant.organizationId}::uuid
          and c.campaign_id = ${campaignId}::uuid and c.status = 'active'
          and (c.kind = 'shared' or exists (
            select 1 from public.coupon_codes cc
            where cc.coupon_id = c.id and cc.status = 'issued'))`);
      if (r.rows[0]!.n === 0) {
        throw new UnprocessableEntityException(
          "Link an active coupon with codes left to this campaign before going live.",
          { errorCode: "COUPON_REQUIRED" },
        );
      }
    }
  }

  /* ---------- Customer ---------- */

  /** The caller's codes for the campaign's coupons, handed out on the first call. */
  async myCoupons(user: AuthUser, campaignId: string) {
    return this.asCustomer(user, async (tx) => {
      const r = await tx.execute<{
        coupon_id: string;
        name: string;
        kind: string;
        code: string | null;
        discount_kind: string;
        discount_value: string;
        min_spend: string | null;
        valid_until: string | null;
        redeemed: boolean;
        sold_out: boolean;
      }>(sql`select * from public.engage_campaign_coupons(${campaignId}::uuid)`);
      return {
        items: r.rows.map((row) => ({
          couponId: row.coupon_id,
          name: row.name,
          kind: row.kind,
          code: row.code,
          discount: {
            kind: row.discount_kind,
            value: Number(row.discount_value),
            minSpend: row.min_spend === null ? null : Number(row.min_spend),
          },
          validUntil: row.valid_until ? String(row.valid_until).slice(0, 10) : null,
          redeemed: row.redeemed,
          soldOut: row.sold_out,
        })),
      };
    });
  }

  async myInstantWin(user: AuthUser, campaignId: string) {
    return this.asCustomer(user, async (tx) => {
      const r = await tx.execute<{ state: unknown }>(
        sql`select public.engage_my_instant_win(${campaignId}::uuid) as state`,
      );
      return r.rows[0]!.state as {
        playsLeft: number;
        prizes: { id: string; label: string }[];
        plays: unknown[];
      };
    });
  }

  /** Spends one play (earned by a verified visit) and draws on the server. */
  async play(user: AuthUser, campaignId: string) {
    return this.asCustomer(user, async (tx) => {
      const r = await tx.execute<{
        play_id: string;
        won: boolean;
        prize_id: string | null;
        prize_label: string | null;
        reward_id: string | null;
        reward_name: string | null;
        claim_id: string | null;
        claim_status: string | null;
        staff_code: string | null;
        expires_at: string | null;
        plays_left: number;
      }>(sql`select * from public.engage_play_instant_win(${campaignId}::uuid)`);
      const row = r.rows[0]!;
      return {
        playId: row.play_id,
        won: row.won,
        prize: row.won ? { id: row.prize_id!, label: row.prize_label! } : null,
        claim: row.claim_id
          ? {
              id: row.claim_id,
              status: row.claim_status!,
              reward: { id: row.reward_id!, name: row.reward_name! },
              staffCode: row.staff_code,
              expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
            }
          : null,
        playsLeft: row.plays_left,
      };
    });
  }

  /* ---------- Internals ---------- */

  private async campaign(tx: Transaction, tenant: TenantAccess, id: string, lock: boolean) {
    const r = await tx.execute<{ id: string; type: string; lifecycle: string }>(sql`
      select id, type, lifecycle from public.campaigns
      where organization_id = ${tenant.organizationId}::uuid and id = ${id}::uuid
      ${lock ? sql`for update` : sql``}`);
    const row = r.rows[0];
    if (!row) throw new NotFoundException("Campaign not found.");
    return row;
  }

  private async prizeRows(tx: Transaction, campaignId: string): Promise<PrizeView[]> {
    const r = await tx.execute<PrizeRow>(sql`
      select p.id, p.label, p.reward_id, r.name as reward_name, r.status as reward_status,
             p.odds_bp, p.quantity, p.awarded
      from public.campaign_prizes p
      join public.rewards r on r.organization_id = p.organization_id and r.id = p.reward_id
      where p.campaign_id = ${campaignId}::uuid and p.status = 'active'
      order by p.position, p.id`);
    return r.rows.map((row) => ({
      id: row.id,
      label: row.label,
      reward: { id: row.reward_id, name: row.reward_name, status: row.reward_status },
      chancePercent: row.odds_bp / 100,
      quantity: row.quantity,
      awarded: row.awarded,
      remaining: row.quantity === null ? null : row.quantity - row.awarded,
    }));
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
