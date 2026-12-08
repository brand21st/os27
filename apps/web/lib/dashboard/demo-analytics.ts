/*
 * DEMO MODE — analytics. Illustrative only; never sent to the API.
 *
 * Where another demo module already holds the numbers, analytics reads them so the pages agree:
 * campaigns (demo campaigns), QR codes (demo QR store), locations (demo network store), reward
 * claims (demo rewards store) and sponsor reports (demo sponsors). Daily activity curves,
 * cohorts, journeys and the heatmap are generated from a fixed seed. Filters scale those curves
 * by each campaign's, location's, segment's and channel's share, so totals stay consistent.
 */
import type {
  AcquisitionAnalytics,
  AnalyticsChannel,
  AnalyticsData,
  AnalyticsFilterOptions,
  AnalyticsFilters,
  AnalyticsPeriod,
  AnalyticsSection,
  AnalyticsStat,
  CampaignsAnalytics,
  ClaimStatus,
  EngagementAnalytics,
  FunnelAnalytics,
  JourneyAnalytics,
  LocationsAnalytics,
  QrSectionAnalytics,
  RetentionAnalytics,
  RewardAnalytics,
  SponsorAnalytics,
} from "./contracts";
import { demoCampaignList } from "./demo-campaigns";
import { demoCustomers } from "./demo-customers";
import { DEMO_NOW } from "./demo-rewards";
import { demoSponsorReport, demoSponsors, PRIVACY_THRESHOLD } from "./demo-sponsors";
import { demoNetworkSnapshot } from "./network-queries";
import { demoQrSnapshot } from "./qr-queries";
import { demoState } from "./reward-queries";

const DAY = 86_400_000;
const DAYS = { "7d": 7, "30d": 30, "90d": 90 } as const;
/** Start of the demo "today" (UTC). */
const TODAY = Math.floor(DEMO_NOW / DAY) * DAY;
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);

function hash(s: string, salt = 0) {
  let h = 2166136261 ^ salt;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10_000) / 10_000;
}

/*
 * Scale for each organisation's daily curves, calibrated so that QR scans over the last 30 days
 * equal what the QR codes page reports. Every section then agrees on the totals.
 */
function scaleFor(orgId: string) {
  const qrTotal = demoQrSnapshot(orgId)
    .filter((q) => q.status === "active")
    .reduce((a, q) => a + (q.stats.scans30d ?? 0), 0);
  let curve = 0;
  for (let i = 0; i < 30; i++) curve += baseDay(orgId, TODAY - i * DAY).scans;
  return curve > 0 ? qrTotal / curve : 0;
}

const SEGMENT_SHARE = { all: 1, new: 0.34, returning: 0.58, members: 0.41, lapsed: 0.04 };
export const CHANNEL_SHARE: Record<Exclude<AnalyticsChannel, "all">, number> = {
  qr: 0.52,
  whatsapp: 0.18,
  web: 0.14,
  referral: 0.09,
  staff: 0.07,
};

/* ---------- Filters ---------- */

function periodOf(f: AnalyticsFilters, shift = 0) {
  const n = DAYS[f.range];
  const end = TODAY - shift * n * DAY;
  return { n, start: end - (n - 1) * DAY, end };
}
const periodIso = (f: AnalyticsFilters): AnalyticsPeriod => {
  const p = periodOf(f);
  return { from: ymd(p.start), to: ymd(p.end) };
};

/** Campaigns that were running at some point in the period (drafts never run). */
function campaignsIn(f: AnalyticsFilters) {
  const { start, end } = periodOf(f);
  return demoCampaignList().filter(
    (c) =>
      c.status !== "draft" &&
      c.startsAt !== null &&
      Date.parse(c.startsAt) <= end &&
      (c.endsAt === null || Date.parse(c.endsAt) >= start),
  );
}

function locationShare(orgId: string, f: AnalyticsFilters) {
  const locs = demoNetworkSnapshot(orgId).locations;
  const weight = (l: (typeof locs)[number]) => l.stats.qrScans30d ?? 0;
  const total = locs.reduce((a, l) => a + weight(l), 0) || 1;
  if (f.locationId !== "all") {
    const l = locs.find((x) => x.id === f.locationId);
    if (!l || (f.businessId !== "all" && l.businessId !== f.businessId)) return 0;
    return weight(l) / total;
  }
  if (f.businessId !== "all") {
    return (
      locs.filter((l) => l.businessId === f.businessId).reduce((a, l) => a + weight(l), 0) / total
    );
  }
  return 1;
}

function campaignShare(f: AnalyticsFilters) {
  if (f.campaignId === "all") return 1;
  const running = campaignsIn(f);
  const c = running.find((x) => x.id === f.campaignId);
  if (!c) return 0;
  return c.participants / (running.reduce((a, x) => a + x.participants, 0) || 1);
}

interface Factors {
  place: number;
  campaign: number;
  segment: number;
  channel: number;
}
function factors(orgId: string, f: AnalyticsFilters): Factors {
  return {
    place: scaleFor(orgId) * locationShare(orgId, f),
    campaign: campaignShare(f),
    segment: SEGMENT_SHARE[f.segment],
    channel: f.channel === "all" ? 1 : CHANNEL_SHARE[f.channel],
  };
}
const all = (x: Factors) => x.place * x.campaign * x.segment * x.channel;

/* ---------- Base daily curve ---------- */

interface DayRow {
  date: string;
  scans: number;
  joins: number;
  newCustomers: number;
  visits: number;
  claims: number;
  redeemed: number;
}

/** Org-wide activity for one day before filters. Weekends run hotter; slow growth over time. */
function baseDay(orgId: string, t: number) {
  const dow = new Date(t).getUTCDay();
  const weekend = dow === 0 || dow === 6 ? 1.38 : 1;
  const age = (t - (TODAY - 180 * DAY)) / (180 * DAY);
  const noise = 0.86 + hash(orgId + ymd(t)) * 0.28;
  const scans = 240 * weekend * (0.7 + 0.45 * age) * noise;
  return {
    scans,
    joins: scans * (0.29 + hash(ymd(t), 3) * 0.04),
    newCustomers: scans * (0.085 + hash(ymd(t), 5) * 0.02),
    visits: scans * (0.4 + hash(ymd(t), 7) * 0.05),
    claims: scans * (0.072 + hash(ymd(t), 9) * 0.015),
    redeemed: scans * (0.052 + hash(ymd(t), 11) * 0.012),
  };
}

function daily(orgId: string, f: AnalyticsFilters, k: number, shift = 0): DayRow[] {
  const { n, start } = periodOf(f, shift);
  return Array.from({ length: n }, (_, i) => {
    const t = start + i * DAY;
    const b = baseDay(orgId, t);
    const r = (v: number) => Math.round(v * k);
    return {
      date: ymd(t),
      scans: r(b.scans),
      joins: r(b.joins),
      newCustomers: r(b.newCustomers),
      visits: r(b.visits),
      claims: r(b.claims),
      redeemed: r(b.redeemed),
    };
  });
}

const sum = <T>(rows: T[], pick: (r: T) => number) => rows.reduce((a, r) => a + pick(r), 0);
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

const stat = (s: AnalyticsStat) => s;

/* ---------- Sections ---------- */

function engagement(orgId: string, f: AnalyticsFilters): EngagementAnalytics {
  const k = all(factors(orgId, f));
  const cur = daily(orgId, f, k);
  const prev = daily(orgId, f, k, 1);
  const tot = (rows: DayRow[]) => sum(rows, (r) => r.scans + r.visits + r.claims);
  const active = (rows: DayRow[]) => Math.round(sum(rows, (r) => r.joins) * 0.62);
  const heatmap: EngagementAnalytics["heatmap"] = [];
  const visits = sum(cur, (r) => r.visits);
  const HOUR_W = [2, 4, 6, 8, 12, 11, 7, 6, 7, 9, 12, 13, 10, 5];
  const DAY_W = [0.9, 0.85, 0.9, 1, 1.15, 1.6, 1.5];
  const norm = sum(HOUR_W, (x) => x) * sum(DAY_W, (x) => x);
  for (let day = 0; day < 7; day++)
    for (let h = 0; h < 14; h++)
      heatmap.push({
        day,
        hour: h + 8,
        count: Math.round(
          ((visits * HOUR_W[h] * DAY_W[day]) / norm) * (0.85 + hash(`${orgId}${day}${h}`) * 0.3),
        ),
      });
  return {
    period: periodIso(f),
    stats: [
      stat({
        key: "engagements",
        label: "Engagements",
        value: tot(cur),
        previous: tot(prev),
        unit: "count",
        availability: "measured",
        note: "QR scans, verified visits and reward claims added together.",
      }),
      stat({
        key: "active",
        label: "Active customers",
        value: active(cur),
        previous: active(prev),
        unit: "count",
        availability: "measured",
        note: "Signed-in people with at least one action in the period.",
      }),
      stat({
        key: "scans",
        label: "QR scans",
        value: sum(cur, (r) => r.scans),
        previous: sum(prev, (r) => r.scans),
        unit: "count",
        availability: "measured",
      }),
      stat({
        key: "visits",
        label: "Verified visits",
        value: visits,
        previous: sum(prev, (r) => r.visits),
        unit: "count",
        availability: "measured",
        note: "Confirmed by staff or a rotating checkpoint code.",
      }),
      stat({
        key: "per_customer",
        label: "Actions per active customer",
        value: active(cur) ? Math.round((tot(cur) / active(cur)) * 10) / 10 : null,
        previous: active(prev) ? Math.round((tot(prev) / active(prev)) * 10) / 10 : null,
        unit: "count",
        availability: "measured",
      }),
      stat({
        key: "dwell",
        label: "Time spent at venue",
        value: null,
        unit: "minutes",
        availability: "unavailable",
        note: "Not tracked: customers check in but never check out.",
      }),
    ],
    daily: cur.map((r) => ({
      date: r.date,
      scans: r.scans,
      joins: r.joins,
      visits: r.visits,
      claims: r.claims,
    })),
    heatmap,
  };
}

function acquisition(orgId: string, f: AnalyticsFilters): AcquisitionAnalytics {
  const fx = factors(orgId, f);
  // Everyone acquired is new, so the segment filter doesn't apply here.
  const k = fx.place * fx.campaign;
  const cur = daily(orgId, f, k * fx.channel);
  const prev = daily(orgId, f, k * fx.channel, 1);
  const total = sum(cur, (r) => r.newCustomers);
  const byChannel = (Object.keys(CHANNEL_SHARE) as (keyof typeof CHANNEL_SHARE)[])
    .filter((c) => f.channel === "all" || c === f.channel)
    .map((channel) => ({
      channel,
      customers: Math.round(
        sum(daily(orgId, f, k), (r) => r.newCustomers) * CHANNEL_SHARE[channel],
      ),
      // Referral credit relies on the invite code being used, which people often skip.
      availability: channel === "referral" ? ("estimated" as const) : ("measured" as const),
    }));
  const running = campaignsIn(f).filter((c) => f.campaignId === "all" || c.id === f.campaignId);
  const weight = running.reduce((a, c) => a + c.participants, 0) || 1;
  const fromCampaigns = Math.round(total * 0.83);
  const budget = running.reduce((a, c) => a + (c.budget?.amount ?? 0), 0);
  return {
    period: periodIso(f),
    stats: [
      stat({
        key: "new",
        label: "New customers",
        value: total,
        previous: sum(prev, (r) => r.newCustomers),
        unit: "count",
        availability: "measured",
        note: "First signed-in action in the period.",
      }),
      stat({
        key: "via_campaign",
        label: "Joined through a campaign",
        value: pct(fromCampaigns, total),
        unit: "percent",
        availability: "measured",
      }),
      stat({
        key: "cpa",
        label: "Campaign spend per new customer",
        value:
          budget && total
            ? Math.round((budget * (DAYS[f.range] / 60) * locationShare(orgId, f)) / total)
            : null,
        unit: "inr",
        availability: budget ? "estimated" : "unavailable",
        note: budget
          ? "Campaign budgets spread evenly over their dates. Actual spend isn't recorded."
          : "No campaign in this view has a budget.",
      }),
    ],
    daily: cur.map((r) => ({ date: r.date, newCustomers: r.newCustomers })),
    byChannel,
    byCampaign: running
      .map((c) => ({
        id: c.id,
        name: c.name,
        customers: Math.round((fromCampaigns * c.participants) / weight),
      }))
      .sort((a, b) => b.customers - a.customers),
  };
}

function campaigns(orgId: string, f: AnalyticsFilters): CampaignsAnalytics {
  const fx = factors(orgId, f);
  // Campaign totals are real figures: narrow them by place, segment and channel, never rescale.
  const place = locationShare(orgId, f);
  const k = place * fx.segment * fx.channel;
  const { start, end } = periodOf(f);
  const rows = campaignsIn(f).map((c) => {
    const cs = Date.parse(c.startsAt!);
    const ce = Math.min(c.endsAt ? Date.parse(c.endsAt) : TODAY, TODAY);
    const ran = Math.max(1, (ce - cs) / DAY + 1);
    const overlap = Math.max(0, (Math.min(ce, end) - Math.max(cs, start)) / DAY + 1);
    const share = (overlap / ran) * k;
    const participants = Math.round(c.participants * share);
    const verified = Math.round(c.verifiedConversions * share);
    const spend = c.budget ? (c.budget.amount * overlap) / ran : null;
    return {
      id: c.id,
      name: c.name,
      status: c.status,
      participants,
      engagements: Math.round(c.engagements * share),
      verified,
      conversion: pct(verified, participants),
      costPerVerified: spend !== null && verified ? Math.round((spend * place) / verified) : null,
    };
  });
  return { period: periodIso(f), rows: rows.sort((a, b) => b.engagements - a.engagements) };
}

function qr(orgId: string, f: AnalyticsFilters): QrSectionAnalytics {
  const n = DAYS[f.range];
  const locs = demoNetworkSnapshot(orgId).locations;
  const bizOf = (id: string | undefined) => locs.find((l) => l.id === id)?.businessId;
  const rows = demoQrSnapshot(orgId)
    .filter(
      (q) =>
        q.status !== "disabled" &&
        (f.campaignId === "all" || q.campaign?.id === f.campaignId) &&
        (f.locationId === "all" || q.location?.id === f.locationId) &&
        (f.businessId === "all" ||
          q.business?.id === f.businessId ||
          bizOf(q.location?.id) === f.businessId),
    )
    .map((q) => {
      const s = (v: number | null) =>
        v === null ? null : Math.round(((v * n) / 30) * (0.92 + hash(q.id + f.range) * 0.16));
      return {
        id: q.id,
        label: q.label,
        type: q.type,
        scans: s(q.stats.scans30d) ?? 0,
        uniqueVisitors: s(q.stats.uniqueVisitors30d) ?? 0,
        verified: s(q.stats.verifiedVisits30d),
        location: q.location?.name ?? null,
      };
    })
    .sort((a, b) => b.scans - a.scans);
  const scans = sum(rows, (r) => r.scans);
  const verifiable = rows.filter((r) => r.verified !== null);
  return {
    period: periodIso(f),
    stats: [
      stat({ key: "scans", label: "Scans", value: scans, unit: "count", availability: "measured" }),
      stat({
        key: "unique",
        label: "Unique visitors",
        value: sum(rows, (r) => r.uniqueVisitors),
        unit: "count",
        availability: "estimated",
        note: "Guests who don't sign in are counted per device, so one person on two phones counts twice.",
      }),
      stat({
        key: "verified",
        label: "Verified visits",
        value: verifiable.length ? sum(verifiable, (r) => r.verified ?? 0) : null,
        unit: "count",
        availability: verifiable.length ? "measured" : "unavailable",
        note: "Only location and checkpoint codes can verify a visit.",
      }),
      stat({
        key: "rate",
        label: "Scan to verified visit",
        value: pct(
          sum(verifiable, (r) => r.verified ?? 0),
          sum(verifiable, (r) => r.scans),
        ),
        unit: "percent",
        availability: verifiable.length ? "measured" : "unavailable",
        note: "Across codes that can verify a visit.",
      }),
    ],
    rows,
  };
}

function locations(orgId: string, f: AnalyticsFilters): LocationsAnalytics {
  const fx = factors(orgId, f);
  const n = DAYS[f.range];
  const k = (n / 30) * fx.campaign * fx.segment;
  const { start, end } = periodOf(f);
  const claims = demoState(orgId).claims;
  const rows = demoNetworkSnapshot(orgId)
    .locations.filter(
      (l) => l.status === "active" && (f.businessId === "all" || l.businessId === f.businessId),
    )
    .map((l) => ({
      id: l.id,
      name: l.name,
      businessName: l.businessName,
      scans: l.stats.qrScans30d === null ? null : Math.round(l.stats.qrScans30d * k),
      verified:
        l.stats.verifiedVisits30d === null ? null : Math.round(l.stats.verifiedVisits30d * k),
      redemptions: claims.filter(
        (c) =>
          c.location?.id === l.id &&
          c.redeemedAt !== null &&
          Date.parse(c.redeemedAt) >= start &&
          Date.parse(c.redeemedAt) < end + DAY,
      ).length,
      repeatRate: l.stats.verifiedVisits30d === null ? null : Math.round(22 + hash(l.id, n) * 20),
    }))
    .sort((a, b) => (b.verified ?? -1) - (a.verified ?? -1));
  return { period: periodIso(f), rows };
}

function retention(orgId: string, f: AnalyticsFilters): RetentionAnalytics {
  const fx = factors(orgId, f);
  const k = fx.place * fx.campaign * fx.channel;
  const weeks = f.range === "90d" ? 12 : f.range === "30d" ? 8 : 4;
  const CURVE = [100, 41, 32, 27, 24, 22, 21, 20, 19, 18, 18, 17];
  const monday = TODAY - ((new Date(TODAY).getUTCDay() + 6) % 7) * DAY;
  const cohorts = Array.from({ length: weeks }, (_, i) => {
    const wStart = monday - (weeks - 1 - i) * 7 * DAY;
    const size = Math.round(
      Array.from({ length: 7 }, (_, d) => wStart + d * DAY)
        // The current week is still running: only count days that have happened.
        .filter((t) => t <= TODAY)
        .map((t) => baseDay(orgId, t).newCustomers)
        .reduce((a, b) => a + b, 0) * k,
    );
    const elapsed = weeks - 1 - i;
    return {
      week: ymd(wStart),
      size,
      retained: Array.from({ length: weeks }, (_, w) =>
        w > elapsed
          ? null
          : w === 0
            ? 100
            : Math.max(5, Math.round(CURVE[w] + (hash(`${orgId}${i}${w}`) - 0.5) * 6)),
      ),
    };
  });
  const cur = daily(orgId, f, k);
  const returningDaily = cur.map((r) => ({
    date: r.date,
    returningPct: Math.round((30 + hash(orgId + r.date, 13) * 8) * 10) / 10,
  }));
  const avg = returningDaily.reduce((a, r) => a + r.returningPct, 0) / (returningDaily.length || 1);
  return {
    stats: [
      stat({
        key: "returning",
        label: "Returning customers",
        value: Math.round(avg * 10) / 10,
        unit: "percent",
        availability: "measured",
        note: "Share of active customers who had acted before the period.",
      }),
      stat({
        key: "week4",
        label: "Still active after 4 weeks",
        value: weeks > 4 ? cohorts[0].retained[4] : null,
        unit: "percent",
        availability: weeks > 4 ? "measured" : "unavailable",
        note: weeks > 4 ? "Oldest cohort shown." : "Pick 30 or 90 days to see 4-week retention.",
      }),
      stat({
        key: "lapsed",
        label: "Lapsed customers",
        // Same customers the Customers page lists as lapsed, narrowed by the filters.
        value: Math.round(
          demoCustomers(orgId).filter((c) => c.activity === "lapsed").length *
            locationShare(orgId, f) *
            fx.campaign *
            fx.channel,
        ),
        unit: "count",
        availability: "measured",
        note: "Nothing in the last 21 days.",
      }),
      stat({
        key: "ltv",
        label: "Customer lifetime value",
        value: null,
        unit: "inr",
        availability: "unavailable",
        note: "Needs purchase amounts. Connect a POS integration to track spend.",
      }),
    ],
    cohorts,
    returningDaily,
  };
}

function funnels(orgId: string, f: AnalyticsFilters): FunnelAnalytics {
  const k = all(factors(orgId, f));
  const cur = daily(orgId, f, k);
  const scans = sum(cur, (r) => r.scans);
  const joins = sum(cur, (r) => r.joins);
  const visits = Math.min(joins, Math.round(sum(cur, (r) => r.visits) * 0.55));
  const claims = Math.min(
    visits,
    sum(cur, (r) => r.claims),
  );
  const redeemed = Math.min(
    claims,
    sum(cur, (r) => r.redeemed),
  );
  return {
    period: periodIso(f),
    steps: [
      { stage: "Scanned a QR code", count: scans, availability: "measured" },
      {
        stage: "Opened the campaign page",
        count: Math.round(scans * 0.81),
        availability: "measured",
      },
      { stage: "Joined a campaign", count: joins, availability: "measured" },
      {
        stage: "Verified visit",
        count: visits,
        availability: "measured",
        note: "Joined customers with at least one verified visit.",
      },
      { stage: "Claimed a reward", count: claims, availability: "measured" },
      { stage: "Redeemed a reward", count: redeemed, availability: "measured" },
      {
        stage: "Made a purchase",
        count: 0,
        availability: "unavailable",
        note: "Needs a POS integration.",
      },
    ],
  };
}

const PATHS: { steps: string[]; share: number; channel: Exclude<AnalyticsChannel, "all"> }[] = [
  { steps: ["Scanned QR", "Joined campaign", "Verified visit"], share: 0.31, channel: "qr" },
  { steps: ["Scanned QR", "Joined campaign", "No further action"], share: 0.2, channel: "qr" },
  { steps: ["Scanned QR", "Verified visit", "Claimed reward"], share: 0.12, channel: "qr" },
  {
    steps: ["WhatsApp link", "Joined campaign", "Verified visit"],
    share: 0.11,
    channel: "whatsapp",
  },
  { steps: ["Web link", "Joined campaign", "No further action"], share: 0.08, channel: "web" },
  { steps: ["Web link", "Joined campaign", "Verified visit"], share: 0.06, channel: "web" },
  { steps: ["Referral", "Joined campaign", "Verified visit"], share: 0.07, channel: "referral" },
  { steps: ["Added by staff", "Points earned", "Claimed reward"], share: 0.05, channel: "staff" },
];

function journeys(orgId: string, f: AnalyticsFilters): JourneyAnalytics {
  const fx = factors(orgId, f);
  const k = fx.place * fx.campaign * fx.segment;
  const joins = sum(daily(orgId, f, k), (r) => r.joins);
  const paths = PATHS.filter((p) => f.channel === "all" || p.channel === f.channel)
    .map((p) => ({ steps: p.steps, customers: Math.round(joins * p.share) }))
    .sort((a, b) => b.customers - a.customers);
  const people = sum(paths, (p) => p.customers);
  const BUCKETS: [string, number][] = [
    ["Same day", 0.09],
    ["1–3 days", 0.14],
    ["4–7 days", 0.12],
    ["8–14 days", 0.08],
    ["15–30 days", 0.06],
    ["Didn’t return", 0.51],
  ];
  return {
    period: periodIso(f),
    stats: [
      stat({
        key: "to_visit",
        label: "First scan to first visit (median)",
        value: Math.round(34 + hash(orgId + f.range) * 20),
        unit: "minutes",
        availability: "measured",
      }),
      stat({
        key: "returned",
        label: "Came back for a second visit",
        value: 49,
        unit: "percent",
        availability: "measured",
      }),
      stat({
        key: "offline",
        label: "Saw a poster or banner first",
        value: null,
        unit: "percent",
        availability: "unavailable",
        note: "Print and screens can't be traced to a person unless they scan.",
      }),
    ],
    paths,
    timeToReturn: BUCKETS.map(([bucket, share]) => ({
      bucket,
      customers: Math.round(people * share),
    })),
  };
}

function rewards(orgId: string, f: AnalyticsFilters): RewardAnalytics {
  const { n, start, end } = periodOf(f);
  const s = demoState(orgId);
  const locs = demoNetworkSnapshot(orgId).locations;
  const inPlace = (id: string | undefined) =>
    (f.locationId === "all" || id === f.locationId) &&
    (f.businessId === "all" || locs.find((l) => l.id === id)?.businessId === f.businessId);
  const within = (t: string | null) =>
    t !== null && Date.parse(t) >= start && Date.parse(t) < end + DAY;
  const placeFiltered = f.locationId !== "all" || f.businessId !== "all";
  const claims = s.claims.filter(
    (c) => within(c.claimedAt) && (!placeFiltered || inPlace(c.location?.id)),
  );
  const redeemed = s.claims.filter(
    (c) => within(c.redeemedAt) && (!placeFiltered || inPlace(c.location?.id)),
  );
  const byDay = Array.from({ length: n }, (_, i) => ({
    date: ymd(start + i * DAY),
    claimed: 0,
    redeemed: 0,
  }));
  for (const c of claims) {
    const d = byDay[Math.floor((Date.parse(c.claimedAt) - start) / DAY)];
    if (d) d.claimed++;
  }
  for (const c of redeemed) {
    const d = byDay[Math.floor((Date.parse(c.redeemedAt!) - start) / DAY)];
    if (d) d.redeemed++;
  }
  const statuses: ClaimStatus[] = ["reserved", "claimed", "redeemed", "expired", "cancelled"];
  const top = new Map<string, RewardAnalytics["top"][number]>();
  for (const c of claims) {
    const row = top.get(c.reward.id) ?? {
      id: c.reward.id,
      name: c.reward.name,
      claimed: 0,
      redeemed: 0,
      sponsor: s.rewards.find((r) => r.id === c.reward.id)?.sponsor ?? null,
    };
    row.claimed++;
    if (c.status === "redeemed") row.redeemed++;
    top.set(c.reward.id, row);
  }
  const closed = claims.filter((c) => c.status === "redeemed" || c.status === "expired");
  return {
    period: periodIso(f),
    stats: [
      stat({
        key: "claims",
        label: "Claims",
        value: claims.length,
        unit: "count",
        availability: "measured",
      }),
      stat({
        key: "redeemed",
        label: "Redeemed",
        value: redeemed.length,
        unit: "count",
        availability: "measured",
        note: "Handed over and verified by staff, or applied automatically.",
      }),
      stat({
        key: "rate",
        label: "Redemption rate",
        value: pct(closed.filter((c) => c.status === "redeemed").length, closed.length),
        unit: "percent",
        availability: "measured",
        note: "Of claims that were either redeemed or expired in the period.",
      }),
      stat({
        key: "points",
        label: "Points spent on rewards",
        value: sum(claims, (c) => c.pointsSpent),
        unit: "count",
        availability: "measured",
      }),
      stat({
        key: "uplift",
        label: "Extra visits caused by rewards",
        value: null,
        unit: "count",
        availability: "unavailable",
        note: "Needs a holdout group. Run an A/B experiment to measure it.",
      }),
    ],
    daily: byDay,
    byStatus: statuses.map((status) => ({
      status,
      count: claims.filter((c) => c.status === status).length,
    })),
    top: [...top.values()].sort((a, b) => b.claimed - a.claimed).slice(0, 8),
  };
}

function sponsors(orgId: string): SponsorAnalytics {
  const rows = demoSponsors(orgId)
    .filter((s) => s.status !== "prospect")
    .map((s) => {
      const r = demoSponsorReport(orgId, s.id);
      const m = (key: string) =>
        r.metrics.find((x) => x.key === key) ?? {
          key,
          label: key,
          value: null,
          kind: "unavailable" as const,
          note: "",
        };
      return {
        id: s.id,
        name: s.name,
        status: s.status,
        impressions: m("impressions"),
        participants: m("participants"),
        claims: m("claims"),
        redeemed: m("redeemed"),
        contributed: s.contributions.reduce((a, c) => a + c.amount, 0),
      };
    });
  return { rows, privacyThreshold: PRIVACY_THRESHOLD };
}

export function demoAnalytics<S extends AnalyticsSection>(
  orgId: string,
  section: S,
  f: AnalyticsFilters,
): AnalyticsData[S] {
  const build: { [K in AnalyticsSection]: () => AnalyticsData[K] } = {
    engagement: () => engagement(orgId, f),
    acquisition: () => acquisition(orgId, f),
    campaigns: () => campaigns(orgId, f),
    qr: () => qr(orgId, f),
    locations: () => locations(orgId, f),
    retention: () => retention(orgId, f),
    funnels: () => funnels(orgId, f),
    journeys: () => journeys(orgId, f),
    rewards: () => rewards(orgId, f),
    sponsors: () => sponsors(orgId),
  };
  return build[section]() as AnalyticsData[S];
}

export function demoAnalyticsOptions(orgId: string): AnalyticsFilterOptions {
  return {
    campaigns: demoCampaignList()
      .filter((c) => c.status !== "draft")
      .map((c) => ({ id: c.id, name: c.name })),
    locations: demoNetworkSnapshot(orgId).locations.map((l) => ({
      id: l.id,
      name: l.name,
      businessId: l.businessId,
    })),
  };
}
