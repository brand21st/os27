/**
 * DEMO MODE FIXTURES — illustrative only.
 *
 * Nothing here describes a real organisation, customer or result. These fixtures are used
 * only when the user turns on demo mode, and every surface that renders them shows a
 * "Demo data" label. They are never sent to the API.
 */
import type {
  CampaignSummary,
  DateRange,
  Metric,
  MetricKey,
  OverviewResponse,
  Page,
  Recommendation,
} from "./contracts";
import type { OrgType } from "./modules";

export interface DemoOrg {
  id: string;
  name: string;
  type: OrgType;
  businesses: { id: string; name: string }[];
}

export const DEMO_ORGS: DemoOrg[] = [
  {
    id: "demo-retail",
    name: "Demo Retail Co.",
    type: "business",
    businesses: [
      { id: "all", name: "All locations" },
      { id: "b-main", name: "Main Street Store" },
      { id: "b-mall", name: "City Mall Kiosk" },
    ],
  },
  {
    id: "demo-festival",
    name: "Demo Town Festival",
    type: "festival",
    businesses: [
      { id: "all", name: "All merchants" },
      { id: "b-cafe", name: "Corner Café" },
      { id: "b-books", name: "Hilltop Books" },
      { id: "b-spice", name: "Spice Market" },
    ],
  },
];

export const DEMO_USER = { firstName: "Alex", lastName: "Demo", email: "alex@demo.invalid" };

export const DEMO_LOCATIONS = [
  { id: "loc-main", name: "Main Street Store" },
  { id: "loc-mall", name: "City Mall Kiosk" },
  { id: "loc-market", name: "Weekend Market Stall" },
];

/** Deterministic pseudo-random sequence so demo charts are stable between renders. */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

const DAYS: Record<DateRange, number> = { "7d": 7, "30d": 30, "90d": 90 };

function series(days: number, base: number, growth: number, seed: number) {
  const rnd = seeded(seed);
  return Array.from({ length: days }, (_, i) =>
    Math.round(base * (1 + (growth * i) / days) * (0.85 + rnd() * 0.3)),
  );
}

function isoDay(offset: number) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - offset);
  return d.toISOString();
}

const METRIC_BASE: Record<MetricKey, { base: number; growth: number; unit: Metric["unit"] }> = {
  customers: { base: 42, growth: 0.4, unit: "count" },
  engagements: { base: 950, growth: 0.25, unit: "count" },
  qr_scans: { base: 610, growth: 0.3, unit: "count" },
  verified_visits: { base: 280, growth: 0.2, unit: "count" },
  active_campaigns: { base: 4, growth: 0, unit: "count" },
  conversion_rate: { base: 6.2, growth: 0.1, unit: "percent" },
  returning_customers: { base: 31, growth: 0.08, unit: "percent" },
  reward_redemptions: { base: 96, growth: -0.05, unit: "count" },
};

export function demoOverview(range: DateRange, businessId: string): OverviewResponse {
  const days = DAYS[range];
  const scale = businessId === "all" ? 1 : 0.45;
  const metrics: Metric[] = (Object.keys(METRIC_BASE) as MetricKey[]).map((key, i) => {
    const { base, growth, unit } = METRIC_BASE[key];
    const isRate = unit === "percent" || key === "active_campaigns";
    const b = isRate ? base : base * scale;
    const trend =
      unit === "percent"
        ? series(days, b * 10, growth, 11 + i).map((v) => v / 10)
        : isRate
          ? Array.from({ length: days }, () => b)
          : series(days, b, growth, 11 + i);
    const prev = isRate
      ? series(days, b, growth * 0.6, 51 + i)
      : series(days, b * 0.88, growth, 51 + i);
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    const value = isRate ? trend[trend.length - 1] : sum(trend);
    const previousValue = isRate
      ? unit === "percent"
        ? +(b * 0.94).toFixed(1)
        : Math.max(1, Math.round(b) - 1)
      : sum(prev);
    return {
      key,
      value,
      previousValue,
      unit,
      // Show the honest label set: one estimated metric in the demo.
      availability: key === "conversion_rate" ? "estimated" : "measured",
      trend,
    };
  });

  const customers = series(days, 40 * scale, 0.4, 3);
  const engagements = series(days, 950 * scale, 0.25, 4);
  let running = Math.round(8000 * scale);
  const growthSeries = customers.map((c, i) => {
    running += c;
    return { date: isoDay(days - 1 - i), customers: running, engagements: engagements[i] };
  });

  const qr = metrics.find((m) => m.key === "qr_scans")!.value ?? 0;
  const visits = metrics.find((m) => m.key === "verified_visits")!.value ?? 0;
  const redemptions = metrics.find((m) => m.key === "reward_redemptions")!.value ?? 0;

  return {
    period: { from: isoDay(days - 1), to: isoDay(0) },
    metrics,
    growth: growthSeries,
    activeCampaigns: DEMO_CAMPAIGNS.filter(
      (c) => c.status === "active" || c.status === "draft",
    ).slice(0, 4),
    funnel: [
      { stage: "QR scans", count: qr },
      { stage: "Joined a campaign", count: Math.round(qr * 0.62) },
      { stage: "Verified visit", count: visits },
      { stage: "Reward claimed", count: Math.round(redemptions * 1.4) },
      { stage: "Reward redeemed", count: redemptions },
    ],
    activity: [
      {
        id: "a1",
        at: new Date(Date.now() - 60_000).toISOString(),
        kind: "visit_verified",
        customerLabel: "Priya S.",
        detail: "Checkpoint 3 · Main Street Store",
      },
      {
        id: "a2",
        at: new Date(Date.now() - 4 * 60_000).toISOString(),
        kind: "scan",
        customerLabel: "Guest",
        detail: "Scan & Win QR · City Mall Kiosk",
      },
      {
        id: "a3",
        at: new Date(Date.now() - 9 * 60_000).toISOString(),
        kind: "reward_redeemed",
        customerLabel: "Rahul K.",
        detail: "Free coffee · Main Street Store",
      },
      {
        id: "a4",
        at: new Date(Date.now() - 15 * 60_000).toISOString(),
        kind: "joined",
        customerLabel: "Anjali M.",
        detail: "Joined Town Treasure Hunt",
      },
      {
        id: "a5",
        at: new Date(Date.now() - 27 * 60_000).toISOString(),
        kind: "reward_claimed",
        customerLabel: "Vivek R.",
        detail: "10% off voucher",
      },
    ],
  };
}

export const DEMO_CAMPAIGNS: CampaignSummary[] = [
  {
    id: "c1",
    name: "Town Treasure Hunt",
    type: "treasure_hunt",
    status: "active",
    participants: 1840,
    engagements: 6420,
    verifiedConversions: 712,
    budget: { amount: 150000, currency: "INR" },
    startsAt: "2026-11-20",
    endsAt: "2026-12-31",
    configVersion: 3,
    updatedAt: "2026-12-05",
  },
  {
    id: "c2",
    name: "Scan & Win Weekend",
    type: "scan_and_win",
    status: "active",
    participants: 960,
    engagements: 2210,
    verifiedConversions: 188,
    budget: { amount: 40000, currency: "INR" },
    startsAt: "2026-12-01",
    endsAt: "2026-12-14",
    configVersion: 1,
    updatedAt: "2026-12-01",
  },
  {
    id: "c3",
    name: "Customer Loyalty",
    type: "loyalty",
    status: "draft",
    participants: 0,
    engagements: 0,
    verifiedConversions: 0,
    budget: null,
    startsAt: null,
    endsAt: null,
    configVersion: 2,
    updatedAt: "2026-12-06",
  },
  {
    id: "c4",
    name: "New Year Passport",
    type: "digital_passport",
    status: "scheduled",
    participants: 0,
    engagements: 0,
    verifiedConversions: 0,
    budget: { amount: 60000, currency: "INR" },
    startsAt: "2026-12-28",
    endsAt: "2027-01-10",
    configVersion: 1,
    updatedAt: "2026-12-04",
  },
  {
    id: "c5",
    name: "Diwali Coupon Drop",
    type: "coupon",
    status: "completed",
    participants: 2310,
    engagements: 3980,
    verifiedConversions: 1022,
    budget: { amount: 80000, currency: "INR" },
    startsAt: "2026-10-25",
    endsAt: "2026-11-05",
    configVersion: 4,
    updatedAt: "2026-11-06",
  },
  {
    id: "c6",
    name: "Bring a Friend",
    type: "referral",
    status: "paused",
    participants: 310,
    engagements: 540,
    verifiedConversions: 64,
    budget: { amount: 20000, currency: "INR" },
    startsAt: "2026-11-01",
    endsAt: "2027-01-31",
    configVersion: 2,
    updatedAt: "2026-11-28",
  },
  {
    id: "c7",
    name: "Feedback Fridays",
    type: "feedback",
    status: "active",
    participants: 420,
    engagements: 470,
    verifiedConversions: 0,
    budget: null,
    startsAt: "2026-11-15",
    endsAt: null,
    configVersion: 1,
    updatedAt: "2026-11-15",
  },
];

export function demoCampaignPage(
  all: CampaignSummary[],
  opts: { status?: string; q?: string; page: number; pageSize: number },
): Page<CampaignSummary> {
  const filtered = all.filter(
    (c) =>
      c.status !== "archived" &&
      (!opts.status || opts.status === "all" || c.status === opts.status) &&
      (!opts.q || c.name.toLowerCase().includes(opts.q.toLowerCase())),
  );
  const start = (opts.page - 1) * opts.pageSize;
  return {
    items: filtered.slice(start, start + opts.pageSize),
    page: opts.page,
    pageSize: opts.pageSize,
    total: filtered.length,
  };
}

export function demoRecommendations(): Recommendation[] {
  const period = { from: isoDay(29), to: isoDay(0) };
  return [
    {
      id: "r1",
      kind: "repeat_visits",
      title: "Most first-time visitors don't come back within 30 days",
      evidence: [
        { label: "Returning customers", value: "31%" },
        { label: "First visits, last 30 days", value: "1,204" },
      ],
      objective: "Raise 30-day return rate",
      suggestedAction: "Launch a Digital Passport that rewards a second verified visit.",
      analysisPeriod: period,
      priority: "high",
      approval: "pending",
      isExample: true,
    },
    {
      id: "r2",
      kind: "top_locations",
      title: "Main Street Store drives 2× the verified visits of other locations",
      evidence: [
        { label: "Verified visits share", value: "58%" },
        { label: "Locations compared", value: "3" },
      ],
      objective: "Spread footfall across locations",
      suggestedAction: "Add City Mall Kiosk as a bonus checkpoint in the Treasure Hunt.",
      analysisPeriod: period,
      priority: "medium",
      approval: "pending",
      isExample: true,
    },
    {
      id: "r3",
      kind: "reengage_inactive",
      title: "420 customers have been inactive for 45+ days",
      evidence: [
        { label: "Inactive with marketing consent", value: "268" },
        { label: "Avg. past visits", value: "2.4" },
      ],
      objective: "Win back lapsed customers",
      suggestedAction: "Send an approved WhatsApp offer to consenting inactive customers.",
      analysisPeriod: period,
      priority: "low",
      approval: "pending",
      isExample: true,
    },
  ];
}
