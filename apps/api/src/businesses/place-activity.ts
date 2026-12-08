import type { Transaction } from "@engage/database";
import { type SQL, sql } from "drizzle-orm";

// Read-only roll-ups for the location and business pages. Every query runs inside the
// caller's tenant transaction, so row-level security decides which rows each list may show
// (business staff see their own locations' pickups and visits, reward readers see rewards
// and coupons, and so on). Customer names come back masked.

const RECENT = 10;
const TOP_CUSTOMERS = 5;

/** Matches `PlaceCustomers` in apps/web/lib/dashboard/contracts.ts. */
export interface PlaceCustomers {
  total: number;
  top: { id: string; label: string; visits: number; lastSeenAt: string }[];
}

/** Matches `LocationActivity` in apps/web/lib/dashboard/contracts.ts. */
export interface LocationActivity {
  qrCodes: { id: string; name: string; type: string; scans: number | null; status: string }[];
  /** Treasure-hunt checkpoints. Hunts aren't served by the API yet, so this stays empty. */
  checkpoints: never[];
  rewards: { id: string; name: string; status: string }[];
  pickups: {
    total: number;
    items: {
      id: string;
      reward: { id: string; name: string };
      customer: { id: string; label: string };
      redeemedAt: string;
      verifiedBy: string | null;
    }[];
  };
  couponUses: {
    total: number;
    items: {
      coupon: { id: string; name: string };
      code: string;
      customer: { id: string; label: string } | null;
      redeemedAt: string;
    }[];
  };
  customers: PlaceCustomers;
}

/** Matches `BusinessActivity` in apps/web/lib/dashboard/contracts.ts. */
export interface BusinessActivity {
  rewards: { id: string; name: string; status: string; locations: number }[];
  coupons: { id: string; name: string; code: string; status: string; scope: "all" | "business" }[];
  customers: PlaceCustomers;
}

const iso = (v: string | Date) => new Date(v).toISOString();

async function rows<T>(tx: Transaction, query: SQL) {
  const r = await tx.execute<T & Record<string, unknown>>(query);
  return r.rows as T[];
}

/**
 * Customers seen at any of the given locations: verified visits, check-ins, reward pickups
 * and coupon uses each count as one visit.
 */
async function customersAt(tx: Transaction, org: string, at: SQL): Promise<PlaceCustomers> {
  const seen = sql`
    select v.customer_id, v.verified_at as at from public.visits v
      where v.organization_id = ${org} and v.location_id in (${at})
    union all
    select ci.customer_id, ci.created_at from public.check_ins ci
      where ci.organization_id = ${org} and ci.location_id in (${at})
    union all
    select rc.customer_id, rc.redeemed_at from public.reward_claims rc
      where rc.organization_id = ${org} and rc.status = 'redeemed'
        and rc.redeemed_location_id in (${at})
    union all
    select cr.customer_id, cr.redeemed_at from public.coupon_redemptions cr
      where cr.organization_id = ${org} and cr.customer_id is not null
        and cr.location_id in (${at})`;
  const list = await rows<{
    id: string;
    label: string | null;
    visits: number;
    last_seen_at: string;
    total: number;
  }>(
    tx,
    sql`
      with seen as (${seen}),
      per as (
        select customer_id, count(*)::int as visits, max(at) as last_seen_at
        from seen group by customer_id
      )
      select per.customer_id as id,
             public.engage_customer_label(${org}, per.customer_id) as label,
             per.visits, per.last_seen_at,
             (select count(*)::int from per) as total
      from per
      order by per.visits desc, per.last_seen_at desc, per.customer_id
      limit ${TOP_CUSTOMERS}`,
  );
  return {
    total: list[0]?.total ?? 0,
    top: list.map((c) => ({
      id: c.id,
      label: c.label ?? "Customer",
      visits: c.visits,
      lastSeenAt: iso(c.last_seen_at),
    })),
  };
}

export async function locationActivity(
  tx: Transaction,
  org: string,
  locationId: string,
): Promise<LocationActivity> {
  const qrCodes = await rows<{
    id: string;
    name: string;
    type: string;
    status: string;
    scans: number;
  }>(
    tx,
    sql`
      select q.id, q.label as name, q.type, q.status,
             (select count(*)::int from public.qr_scans s
              where s.organization_id = q.organization_id and s.qr_code_id = q.id
                and s.scanned_at > now() - interval '30 days') as scans
      from public.qr_codes q
      left join public.checkpoints cp
        on cp.organization_id = q.organization_id and cp.id = q.checkpoint_id
      where q.organization_id = ${org}
        and (q.location_id = ${locationId} or cp.location_id = ${locationId})
      order by q.created_at desc
      limit 50`,
  );

  const rewards = await rows<{ id: string; name: string; status: string }>(
    tx,
    sql`
      select r.id, r.name, r.status
      from public.rewards r
      join public.reward_locations rl
        on rl.organization_id = r.organization_id and rl.reward_id = r.id
      where r.organization_id = ${org} and rl.location_id = ${locationId}
        and r.status <> 'archived'
      order by r.name`,
  );

  const pickups = await rows<{
    id: string;
    reward_id: string;
    reward_name: string;
    customer_id: string;
    customer_label: string | null;
    redeemed_at: string;
    verified_by: string | null;
    total: number;
  }>(
    tx,
    sql`
      select rc.id, r.id as reward_id, r.name as reward_name, rc.customer_id,
             public.engage_customer_label(rc.organization_id, rc.customer_id) as customer_label,
             rc.redeemed_at,
             case when rc.redeemed_by is not null
                  then public.engage_staff_label(rc.organization_id, rc.redeemed_by) end
               as verified_by,
             count(*) over ()::int as total
      from public.reward_claims rc
      join public.rewards r on r.organization_id = rc.organization_id and r.id = rc.reward_id
      where rc.organization_id = ${org} and rc.status = 'redeemed'
        and rc.redeemed_location_id = ${locationId}
      order by rc.redeemed_at desc, rc.id
      limit ${RECENT}`,
  );

  const uses = await rows<{
    id: string;
    coupon_id: string;
    coupon_name: string;
    code: string;
    customer_id: string | null;
    customer_label: string | null;
    redeemed_at: string;
    total: number;
  }>(
    tx,
    sql`
      select cr.id, c.id as coupon_id, c.name as coupon_name, cr.code, cr.customer_id,
             case when cr.customer_id is not null
                  then public.engage_customer_label(cr.organization_id, cr.customer_id) end
               as customer_label,
             cr.redeemed_at,
             count(*) over ()::int as total
      from public.coupon_redemptions cr
      join public.coupons c on c.organization_id = cr.organization_id and c.id = cr.coupon_id
      where cr.organization_id = ${org} and cr.location_id = ${locationId}
      order by cr.redeemed_at desc, cr.id
      limit ${RECENT}`,
  );

  return {
    qrCodes,
    checkpoints: [],
    rewards,
    pickups: {
      total: pickups[0]?.total ?? 0,
      items: pickups.map((p) => ({
        id: p.id,
        reward: { id: p.reward_id, name: p.reward_name },
        customer: { id: p.customer_id, label: p.customer_label ?? "Customer" },
        redeemedAt: iso(p.redeemed_at),
        verifiedBy: p.verified_by,
      })),
    },
    couponUses: {
      total: uses[0]?.total ?? 0,
      items: uses.map((u) => ({
        coupon: { id: u.coupon_id, name: u.coupon_name },
        code: u.code,
        customer: u.customer_id
          ? { id: u.customer_id, label: u.customer_label ?? "Customer" }
          : null,
        redeemedAt: iso(u.redeemed_at),
      })),
    },
    customers: await customersAt(tx, org, sql`${locationId}::uuid`),
  };
}

export async function businessActivity(
  tx: Transaction,
  org: string,
  businessId: string,
): Promise<BusinessActivity> {
  const locationsOf = sql`
    select l.id from public.locations l
    where l.organization_id = ${org} and l.business_id = ${businessId}`;

  const rewards = await rows<{ id: string; name: string; status: string; locations: number }>(
    tx,
    sql`
      select r.id, r.name, r.status, count(*)::int as locations
      from public.rewards r
      join public.reward_locations rl
        on rl.organization_id = r.organization_id and rl.reward_id = r.id
      where r.organization_id = ${org} and r.status <> 'archived'
        and rl.location_id in (${locationsOf})
      group by r.id
      order by r.name`,
  );

  const coupons = await rows<{
    id: string;
    name: string;
    code: string;
    status: string;
    all_businesses: boolean;
  }>(
    tx,
    sql`
      select c.id, c.name, c.code, c.status, c.all_businesses
      from public.coupons c
      where c.organization_id = ${org}
        and (c.all_businesses or exists (
          select 1 from public.coupon_businesses cb
          where cb.coupon_id = c.id and cb.business_id = ${businessId}))
      order by (c.status = 'ended'), c.created_at desc
      limit 50`,
  );

  return {
    rewards,
    coupons: coupons.map((c) => ({
      id: c.id,
      name: c.name,
      code: c.code,
      status: c.status,
      scope: c.all_businesses ? "all" : "business",
    })),
    customers: await customersAt(tx, org, locationsOf),
  };
}
