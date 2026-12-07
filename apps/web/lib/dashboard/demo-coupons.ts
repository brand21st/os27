/**
 * DEMO MODE FIXTURES — coupons and the loyalty programme. Illustrative only; never sent to
 * the API. Coupons issued by a reward are built from that reward's claims, and loyalty
 * member counts from the points ledger, so the numbers agree with the Rewards pages.
 */
import type {
  CouponCode,
  CouponSummary,
  LedgerEntry,
  LoyaltyProgram,
  RewardClaim,
} from "./contracts";
import { DEMO_NOW } from "./demo-rewards";

const DAY = 86_400_000;
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I

function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeCode(prefix: string, rand: () => number) {
  let s = "";
  for (let i = 0; i < 6; i++) s += ALPHABET[Math.floor(rand() * ALPHABET.length)];
  return `${prefix}-${s}`;
}

const iso = (t: number) => new Date(t).toISOString();

/* ---------- Coupons ---------- */

type Seed = Omit<CouponSummary, "stats"> & {
  /** Manual coupons: how many uses or codes to generate. */
  gen?: { issued: number; redeemed: number; expired: number; days: number };
  locations: { id: string; name: string; staff: string[] }[];
};

const LOCS = {
  cafe: { id: "loc-cafe", name: "Corner Café", staff: ["Meera", "Joseph"] },
  books: { id: "loc-books", name: "Hilltop Books", staff: ["Anand"] },
  spice1: { id: "loc-spice-1", name: "Spice Market — Main", staff: ["Fathima", "Ravi"] },
  spice2: { id: "loc-spice-2", name: "Spice Market — Festival stall", staff: ["Sana"] },
  main: { id: "loc-main", name: "Main Street Store", staff: ["Deepa", "Arjun"] },
  mall: { id: "loc-mall", name: "City Mall Kiosk", staff: ["Nikhil"] },
};

const SEEDS: Record<string, Seed[]> = {
  "demo-festival": [
    {
      id: "cp-cafe",
      name: "₹50 off at Corner Café",
      kind: "single_use",
      code: "CAFE50",
      source: { kind: "reward", id: "r-coffee", name: "₹50 off at Corner Café" },
      discount: { kind: "amount", value: 50, minSpend: 200 },
      businesses: [{ id: "b-cafe", name: "Corner Café" }],
      campaign: null,
      status: "active",
      validFrom: null,
      validUntil: null,
      usageLimit: null,
      perCustomer: 2,
      createdAt: "2026-11-18",
      locations: [LOCS.cafe],
    },
    {
      id: "cp-lantern",
      name: "Lantern night 10% off",
      kind: "shared",
      code: "LANTERN10",
      source: { kind: "manual" },
      discount: { kind: "percent", value: 10, minSpend: null },
      businesses: "all",
      campaign: { id: "c1", name: "Town Treasure Hunt" },
      status: "active",
      validFrom: "2026-11-20",
      validUntil: "2026-12-31",
      usageLimit: 1000,
      perCustomer: 1,
      createdAt: "2026-11-15",
      gen: { issued: 384, redeemed: 384, expired: 0, days: 17 },
      locations: [LOCS.cafe, LOCS.books, LOCS.spice1, LOCS.spice2],
    },
    {
      id: "cp-spice",
      name: "Spice Market flyer codes",
      kind: "single_use",
      code: "SPICE",
      source: { kind: "manual" },
      discount: { kind: "percent", value: 15, minSpend: 300 },
      businesses: [{ id: "b-spice", name: "Spice Market" }],
      campaign: null,
      status: "active",
      validFrom: "2026-11-25",
      validUntil: "2027-01-15",
      usageLimit: null,
      perCustomer: 1,
      createdAt: "2026-11-24",
      gen: { issued: 200, redeemed: 57, expired: 0, days: 12 },
      locations: [LOCS.spice1, LOCS.spice2],
    },
    {
      id: "cp-diwali",
      name: "Diwali weekend ₹25 off",
      kind: "shared",
      code: "DIWALI25",
      source: { kind: "manual" },
      discount: { kind: "amount", value: 25, minSpend: 150 },
      businesses: "all",
      campaign: null,
      status: "ended",
      validFrom: "2026-11-07",
      validUntil: "2026-11-10",
      usageLimit: 300,
      perCustomer: 1,
      createdAt: "2026-11-01",
      gen: { issued: 212, redeemed: 212, expired: 0, days: 4 },
      locations: [LOCS.cafe, LOCS.books, LOCS.spice1],
    },
  ],
  "demo-retail": [
    {
      id: "cp-members",
      name: "15% members’ discount",
      kind: "single_use",
      code: "MEMBER15",
      source: { kind: "reward", id: "r-members", name: "15% members’ discount" },
      discount: { kind: "percent", value: 15, minSpend: null },
      businesses: [
        { id: "b-main", name: "Main Street Store" },
        { id: "b-mall", name: "City Mall Kiosk" },
      ],
      campaign: null,
      status: "active",
      validFrom: null,
      validUntil: null,
      usageLimit: null,
      perCustomer: 1,
      createdAt: "2026-10-30",
      locations: [LOCS.main, LOCS.mall],
    },
    {
      id: "cp-weekend",
      name: "Weekend 20% over ₹1,000",
      kind: "shared",
      code: "WEEKEND20",
      source: { kind: "manual" },
      discount: { kind: "percent", value: 20, minSpend: 1000 },
      businesses: "all",
      campaign: { id: "c2", name: "Scan & Win Weekend" },
      status: "paused",
      validFrom: "2026-11-01",
      validUntil: "2026-12-31",
      usageLimit: null,
      perCustomer: 2,
      createdAt: "2026-10-28",
      gen: { issued: 143, redeemed: 143, expired: 0, days: 30 },
      locations: [LOCS.main, LOCS.mall],
    },
  ],
};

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
];
const INITIALS = "ABCDGHJKMNPRSTV".split("");

function generated(org: string, s: Seed, n: number): CouponCode[] {
  const rand = rng(n * 104_729 + s.code.length);
  const g = s.gen!;
  const out: CouponCode[] = [];
  const created = Date.parse(`${s.createdAt}T09:00:00Z`);
  // Uses fall inside the coupon's validity window, ending today or on its last day.
  const end = Math.min(
    DEMO_NOW - 60_000,
    s.validUntil ? Date.parse(`${s.validUntil}T20:00:00Z`) : Infinity,
  );
  const start = s.validFrom ? Date.parse(`${s.validFrom}T04:00:00Z`) : -Infinity;
  for (let i = 0; i < g.issued; i++) {
    const redeemed = i < g.redeemed;
    const at = Math.max(start, end - Math.floor(rand() * g.days * DAY));
    const loc = s.locations[i % s.locations.length];
    // One customer per use, so per-customer limits hold.
    const who = n * 500 + i;
    out.push({
      code: s.kind === "shared" ? s.code : makeCode(s.code, rand),
      status: redeemed ? "redeemed" : i < g.redeemed + g.expired ? "expired" : "issued",
      customer: redeemed
        ? {
            id: `${org === "demo-retail" ? "cr" : "cf"}-${1000 + who}`,
            label: `${FIRST[who % FIRST.length]} ${INITIALS[Math.floor(who / FIRST.length) % INITIALS.length]}.`,
          }
        : null,
      issuedAt: iso(s.kind === "shared" ? at : created),
      redeemedAt: redeemed ? iso(s.kind === "shared" ? at : Math.max(created + DAY, at)) : null,
      location: redeemed ? { id: loc.id, name: loc.name } : null,
      // Rotate staff per use at this location, so it doesn't sync with the location pick.
      verifiedBy: redeemed
        ? loc.staff[Math.floor(i / s.locations.length) % loc.staff.length]
        : null,
    });
  }
  return out.sort((a, b) => (b.redeemedAt ?? b.issuedAt).localeCompare(a.redeemedAt ?? a.issuedAt));
}

/** Codes for a reward-issued coupon: one per claim that got past the reservation step. */
export function codesFromClaims(
  prefix: string,
  claims: RewardClaim[],
  rewardId: string,
): CouponCode[] {
  const map: Record<string, CouponCode["status"] | null> = {
    reserved: null,
    claimed: "issued",
    redeemed: "redeemed",
    expired: "expired",
    cancelled: "void",
  };
  return claims.flatMap((c) => {
    const status = c.reward.id === rewardId ? map[c.status] : null;
    if (!status) return [];
    const rand = rng(Number(c.id.split("-").pop()) * 7919 + prefix.length);
    return [
      {
        code: makeCode(prefix, rand),
        status,
        customer: c.customer,
        issuedAt: c.claimedAt,
        redeemedAt: c.redeemedAt,
        location: c.location,
        verifiedBy: c.verifiedBy,
      },
    ];
  });
}

export interface DemoCouponsState {
  coupons: Omit<CouponSummary, "stats">[];
  /** Codes of manual coupons. Reward-issued coupons read their codes from claims. */
  codes: Record<string, CouponCode[]>;
}

export function buildDemoCoupons(): Record<string, DemoCouponsState> {
  const out: Record<string, DemoCouponsState> = {};
  for (const [org, seeds] of Object.entries(SEEDS)) {
    const codes: Record<string, CouponCode[]> = {};
    seeds.forEach((s, i) => {
      if (s.gen) codes[s.id] = generated(org, s, i + 1);
    });
    out[org] = {
      coupons: seeds.map(({ gen: _g, locations: _l, ...c }) => {
        void _g;
        void _l;
        return c;
      }),
      codes,
    };
  }
  return out;
}

/* ---------- Loyalty ---------- */

type Program = Omit<LoyaltyProgram, "stats" | "tiers"> & {
  tiers: Omit<LoyaltyProgram["tiers"][number], "members">[];
};

export const DEMO_LOYALTY: Record<string, Program> = {
  "demo-festival": {
    name: "Festival Passport",
    qualifyBy: "lifetime",
    expiry: { enabled: true, months: 12 },
    tiers: [
      {
        id: "bronze",
        name: "Bronze",
        threshold: 0,
        multiplier: 1,
        benefits: ["Earn points at every participating merchant"],
      },
      {
        id: "silver",
        name: "Silver",
        threshold: 500,
        multiplier: 1.1,
        benefits: ["10% more points", "Priority entry to the lantern parade"],
      },
      {
        id: "gold",
        name: "Gold",
        threshold: 800,
        multiplier: 1.25,
        benefits: ["25% more points", "Free ride home from City Cabs", "Early access to new hunts"],
      },
    ],
    rules: [
      { event: "verified_visit", enabled: true, points: 50, dailyCap: 200 },
      { event: "verified_purchase", enabled: true, points: 5, dailyCap: 500 },
      { event: "campaign_joined", enabled: true, points: 25, dailyCap: null },
    ],
    updatedAt: "2026-11-19",
  },
  "demo-retail": {
    name: "Demo Retail Rewards",
    qualifyBy: "rolling_12m",
    expiry: { enabled: false, months: 18 },
    tiers: [
      { id: "bronze", name: "Member", threshold: 0, multiplier: 1, benefits: ["Members’ prices"] },
      {
        id: "silver",
        name: "Silver",
        threshold: 400,
        multiplier: 1.25,
        benefits: ["Free alterations", "Birthday voucher"],
      },
      {
        id: "gold",
        name: "Gold",
        threshold: 600,
        multiplier: 1.5,
        benefits: ["Free delivery", "Private sale invitations"],
      },
    ],
    rules: [
      { event: "verified_visit", enabled: true, points: 20, dailyCap: 20 },
      { event: "verified_purchase", enabled: true, points: 4, dailyCap: null },
      { event: "campaign_joined", enabled: false, points: 10, dailyCap: null },
    ],
    updatedAt: "2026-10-12",
  },
};

const EARNING = new Set(["checkpoint_verified", "campaign_rule", "points_reward", "adjustment"]);

/** Tier sizes and points totals, from the ledger. */
export function loyaltyStats(program: Program, ledger: LedgerEntry[]) {
  const since12m = DEMO_NOW - 365 * DAY;
  const since30d = DEMO_NOW - 30 * DAY;
  const earned = new Map<string, number>();
  const balance = new Map<string, number>();
  let issued30 = 0;
  let spent30 = 0;
  // Ledger is newest first; the first entry per customer holds the current balance.
  for (const e of ledger) {
    const t = Date.parse(e.createdAt);
    if (!balance.has(e.customer.id)) balance.set(e.customer.id, e.balanceAfter);
    if (e.delta > 0 && EARNING.has(e.reason)) {
      if (program.qualifyBy === "lifetime" || t >= since12m)
        earned.set(e.customer.id, (earned.get(e.customer.id) ?? 0) + e.delta);
      if (t >= since30d) issued30 += e.delta;
    }
    if (t >= since30d && e.reason === "reward_claim") spent30 -= e.delta;
    if (t >= since30d && e.reason === "claim_refund") spent30 -= e.delta;
  }
  const members = [0, 0, 0];
  for (const id of balance.keys()) {
    const pts = earned.get(id) ?? 0;
    const tier = program.tiers.reduce((acc, tr, i) => (pts >= tr.threshold ? i : acc), 0);
    members[tier]++;
  }
  return {
    members,
    stats: {
      members: balance.size,
      pointsIssued30d: issued30,
      pointsSpent30d: spent30,
      outstanding: [...balance.values()].reduce((a, b) => a + b, 0),
    },
  };
}
