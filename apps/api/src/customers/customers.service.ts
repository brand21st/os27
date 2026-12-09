import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { consents, type DatabaseHandle, type Transaction, withTenant } from "@engage/database";
import { type SQL, sql } from "drizzle-orm";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { recordChange } from "../common/changes.js";
import { DATABASE } from "../database/database.tokens.js";
import { iso, userNames } from "../organizations/organizations.service.js";
import {
  CONSENT_CHANNELS,
  type ConsentChannel,
  type ListCustomersQuery,
  PURPOSE_OF,
  type WithdrawConsentBody,
} from "./customers.schemas.js";

/*
 * The dashboard never receives raw contact details: `label` is first name + initial and
 * contact fields are masked here. Customers who were erased are left out.
 */

export interface CustomerSummaryView {
  id: string;
  label: string;
  firstSeenAt: string;
  lastActiveAt: string;
  activity: "new" | "active" | "lapsed";
  /** null when the customer has never earned or spent points. Tier is null without a programme. */
  loyalty: {
    tierId: TierId | null;
    tierName: string | null;
    balance: number;
    earned: number;
  } | null;
  counts: { verifiedActions: number; rewardsClaimed: number; couponsRedeemed: number };
  consent: Record<ConsentChannel, boolean>;
}

type SummaryRow = {
  id: string;
  display_name: string | null;
  created_at: string;
  last_active_at: string;
  balance: number | null;
  earned: number | null;
  visits: number;
  claims: number;
  coupons: number;
  email_ok: boolean;
  sms_ok: boolean;
  whatsapp_ok: boolean;
  /** engage_loyalty_tier: null without a programme or a wallet. */
  tier: {
    id: TierId;
    name: string;
    next: { name: string; pointsNeeded: number } | null;
  } | null;
  total: number;
};

type TierId = "bronze" | "silver" | "gold";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NEW_DAYS = 7;
const LAPSED_DAYS = 21;
const TIMELINE_LIMIT = 100;

/** One row per customer with the roll-ups the list and detail pages show. */
const summarySql = (org: string, extra: SQL = sql``) => sql`
  select c.id, c.display_name, c.created_at,
         greatest(c.created_at, l.last_at, v.last_at, rc.last_at) as last_active_at,
         w.balance, w.lifetime_earned as earned,
         case when w.customer_id is not null
              then public.engage_loyalty_tier(c.organization_id, c.id) end as tier,
         coalesce(v.n, 0)::int as visits, coalesce(rc.n, 0)::int as claims,
         (select count(*)::int from public.coupon_redemptions cr
           where cr.organization_id = c.organization_id and cr.customer_id = c.id) as coupons,
         coalesce(cc.email_ok, false) as email_ok,
         coalesce(cc.sms_ok, false) as sms_ok,
         coalesce(cc.whatsapp_ok, false) as whatsapp_ok
  from public.customers c
  left join public.point_wallets w
    on w.organization_id = c.organization_id and w.customer_id = c.id
  left join lateral (
    select max(pl.created_at) as last_at from public.point_ledger pl
    where pl.organization_id = c.organization_id and pl.customer_id = c.id
  ) l on true
  left join lateral (
    select count(*) as n, max(vi.verified_at) as last_at from public.visits vi
    where vi.organization_id = c.organization_id and vi.customer_id = c.id
  ) v on true
  left join lateral (
    select count(*) filter (where r.status <> 'cancelled') as n,
           max(greatest(r.claimed_at, r.redeemed_at)) as last_at
    from public.reward_claims r
    where r.organization_id = c.organization_id and r.customer_id = c.id
  ) rc on true
  left join lateral (
    select bool_or(k.purpose = 'marketing_email' and k.status = 'granted') as email_ok,
           bool_or(k.purpose = 'marketing_sms' and k.status = 'granted') as sms_ok,
           bool_or(k.purpose = 'marketing_whatsapp' and k.status = 'granted') as whatsapp_ok
    from public.consent_current k
    where k.organization_id = c.organization_id and k.customer_id = c.id
  ) cc on true
  where c.organization_id = ${org} and c.status <> 'erased' ${extra}`;

@Injectable()
export class CustomersService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  async list(user: AuthUser, tenant: TenantAccess, q: ListCustomersQuery) {
    return withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
      const org = tenant.organizationId;
      const where: SQL[] = [];
      const search = q.q?.trim();
      if (search) {
        const term = search.toLowerCase();
        // A phone number matches on its last digits, so "98470 12345" finds "+91 98470 12345".
        const digits = term.replace(/\D/g, "");
        const phone =
          digits.length >= 7
            ? sql` or right(regexp_replace(x.phone, '[^0-9]', '', 'g'), ${digits.length}) = ${digits}`
            : sql``;
        where.push(
          UUID.test(term)
            ? sql`s.id = ${term}::uuid`
            : sql`(s.display_name ilike ${`%${escapeLike(search)}%`} or exists (
                select 1 from public.customers x
                where x.organization_id = ${org} and x.id = s.id
                  and (lower(x.email) = ${term}${phone})))`,
        );
      }
      if (q.activity === "new") where.push(sql`s.created_at > now() - ${days(NEW_DAYS)}`);
      if (q.activity === "lapsed")
        where.push(
          sql`s.created_at <= now() - ${days(NEW_DAYS)} and s.last_active_at < now() - ${days(LAPSED_DAYS)}`,
        );
      if (q.activity === "active")
        where.push(
          sql`s.created_at <= now() - ${days(NEW_DAYS)} and s.last_active_at >= now() - ${days(LAPSED_DAYS)}`,
        );
      if (q.tier === "none") where.push(sql`s.balance is null`);
      else if (q.tier && q.tier !== "all") where.push(sql`s.tier ->> 'id' = ${q.tier}`);
      const reachable = sql`(s.email_ok or s.sms_ok or s.whatsapp_ok)`;
      if (q.consent === "reachable") where.push(reachable);
      if (q.consent === "unreachable") where.push(sql`not ${reachable}`);

      const order = {
        recent: sql`s.last_active_at desc`,
        joined: sql`s.created_at desc`,
        balance: sql`s.balance desc nulls last`,
        earned: sql`s.earned desc nulls last`,
      }[q.sort];

      const filter = where.length ? sql`where ${sql.join(where, sql` and `)}` : sql``;
      const result = await tx.execute<SummaryRow>(sql`
        select s.*, count(*) over ()::int as total
        from (${summarySql(org)}) s
        ${filter}
        order by ${order}, s.display_name nulls last, s.id
        limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`);

      const totals = await tx.execute<{
        customers: number;
        members: number;
        new_this_week: number;
        reachable: number;
      }>(sql`
        select count(*)::int as customers,
               count(*) filter (where s.balance is not null)::int as members,
               count(*) filter (where s.created_at > now() - ${days(NEW_DAYS)})::int
                 as new_this_week,
               count(*) filter (where ${reachable})::int as reachable
        from (${summarySql(org)}) s`);
      const t = totals.rows[0]!;

      return {
        items: result.rows.map(toSummary),
        page: q.page,
        pageSize: q.pageSize,
        total: result.rows[0]?.total ?? (q.page > 1 ? await countOnly(tx, org, filter) : 0),
        totals: {
          customers: t.customers,
          members: t.members,
          newThisWeek: t.new_this_week,
          reachable: t.reachable,
        },
      };
    });
  }

  async get(user: AuthUser, tenant: TenantAccess, id: string) {
    return withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
      const row = await this.summary(tx, tenant.organizationId, id);
      const contact = await tx.execute<{ email: string | null; phone: string | null }>(
        sql`select email, phone from public.customers
            where organization_id = ${tenant.organizationId} and id = ${id}`,
      );
      const history = await tx.execute<{
        id: string;
        purpose: string;
        status: string;
        source: string;
        recorded_by: string | null;
        recorded_at: string;
      }>(sql`
        select id, purpose, status, source, recorded_by, recorded_at from public.consents
        where organization_id = ${tenant.organizationId} and customer_id = ${id}
          and purpose in ('marketing_email', 'marketing_sms', 'marketing_whatsapp')
        order by recorded_at desc, id desc
        limit 50`);
      const staff = await userNames(
        tx,
        tenant.organizationId,
        history.rows.map((h) => h.recorded_by),
      );
      const channelOf = Object.fromEntries(
        CONSENT_CHANNELS.map((c) => [PURPOSE_OF[c], c]),
      ) as Record<string, ConsentChannel>;
      return {
        ...toSummary(row),
        contact: {
          email: maskEmail(contact.rows[0]?.email ?? null),
          phone: maskPhone(contact.rows[0]?.phone ?? null),
        },
        consentHistory: history.rows.map((h) => ({
          id: h.id,
          channel: channelOf[h.purpose]!,
          granted: h.status === "granted",
          at: iso(h.recorded_at),
          source: consentSource(h.source, h.recorded_by ? staff.get(h.recorded_by) : undefined),
        })),
        nextTier: row.tier?.next ?? null,
      };
    });
  }

  /** Points, reward claims and consent changes, newest first. */
  async timeline(user: AuthUser, tenant: TenantAccess, id: string) {
    return withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
      const org = tenant.organizationId;
      await this.summary(tx, org, id);
      const result = await tx.execute<{
        id: string;
        at: string;
        kind: string;
        title: string;
        detail: string | null;
        points: number | null;
        href: string | null;
      }>(sql`
        select * from (
          select 'ledger-' || pl.id as id, pl.created_at as at,
                 case
                   when pl.reason = 'adjustment' then 'points_adjusted'
                   when pl.delta < 0 then 'points_spent'
                   else 'points_earned'
                 end as kind,
                 case
                   when pl.reason = 'adjustment' then 'Points adjusted by staff'
                   when pl.reason = 'checkpoint_verified' then 'Visit verified'
                   when pl.reason = 'campaign_rule' then 'Campaign points'
                   when pl.reason = 'reward_claim' then 'Points spent on a reward'
                   when pl.reason = 'claim_refund' then 'Points refunded'
                   when pl.reason = 'points_reward' then 'Bonus points reward'
                   when pl.reason = 'expiry' then 'Points expired'
                   when pl.reason = 'loyalty_rule' then 'Loyalty points'
                   when pl.reason = 'tier_bonus' then pl.source
                   else 'Points'
                 end as title,
                 coalesce(cp.name, case when pl.reason = 'adjustment' then pl.source end) as detail,
                 pl.delta as points,
                 case when pl.campaign_id is not null
                      then '/dashboard/campaigns/' || pl.campaign_id end as href
          from public.point_ledger pl
          left join public.campaigns cp
            on cp.organization_id = pl.organization_id and cp.id = pl.campaign_id
          where pl.organization_id = ${org} and pl.customer_id = ${id}
          union all
          select 'claim-' || r.id, r.claimed_at, 'reward_claimed', 'Claimed ' || rw.name,
                 null, null, '/dashboard/rewards/' || rw.id
          from public.reward_claims r
          join public.rewards rw on rw.organization_id = r.organization_id and rw.id = r.reward_id
          where r.organization_id = ${org} and r.customer_id = ${id}
          union all
          select 'pickup-' || r.id, r.redeemed_at, 'reward_redeemed', 'Picked up ' || rw.name,
                 lo.name, null, '/dashboard/rewards/' || rw.id
          from public.reward_claims r
          join public.rewards rw on rw.organization_id = r.organization_id and rw.id = r.reward_id
          left join public.locations lo
            on lo.organization_id = r.organization_id and lo.id = r.redeemed_location_id
          where r.organization_id = ${org} and r.customer_id = ${id} and r.redeemed_at is not null
          union all
          select 'cancel-' || r.id, coalesce(r.redeemed_at, r.claimed_at), 'reward_cancelled',
                 'Claim cancelled: ' || rw.name, r.cancelled_reason, null,
                 '/dashboard/rewards/' || rw.id
          from public.reward_claims r
          join public.rewards rw on rw.organization_id = r.organization_id and rw.id = r.reward_id
          where r.organization_id = ${org} and r.customer_id = ${id} and r.status = 'cancelled'
          union all
          select 'coupon-' || cr.id, cr.redeemed_at, 'coupon_redeemed', 'Used ' || cp.name,
                 lo.name, null, '/dashboard/coupons/' || cp.id
          from public.coupon_redemptions cr
          join public.coupons cp on cp.id = cr.coupon_id
          left join public.locations lo
            on lo.organization_id = cr.organization_id and lo.id = cr.location_id
          where cr.organization_id = ${org} and cr.customer_id = ${id}
          union all
          select 'consent-' || k.id, k.recorded_at, 'consent',
                 case when k.status = 'granted' then 'Opted in to ' else 'Opted out of ' end ||
                 case k.purpose when 'marketing_email' then 'email'
                                when 'marketing_sms' then 'SMS'
                                else 'WhatsApp' end,
                 null, null, null
          from public.consents k
          where k.organization_id = ${org} and k.customer_id = ${id}
            and k.purpose in ('marketing_email', 'marketing_sms', 'marketing_whatsapp')
        ) t
        order by at desc, id desc
        limit ${TIMELINE_LIMIT}`);
      return {
        items: result.rows.map((r) => ({ ...r, at: iso(r.at) })),
      };
    });
  }

  /**
   * Records an opt-out on the customer's behalf (they asked staff in person, by phone…).
   * There is deliberately no opt-in: only the customer can give consent.
   */
  async withdrawConsent(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: WithdrawConsentBody,
  ) {
    await withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
      const row = await this.summary(tx, tenant.organizationId, id);
      const current = { email: row.email_ok, sms: row.sms_ok, whatsapp: row.whatsapp_ok };
      // Already opted out: nothing to record, and the call stays safe to retry.
      if (!current[body.channel]) return;
      await tx.insert(consents).values({
        organizationId: tenant.organizationId,
        customerId: id,
        purpose: PURPOSE_OF[body.channel] as (typeof consents.$inferInsert)["purpose"],
        status: "withdrawn",
        source: "staff",
        recordedBy: user.id,
      });
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "consent.withdrawn",
        targetType: "customer",
        targetId: id,
        auditMetadata: { note: body.note },
        eventMetadata: { channel: body.channel },
      });
    });
    return this.get(user, tenant, id);
  }

  private async summary(tx: Transaction, org: string, id: string) {
    const result = await tx.execute<SummaryRow>(summarySql(org, sql`and c.id = ${id}`));
    const row = result.rows[0];
    if (!row) throw new NotFoundException("Customer not found.");
    return row;
  }

  private ctx(user: AuthUser, tenant: TenantAccess) {
    return { userId: user.id, organizationId: tenant.organizationId };
  }
}

async function countOnly(tx: Transaction, org: string, filter: SQL) {
  const r = await tx.execute<{ n: number }>(
    sql`select count(*)::int as n from (${summarySql(org)}) s ${filter}`,
  );
  return r.rows[0]?.n ?? 0;
}

const days = (n: number) => sql`make_interval(days => ${n})`;

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

function activityOf(createdAt: Date, lastActiveAt: Date): CustomerSummaryView["activity"] {
  const now = Date.now();
  if (now - createdAt.getTime() < NEW_DAYS * 864e5) return "new";
  return now - lastActiveAt.getTime() > LAPSED_DAYS * 864e5 ? "lapsed" : "active";
}

function toSummary(r: SummaryRow): CustomerSummaryView {
  const created = new Date(r.created_at);
  const last = new Date(r.last_active_at);
  return {
    id: r.id,
    label: customerName(r.id, r.display_name),
    firstSeenAt: created.toISOString(),
    lastActiveAt: last.toISOString(),
    activity: activityOf(created, last),
    loyalty:
      r.balance === null
        ? null
        : {
            tierId: r.tier?.id ?? null,
            tierName: r.tier?.name ?? null,
            balance: r.balance,
            earned: r.earned ?? 0,
          },
    counts: { verifiedActions: r.visits, rewardsClaimed: r.claims, couponsRedeemed: r.coupons },
    consent: { email: r.email_ok, sms: r.sms_ok, whatsapp: r.whatsapp_ok },
  };
}

/**
 * First name and the initial of the second word ("Meera K."), or "Guest". Matches the
 * database's engage_mask_name, so a customer reads the same on every screen.
 */
export function customerName(_id: string, displayName: string | null): string {
  const parts = displayName?.trim().split(" ").filter(Boolean) ?? [];
  if (parts.length === 0) return "Guest";
  return parts[1] ? `${parts[0]} ${parts[1].charAt(0)}.` : parts[0]!;
}

/** "m•••@example.com" */
export function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const [local = "", domain = ""] = email.split("@");
  return `${local.charAt(0)}•••@${domain}`;
}

/** "•••• •• 4567": the last four digits only. */
export function maskPhone(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  return digits.length < 4 ? "••••" : `•••• •• ${digits.slice(-4)}`;
}

function consentSource(source: string, staffName: string | undefined): string {
  if (source === "staff") return staffName ? `Recorded by ${staffName}` : "Recorded by staff";
  if (source === "campaign_join") return "Campaign sign-up";
  if (source === "unsubscribe_link") return "Unsubscribe link";
  return source.replace(/_/g, " ");
}
