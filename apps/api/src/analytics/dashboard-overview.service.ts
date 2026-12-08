import { Inject, Injectable } from "@nestjs/common";
import { type DatabaseHandle, type Transaction, withTenant } from "@engage/database";
import { sql } from "drizzle-orm";
import type { AuthUser, TenantAccess } from "../auth/auth.types.js";
import { CampaignsService } from "../campaigns/campaigns.service.js";
import { DATABASE } from "../database/database.tokens.js";
import { RANGE_DAYS, type RangeQuery } from "./analytics.schemas.js";

type MetricKey =
  | "customers"
  | "engagements"
  | "qr_scans"
  | "verified_visits"
  | "active_campaigns"
  | "conversion_rate"
  | "returning_customers"
  | "reward_redemptions";

interface Metric {
  key: MetricKey;
  value: number | null;
  previousValue: number | null;
  unit: "count" | "percent";
  availability: "measured" | "estimated" | "unavailable";
  trend: number[];
}

type ActivityKind = "joined" | "scan" | "visit_verified" | "reward_claimed" | "reward_redeemed";

/** `OverviewResponse` in apps/web/lib/dashboard/contracts.ts. */
export interface DashboardOverviewView {
  period: { from: string; to: string };
  metrics: Metric[];
  growth: { date: string; customers: number; engagements: number }[];
  activeCampaigns: unknown[];
  funnel: { stage: string; count: number }[];
  activity: { id: string; at: string; kind: ActivityKind; customerLabel: string; detail: string }[];
}

type DayRow = {
  date: string;
  current: boolean;
  new_customers: number;
  joined: number;
  engagements: number;
  verified: number;
  rewards_claimed: number;
  rewards_redeemed: number;
  scans: number;
};

const ACTIVITY_KIND: Record<string, ActivityKind> = {
  "participation.created": "joined",
  "visit.verified": "visit_verified",
  "reward.claimed": "reward_claimed",
  "reward.redeemed": "reward_redeemed",
};

const sum = (rows: DayRow[], k: keyof DayRow) => rows.reduce((a, r) => a + Number(r[k]), 0);
const rate = (verified: number, joined: number) =>
  joined === 0 ? null : Math.round((verified / joined) * 1000) / 10;

/**
 * The dashboard home: KPIs with the previous period for comparison, the growth chart, the
 * funnel and recent activity. Built from the worker's daily aggregates (organization-wide;
 * a business filter is not applied yet) plus QR scans counted live.
 */
@Injectable()
export class DashboardOverviewService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    private readonly campaigns: CampaignsService,
  ) {}

  async overview(
    user: AuthUser,
    tenant: TenantAccess,
    query: RangeQuery,
  ): Promise<DashboardOverviewView> {
    const days = RANGE_DAYS[query.range];
    const result = await withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      async (tx) => {
        const rows = await this.days(tx, tenant.organizationId, days);
        const activity = await this.activity(tx, tenant.organizationId);
        return { rows, activity };
      },
    );
    const current = result.rows.filter((r) => r.current);
    const previous = result.rows.filter((r) => !r.current);
    const active = await this.campaigns.list(user, tenant, {
      status: "active",
      page: 1,
      pageSize: 6,
    });

    const metric = (
      key: MetricKey,
      column: keyof DayRow,
      unit: Metric["unit"] = "count",
    ): Metric => ({
      key,
      value: sum(current, column),
      previousValue: sum(previous, column),
      unit,
      availability: "measured",
      trend: current.map((r) => Number(r[column])),
    });

    return {
      period: { from: current[0]!.date, to: current[current.length - 1]!.date },
      metrics: [
        metric("customers", "new_customers"),
        metric("engagements", "engagements"),
        metric("qr_scans", "scans"),
        metric("verified_visits", "verified"),
        {
          key: "active_campaigns",
          value: active.total,
          previousValue: null,
          unit: "count",
          availability: "measured",
          trend: [],
        },
        {
          key: "conversion_rate",
          value: rate(sum(current, "verified"), sum(current, "joined")),
          previousValue: rate(sum(previous, "verified"), sum(previous, "joined")),
          unit: "percent",
          availability: "measured",
          trend: current.map((r) => rate(Number(r.verified), Number(r.joined)) ?? 0),
        },
        {
          key: "returning_customers",
          value: null,
          previousValue: null,
          unit: "count",
          availability: "unavailable",
          trend: [],
        },
        metric("reward_redemptions", "rewards_redeemed"),
      ],
      growth: current.map((r) => ({
        date: r.date,
        customers: Number(r.new_customers),
        engagements: Number(r.engagements),
      })),
      activeCampaigns: active.items,
      funnel: [
        { stage: "Joined", count: sum(current, "joined") },
        { stage: "Verified visit", count: sum(current, "verified") },
        { stage: "Reward claimed", count: sum(current, "rewards_claimed") },
        { stage: "Reward redeemed", count: sum(current, "rewards_redeemed") },
      ],
      activity: result.activity,
    };
  }

  /** Two periods of `days` days ending today (organization timezone), oldest first. */
  private async days(tx: Transaction, org: string, days: number) {
    const r = await tx.execute<DayRow>(sql`
      with z as (select public.engage_org_timezone(${org}::uuid) as tz),
      span as (
        select d::date as day, d::date > (now() at time zone z.tz)::date - ${days}::int as current, z.tz
        from z, generate_series((now() at time zone z.tz)::date - ${2 * days - 1}::int,
                                (now() at time zone z.tz)::date, interval '1 day') as d
      ),
      scans as (
        select (q.scanned_at at time zone span_tz.tz)::date as day, count(*)::int as n
        from public.qr_scans q, (select tz from z) as span_tz
        where q.organization_id = ${org}::uuid
          and q.scanned_at >= now() - make_interval(days => ${2 * days + 1}::int)
        group by 1
      )
      select to_char(span.day, 'YYYY-MM-DD') as date, span.current,
             coalesce(s.new_customers, 0)::int as new_customers, coalesce(s.joined, 0)::int as joined,
             coalesce(s.engagements, 0)::int as engagements, coalesce(s.verified, 0)::int as verified,
             coalesce(s.rewards_claimed, 0)::int as rewards_claimed,
             coalesce(s.rewards_redeemed, 0)::int as rewards_redeemed,
             coalesce(sc.n, 0)::int as scans
      from span
      left join public.org_daily_stats s on s.organization_id = ${org}::uuid and s.day = span.day
      left join scans sc on sc.day = span.day
      order by span.day
    `);
    return r.rows;
  }

  /** Latest customer activity with masked names. Needs analytics.read (domain_events RLS). */
  private async activity(tx: Transaction, org: string) {
    const r = await tx.execute<{
      id: string;
      at: string | Date;
      type: string;
      label: string | null;
      campaign: string | null;
      reward: string | null;
    }>(sql`
      select e.id, e.occurred_at as at, e.type,
             case when e.customer_id is null then null
                  else public.engage_customer_label(e.organization_id, e.customer_id) end as label,
             c.name as campaign, rw.name as reward
      from public.domain_events e
      left join public.campaigns c on c.organization_id = e.organization_id and c.id = e.campaign_id
      left join public.rewards rw
        on rw.organization_id = e.organization_id
       and rw.id::text = e.metadata ->> 'rewardId'
      where e.organization_id = ${org}::uuid
        and e.type in ('participation.created', 'visit.verified', 'reward.claimed', 'reward.redeemed')
      order by e.occurred_at desc, e.id
      limit 15
    `);
    return r.rows.map((e) => {
      const kind = ACTIVITY_KIND[e.type]!;
      const detail =
        kind === "joined"
          ? `Joined ${e.campaign ?? "a campaign"}`
          : kind === "visit_verified"
            ? `Verified a visit${e.campaign ? ` in ${e.campaign}` : ""}`
            : kind === "reward_claimed"
              ? `Claimed ${e.reward ?? "a reward"}`
              : `Redeemed ${e.reward ?? "a reward"}`;
      return {
        id: e.id,
        at: new Date(e.at).toISOString(),
        kind,
        customerLabel: e.label ?? "A visitor",
        detail,
      };
    });
  }
}
