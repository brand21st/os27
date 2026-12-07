/*
 * Demo roll-ups for a single location or business, built from the other demo stores so the
 * numbers agree with the QR, hunt, reward and coupon pages. Read-only.
 */
import type { BusinessActivity, LocationActivity, PlaceCustomers } from "./contracts";
import { demoCouponRedemptions, demoCouponsSnapshot } from "./coupon-queries";
import { demoHuntsSnapshot } from "./hunt-queries";
import { demoNetworkSnapshot } from "./network-queries";
import { demoQrSnapshot } from "./qr-queries";
import { demoState as demoRewards } from "./reward-queries";

const RECENT = 10;

function pickupsAt(orgId: string, locationIds: Set<string>) {
  return demoRewards(orgId)
    .claims.filter(
      (c) =>
        c.status === "redeemed" && c.redeemedAt && c.location && locationIds.has(c.location.id),
    )
    .sort((a, b) => b.redeemedAt!.localeCompare(a.redeemedAt!));
}

function couponUsesAt(orgId: string, locationIds: Set<string>) {
  return demoCouponRedemptions(orgId)
    .filter((r) => r.location && locationIds.has(r.location.id))
    .sort((a, b) => b.redeemedAt.localeCompare(a.redeemedAt));
}

function customersAt(orgId: string, locationIds: Set<string>): PlaceCustomers {
  const seen = new Map<string, PlaceCustomers["top"][number]>();
  const add = (customer: { id: string; label: string }, at: string) => {
    const c = seen.get(customer.id);
    if (!c) seen.set(customer.id, { ...customer, visits: 1, lastSeenAt: at });
    else {
      c.visits += 1;
      if (at > c.lastSeenAt) c.lastSeenAt = at;
    }
  };
  for (const c of pickupsAt(orgId, locationIds)) add(c.customer, c.redeemedAt!);
  for (const r of couponUsesAt(orgId, locationIds)) add(r.customer, r.redeemedAt);
  const all = [...seen.values()].sort(
    (a, b) => b.visits - a.visits || b.lastSeenAt.localeCompare(a.lastSeenAt),
  );
  return { total: all.length, top: all.slice(0, 5) };
}

export function demoLocationActivity(orgId: string, id: string): LocationActivity {
  const here = new Set([id]);
  const pickups = pickupsAt(orgId, here);
  const uses = couponUsesAt(orgId, here);
  return {
    qrCodes: demoQrSnapshot(orgId)
      .filter((q) => q.location?.id === id)
      .map((q) => ({
        id: q.id,
        name: q.label,
        type: q.type,
        scans: q.stats.scans30d,
        status: q.status,
      })),
    checkpoints: demoHuntsSnapshot(orgId).flatMap((h) =>
      h.checkpoints
        .filter((c) => c.location?.id === id)
        .map((c) => ({
          id: c.id,
          name: c.name,
          points: c.points,
          reached: c.reached,
          hunt: { id: h.id, name: h.name, status: h.status },
        })),
    ),
    rewards: demoRewards(orgId)
      .rewards.filter((r) => r.status !== "archived" && r.redeemAt.some((l) => l.id === id))
      .map((r) => ({ id: r.id, name: r.name, status: r.status })),
    pickups: {
      total: pickups.length,
      items: pickups.slice(0, RECENT).map((c) => ({
        id: c.id,
        reward: { id: c.reward.id, name: c.reward.name },
        customer: c.customer,
        redeemedAt: c.redeemedAt!,
        verifiedBy: c.verifiedBy,
      })),
    },
    couponUses: {
      total: uses.length,
      items: uses.slice(0, RECENT).map((r) => ({
        coupon: r.coupon,
        code: r.code,
        customer: r.customer,
        redeemedAt: r.redeemedAt,
      })),
    },
    customers: customersAt(orgId, here),
  };
}

export function demoBusinessActivity(orgId: string, id: string): BusinessActivity {
  const locs = new Set(
    demoNetworkSnapshot(orgId)
      .locations.filter((l) => l.businessId === id)
      .map((l) => l.id),
  );
  return {
    rewards: demoRewards(orgId)
      .rewards.filter((r) => r.status !== "archived")
      .map((r) => ({
        id: r.id,
        name: r.name,
        status: r.status,
        locations: r.redeemAt.filter((l) => locs.has(l.id)).length,
      }))
      .filter((r) => r.locations > 0),
    coupons: demoCouponsSnapshot(orgId)
      .filter((c) => c.businesses === "all" || c.businesses.some((b) => b.id === id))
      .map((c) => ({
        id: c.id,
        name: c.name,
        code: c.code,
        status: c.status,
        scope: c.businesses === "all" ? ("all" as const) : ("business" as const),
      })),
    customers: customersAt(orgId, locs),
  };
}
