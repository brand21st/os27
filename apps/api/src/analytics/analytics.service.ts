import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { type DatabaseHandle, type Transaction, withTenant } from "@engage/database";
import { sql } from "drizzle-orm";
import type { AuthUser, TenantAccess } from "../auth/auth.types.js";
import { DATABASE } from "../database/database.tokens.js";
import { RANGE_DAYS, type FailedJobsQuery, type RangeQuery } from "./analytics.schemas.js";

/** `CampaignAnalytics` in apps/web/lib/dashboard/contracts.ts. */
export interface CampaignAnalyticsView {
  daily: { date: string; joined: number; engagements: number; verified: number }[];
  byLocation: { id: string; name: string; verifiedVisits: number }[];
}

export interface OrgTotals {
  newCustomers: number;
  joined: number;
  engagements: number;
  verified: number;
  pointsEarned: number;
  pointsSpent: number;
  rewardsClaimed: number;
  rewardsRedeemed: number;
}

export interface OverviewView {
  range: string;
  from: string;
  to: string;
  timezone: string;
  totals: OrgTotals;
  daily: (OrgTotals & { date: string })[];
  campaigns: { id: string; name: string; joined: number; engagements: number; verified: number }[];
}

/** Counts below this are reported as null in the sponsor report. */
export const SPONSOR_MIN_COUNT = 5;

type Suppressed = number | null;
export interface SponsorReportView {
  range: string;
  from: string;
  to: string;
  minimumCount: number;
  totals: {
    joined: Suppressed;
    engagements: Suppressed;
    verified: Suppressed;
    rewardsRedeemed: Suppressed;
  };
  campaigns: { id: string; name: string; joined: Suppressed; verified: Suppressed }[];
}

export interface FailedJobView {
  id: string;
  organizationId: string | null;
  consumer: string;
  eventId: string | null;
  outboxId: string | null;
  topic: string | null;
  error: string;
  attempts: number;
  failedAt: string;
  replayedAt: string | null;
  replayedBy: string | null;
}

type OrgRow = {
  date: string;
  new_customers: number;
  joined: number;
  engagements: number;
  verified: number;
  points_earned: number;
  points_spent: number;
  rewards_claimed: number;
  rewards_redeemed: number;
};

type FailedJobRow = {
  id: string;
  organization_id: string | null;
  consumer: string;
  event_id: string | null;
  outbox_id: string | null;
  topic: string | null;
  error: string;
  attempts: number;
  failed_at: string | Date;
  replayed_at: string | Date | null;
  replayed_by: string | null;
};

const iso = (v: string | Date | null) => (v === null ? null : new Date(v).toISOString());
const suppress = (n: number): Suppressed => (n < SPONSOR_MIN_COUNT ? null : n);

const toTotals = (r: Omit<OrgRow, "date">): OrgTotals => ({
  newCustomers: Number(r.new_customers),
  joined: Number(r.joined),
  engagements: Number(r.engagements),
  verified: Number(r.verified),
  pointsEarned: Number(r.points_earned),
  pointsSpent: Number(r.points_spent),
  rewardsClaimed: Number(r.rewards_claimed),
  rewardsRedeemed: Number(r.rewards_redeemed),
});

function sumTotals(rows: OrgTotals[]): OrgTotals {
  const total: OrgTotals = {
    newCustomers: 0,
    joined: 0,
    engagements: 0,
    verified: 0,
    pointsEarned: 0,
    pointsSpent: 0,
    rewardsClaimed: 0,
    rewardsRedeemed: 0,
  };
  for (const r of rows) for (const k of Object.keys(total) as (keyof OrgTotals)[]) total[k] += r[k];
  return total;
}

/**
 * Dashboard analytics. Reads the daily aggregates the worker maintains (campaign_daily_stats,
 * org_daily_stats), which RLS limits to holders of analytics.read or analytics.aggregate.read.
 */
@Injectable()
export class AnalyticsService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  /** One row per campaign day from its start to today (or its end), in the campaign's timezone. */
  async campaign(user: AuthUser, tenant: TenantAccess, id: string): Promise<CampaignAnalyticsView> {
    return this.tx(user, tenant, async (tx) => {
      const c = await tx.execute<{ id: string }>(
        sql`select id from public.campaigns
            where organization_id = ${tenant.organizationId}::uuid and id = ${id}::uuid`,
      );
      if (c.rows.length === 0) throw new NotFoundException("Campaign not found.");

      const daily = await tx.execute<{
        date: string;
        joined: number;
        engagements: number;
        verified: number;
      }>(sql`
        with c as (
          select ca.starts_at, ca.ends_at, public.engage_campaign_timezone(ca.id) as tz
          from public.campaigns ca where ca.id = ${id}::uuid
        ), span as (
          select (c.starts_at at time zone c.tz)::date as first_day,
                 least((now() at time zone c.tz)::date,
                       coalesce((c.ends_at at time zone c.tz)::date, (now() at time zone c.tz)::date))
                   as last_day
          from c where c.starts_at is not null and c.starts_at <= now()
        )
        select to_char(d, 'YYYY-MM-DD') as date,
               coalesce(s.joined, 0)::int as joined,
               coalesce(s.engagements, 0)::int as engagements,
               coalesce(s.verified, 0)::int as verified
        from span,
             generate_series(greatest(span.first_day, span.last_day - 399), span.last_day,
                             interval '1 day') as d
        left join public.campaign_daily_stats s
          on s.campaign_id = ${id}::uuid and s.day = d::date
        order by d
      `);

      const byLocation = await tx.execute<{
        id: string;
        name: string;
        verified_visits: number;
      }>(sql`
        select l.id, l.name, count(v.id)::int as verified_visits
        from public.campaign_locations cl
        join public.locations l on l.organization_id = cl.organization_id and l.id = cl.location_id
        left join public.visits v
          on v.organization_id = cl.organization_id and v.campaign_id = cl.campaign_id
         and v.location_id = l.id
        where cl.organization_id = ${tenant.organizationId}::uuid and cl.campaign_id = ${id}::uuid
        group by l.id, l.name
        order by verified_visits desc, l.name
      `);

      return {
        daily: daily.rows.map((r) => ({
          date: r.date,
          joined: Number(r.joined),
          engagements: Number(r.engagements),
          verified: Number(r.verified),
        })),
        byLocation: byLocation.rows.map((r) => ({
          id: r.id,
          name: r.name,
          verifiedVisits: Number(r.verified_visits),
        })),
      };
    });
  }

  async overview(user: AuthUser, tenant: TenantAccess, query: RangeQuery): Promise<OverviewView> {
    return this.tx(user, tenant, async (tx) => {
      const { from, to, timezone } = await this.window(tx, tenant, query);
      const rows = await tx.execute<OrgRow>(sql`
        select to_char(d, 'YYYY-MM-DD') as date,
               coalesce(s.new_customers, 0)::int as new_customers, coalesce(s.joined, 0)::int as joined,
               coalesce(s.engagements, 0)::int as engagements, coalesce(s.verified, 0)::int as verified,
               coalesce(s.points_earned, 0)::bigint as points_earned,
               coalesce(s.points_spent, 0)::bigint as points_spent,
               coalesce(s.rewards_claimed, 0)::int as rewards_claimed,
               coalesce(s.rewards_redeemed, 0)::int as rewards_redeemed
        from generate_series(${from}::date, ${to}::date, interval '1 day') as d
        left join public.org_daily_stats s
          on s.organization_id = ${tenant.organizationId}::uuid and s.day = d::date
        order by d
      `);
      const daily = rows.rows.map((r) => ({ date: r.date, ...toTotals(r) }));
      const campaigns = await this.campaignTotals(tx, tenant, from, to, 20);
      return {
        range: query.range,
        from,
        to,
        timezone,
        totals: sumTotals(daily),
        daily,
        campaigns,
      };
    });
  }

  /**
   * Aggregate-only figures for sponsors: no daily series, and any count under
   * SPONSOR_MIN_COUNT is reported as null so small groups of customers can't be singled out.
   */
  async sponsorReport(
    user: AuthUser,
    tenant: TenantAccess,
    query: RangeQuery,
  ): Promise<SponsorReportView> {
    if (
      !tenant.permissions.has("analytics.read") &&
      !tenant.permissions.has("analytics.aggregate.read")
    ) {
      throw new ForbiddenException({
        message: "You do not have permission to read analytics.",
        errorCode: "FORBIDDEN",
      });
    }
    return this.tx(user, tenant, async (tx) => {
      const { from, to } = await this.window(tx, tenant, query);
      const t = await tx.execute<{
        joined: number;
        engagements: number;
        verified: number;
        rewards_redeemed: number;
      }>(sql`
        select coalesce(sum(joined), 0)::int as joined, coalesce(sum(engagements), 0)::int as engagements,
               coalesce(sum(verified), 0)::int as verified,
               coalesce(sum(rewards_redeemed), 0)::int as rewards_redeemed
        from public.org_daily_stats
        where organization_id = ${tenant.organizationId}::uuid and day between ${from}::date and ${to}::date
      `);
      const totals = t.rows[0]!;
      const campaigns = await this.campaignTotals(tx, tenant, from, to, 50);
      return {
        range: query.range,
        from,
        to,
        minimumCount: SPONSOR_MIN_COUNT,
        totals: {
          joined: suppress(Number(totals.joined)),
          engagements: suppress(Number(totals.engagements)),
          verified: suppress(Number(totals.verified)),
          rewardsRedeemed: suppress(Number(totals.rewards_redeemed)),
        },
        campaigns: campaigns.map((c) => ({
          id: c.id,
          name: c.name,
          joined: suppress(c.joined),
          verified: suppress(c.verified),
        })),
      };
    });
  }

  /** The realtime channel that receives `stats_updated` for this organization. */
  async live(user: AuthUser, tenant: TenantAccess): Promise<{ channel: string; event: string }> {
    return this.tx(user, tenant, async (tx) => {
      const r = await tx.execute<{ channel: string | null }>(
        sql`select public.engage_analytics_channel(${tenant.organizationId}::uuid) as channel`,
      );
      const channel = r.rows[0]?.channel;
      if (!channel) {
        throw new ForbiddenException({
          message: "You do not have permission to read analytics.",
          errorCode: "FORBIDDEN",
        });
      }
      return { channel, event: "stats_updated" };
    });
  }

  async failedJobs(user: AuthUser, query: FailedJobsQuery): Promise<{ items: FailedJobView[] }> {
    return withTenant(this.database.db, { userId: user.id }, async (tx) => {
      const r = await tx.execute<FailedJobRow>(
        sql`select id::text, organization_id, consumer, event_id, outbox_id::text, topic, error,
                   attempts, failed_at, replayed_at, replayed_by
            from public.engage_list_failed_jobs(${query.includeReplayed}, ${query.limit})`,
      );
      return { items: r.rows.map(toFailedJob) };
    });
  }

  async replay(user: AuthUser, id: string): Promise<FailedJobView> {
    if (!/^[1-9][0-9]{0,17}$/.test(id)) throw new NotFoundException("Failed job not found.");
    return withTenant(this.database.db, { userId: user.id }, async (tx) => {
      const r = await tx.execute<FailedJobRow>(
        sql`select id::text, organization_id, consumer, event_id, outbox_id::text, topic, error,
                   attempts, failed_at, replayed_at, replayed_by
            from public.engage_replay_failed_job(${id}::bigint)`,
      );
      return toFailedJob(r.rows[0]!);
    });
  }

  /** Inclusive day window ending today in the organization's timezone. */
  private async window(tx: Transaction, tenant: TenantAccess, query: RangeQuery) {
    const days = RANGE_DAYS[query.range];
    const r = await tx.execute<{ from: string; to: string; timezone: string }>(sql`
      with z as (select public.engage_org_timezone(${tenant.organizationId}::uuid) as tz)
      select to_char((now() at time zone z.tz)::date - ${days - 1}::int, 'YYYY-MM-DD') as "from",
             to_char((now() at time zone z.tz)::date, 'YYYY-MM-DD') as "to",
             z.tz as timezone
      from z
    `);
    return r.rows[0]!;
  }

  private async campaignTotals(
    tx: Transaction,
    tenant: TenantAccess,
    from: string,
    to: string,
    limit: number,
  ) {
    const r = await tx.execute<{
      id: string;
      name: string;
      joined: number;
      engagements: number;
      verified: number;
    }>(sql`
      select c.id, c.name, sum(s.joined)::int as joined, sum(s.engagements)::int as engagements,
             sum(s.verified)::int as verified
      from public.campaign_daily_stats s
      join public.campaigns c on c.organization_id = s.organization_id and c.id = s.campaign_id
      where s.organization_id = ${tenant.organizationId}::uuid
        and s.day between ${from}::date and ${to}::date
      group by c.id, c.name
      order by verified desc, joined desc, c.name
      limit ${limit}
    `);
    return r.rows.map((x) => ({
      id: x.id,
      name: x.name,
      joined: Number(x.joined),
      engagements: Number(x.engagements),
      verified: Number(x.verified),
    }));
  }

  private tx<T>(user: AuthUser, tenant: TenantAccess, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      fn,
    );
  }
}

function toFailedJob(r: FailedJobRow): FailedJobView {
  return {
    id: String(r.id),
    organizationId: r.organization_id,
    consumer: r.consumer,
    eventId: r.event_id,
    outboxId: r.outbox_id,
    topic: r.topic,
    error: r.error,
    attempts: Number(r.attempts),
    failedAt: iso(r.failed_at)!,
    replayedAt: iso(r.replayed_at),
    replayedBy: r.replayed_by,
  };
}
