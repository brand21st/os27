"use client";

/*
 * Demo campaign store, for this browser session only. Campaign summaries are shared by every
 * demo organisation (as before); configs, versions and anything derived from locations,
 * hunts, QR codes, rewards or coupons are read per organisation so they line up with the
 * other demo modules.
 */

import type {
  CampaignAnalytics,
  CampaignConfig,
  CampaignDetail,
  CampaignLinks,
  CampaignSummary,
  CampaignType,
  CampaignVersion,
} from "./contracts";
import { CampaignConfig as CampaignConfigSchema } from "./contracts";
import { DEMO_CAMPAIGNS, DEMO_USER } from "./demo";
import { DEMO_NOW } from "./demo-rewards";
import { demoCouponsSnapshot } from "./coupon-queries";
import { demoHuntsSnapshot } from "./hunt-queries";
import { demoNetworkSnapshot } from "./network-queries";
import { demoQrSnapshot } from "./qr-queries";
import { demoState as demoRewards } from "./reward-queries";

const DAY = 86_400_000;
export const demoToday = () => new Date(DEMO_NOW).toISOString().slice(0, 10);

/* ---------- Summaries ---------- */

let summaries: CampaignSummary[] = [...DEMO_CAMPAIGNS];

export function demoCampaignList(): readonly CampaignSummary[] {
  return summaries;
}

export function demoCampaignById(id: string) {
  return summaries.find((c) => c.id === id);
}

export function putDemoCampaign(c: CampaignSummary) {
  summaries = summaries.some((x) => x.id === c.id)
    ? summaries.map((x) => (x.id === c.id ? c : x))
    : [c, ...summaries];
}

/* ---------- Configs and versions (per organisation) ---------- */

interface Stored {
  config: CampaignConfig | null;
  versions: CampaignVersion[];
}
const configs: Record<string, Record<string, Stored>> = {};

const OBJECTIVE: Partial<Record<CampaignType, CampaignConfig["objective"]>> = {
  treasure_hunt: "footfall",
  digital_passport: "repeat",
  loyalty: "repeat",
  coupon: "sales",
  spin_and_win: "sales",
  feedback: "feedback",
  photo_challenge: "social",
  creative_contest: "social",
};
const POINTS: Partial<Record<CampaignType, number>> = {
  treasure_hunt: 50,
  digital_passport: 20,
  scan_and_win: 10,
  loyalty: 10,
  referral: 100,
  feedback: 15,
};
const HEADLINE: Record<string, [string, string]> = {
  c1: ["Find every checkpoint across town and win", "#7B61FF"],
  c2: ["Scan the code in store for an instant prize", "#E4572E"],
  c3: ["Earn points on every visit", "#0E9F6E"],
  c4: ["Collect a stamp at each stop this new year", "#1D4ED8"],
  c5: ["Festive savings at your favourite shops", "#C2410C"],
  c6: ["Bring a friend, both of you win", "#7B61FF"],
  c7: ["Tell us how we did on Friday", "#0F766E"],
};
const HISTORY: string[][] = [["Rules"], ["Locations"], ["Rewards", "Branding"], ["Rules"]];
const TEAM = [`${DEMO_USER.firstName} ${DEMO_USER.lastName}`, "Sam Demo"];

function seededConfig(orgId: string, c: CampaignSummary): CampaignConfig {
  const { locations } = demoNetworkSnapshot(orgId);
  const used = locations.filter((l) => l.campaigns.some((x) => x.id === c.id)).map((l) => l.id);
  const active = locations.filter((l) => l.status === "active").map((l) => l.id);
  const [headline, accentColor] = HEADLINE[c.id] ?? [c.name, "#7B61FF"];
  return {
    schemaVersion: 1,
    objective: OBJECTIVE[c.type] ?? "acquire",
    type: c.type,
    name: c.name,
    audience: {
      scope: c.type === "referral" ? "new" : c.type === "loyalty" ? "returning" : "everyone",
      requireMarketingConsent: true,
    },
    rules: {
      // A draft can be incomplete; the editor flags the gaps before it can be published.
      startsAt: c.startsAt ?? "",
      endsAt: c.endsAt ?? "",
      maxParticipationsPerCustomer: c.type === "loyalty" ? 100 : 1,
      verification:
        c.type === "treasure_hunt" || c.type === "digital_passport"
          ? "rotating_qr"
          : c.type === "coupon"
            ? "purchase_receipt"
            : "merchant_confirm",
    },
    locationIds: used.length ? used : active.slice(0, 2),
    rewards: { pointsPerAction: POINTS[c.type] ?? 10, rewardIds: [] },
    branding: { headline, accentColor },
  };
}

function seededVersions(c: CampaignSummary): CampaignVersion[] {
  // Version 1 is saved well before launch; later versions spread out up to the last update.
  const last = Date.parse(c.updatedAt);
  const first = Math.min(last, Date.parse(c.startsAt ?? c.updatedAt) - 10 * DAY);
  const step = c.configVersion > 1 ? (last - first) / (c.configVersion - 1) : 0;
  return Array.from({ length: c.configVersion }, (_, i) => {
    const version = i + 1;
    return {
      version,
      savedAt: new Date(c.configVersion === 1 ? first : first + i * step).toISOString(),
      savedBy: TEAM[i % TEAM.length],
      changed: version === 1 ? [] : HISTORY[(version - 2) % HISTORY.length],
    };
  });
}

function stored(orgId: string, c: CampaignSummary): Stored {
  const org = (configs[orgId] ??= {});
  return (org[c.id] ??= { config: seededConfig(orgId, c), versions: seededVersions(c) });
}

export function demoCampaignDetail(orgId: string, id: string): CampaignDetail | undefined {
  const c = demoCampaignById(id);
  if (!c) return undefined;
  const s = stored(orgId, c);
  return { ...c, config: s.config, versions: s.versions };
}

/** Problems that stop a campaign being published, from the same schema the editor uses. */
export function demoPublishProblems(orgId: string, id: string): string[] {
  const c = demoCampaignById(id);
  if (!c) return ["Campaign not found"];
  const config = stored(orgId, c).config;
  if (!config) return ["Set the campaign up first"];
  const parsed = CampaignConfigSchema.safeParse(config);
  return parsed.success ? [] : [...new Set(parsed.error.issues.map((i) => i.message))];
}

const SECTIONS: [keyof CampaignConfig, string][] = [
  ["name", "Name"],
  ["objective", "Objective"],
  ["audience", "Audience"],
  ["rules", "Rules"],
  ["locationIds", "Locations"],
  ["rewards", "Rewards"],
  ["branding", "Branding"],
];

export function changedSections(a: CampaignConfig | null, b: CampaignConfig) {
  if (!a) return SECTIONS.map(([, label]) => label);
  return SECTIONS.filter(([k]) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map(
    ([, label]) => label,
  );
}

/** Writes version N+1. Returns the sections that changed (empty = nothing to save). */
export function saveDemoConfig(orgId: string, id: string, config: CampaignConfig) {
  const c = demoCampaignById(id);
  if (!c) throw new Error("Campaign not found");
  const s = stored(orgId, c);
  const changed = changedSections(s.config, config);
  if (changed.length === 0) return { campaign: c, changed };
  const version = c.configVersion + 1;
  s.config = config;
  s.versions = [
    ...s.versions,
    { version, savedAt: new Date().toISOString(), savedBy: TEAM[0], changed },
  ];
  const next: CampaignSummary = {
    ...c,
    name: config.name,
    startsAt: config.rules.startsAt || null,
    endsAt: config.rules.endsAt || null,
    configVersion: version,
    updatedAt: demoToday(),
  };
  putDemoCampaign(next);
  return { campaign: next, changed };
}

/** Stores the config of a new or duplicated campaign as version 1. */
export function rememberDemoConfig(orgId: string, id: string, config: CampaignConfig | null) {
  (configs[orgId] ??= {})[id] = {
    config,
    versions: [{ version: 1, savedAt: new Date().toISOString(), savedBy: TEAM[0], changed: [] }],
  };
}

/* ---------- Analytics ---------- */

function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/** Splits a total into integer parts proportional to the weights, summing exactly. */
function split(total: number, weights: number[]) {
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const raw = weights.map((w) => (total * w) / sum);
  const out = raw.map(Math.floor);
  let rest = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0; rest > 0; k = (k + 1) % order.length, rest--) out[order[k][1]]++;
  return out;
}

/** Last day the campaign collected activity: today, its end date, or when it was paused. */
function lastActiveDay(c: CampaignSummary) {
  const today = demoToday();
  let end = c.endsAt && c.endsAt < today ? c.endsAt : today;
  if (c.status === "paused" && c.updatedAt < end) end = c.updatedAt;
  return end;
}

export function demoCampaignAnalytics(orgId: string, c: CampaignSummary): CampaignAnalytics {
  const { locations } = demoNetworkSnapshot(orgId);
  const byLocation = locations
    .flatMap((l) => {
      const hit = l.campaigns.find((x) => x.id === c.id);
      return hit ? [{ id: l.id, name: l.name, verifiedVisits: hit.verifiedVisits }] : [];
    })
    .sort((a, b) => b.verifiedVisits - a.verifiedVisits);

  const ran = c.startsAt && ["active", "paused", "completed", "archived"].includes(c.status);
  if (!ran || !c.startsAt) return { daily: [], byLocation };
  const from = Date.parse(c.startsAt);
  const to = Date.parse(lastActiveDay(c));
  const days = Math.max(1, Math.round((to - from) / DAY) + 1);
  const rnd = seeded(c.id.split("").reduce((a, ch) => a + ch.charCodeAt(0), 7));
  // Busy launch, a lull, then a pick-up near the end; weekends a little higher.
  const weights = Array.from({ length: days }, (_, i) => {
    const t = days === 1 ? 0 : i / (days - 1);
    const shape = 1.4 - 1.1 * t + 0.9 * t * t;
    const weekend = [0, 6].includes(new Date(from + i * DAY).getUTCDay()) ? 1.3 : 1;
    return shape * weekend * (0.8 + rnd() * 0.4);
  });
  const joined = split(c.participants, weights);
  const engagements = split(c.engagements, weights);
  const verified = split(c.verifiedConversions, weights);
  return {
    daily: weights.map((_, i) => ({
      date: new Date(from + i * DAY).toISOString().slice(0, 10),
      joined: joined[i],
      engagements: engagements[i],
      verified: verified[i],
    })),
    byLocation,
  };
}

/* ---------- Links ---------- */

export function demoCampaignLinks(orgId: string, id: string): CampaignLinks {
  const config = demoCampaignDetail(orgId, id)?.config;
  const inConfig = new Set(config?.rewards.rewardIds ?? []);
  return {
    hunts: demoHuntsSnapshot(orgId)
      .filter((h) => h.campaign?.id === id)
      .map((h) => ({ id: h.id, name: h.name, status: h.status })),
    qrCodes: demoQrSnapshot(orgId)
      .filter((q) => q.campaign?.id === id)
      .map((q) => ({
        id: q.id,
        name: q.label,
        type: q.type,
        scans: q.stats.scans30d,
        status: q.status,
      })),
    rewards: demoRewards(orgId)
      .rewards.filter(
        (r) =>
          r.status !== "archived" &&
          (inConfig.has(r.id) ||
            r.eligibility.rules.some((x) => x.type === "campaign_joined" && x.refId === id)),
      )
      .map((r) => ({
        id: r.id,
        name: r.name,
        status: r.status,
        via: inConfig.has(r.id) ? ("config" as const) : ("eligibility" as const),
      })),
    coupons: demoCouponsSnapshot(orgId)
      .filter((c) => c.campaign?.id === id)
      .map((c) => ({ id: c.id, name: c.name, code: c.code, status: c.status })),
  };
}
