import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  couponBusinesses,
  couponCodes,
  coupons,
  type DatabaseHandle,
  type Transaction,
  withTenant,
} from "@engage/database";
import { and, eq, type SQL, sql } from "drizzle-orm";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { recordChange } from "../common/changes.js";
import { asPgError, PgCode } from "../common/db-errors.js";
import { DATABASE } from "../database/database.tokens.js";
import type {
  AnalyticsQuery,
  CouponBody,
  CouponStatusBody,
  IssueCodesBody,
  ListCodesQuery,
  ListCouponsQuery,
  RedeemCouponBody,
} from "./coupons.schemas.js";

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const iso = (v: string | Date) => new Date(v).toISOString();

/** `CouponSummary` in apps/web/lib/dashboard/contracts.ts. */
export interface CouponView {
  id: string;
  name: string;
  kind: "single_use" | "shared";
  code: string;
  source: { kind: "manual" };
  discount: { kind: "percent" | "amount"; value: number; minSpend: number | null };
  businesses: { id: string; name: string }[] | "all";
  campaign: { id: string; name: string } | null;
  status: "active" | "paused" | "ended";
  validFrom: string | null;
  validUntil: string | null;
  usageLimit: number | null;
  perCustomer: number;
  stats: { issued: number; redeemed: number; expired: number };
  createdAt: string;
}

type CouponRow = {
  id: string;
  name: string;
  kind: "single_use" | "shared";
  code: string;
  discount_kind: "percent" | "amount";
  discount_value: string;
  min_spend: string | null;
  all_businesses: boolean;
  businesses: { id: string; name: string }[];
  campaign_id: string | null;
  campaign_name: string | null;
  status: "active" | "paused" | "ended";
  valid_from: string | null;
  valid_until: string | null;
  usage_limit: number | null;
  per_customer: number;
  created_at: string;
  codes: number;
  open_codes: number;
  void_codes: number;
  uses: number;
  lapsed: boolean;
};

/** A single-use code that was never used and whose coupon has passed its end date. */
const codeStatus = sql`case when cc.status = 'issued' and c.valid_until is not null
  and c.valid_until < (now() at time zone o.timezone)::date then 'expired' else cc.status end`;

@Injectable()
export class CouponsService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  async list(user: AuthUser, tenant: TenantAccess, query: ListCouponsQuery) {
    // Coupons issued by discount rewards are handled in Rewards (claims and pickup codes).
    if (query.kind === "reward") return { items: [] as CouponView[] };
    return this.tx(user, tenant, async (tx) => {
      const filters: SQL[] = [];
      if (query.kind) filters.push(sql`c.kind = ${query.kind}`);
      if (query.status) filters.push(sql`c.status = ${query.status}`);
      if (query.q) {
        const pattern = `%${escapeLike(query.q)}%`;
        filters.push(sql`(c.name ilike ${pattern} or c.code ilike ${pattern})`);
      }
      return { items: await this.views(tx, tenant, filters) };
    });
  }

  async get(user: AuthUser, tenant: TenantAccess, id: string) {
    return this.tx(user, tenant, (tx) => this.view(tx, tenant, id));
  }

  async create(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, body: CouponBody) {
    try {
      return await this.tx(user, tenant, async (tx) => {
        const org = tenant.organizationId;
        const taken = await tx.execute(sql`
          select 1 from public.coupons c
          where c.organization_id = ${org}::uuid and c.code = ${body.code} and c.status <> 'ended'`);
        if (taken.rows.length > 0) throw codeTaken(body.code);
        if (body.businessIds) await this.assertBusinesses(tx, tenant, body.businessIds);
        if (body.campaignId) {
          const c = await tx.execute(sql`
            select 1 from public.campaigns c
            where c.organization_id = ${org}::uuid and c.id = ${body.campaignId}::uuid`);
          if (c.rows.length === 0) {
            throw new UnprocessableEntityException("That campaign doesn't exist.", {
              errorCode: "UNKNOWN_CAMPAIGN",
            });
          }
        }
        const shared = body.kind === "shared";
        const [row] = await tx
          .insert(coupons)
          .values({
            organizationId: org,
            name: body.name,
            kind: body.kind,
            code: body.code,
            discountKind: body.discount.kind,
            discountValue: String(body.discount.value),
            minSpend: body.discount.minSpend ? String(body.discount.minSpend) : null,
            allBusinesses: !body.businessIds,
            campaignId: body.campaignId ?? null,
            validFrom: body.validFrom ?? null,
            validUntil: body.validUntil ?? null,
            usageLimit: shared ? (body.usageLimit ?? null) : null,
            perCustomer: shared ? body.perCustomer : 1,
            createdBy: user.id,
          })
          .returning({ id: coupons.id });
        const id = row!.id;
        if (body.businessIds) {
          await tx
            .insert(couponBusinesses)
            .values(
              body.businessIds.map((businessId) => ({
                organizationId: org,
                couponId: id,
                businessId,
              })),
            );
        }
        if (!shared) {
          await tx.execute(
            sql`select public.engage_issue_coupon_codes(${id}::uuid, ${body.quantity!}::int)`,
          );
        }
        await recordChange(tx, user, meta, {
          organizationId: org,
          type: "coupon.created",
          targetType: "coupon",
          targetId: id,
          eventMetadata: {
            name: body.name,
            kind: body.kind,
            codes: shared ? null : body.quantity,
            discount: body.discount,
          },
        });
        return this.view(tx, tenant, id);
      });
    } catch (error) {
      // Two people creating the same code at once: the unique index decides.
      if (asPgError(error)?.code === PgCode.UNIQUE_VIOLATION) throw codeTaken(body.code);
      throw error;
    }
  }

  async setStatus(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: CouponStatusBody,
  ) {
    return this.tx(user, tenant, async (tx) => {
      const [current] = await tx
        .select({ status: coupons.status, name: coupons.name })
        .from(coupons)
        .where(this.where(tenant, id))
        .for("update");
      if (!current) throw new NotFoundException("Coupon not found.");
      if (current.status === body.status) return this.view(tx, tenant, id);
      if (current.status === "ended") {
        throw new ConflictException("This coupon has ended and can't be restarted.", {
          errorCode: "COUPON_ENDED",
        });
      }
      await tx
        .update(coupons)
        .set({ status: body.status, ...(body.status === "ended" && { endedAt: new Date() }) })
        .where(this.where(tenant, id));
      if (body.status === "ended") {
        // Unused single-use codes can never be used now.
        await tx
          .update(couponCodes)
          .set({ status: "void" })
          .where(
            and(
              eq(couponCodes.organizationId, tenant.organizationId),
              eq(couponCodes.couponId, id),
              eq(couponCodes.status, "issued"),
            ),
          );
      }
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type:
          body.status === "ended"
            ? "coupon.ended"
            : body.status === "paused"
              ? "coupon.paused"
              : "coupon.resumed",
        targetType: "coupon",
        targetId: id,
        eventMetadata: { name: current.name },
      });
      return this.view(tx, tenant, id);
    });
  }

  async issueCodes(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: IssueCodesBody,
  ) {
    return this.tx(user, tenant, async (tx) => {
      const coupon = await this.view(tx, tenant, id);
      await tx.execute(
        sql`select public.engage_issue_coupon_codes(${id}::uuid, ${body.quantity}::int)`,
      );
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "coupon.codes_issued",
        targetType: "coupon",
        targetId: id,
        eventMetadata: { name: coupon.name, quantity: body.quantity },
      });
      return this.view(tx, tenant, id);
    });
  }

  async codes(user: AuthUser, tenant: TenantAccess, id: string, query: ListCodesQuery) {
    return this.tx(user, tenant, async (tx) => {
      const coupon = await this.view(tx, tenant, id);
      const rows = await this.codeRows(tx, tenant, coupon, query, {
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      });
      return { items: rows.items, total: rows.total };
    });
  }

  async exportCodes(user: AuthUser, tenant: TenantAccess, id: string) {
    return this.tx(user, tenant, async (tx) => {
      const coupon = await this.view(tx, tenant, id);
      const { items } = await this.codeRows(tx, tenant, coupon, {}, { limit: 60_000, offset: 0 });
      const lines = [
        ["code", "status", "customer", "issued_at", "redeemed_at", "location"],
        ...items.map((x) => [
          x.code,
          x.status,
          x.customer?.label ?? null,
          x.issuedAt,
          x.redeemedAt,
          x.location?.name ?? null,
        ]),
      ];
      return { csv: lines.map((l) => l.map(csvCell).join(",")).join("\n") };
    });
  }

  async analytics(user: AuthUser, tenant: TenantAccess, id: string, query: AnalyticsQuery) {
    return this.tx(user, tenant, async (tx) => {
      await this.view(tx, tenant, id);
      const org = tenant.organizationId;
      const series = await tx.execute<{ date: string; redeemed: number }>(sql`
        with tz as (select o.timezone from public.organizations o where o.id = ${org}::uuid),
        days as (
          select to_char(d, 'YYYY-MM-DD') as date, d::date as day
          from tz, generate_series(
            (now() at time zone tz.timezone)::date - (${query.days}::int - 1),
            (now() at time zone tz.timezone)::date, interval '1 day') d
        )
        select days.date, (
          select count(*)::int from public.coupon_redemptions r, tz
          where r.organization_id = ${org}::uuid and r.coupon_id = ${id}::uuid
            and (r.redeemed_at at time zone tz.timezone)::date = days.day
        ) as redeemed
        from days order by days.day`);
      const byLocation = await tx.execute<{ id: string; name: string; redeemed: number }>(sql`
        select l.id, l.name, count(*)::int as redeemed
        from public.coupon_redemptions r
        join public.locations l on l.organization_id = r.organization_id and l.id = r.location_id
        where r.organization_id = ${org}::uuid and r.coupon_id = ${id}::uuid
        group by l.id, l.name
        order by redeemed desc, l.name`);
      return { series: series.rows, byLocation: byLocation.rows };
    });
  }

  /* ---------- Counter ---------- */

  async lookup(user: AuthUser, tenant: TenantAccess, code: string, locationId: string) {
    return this.tx(user, tenant, async (tx) => {
      const r = await tx.execute<{ result: CounterCoupon }>(
        sql`select public.engage_lookup_coupon(${locationId}::uuid, ${code}) as result`,
      );
      const result = r.rows[0]!.result;
      return {
        ...result,
        coupon: {
          ...result.coupon,
          discount: {
            kind: result.coupon.discount.kind,
            value: Number(result.coupon.discount.value),
            minSpend:
              result.coupon.discount.minSpend === null
                ? null
                : Number(result.coupon.discount.minSpend),
          },
        },
      };
    });
  }

  async redeem(user: AuthUser, tenant: TenantAccess, body: RedeemCouponBody) {
    return this.tx(user, tenant, async (tx) => {
      const r = await tx.execute<{
        redemption_id: string;
        coupon_id: string;
        coupon_name: string;
        customer_id: string | null;
        redeemed_at: string;
      }>(sql`select * from public.engage_redeem_coupon(
        ${body.locationId}::uuid, ${body.code}, ${body.memberCode ?? null})`);
      const row = r.rows[0]!;
      return {
        id: row.redemption_id,
        coupon: { id: row.coupon_id, name: row.coupon_name },
        customerId: row.customer_id,
        locationId: body.locationId,
        redeemedAt: iso(row.redeemed_at),
      };
    });
  }

  /* ---------- Helpers ---------- */

  private async codeRows(
    tx: Transaction,
    tenant: TenantAccess,
    coupon: CouponView,
    query: Partial<Pick<ListCodesQuery, "q" | "status">>,
    paging: { limit: number; offset: number },
  ) {
    const org = tenant.organizationId;
    const filters: SQL[] = [];
    const pattern = query.q ? `%${escapeLike(query.q)}%` : null;
    let source: SQL;
    if (coupon.kind === "single_use") {
      if (query.status) filters.push(sql`${codeStatus} = ${query.status}`);
      if (pattern) {
        filters.push(sql`(cc.code ilike ${pattern}
          or public.engage_customer_label(r.organization_id, r.customer_id) ilike ${pattern})`);
      }
      source = sql`
        select cc.code, ${codeStatus} as status, r.customer_id,
          case when r.customer_id is not null
            then public.engage_customer_label(r.organization_id, r.customer_id) end as customer_label,
          cc.issued_at, r.redeemed_at, l.id as location_id, l.name as location_name,
          case when r.redeemed_by is not null
            then public.engage_staff_label(r.organization_id, r.redeemed_by) end as verified_by,
          count(*) over ()::int as total
        from public.coupon_codes cc
        join public.coupons c on c.id = cc.coupon_id
        join public.organizations o on o.id = cc.organization_id
        left join public.coupon_redemptions r on r.code_id = cc.id
        left join public.locations l on l.organization_id = r.organization_id and l.id = r.location_id
        where ${sql.join(
          [
            sql`cc.organization_id = ${org}::uuid`,
            sql`cc.coupon_id = ${coupon.id}::uuid`,
            ...filters,
          ],
          sql` and `,
        )}
        order by r.redeemed_at desc nulls last, cc.issued_at desc, cc.code`;
    } else {
      // A shared code has one row per use.
      if (query.status && query.status !== "redeemed") return { items: [], total: 0 };
      if (pattern) {
        filters.push(sql`(r.code ilike ${pattern}
          or public.engage_customer_label(r.organization_id, r.customer_id) ilike ${pattern})`);
      }
      source = sql`
        select r.code, 'redeemed' as status, r.customer_id,
          case when r.customer_id is not null
            then public.engage_customer_label(r.organization_id, r.customer_id) end as customer_label,
          r.redeemed_at as issued_at, r.redeemed_at, l.id as location_id, l.name as location_name,
          case when r.redeemed_by is not null
            then public.engage_staff_label(r.organization_id, r.redeemed_by) end as verified_by,
          count(*) over ()::int as total
        from public.coupon_redemptions r
        left join public.locations l on l.organization_id = r.organization_id and l.id = r.location_id
        where ${sql.join(
          [
            sql`r.organization_id = ${org}::uuid`,
            sql`r.coupon_id = ${coupon.id}::uuid`,
            ...filters,
          ],
          sql` and `,
        )}
        order by r.redeemed_at desc, r.id`;
    }
    const r = await tx.execute<{
      code: string;
      status: "issued" | "redeemed" | "expired" | "void";
      customer_id: string | null;
      customer_label: string | null;
      issued_at: string;
      redeemed_at: string | null;
      location_id: string | null;
      location_name: string | null;
      verified_by: string | null;
      total: number;
    }>(sql`${source} limit ${paging.limit} offset ${paging.offset}`);
    return {
      total: r.rows[0]?.total ?? 0,
      items: r.rows.map((x) => ({
        code: x.code,
        status: x.status,
        customer: x.customer_id
          ? { id: x.customer_id, label: x.customer_label ?? "Customer" }
          : null,
        issuedAt: iso(x.issued_at),
        redeemedAt: x.redeemed_at ? iso(x.redeemed_at) : null,
        location: x.location_id ? { id: x.location_id, name: x.location_name! } : null,
        verifiedBy: x.verified_by,
      })),
    };
  }

  private async views(tx: Transaction, tenant: TenantAccess, filters: SQL[]) {
    const where = sql.join(
      [sql`c.organization_id = ${tenant.organizationId}::uuid`, ...filters],
      sql` and `,
    );
    const r = await tx.execute<CouponRow>(sql`
      select c.id, c.name, c.kind, c.code, c.discount_kind, c.discount_value, c.min_spend,
        c.all_businesses, c.campaign_id, cp.name as campaign_name, c.status,
        to_char(c.valid_from, 'YYYY-MM-DD') as valid_from,
        to_char(c.valid_until, 'YYYY-MM-DD') as valid_until,
        c.usage_limit, c.per_customer, c.created_at,
        coalesce((
          select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.name)
          from public.coupon_businesses cb
          join public.businesses b on b.organization_id = cb.organization_id and b.id = cb.business_id
          where cb.coupon_id = c.id
        ), '[]'::jsonb) as businesses,
        (select count(*)::int from public.coupon_codes cc where cc.coupon_id = c.id) as codes,
        (select count(*)::int from public.coupon_codes cc
          where cc.coupon_id = c.id and cc.status = 'issued') as open_codes,
        (select count(*)::int from public.coupon_codes cc
          where cc.coupon_id = c.id and cc.status = 'void') as void_codes,
        (select count(*)::int from public.coupon_redemptions r where r.coupon_id = c.id) as uses,
        (c.valid_until is not null
          and c.valid_until < (now() at time zone o.timezone)::date) as lapsed
      from public.coupons c
      join public.organizations o on o.id = c.organization_id
      left join public.campaigns cp on cp.organization_id = c.organization_id and cp.id = c.campaign_id
      where ${where}
      order by c.created_at desc, c.id
      limit 500`);
    return r.rows.map(toView);
  }

  private async view(tx: Transaction, tenant: TenantAccess, id: string) {
    const [row] = await this.views(tx, tenant, [sql`c.id = ${id}::uuid`]);
    if (!row) throw new NotFoundException("Coupon not found.");
    return row;
  }

  private async assertBusinesses(tx: Transaction, tenant: TenantAccess, ids: string[]) {
    const r = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from public.businesses b
      where b.organization_id = ${tenant.organizationId}::uuid
        and b.id = any (${`{${ids.join(",")}}`}::uuid[])`);
    if (r.rows[0]!.n !== ids.length) {
      throw new UnprocessableEntityException("One of the businesses doesn't exist.", {
        errorCode: "UNKNOWN_BUSINESS",
      });
    }
  }

  private where(tenant: TenantAccess, id: string) {
    return and(eq(coupons.organizationId, tenant.organizationId), eq(coupons.id, id));
  }

  private tx<T>(user: AuthUser, tenant: TenantAccess, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      fn,
    );
  }
}

type CounterCoupon = {
  code: string;
  coupon: {
    id: string;
    name: string;
    kind: "single_use" | "shared";
    discount: {
      kind: "percent" | "amount";
      value: number | string;
      minSpend: number | string | null;
    };
    validUntil: string | null;
    perCustomer: number;
  };
  usesLeft: number | null;
  needsMember: boolean;
  problem: string | null;
};

function toView(r: CouponRow): CouponView {
  const single = r.kind === "single_use";
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    code: r.code,
    source: { kind: "manual" },
    discount: {
      kind: r.discount_kind,
      value: Number(r.discount_value),
      minSpend: r.min_spend === null ? null : Number(r.min_spend),
    },
    businesses: r.all_businesses ? "all" : r.businesses,
    campaign: r.campaign_id ? { id: r.campaign_id, name: r.campaign_name ?? "Campaign" } : null,
    status: r.status,
    validFrom: r.valid_from,
    validUntil: r.valid_until,
    usageLimit: r.usage_limit,
    perCustomer: r.per_customer,
    stats: single
      ? {
          issued: r.codes,
          redeemed: r.uses,
          // Codes that can no longer be used: voided when the coupon ended, or past its end date.
          expired: r.void_codes + (r.lapsed ? r.open_codes : 0),
        }
      : { issued: r.uses, redeemed: r.uses, expired: 0 },
    createdAt: iso(r.created_at),
  };
}

function codeTaken(code: string) {
  return new ConflictException(`The code ${code} is already in use.`, { errorCode: "CODE_TAKEN" });
}

function csvCell(v: string | null) {
  if (v === null) return "";
  // Spreadsheets run cells that start with these as formulas.
  const safe = /^[=+@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
