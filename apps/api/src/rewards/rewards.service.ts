import { randomUUID } from "node:crypto";
import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  type DatabaseHandle,
  type RewardEligibility,
  rewardLocations,
  rewards,
  supportedEligibilityConditions,
  type Transaction,
  withTenant,
} from "@engage/database";
import { and, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { recordChange } from "../common/changes.js";
import { DATABASE } from "../database/database.tokens.js";
import type {
  AdjustPointsBody,
  InventoryBody,
  ListClaimsQuery,
  ListLedgerQuery,
  ListRedemptionsQuery,
  ListRewardsQuery,
  RewardBody,
  RewardStatusBody,
} from "./rewards.schemas.js";

/** `Reward` in apps/web/lib/dashboard/contracts.ts. */
export interface RewardView {
  id: string;
  name: string;
  description: string;
  type: string;
  status: string;
  pointsCost: number;
  discount: { kind: "percent" | "amount"; value: number; minSpend: number | null } | null;
  pointsAmount: number | null;
  sponsor: string | null;
  fulfilment: string;
  redeemAt: { id: string; name: string }[];
  perCustomerLimit: number;
  claimValidDays: number;
  validFrom: string | null;
  validUntil: string | null;
  eligibility: {
    match: "all" | "any";
    rules: {
      type: string;
      min: number | null;
      days: number | null;
      refId: string | null;
      refName: string | null;
    }[];
  };
  inventory: {
    total: number | null;
    available: number | null;
    reserved: number;
    claimed: number;
    redeemed: number;
  };
  updatedAt: string;
}

/** `RewardClaim` in the dashboard contracts. */
export interface ClaimView {
  id: string;
  reward: { id: string; name: string; type: string };
  customer: { id: string; label: string };
  status: string;
  pointsSpent: number;
  claimedAt: string;
  expiresAt: string | null;
  redeemedAt: string | null;
  location: { id: string; name: string } | null;
  verifiedBy: string | null;
  method: "token_scan" | "staff_code" | "automatic" | null;
  cancelledReason: string | null;
}

const SUPPORTED = new Set<string>(supportedEligibilityConditions);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const iso = (v: string | Date | null) => (v === null ? null : new Date(v).toISOString());
/** `claimed` past its expiry reads as `expired`; the row keeps its stored status. */
const claimStatus = sql`case when rc.status = 'claimed' and rc.expires_at <= now() then 'expired' else rc.status end`;

type RewardRow = {
  id: string;
  name: string;
  description: string;
  type: string;
  status: string;
  points_cost: number;
  discount_kind: "percent" | "amount" | null;
  discount_value: string | null;
  min_spend: string | null;
  points_amount: number | null;
  sponsor_name: string | null;
  fulfilment: string;
  per_customer_limit: number;
  claim_valid_days: number;
  valid_from: string | null;
  valid_until: string | null;
  eligibility: RewardEligibility;
  inventory_total: number | null;
  inventory_used: number;
  updated_at: string;
  redeem_at: { id: string; name: string }[];
  claimed: number;
  redeemed: number;
};

type ClaimRow = {
  id: string;
  reward_id: string;
  reward_name: string;
  reward_type: string;
  customer_id: string;
  customer_label: string | null;
  status: string;
  points_spent: number;
  claimed_at: string;
  expires_at: string | null;
  redeemed_at: string | null;
  location_id: string | null;
  location_name: string | null;
  verified_by: string | null;
  method: ClaimView["method"];
  cancelled_reason: string | null;
  total: number;
};

/**
 * Dashboard side of rewards and points: the catalogue, stock, claims, redemptions and the
 * ledger. Claims, redemptions and point postings run in SECURITY DEFINER database functions,
 * which hold the locks that make them safe under concurrency.
 */
@Injectable()
export class RewardsService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  /* ---------- Catalogue ---------- */

  async list(user: AuthUser, tenant: TenantAccess, query: ListRewardsQuery) {
    return this.tx(user, tenant, async (tx) => {
      const filters: SQL[] = [];
      if (query.type) filters.push(sql`r.type = ${query.type}`);
      if (query.status) filters.push(sql`r.status = ${query.status}`);
      if (query.q) filters.push(sql`r.name ilike ${`%${escapeLike(query.q)}%`}`);
      return { items: await this.views(tx, tenant, filters) };
    });
  }

  async get(user: AuthUser, tenant: TenantAccess, id: string) {
    return this.tx(user, tenant, (tx) => this.view(tx, tenant, id));
  }

  async create(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, body: RewardBody) {
    return this.tx(user, tenant, async (tx) => {
      await this.assertEligibility(tx, tenant, body.eligibility);
      await this.assertLocations(tx, tenant, body.redeemAt);
      const [row] = await tx
        .insert(rewards)
        .values({
          organizationId: tenant.organizationId,
          ...columns(body),
          status: "draft",
          createdBy: user.id,
        })
        .returning({ id: rewards.id });
      await this.syncLocations(tx, tenant, row!.id, body.redeemAt);
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "reward.created",
        targetType: "reward",
        targetId: row!.id,
        eventMetadata: { type: body.type, pointsCost: body.pointsCost },
      });
      return this.view(tx, tenant, row!.id);
    });
  }

  async update(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: RewardBody,
  ) {
    return this.tx(user, tenant, async (tx) => {
      const current = await this.lock(tx, tenant, id);
      if (current.status === "archived") {
        throw new ConflictException("Archived rewards can't be edited.", {
          errorCode: "REWARD_ARCHIVED",
        });
      }
      if (current.type !== body.type && current.inventoryUsed > 0) {
        throw new ConflictException("The type can't change once the reward has been claimed.", {
          errorCode: "REWARD_TYPE_LOCKED",
        });
      }
      if (body.total !== null && body.total < current.inventoryUsed) {
        throw new UnprocessableEntityException(
          `Stock can't go below the ${current.inventoryUsed} already claimed or redeemed.`,
          { errorCode: "INVENTORY_BELOW_CLAIMED" },
        );
      }
      await this.assertEligibility(tx, tenant, body.eligibility);
      await this.assertLocations(tx, tenant, body.redeemAt);
      await tx.update(rewards).set(columns(body)).where(this.where(tenant, id));
      await this.syncLocations(tx, tenant, id, body.redeemAt);
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "reward.updated",
        targetType: "reward",
        targetId: id,
      });
      return this.view(tx, tenant, id);
    });
  }

  async setStatus(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: RewardStatusBody,
  ) {
    return this.tx(user, tenant, async (tx) => {
      const current = await this.lock(tx, tenant, id);
      if (current.status === body.status) return this.view(tx, tenant, id);
      if (body.status === "draft" && current.inventoryUsed > 0) {
        throw new ConflictException("A reward that has been claimed can't go back to draft.", {
          errorCode: "INVALID_STATUS_TRANSITION",
        });
      }
      if (current.status === "archived") {
        throw new ConflictException("Archived rewards can't be changed.", {
          errorCode: "INVALID_STATUS_TRANSITION",
        });
      }
      await tx.update(rewards).set({ status: body.status }).where(this.where(tenant, id));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: `reward.${body.status === "active" ? "activated" : body.status}`,
        targetType: "reward",
        targetId: id,
        eventMetadata: { from: current.status, to: body.status },
      });
      return this.view(tx, tenant, id);
    });
  }

  /** Adds or removes stock. Stock never drops below what's claimed or redeemed. */
  async adjustInventory(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: InventoryBody,
  ) {
    return this.tx(user, tenant, async (tx) => {
      const current = await this.lock(tx, tenant, id);
      if (current.inventoryTotal === null) {
        throw new ConflictException("This reward has unlimited stock.", {
          errorCode: "INVENTORY_UNLIMITED",
        });
      }
      const available = current.inventoryTotal - current.inventoryUsed;
      if (body.change < 0 && -body.change > available) {
        throw new ConflictException(
          `Only ${available} can be removed. The rest is claimed or redeemed.`,
          { errorCode: "INVENTORY_BELOW_CLAIMED" },
        );
      }
      await tx
        .update(rewards)
        .set({ inventoryTotal: current.inventoryTotal + body.change })
        .where(this.where(tenant, id));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "reward.inventory_adjusted",
        targetType: "reward",
        targetId: id,
        eventMetadata: { change: body.change, total: current.inventoryTotal + body.change },
        auditMetadata: { reason: body.reason },
      });
      return this.view(tx, tenant, id);
    });
  }

  /** Options for the eligibility rule builder. Hunts are campaigns of type treasure_hunt. */
  async eligibilityOptions(user: AuthUser, tenant: TenantAccess) {
    return this.tx(user, tenant, async (tx) => {
      const r = await tx.execute<{ id: string; name: string; type: string }>(sql`
        select c.id, c.name, c.type from public.campaigns c
        where c.organization_id = ${tenant.organizationId}::uuid and c.lifecycle <> 'archived'
        order by c.name
        limit 500`);
      return {
        campaigns: r.rows.map(({ id, name }) => ({ id, name })),
        hunts: r.rows
          .filter((c) => c.type === "treasure_hunt")
          .map(({ id, name }) => ({ id, name })),
      };
    });
  }

  /* ---------- Claims and redemptions ---------- */

  async claims(user: AuthUser, tenant: TenantAccess, query: ListClaimsQuery) {
    return this.tx(user, tenant, async (tx) => {
      const filters: SQL[] = [];
      if (query.status) filters.push(sql`${claimStatus} = ${query.status}`);
      if (query.rewardId) filters.push(sql`rc.reward_id = ${query.rewardId}::uuid`);
      if (query.q) {
        const pattern = `%${escapeLike(query.q)}%`;
        filters.push(sql`(r.name ilike ${pattern} or rc.id::text = ${query.q.toLowerCase()}
          or public.engage_customer_label(rc.organization_id, rc.customer_id) ilike ${pattern})`);
      }
      return this.claimPage(tx, tenant, filters, sql`rc.claimed_at desc`, query);
    });
  }

  async redemptions(user: AuthUser, tenant: TenantAccess, query: ListRedemptionsQuery) {
    return this.tx(user, tenant, async (tx) => {
      const filters: SQL[] = [sql`rc.status = 'redeemed'`];
      if (query.rewardId) filters.push(sql`rc.reward_id = ${query.rewardId}::uuid`);
      if (query.locationId === "online") filters.push(sql`rc.redeemed_location_id is null`);
      else if (query.locationId)
        filters.push(sql`rc.redeemed_location_id = ${query.locationId}::uuid`);
      return this.claimPage(tx, tenant, filters, sql`rc.redeemed_at desc`, query);
    });
  }

  async cancelClaim(user: AuthUser, tenant: TenantAccess, id: string, reason: string) {
    return this.tx(user, tenant, async (tx) => {
      await tx.execute(sql`select public.engage_cancel_reward_claim(${id}::uuid, ${reason})`);
      const page = await this.claimPage(tx, tenant, [sql`rc.id = ${id}::uuid`], sql`rc.id`, {
        page: 1,
        pageSize: 1,
      });
      return page.items[0]!;
    });
  }

  /* ---------- Points ---------- */

  async ledger(user: AuthUser, tenant: TenantAccess, query: ListLedgerQuery) {
    return this.tx(user, tenant, async (tx) => {
      const filters: SQL[] = [sql`l.organization_id = ${tenant.organizationId}::uuid`];
      if (query.reason) filters.push(sql`l.reason = ${query.reason}`);
      if (query.customerId) filters.push(sql`l.customer_id = ${query.customerId}::uuid`);
      if (query.q) {
        const pattern = `%${escapeLike(query.q)}%`;
        filters.push(sql`(l.source ilike ${pattern} or l.customer_id::text = ${query.q.toLowerCase()}
          or public.engage_customer_label(l.organization_id, l.customer_id) ilike ${pattern})`);
      }
      const r = await tx.execute<{
        id: string;
        customer_id: string;
        label: string | null;
        delta: number;
        balance_after: number;
        reason: string;
        source: string;
        created_at: string;
        total: number;
      }>(sql`
        select l.id::text, l.customer_id,
          public.engage_customer_label(l.organization_id, l.customer_id) as label,
          l.delta, l.balance_after, l.reason, l.source, l.created_at,
          count(*) over ()::int as total
        from public.point_ledger l
        where ${sql.join(filters, sql` and `)}
        order by l.id desc
        limit ${query.pageSize} offset ${(query.page - 1) * query.pageSize}`);
      return {
        items: r.rows.map((row) => ({
          id: row.id,
          customer: { id: row.customer_id, label: row.label ?? "Guest" },
          delta: row.delta,
          balanceAfter: row.balance_after,
          reason: row.reason,
          source: row.source,
          createdAt: new Date(row.created_at).toISOString(),
        })),
        total: r.rows[0]?.total ?? (await this.countLedger(tx, filters)),
      };
    });
  }

  async adjustPoints(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    body: AdjustPointsBody,
  ) {
    return this.tx(user, tenant, async (tx) => {
      const r = await tx.execute<{ balance: number }>(sql`
        select public.engage_adjust_points(
          ${body.customerId}::uuid, ${body.delta}, ${body.note}, ${meta.requestId ?? randomUUID()}
        ) as balance`);
      return { customerId: body.customerId, delta: body.delta, balance: r.rows[0]!.balance };
    });
  }

  /* ---------- Internals ---------- */

  private async countLedger(tx: Transaction, filters: SQL[]) {
    const r = await tx.execute<{ n: number }>(
      sql`select count(*)::int as n from public.point_ledger l where ${sql.join(filters, sql` and `)}`,
    );
    return r.rows[0]!.n;
  }

  private async claimPage(
    tx: Transaction,
    tenant: TenantAccess,
    filters: SQL[],
    order: SQL,
    paging: { page: number; pageSize: number },
  ) {
    const where = sql.join(
      [sql`rc.organization_id = ${tenant.organizationId}::uuid`, ...filters],
      sql` and `,
    );
    const r = await tx.execute<ClaimRow>(sql`
      select rc.id, r.id as reward_id, r.name as reward_name, r.type as reward_type,
        rc.customer_id, public.engage_customer_label(rc.organization_id, rc.customer_id) as customer_label,
        ${claimStatus} as status, rc.points_spent, rc.claimed_at, rc.expires_at, rc.redeemed_at,
        l.id as location_id, l.name as location_name,
        case when rc.redeemed_by is not null
          then public.engage_staff_label(rc.organization_id, rc.redeemed_by) end as verified_by,
        rc.method, rc.cancelled_reason,
        count(*) over ()::int as total
      from public.reward_claims rc
      join public.rewards r on r.organization_id = rc.organization_id and r.id = rc.reward_id
      left join public.locations l
        on l.organization_id = rc.organization_id and l.id = rc.redeemed_location_id
      where ${where}
      order by ${order}, rc.id
      limit ${paging.pageSize} offset ${(paging.page - 1) * paging.pageSize}`);
    let total = r.rows[0]?.total;
    if (total === undefined) {
      const c = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from public.reward_claims rc
        join public.rewards r on r.organization_id = rc.organization_id and r.id = rc.reward_id
        where ${where}`);
      total = c.rows[0]!.n;
    }
    return { items: r.rows.map(toClaimView), total };
  }

  private async views(
    tx: Transaction,
    tenant: TenantAccess,
    filters: SQL[],
  ): Promise<RewardView[]> {
    const where = sql.join(
      [sql`r.organization_id = ${tenant.organizationId}::uuid`, ...filters],
      sql` and `,
    );
    const r = await tx.execute<RewardRow>(sql`
      select r.*,
        coalesce((
          select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name) order by l.name)
          from public.reward_locations rl
          join public.locations l on l.organization_id = rl.organization_id and l.id = rl.location_id
          where rl.reward_id = r.id
        ), '[]'::jsonb) as redeem_at,
        (select count(*)::int from public.reward_claims rc
          where rc.reward_id = r.id and rc.status = 'claimed') as claimed,
        (select count(*)::int from public.reward_claims rc
          where rc.reward_id = r.id and rc.status = 'redeemed') as redeemed
      from public.rewards r
      where ${where}
      order by r.updated_at desc, r.id
      limit 500`);
    const refIds = [
      ...new Set(
        r.rows.flatMap((row) =>
          row.eligibility.rules
            .map((rule) => rule.refId)
            .filter((id): id is string => !!id && UUID.test(id)),
        ),
      ),
    ];
    const names = new Map<string, string>();
    if (refIds.length > 0) {
      const c = await tx.execute<{ id: string; name: string }>(sql`
        select c.id, c.name from public.campaigns c
        where c.organization_id = ${tenant.organizationId}::uuid
          and c.id = any (${`{${refIds.join(",")}}`}::uuid[])`);
      for (const row of c.rows) names.set(row.id, row.name);
    }
    return r.rows.map((row) => toRewardView(row, names));
  }

  private async view(tx: Transaction, tenant: TenantAccess, id: string) {
    const [row] = await this.views(tx, tenant, [sql`r.id = ${id}::uuid`]);
    if (!row) throw new NotFoundException("Reward not found.");
    return row;
  }

  private async lock(tx: Transaction, tenant: TenantAccess, id: string) {
    const [row] = await tx.select().from(rewards).where(this.where(tenant, id)).for("update");
    if (!row) throw new NotFoundException("Reward not found.");
    return row;
  }

  /** Only conditions the rule engine evaluates can be saved; campaign refs must be ours. */
  private async assertEligibility(
    tx: Transaction,
    tenant: TenantAccess,
    eligibility: RewardBody["eligibility"],
  ) {
    for (const rule of eligibility.rules) {
      if (!SUPPORTED.has(rule.type)) {
        throw new UnprocessableEntityException(
          "That condition isn't available yet. Use points, visits, businesses visited or campaign joined.",
          { errorCode: "CONDITION_NOT_AVAILABLE" },
        );
      }
    }
    const refs = eligibility.rules
      .filter((rule) => rule.type === "campaign_joined")
      .map((rule) => rule.refId!);
    if (refs.length === 0) return;
    const valid = refs.every((id) => UUID.test(id));
    const found = valid
      ? await tx.execute<{ n: number }>(sql`
          select count(*)::int as n from public.campaigns c
          where c.organization_id = ${tenant.organizationId}::uuid
            and c.id = any (${`{${refs.join(",")}}`}::uuid[])`)
      : null;
    if (!found || found.rows[0]!.n !== new Set(refs).size) {
      throw new UnprocessableEntityException("One of the campaigns doesn't exist.", {
        errorCode: "UNKNOWN_CAMPAIGN",
      });
    }
  }

  private async assertLocations(tx: Transaction, tenant: TenantAccess, ids: string[]) {
    if (ids.length === 0) return;
    const r = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from public.locations l
      where l.organization_id = ${tenant.organizationId}::uuid
        and l.id = any (${`{${ids.join(",")}}`}::uuid[])`);
    if (r.rows[0]!.n !== ids.length) {
      throw new UnprocessableEntityException("One of the locations doesn't exist.", {
        errorCode: "UNKNOWN_LOCATION",
      });
    }
  }

  private async syncLocations(tx: Transaction, tenant: TenantAccess, id: string, ids: string[]) {
    await tx
      .delete(rewardLocations)
      .where(
        and(
          eq(rewardLocations.organizationId, tenant.organizationId),
          eq(rewardLocations.rewardId, id),
          ...(ids.length > 0 ? [sql`not (${inArray(rewardLocations.locationId, ids)})`] : []),
        ),
      );
    if (ids.length > 0) {
      await tx
        .insert(rewardLocations)
        .values(
          ids.map((locationId) => ({
            organizationId: tenant.organizationId,
            rewardId: id,
            locationId,
          })),
        )
        .onConflictDoNothing();
    }
  }

  private where(tenant: TenantAccess, id: string) {
    return and(eq(rewards.organizationId, tenant.organizationId), eq(rewards.id, id));
  }

  private tx<T>(user: AuthUser, tenant: TenantAccess, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      fn,
    );
  }
}

function columns(body: RewardBody) {
  return {
    name: body.name,
    description: body.description,
    type: body.type,
    pointsCost: body.pointsCost,
    discountKind: body.discount?.kind ?? null,
    discountValue: body.discount ? String(body.discount.value) : null,
    minSpend: body.discount?.minSpend != null ? String(body.discount.minSpend) : null,
    pointsAmount: body.pointsAmount,
    sponsorName: body.sponsor,
    fulfilment: body.fulfilment,
    perCustomerLimit: body.perCustomerLimit,
    claimValidDays: body.claimValidDays,
    validFrom: body.validFrom,
    validUntil: body.validUntil,
    eligibility: {
      match: body.eligibility.match,
      rules: body.eligibility.rules.map(({ type, min, days, refId }) => ({
        type,
        min,
        days,
        refId,
      })),
    },
    inventoryTotal: body.total,
  };
}

function toRewardView(row: RewardRow, names: Map<string, string>): RewardView {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    type: row.type,
    status: row.status,
    pointsCost: row.points_cost,
    discount:
      row.discount_kind && row.discount_value !== null
        ? {
            kind: row.discount_kind,
            value: Number(row.discount_value),
            minSpend: row.min_spend === null ? null : Number(row.min_spend),
          }
        : null,
    pointsAmount: row.points_amount,
    sponsor: row.sponsor_name,
    fulfilment: row.fulfilment,
    redeemAt: row.redeem_at,
    perCustomerLimit: row.per_customer_limit,
    claimValidDays: row.claim_valid_days,
    validFrom: row.valid_from,
    validUntil: row.valid_until,
    eligibility: {
      match: row.eligibility.match,
      rules: row.eligibility.rules.map((rule) => ({
        type: rule.type,
        min: rule.min ?? null,
        days: rule.days ?? null,
        refId: rule.refId ?? null,
        refName: rule.refId ? (names.get(rule.refId) ?? null) : null,
      })),
    },
    inventory: {
      total: row.inventory_total,
      available: row.inventory_total === null ? null : row.inventory_total - row.inventory_used,
      // Claims are confirmed at once, so nothing is ever held in a reserved state.
      reserved: 0,
      claimed: row.claimed,
      redeemed: row.redeemed,
    },
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function toClaimView(row: ClaimRow): ClaimView {
  return {
    id: row.id,
    reward: { id: row.reward_id, name: row.reward_name, type: row.reward_type },
    customer: { id: row.customer_id, label: row.customer_label ?? "Guest" },
    status: row.status,
    pointsSpent: row.points_spent,
    claimedAt: new Date(row.claimed_at).toISOString(),
    expiresAt: iso(row.expires_at),
    redeemedAt: iso(row.redeemed_at),
    location: row.location_id ? { id: row.location_id, name: row.location_name! } : null,
    verifiedBy: row.verified_by,
    method: row.method,
    cancelledReason: row.cancelled_reason,
  };
}
