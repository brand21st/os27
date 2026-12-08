/*
 * Demo festival workspace. Every number is aggregated from the other demo stores (network, hunts,
 * rewards, QR codes, customers), so it agrees with the rest of the dashboard. Only the edition
 * (dates, town) and the fraud signals are seeded here. Nothing is tied to a particular festival:
 * any organisation of type "festival" gets the same views.
 */
import type {
  FestivalActivity,
  FestivalMap,
  FestivalMerchant,
  FestivalMetric,
  FestivalOverview,
  FestivalProfile,
  FraudReviewInput,
  FraudSignal,
  GiftStock,
  SponsorEngagement,
} from "./contracts";
import { DEMO_ORGS, DEMO_USER } from "./demo";
import { demoChallengeCompletions } from "./demo-challenges";
import { demoCustomers } from "./demo-customers";
import { DEMO_NOW, deriveInventory } from "./demo-rewards";
import { recordDemoAudit } from "./demo-settings";
import { demoHuntsSnapshot } from "./hunt-queries";
import { demoNetworkSnapshot } from "./network-queries";
import { demoQrSnapshot } from "./qr-queries";
import { demoState } from "./reward-queries";

const MIN = 60_000;
const iso = (t: number) => new Date(t).toISOString();
const YOU = `${DEMO_USER.firstName} ${DEMO_USER.lastName}`;

/** Edition details per demo festival. Other festival orgs fall back to a generic edition. */
const EDITIONS: Record<string, Omit<FestivalProfile, "id" | "name">> = {
  "demo-festival": { town: "Demo Town", startsAt: "2026-11-20", endsAt: "2026-12-31" },
};

export function isFestivalOrg(orgId: string) {
  return DEMO_ORGS.find((o) => o.id === orgId)?.type === "festival";
}

function profile(orgId: string): FestivalProfile {
  const org = DEMO_ORGS.find((o) => o.id === orgId);
  return {
    id: orgId,
    name: org?.name ?? "Festival",
    ...(EDITIONS[orgId] ?? { town: null, startsAt: iso(DEMO_NOW), endsAt: iso(DEMO_NOW) }),
  };
}

/* ---------- Shared lookups ---------- */

function lookups(orgId: string) {
  const { businesses, locations } = demoNetworkSnapshot(orgId);
  const hunts = demoHuntsSnapshot(orgId);
  const rewards = demoState(orgId);
  const locBusiness = new Map(locations.map((l) => [l.id, l.businessId]));
  // Ledger rows name their source as "Hunt · Checkpoint"; map that back to the business.
  const sourceBusiness = new Map<string, string>();
  for (const h of hunts)
    for (const c of h.checkpoints)
      if (c.location) sourceBusiness.set(`${h.name} · ${c.name}`, c.location.businessId);
  const sponsorOf = new Map(rewards.rewards.map((r) => [r.id, r.sponsor]));
  return { businesses, locations, hunts, rewards, locBusiness, sourceBusiness, sponsorOf };
}

const inScope = (scope: string, businessId: string | null | undefined) =>
  scope === "all" || businessId === scope;

/* ---------- Overview ---------- */

export function demoFestivalOverview(orgId: string, scope: string): FestivalOverview {
  const L = lookups(orgId);
  const all = scope === "all";
  const qr = demoQrSnapshot(orgId);
  const live = L.hunts.filter((h) => h.status === "active");
  const claimBusiness = (c: { location: { id: string } | null }) =>
    c.location ? (L.locBusiness.get(c.location.id) ?? null) : null;
  const claims = L.rewards.claims.filter((c) => all || claimBusiness(c) === scope);
  const sponsorClaims = claims.filter(
    (c) => L.sponsorOf.get(c.reward.id) && c.status !== "cancelled",
  );
  const sum = (xs: (number | null)[]) =>
    xs.some((x) => x !== null) ? xs.reduce<number>((a, x) => a + (x ?? 0), 0) : null;
  const festivalOnly = "Counted for the whole festival only";

  const metrics: FestivalMetric[] = [
    {
      key: "participants",
      value: all ? demoCustomers(orgId).length : null,
      period: "edition",
      note: all ? null : festivalOnly,
    },
    {
      key: "businesses",
      value: all ? L.businesses.filter((b) => b.status === "active").length : null,
      period: "now",
      note: all ? null : festivalOnly,
    },
    {
      key: "checkpoints",
      value: live
        .flatMap((h) => h.checkpoints)
        .filter((c) => (all ? true : c.location?.businessId === scope)).length,
      period: "now",
      note: null,
    },
    {
      key: "qrScans",
      value: sum(qr.filter((q) => inScope(scope, q.business?.id)).map((q) => q.stats.scans30d)),
      period: "30d",
      note: null,
    },
    {
      key: "verifiedVisits",
      value: sum(
        L.locations
          .filter((l) => inScope(scope, l.businessId))
          .map((l) => l.stats.verifiedVisits30d),
      ),
      period: "30d",
      note: null,
    },
    {
      key: "completedChallenges",
      value: all ? demoChallengeCompletions(orgId) : null,
      period: "edition",
      note: all ? null : festivalOnly,
    },
    {
      key: "huntCompletions",
      value: all ? sum(live.map((h) => h.stats.completions)) : null,
      period: "edition",
      note: all ? null : festivalOnly,
    },
    {
      key: "pointsDistributed",
      value: L.rewards.ledger
        .filter(
          (e) =>
            e.delta > 0 &&
            e.reason !== "claim_refund" &&
            (all || L.sourceBusiness.get(e.source) === scope),
        )
        .reduce((a, e) => a + e.delta, 0),
      period: "edition",
      note: all ? null : "Points from this merchant’s checkpoints",
    },
    {
      key: "rewardsRedeemed",
      value: claims.filter((c) => c.status === "redeemed").length,
      period: "edition",
      note: null,
    },
    {
      key: "sponsorEngagement",
      value: sponsorClaims.length,
      period: "edition",
      note: "Claims of sponsor-funded rewards",
    },
  ];

  const merchants: FestivalMerchant[] = L.businesses
    .filter((b) => b.status !== "archived")
    .map((b) => {
      const locs = L.locations.filter((l) => l.businessId === b.id);
      const bClaims = L.rewards.claims.filter((c) => claimBusiness(c) === b.id);
      return {
        businessId: b.id,
        name: b.name,
        status: b.status,
        locations: locs.length,
        checkpoints: live
          .flatMap((h) => h.checkpoints)
          .filter((c) => c.location?.businessId === b.id).length,
        qrScans30d: sum(qr.filter((q) => q.business?.id === b.id).map((q) => q.stats.scans30d)),
        verifiedVisits30d: sum(locs.map((l) => l.stats.verifiedVisits30d)),
        rewardsRedeemed: bClaims.filter((c) => c.status === "redeemed").length,
        sponsorClaims: bClaims.filter(
          (c) => L.sponsorOf.get(c.reward.id) && c.status !== "cancelled",
        ).length,
      };
    })
    .sort((a, b) => (b.verifiedVisits30d ?? 0) - (a.verifiedVisits30d ?? 0));

  const bySponsor = new Map<string, SponsorEngagement>();
  for (const r of L.rewards.rewards) {
    if (!r.sponsor) continue;
    const s = bySponsor.get(r.sponsor) ?? {
      sponsor: r.sponsor,
      rewards: [],
      claims: 0,
      redeemed: 0,
    };
    s.rewards.push({ id: r.id, name: r.name });
    for (const c of claims) {
      if (c.reward.id !== r.id || c.status === "cancelled") continue;
      s.claims++;
      if (c.status === "redeemed") s.redeemed++;
    }
    bySponsor.set(r.sponsor, s);
  }

  const activity: FestivalActivity[] = [
    ...L.rewards.ledger
      .filter((e) => e.reason === "checkpoint_verified")
      .map((e) => ({
        id: `a-${e.id}`,
        at: e.createdAt,
        kind: "checkpoint" as const,
        customerLabel: e.customer.label,
        detail: e.source,
        businessId: L.sourceBusiness.get(e.source) ?? null,
      })),
    ...L.rewards.claims.flatMap((c) => {
      const b = claimBusiness(c);
      const out: FestivalActivity[] = [];
      if (c.status !== "cancelled")
        out.push({
          id: `c-${c.id}`,
          at: c.claimedAt,
          kind: "claimed",
          customerLabel: c.customer.label,
          detail: c.reward.name,
          businessId: b,
        });
      if (c.redeemedAt)
        out.push({
          id: `r-${c.id}`,
          at: c.redeemedAt,
          kind: "redeemed",
          customerLabel: c.customer.label,
          detail: `${c.reward.name}${c.location ? ` at ${c.location.name}` : ""}`,
          businessId: b,
        });
      return out;
    }),
  ]
    .filter((a) => Date.parse(a.at) <= DEMO_NOW && (all || a.businessId === scope))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 12);

  return {
    profile: profile(orgId),
    scope,
    metrics,
    merchants,
    sponsors: [...bySponsor.values()],
    activity,
    openFraudSignals: fraud(orgId).filter(
      (f) => f.status === "open" && (all || f.business?.id === scope),
    ).length,
  };
}

/* ---------- Map ---------- */

export function demoFestivalMap(orgId: string): FestivalMap {
  const L = lookups(orgId);
  const placed = L.locations.filter((l) => l.latitude !== null && l.longitude !== null);
  return {
    pins: placed.map((l) => ({
      locationId: l.id,
      name: l.name,
      businessId: l.businessId,
      businessName: l.businessName,
      address: l.address,
      latitude: l.latitude!,
      longitude: l.longitude!,
      verifiedVisits30d: l.stats.verifiedVisits30d,
      qrScans30d: l.stats.qrScans30d,
      checkpoints: L.hunts
        .filter((h) => h.status !== "completed")
        .flatMap((h) =>
          h.checkpoints
            .filter((c) => c.location?.id === l.id)
            .map((c) => ({
              id: c.id,
              name: c.name,
              hunt: { id: h.id, name: h.name, status: h.status },
              points: c.points,
              reached: c.reached,
            })),
        ),
    })),
    unplaced: L.locations
      .filter((l) => l.latitude === null || l.longitude === null)
      .map((l) => ({ locationId: l.id, name: l.name, businessName: l.businessName })),
  };
}

/* ---------- Gifts ---------- */

export function demoGifts(orgId: string, scope: string): GiftStock[] {
  const L = lookups(orgId);
  return L.rewards.rewards
    .filter((r) => r.fulfilment === "pickup" && r.status !== "archived")
    .map((r) => {
      const inv = deriveInventory(r.total, L.rewards.claims, r.id);
      const mine = L.rewards.claims.filter((c) => c.reward.id === r.id);
      // Only hand-overs happen at a venue, so only they can be split by merchant.
      const handed = mine.filter(
        (c) =>
          c.status === "redeemed" &&
          (scope === "all" || (c.location && L.locBusiness.get(c.location.id) === scope)),
      );
      const byLoc = new Map<string, { id: string; name: string; handedOver: number }>();
      for (const c of handed) {
        if (!c.location) continue;
        const row = byLoc.get(c.location.id) ?? { ...c.location, handedOver: 0 };
        row.handedOver++;
        byLoc.set(c.location.id, row);
      }
      return {
        reward: { id: r.id, name: r.name, type: r.type },
        sponsor: r.sponsor,
        total: inv.total,
        available: inv.available,
        waiting: mine.filter((c) => c.status === "claimed" || c.status === "reserved").length,
        handedOver: handed.length,
        expired: mine.filter((c) => c.status === "expired").length,
        byLocation: [...byLoc.values()].sort((a, b) => b.handedOver - a.handedOver),
      };
    })
    .filter((g) => scope === "all" || g.handedOver > 0);
}

/* ---------- Fraud ---------- */

function metres(a: [number, number], b: [number, number]) {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b[0] - a[0]);
  const dLon = rad(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

function seedFraud(orgId: string): FraudSignal[] {
  if (!isFestivalOrg(orgId)) return [];
  const L = lookups(orgId);
  const people = demoCustomers(orgId);
  const who = (i: number) => {
    const c = people[i % Math.max(1, people.length)];
    return c ? { id: c.id, label: c.label } : null;
  };
  const loc = (id: string) => L.locations.find((l) => l.id === id);
  const biz = (id: string) => {
    const b = L.businesses.find((x) => x.id === id);
    return b ? { id: b.id, name: b.name } : null;
  };
  const out: FraudSignal[] = [];
  const at = (minutesAgo: number) => iso(DEMO_NOW - minutesAgo * MIN);

  const a = loc("loc-cafe");
  const b = loc("loc-books");
  if (a && b && a.latitude && b.latitude && a.longitude && b.longitude) {
    const d = metres([a.latitude, a.longitude], [b.latitude, b.longitude]);
    const secs = 25;
    out.push({
      id: "fr-travel",
      kind: "impossible_travel",
      severity: "high",
      detectedAt: at(35),
      customer: who(3),
      business: biz(b.businessId),
      summary: `Verified at two checkpoints ${d.toLocaleString("en-IN")} m apart in ${secs} seconds`,
      evidence: [
        `${a.name} checkpoint verified, then ${b.name} ${secs} s later`,
        `That’s about ${Math.round((d / secs) * 3.6)} km/h between the two counters`,
        "Both verifications used a staff code rather than the merchant’s screen token",
      ],
      status: "open",
      review: null,
    });
  }
  out.push(
    {
      id: "fr-device",
      kind: "shared_device",
      severity: "high",
      detectedAt: at(80),
      customer: null,
      business: null,
      summary: "6 new participants joined from one device in 9 minutes",
      evidence: [
        "Same device fingerprint for all 6 sign-ups",
        "Each account claimed Festival tote bag within 2 minutes of joining",
        "No checkpoint visits on any of the accounts",
      ],
      status: "open",
      review: null,
    },
    {
      id: "fr-rapid",
      kind: "rapid_claims",
      severity: "medium",
      detectedAt: at(190),
      customer: who(7),
      business: null,
      summary: "9 claim attempts on one reward in 2 minutes",
      evidence: [
        "1 claim succeeded; 8 were refused by the one-per-person limit",
        "Requests came from 3 different IP addresses",
      ],
      status: "open",
      review: null,
    },
    {
      id: "fr-hours",
      kind: "off_hours_redemption",
      severity: "medium",
      detectedAt: at(600),
      customer: who(11),
      business: biz("b-spice"),
      summary: "Gift handed over at 02:14, outside the stall’s opening hours",
      evidence: [
        "Redeemed with a staff code at Spice Market — Festival stall",
        "The stall’s last scan before that was at 22:40",
      ],
      status: "open",
      review: null,
    },
    {
      id: "fr-quiz",
      kind: "fast_answer",
      severity: "low",
      detectedAt: at(1500),
      customer: who(2),
      business: null,
      summary: "Answered the history quiz correctly in 2 seconds",
      evidence: ["Median time for this question is 41 seconds", "First attempt, no wrong answers"],
      status: "dismissed",
      review: {
        by: "Lakshmi Nair",
        at: at(1400),
        note: "Local history teacher, known to the team.",
      },
    },
    {
      id: "fr-device-old",
      kind: "shared_device",
      severity: "high",
      detectedAt: at(4300),
      customer: null,
      business: null,
      summary: "11 participants joined from one device in 20 minutes",
      evidence: [
        "All 11 claimed Priority entry to the lantern parade",
        "Accounts used numbered nicknames",
      ],
      status: "confirmed",
      review: {
        by: "Vivek Menon",
        at: at(4200),
        note: "Reseller collecting parade passes. Claims cancelled and stock returned.",
      },
    },
  );
  return out;
}

const fraudStore: Record<string, FraudSignal[]> = {};
const fraud = (orgId: string) => (fraudStore[orgId] ??= seedFraud(orgId));

export function demoFraudSignals(orgId: string) {
  return structuredClone(fraud(orgId));
}

let last = DEMO_NOW;
const writeTime = () => iso((last = Math.max(last + 1000, DEMO_NOW)));

export function reviewDemoFraud(orgId: string, id: string, input: FraudReviewInput) {
  const f = fraud(orgId).find((x) => x.id === id);
  if (!f) throw new Error("That signal no longer exists.");
  if (f.status !== "open")
    throw new Error(`Already reviewed by ${f.review?.by ?? "someone else"}.`);
  f.status = input.decision;
  f.review = { by: YOU, at: writeTime(), note: input.note.trim() };
  recordDemoAudit(orgId, {
    action: input.decision === "confirmed" ? "fraud.confirmed" : "fraud.dismissed",
    category: "festival",
    summary: `${input.decision === "confirmed" ? "Confirmed" : "Dismissed"} a fraud signal: ${f.summary}`,
    target: f.customer
      ? { type: "customer", id: f.customer.id, name: f.customer.label }
      : undefined,
  });
  return structuredClone(f);
}
