/**
 * DEMO MODE FIXTURES — rewards, claims and the points ledger. Illustrative only; never sent
 * to the API. Claims and ledger rows are generated from a fixed seed so that every count on
 * screen adds up: inventory is derived from claims, and balances from the ledger.
 */
import type {
  ClaimStatus,
  EligibilityRule,
  LedgerEntry,
  Reward,
  RewardClaim,
  RewardInventory,
} from "./contracts";

type Loc = { id: string; name: string };
const LOC: Record<string, Loc> = {
  cafe: { id: "loc-cafe", name: "Corner Café" },
  books: { id: "loc-books", name: "Hilltop Books" },
  spice1: { id: "loc-spice-1", name: "Spice Market — Main" },
  spice2: { id: "loc-spice-2", name: "Spice Market — Festival stall" },
  main: { id: "loc-main", name: "Main Street Store" },
  mall: { id: "loc-mall", name: "City Mall Kiosk" },
};

const STAFF: Record<string, string[]> = {
  "loc-cafe": ["Meera", "Joseph"],
  "loc-books": ["Anand"],
  "loc-spice-1": ["Fathima", "Ravi"],
  "loc-spice-2": ["Sana"],
  "loc-main": ["Deepa", "Arjun"],
  "loc-mall": ["Nikhil"],
};

const rule = (r: Partial<EligibilityRule> & Pick<EligibilityRule, "type">): EligibilityRule => ({
  min: null,
  days: null,
  refId: null,
  refName: null,
  ...r,
});

type Seed = Omit<Reward, "inventory"> & { total: number | null };
type Counts = Record<ClaimStatus, number>;

const base = {
  description: "",
  pointsCost: 0,
  discount: null,
  pointsAmount: null,
  sponsor: null,
  redeemAt: [] as Loc[],
  perCustomerLimit: 1,
  claimValidDays: 7,
  validFrom: null,
  validUntil: null,
  updatedAt: "2026-12-04",
};

const SEEDS: Record<string, { reward: Seed; counts: Counts }[]> = {
  "demo-festival": [
    {
      reward: {
        ...base,
        id: "r-tote",
        name: "Festival tote bag",
        description: "Canvas tote with the festival print. Collect at the counter.",
        type: "physical_gift",
        status: "active",
        fulfilment: "pickup",
        redeemAt: [LOC.books, LOC.cafe],
        validFrom: "2026-11-20",
        validUntil: "2026-12-31",
        eligibility: {
          match: "all",
          rules: [rule({ type: "hunt_completed", refId: "h-town", refName: "Town Treasure Hunt" })],
        },
        total: 500,
      },
      counts: { reserved: 3, claimed: 61, redeemed: 212, expired: 14, cancelled: 5 },
    },
    {
      reward: {
        ...base,
        id: "r-coffee",
        name: "₹50 off at Corner Café",
        description: "On any order of ₹200 or more.",
        type: "discount_coupon",
        status: "active",
        pointsCost: 150,
        discount: { kind: "amount", value: 50, minSpend: 200 },
        fulfilment: "pickup",
        redeemAt: [LOC.cafe],
        perCustomerLimit: 2,
        claimValidDays: 14,
        eligibility: {
          match: "all",
          rules: [rule({ type: "verified_visits", min: 2, days: 30 })],
        },
        total: 300,
      },
      counts: { reserved: 2, claimed: 38, redeemed: 140, expired: 20, cancelled: 3 },
    },
    {
      reward: {
        ...base,
        id: "r-wallpaper",
        name: "Festival wallpaper pack",
        description: "Six phone wallpapers from this year’s lantern artists.",
        type: "digital",
        status: "active",
        fulfilment: "digital",
        eligibility: {
          match: "all",
          rules: [rule({ type: "campaign_joined", refId: "c1", refName: "Town Treasure Hunt" })],
        },
        total: null,
      },
      counts: { reserved: 0, claimed: 0, redeemed: 420, expired: 0, cancelled: 0 },
    },
    {
      reward: {
        ...base,
        id: "r-bonus",
        name: "200 bonus points",
        description: "Added to the wallet straight away.",
        type: "points",
        status: "active",
        pointsAmount: 200,
        fulfilment: "automatic",
        eligibility: {
          match: "any",
          rules: [
            rule({ type: "unique_businesses", min: 3 }),
            rule({ type: "verified_purchases", min: 2, days: 14 }),
          ],
        },
        total: null,
      },
      counts: { reserved: 0, claimed: 0, redeemed: 160, expired: 0, cancelled: 0 },
    },
    {
      reward: {
        ...base,
        id: "r-ride",
        name: "Free ride home",
        description: "One ride up to ₹150 within town, sponsored by City Cabs.",
        type: "sponsor",
        status: "paused",
        pointsCost: 300,
        sponsor: "City Cabs",
        fulfilment: "digital",
        claimValidDays: 3,
        eligibility: {
          match: "all",
          rules: [rule({ type: "loyalty_tier", refId: "gold", refName: "Gold" })],
        },
        total: 200,
      },
      counts: { reserved: 0, claimed: 12, redeemed: 44, expired: 6, cancelled: 1 },
    },
    {
      reward: {
        ...base,
        id: "r-priority",
        name: "Priority entry to the lantern parade",
        description: "Skip the queue at the parade enclosure.",
        type: "loyalty_benefit",
        status: "draft",
        fulfilment: "pickup",
        redeemAt: [LOC.spice2],
        eligibility: {
          match: "all",
          rules: [rule({ type: "loyalty_tier", refId: "silver", refName: "Silver" })],
        },
        total: 150,
        updatedAt: "2026-12-06",
      },
      counts: { reserved: 0, claimed: 0, redeemed: 0, expired: 0, cancelled: 0 },
    },
  ],
  "demo-retail": [
    {
      reward: {
        ...base,
        id: "r-members",
        name: "15% members’ discount",
        description: "Off one full-price purchase.",
        type: "discount_coupon",
        status: "active",
        discount: { kind: "percent", value: 15, minSpend: null },
        fulfilment: "pickup",
        redeemAt: [LOC.main, LOC.mall],
        claimValidDays: 30,
        eligibility: {
          match: "all",
          rules: [rule({ type: "verified_purchases", min: 3, days: 90 })],
        },
        total: null,
      },
      counts: { reserved: 0, claimed: 30, redeemed: 88, expired: 9, cancelled: 0 },
    },
    {
      reward: {
        ...base,
        id: "r-bag",
        name: "Reusable shopping bag",
        type: "physical_gift",
        status: "active",
        pointsCost: 400,
        fulfilment: "pickup",
        redeemAt: [LOC.mall],
        eligibility: { match: "all", rules: [] },
        total: 250,
      },
      counts: { reserved: 2, claimed: 17, redeemed: 61, expired: 0, cancelled: 2 },
    },
  ],
};

/* ---------- Deterministic generation ---------- */

function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = [
  "Anita",
  "Rahul",
  "Fathima",
  "Vivek",
  "Sneha",
  "Arun",
  "Divya",
  "Joseph",
  "Priya",
  "Nikhil",
  "Lakshmi",
  "Faisal",
  "Meera",
  "Sanjay",
  "Aisha",
  "Kiran",
  "Neha",
  "Rohan",
  "Shalini",
  "Manu",
  "Teresa",
  "Ajay",
  "Gopika",
  "Hari",
  "Irfan",
  "Jaya",
  "Kavya",
  "Liya",
  "Mohan",
  "Nisha",
];
const INITIALS = "ABCDGHJKMNPRSTV".split("");
const POOL = FIRST.length * INITIALS.length; // 450 distinct labels

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);
const iso = (t: number) => new Date(t).toISOString();

function customer(org: string, n: number) {
  const i = n % POOL;
  return {
    id: `${org === "demo-retail" ? "cr" : "cf"}-${i + 1}`,
    label: `${FIRST[i % FIRST.length]} ${INITIALS[Math.floor(i / FIRST.length)]}.`,
  };
}

const CANCEL_REASONS = ["Customer asked to cancel", "Duplicate claim", "Item out of stock"];

function claimsFor(org: string, seed: Seed, counts: Counts, offset: number): RewardClaim[] {
  const rand = rng(offset * 7919 + 17);
  const out: RewardClaim[] = [];
  let n = 0;
  const auto = seed.fulfilment !== "pickup";
  const order: ClaimStatus[] = ["reserved", "claimed", "redeemed", "expired", "cancelled"];
  for (const status of order) {
    for (let k = 0; k < counts[status]; k++, n++) {
      const who = customer(org, offset * 37 + n);
      let claimedAt: number;
      let expiresAt: number | null = null;
      let redeemedAt: number | null = null;
      if (status === "reserved") {
        claimedAt = NOW - Math.floor(rand() * 10 + 1) * 60_000;
        expiresAt = claimedAt + 15 * 60_000;
      } else if (status === "claimed") {
        claimedAt = NOW - Math.floor(rand() * seed.claimValidDays * 0.9 * DAY) - 3_600_000;
        expiresAt = claimedAt + seed.claimValidDays * DAY;
      } else if (status === "expired") {
        claimedAt = NOW - (seed.claimValidDays + 1 + Math.floor(rand() * 10)) * DAY;
        expiresAt = claimedAt + seed.claimValidDays * DAY;
      } else {
        claimedAt = NOW - Math.floor(rand() * 20 * DAY) - 3_600_000;
        if (!auto) expiresAt = claimedAt + seed.claimValidDays * DAY;
        if (status === "redeemed")
          // Picked up within 3 days of claiming, but never after "now" (recent claims
          // squeeze into the time left rather than all landing on the same minute).
          redeemedAt = auto
            ? claimedAt
            : claimedAt +
              600_000 +
              Math.floor(rand() * Math.min(3 * DAY, NOW - 660_000 - claimedAt));
      }
      const loc =
        status === "redeemed" && seed.redeemAt.length
          ? seed.redeemAt[n % seed.redeemAt.length]
          : null;
      // Rotate staff per visit to this location, not per claim, so it doesn't sync with `loc`.
      const turn = Math.floor(n / Math.max(1, seed.redeemAt.length));
      const staff = loc ? STAFF[loc.id]?.[turn % (STAFF[loc.id]?.length ?? 1)] : null;
      out.push({
        id: `cl-${seed.id.slice(2)}-${n + 1}`,
        reward: { id: seed.id, name: seed.name, type: seed.type },
        customer: who,
        status,
        pointsSpent: status === "cancelled" ? 0 : seed.pointsCost,
        claimedAt: iso(claimedAt),
        expiresAt: expiresAt ? iso(expiresAt) : null,
        redeemedAt: redeemedAt ? iso(redeemedAt) : null,
        location: loc,
        verifiedBy: staff ?? null,
        method:
          status !== "redeemed"
            ? null
            : auto
              ? "automatic"
              : rand() < 0.85
                ? "token_scan"
                : "staff_code",
        cancelledReason: status === "cancelled" ? CANCEL_REASONS[n % CANCEL_REASONS.length] : null,
      });
    }
  }
  return out;
}

const EARN_SOURCES: Record<
  string,
  { reason: "checkpoint_verified" | "campaign_rule"; source: string; pts: number }[]
> = {
  "demo-festival": [
    { reason: "checkpoint_verified", source: "Town Treasure Hunt · Café counter", pts: 100 },
    { reason: "checkpoint_verified", source: "Town Treasure Hunt · Reading room", pts: 100 },
    { reason: "checkpoint_verified", source: "Town Treasure Hunt · Tea stall", pts: 150 },
    {
      reason: "checkpoint_verified",
      source: "Town Treasure Hunt · Festival history quiz",
      pts: 50,
    },
    { reason: "campaign_rule", source: "Town Treasure Hunt · Completion bonus", pts: 200 },
  ],
  "demo-retail": [
    { reason: "campaign_rule", source: "Scan & Win Weekend · Verified visit", pts: 50 },
    { reason: "campaign_rule", source: "Customer Loyalty · Purchase over ₹1,000", pts: 120 },
    { reason: "checkpoint_verified", source: "Mall to Main Street Trail · Mall kiosk", pts: 100 },
  ],
};

function ledgerFor(org: string, claims: RewardClaim[], rewards: Seed[]): LedgerEntry[] {
  const rand = rng(org.length * 104729);
  type Ev = Omit<LedgerEntry, "id" | "balanceAfter"> & { t: number };
  const byCustomer = new Map<string, { label: string; events: Ev[] }>();
  const push = (c: { id: string; label: string }, e: Omit<Ev, "customer">) => {
    const entry = byCustomer.get(c.id) ?? { label: c.label, events: [] };
    entry.events.push({ ...e, customer: c });
    byCustomer.set(c.id, entry);
  };
  const pointsReward = new Map(rewards.filter((r) => r.type === "points").map((r) => [r.id, r]));

  for (const c of claims) {
    const t = Date.parse(c.claimedAt);
    const cost = rewards.find((r) => r.id === c.reward.id)?.pointsCost ?? 0;
    if (cost > 0) {
      push(c.customer, {
        delta: -cost,
        reason: "reward_claim",
        source: c.reward.name,
        createdAt: c.claimedAt,
        t,
      });
      if (c.status === "cancelled")
        push(c.customer, {
          delta: cost,
          reason: "claim_refund",
          source: `${c.reward.name} · ${c.cancelledReason}`,
          createdAt: iso(t + 3_600_000),
          t: t + 3_600_000,
        });
    }
    const pr = pointsReward.get(c.reward.id);
    if (pr && c.status === "redeemed")
      push(c.customer, {
        delta: pr.pointsAmount ?? 0,
        reason: "points_reward",
        source: pr.name,
        createdAt: c.claimedAt,
        t,
      });
  }
  // Earnings: before any spending, enough to cover it, plus a few recent ones.
  const sources = EARN_SOURCES[org] ?? [];
  const everyone = new Set([...byCustomer.keys()]);
  for (let i = 0; i < 120; i++) everyone.add(customer(org, 300 + i).id);
  everyone.add(customer(org, 4).id).add(customer(org, 11).id);
  for (const id of everyone) {
    const n = Number(id.split("-")[1]) - 1;
    const who = customer(org, n);
    const events = byCustomer.get(id)?.events ?? [];
    const spend = events.filter((e) => e.delta < 0).reduce((a, e) => a - e.delta, 0);
    const first = Math.min(NOW, ...events.map((e) => e.t));
    let earned = 0;
    let k = 0;
    while (earned < spend + 50 || k < 2) {
      const s = sources[(n + k) % sources.length];
      const t = first - (k + 1) * (DAY / 3) - Math.floor(rand() * DAY);
      push(who, { delta: s.pts, reason: s.reason, source: s.source, createdAt: iso(t), t });
      earned += s.pts;
      k++;
    }
    if (rand() < 0.4) {
      const s = sources[(n + 3) % sources.length];
      const t = NOW - Math.floor(rand() * 2 * DAY) - 600_000;
      push(who, { delta: s.pts, reason: s.reason, source: s.source, createdAt: iso(t), t });
    }
  }
  // Two support adjustments, so the reason shows up in filters.
  const adj = [customer(org, 4), customer(org, 11)];
  // Placed after every earning, so the balance can't dip below zero.
  push(adj[0], {
    delta: -50,
    reason: "adjustment",
    source: "Duplicate checkpoint scan reversed · by Org admin",
    createdAt: iso(NOW - 3_600_000),
    t: NOW - 3_600_000,
  });
  push(adj[1], {
    delta: 50,
    reason: "adjustment",
    source: "Goodwill credit after app outage · by Org admin",
    createdAt: iso(NOW - 3 * DAY),
    t: NOW - 3 * DAY,
  });

  const out: LedgerEntry[] = [];
  for (const [, { events }] of byCustomer) {
    events.sort((a, b) => a.t - b.t);
    let bal = 0;
    for (const e of events) {
      bal += e.delta;
      const { t, ...rest } = e;
      void t;
      out.push({ ...rest, id: "", balanceAfter: bal });
    }
  }
  out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  out.forEach((e, i) => (e.id = `le-${out.length - i}`));
  return out;
}

export function deriveInventory(
  total: number | null,
  claims: RewardClaim[],
  rewardId: string,
): RewardInventory {
  let reserved = 0;
  let claimed = 0;
  let redeemed = 0;
  for (const c of claims) {
    if (c.reward.id !== rewardId) continue;
    if (c.status === "reserved") reserved++;
    else if (c.status === "claimed") claimed++;
    else if (c.status === "redeemed") redeemed++;
  }
  return {
    total,
    available: total === null ? null : total - reserved - claimed - redeemed,
    reserved,
    claimed,
    redeemed,
  };
}

export interface DemoRewardsState {
  rewards: (Omit<Reward, "inventory"> & { total: number | null })[];
  claims: RewardClaim[];
  ledger: LedgerEntry[];
}

export function buildDemoRewards(): Record<string, DemoRewardsState> {
  const out: Record<string, DemoRewardsState> = {};
  for (const [org, seeds] of Object.entries(SEEDS)) {
    const claims = seeds.flatMap((s, i) => claimsFor(org, s.reward, s.counts, i + 1));
    claims.sort((a, b) => b.claimedAt.localeCompare(a.claimedAt));
    const rewards = seeds.map((s) => s.reward);
    out[org] = { rewards, claims, ledger: ledgerFor(org, claims, rewards) };
  }
  return out;
}

export const DEMO_NOW = NOW;
