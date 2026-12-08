/*
 * DEMO MODE — Platform Super Admin. Every organisation, figure, address and event here is
 * illustrative and generated from a fixed seed. Names are invented, emails use the reserved
 * `.invalid` domain and IP addresses come from the documentation ranges (RFC 5737).
 * In the product these come from the NestJS /admin endpoints.
 */
import type { PlanId, TeamRole } from "@/lib/dashboard/contracts";
import { planById } from "@/lib/dashboard/demo-billing";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import type {
  ApiMonitoring,
  PlatformBilling,
  PlatformOrg,
  PlatformOrgFilters,
  PlatformOrgType,
  PlatformUser,
  PlatformUserFilters,
  PlatformUsage,
  SecurityEvent,
  SecurityFilters,
  SecurityKind,
  SecuritySeverity,
  SystemHealth,
} from "./contracts";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const iso = (t: number) => new Date(t).toISOString();

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const DEMO_ADMIN = "Sam Platform (demo)";

/* ---------- Organisations ---------- */

const SEED_ORGS: [string, PlatformOrgType, string][] = [
  ["Demo Retail Co.", "business", "Kochi"],
  ["Demo Town Festival", "festival", "Wayanad"],
  ["Harbour Bakes", "business", "Mangaluru"],
  ["Riverside Night Market", "festival", "Kozhikode"],
  ["Greenleaf Pharmacy", "business", "Mysuru"],
  ["Lakeview Book Fair", "festival", "Bhopal"],
  ["Copper Kettle Cafés", "business", "Pune"],
  ["Hill Station Food Walk", "festival", "Ooty"],
  ["Northside Fitness", "business", "Jaipur"],
  ["Monsoon Music Week", "festival", "Thrissur"],
  ["Saffron Street Eats", "business", "Indore"],
  ["Old Town Craft Mela", "festival", "Varanasi"],
  ["Bluebell Opticians", "business", "Coimbatore"],
  ["Spice Route Stores", "business", "Kannur"],
  ["Coastal Kite Festival", "festival", "Udupi"],
  ["Metro Mobile Repairs", "business", "Hyderabad"],
  ["Temple Road Sweets", "business", "Madurai"],
  ["City Lights Carnival", "festival", "Nagpur"],
  ["Sunrise Salons", "business", "Chandigarh"],
  ["Uptown Pet Supplies", "business", "Bengaluru"],
  ["Heritage Walk Week", "festival", "Mysuru"],
  ["Market Square Traders", "business", "Surat"],
];

const OWNERS = [
  "Anita",
  "Ravi",
  "Meera",
  "Joseph",
  "Farah",
  "Kiran",
  "Deepa",
  "Arjun",
  "Nisha",
  "Vikram",
  "Leela",
  "Tom",
];
const LAST = ["K.", "S.", "M.", "P.", "R.", "N.", "T.", "D."];

function buildOrgs(): PlatformOrg[] {
  const r = rng(2027);
  return SEED_ORGS.map(([name, type, city], i) => {
    const plan: PlanId =
      type === "festival"
        ? r() < 0.6
          ? "scale"
          : "growth"
        : r() < 0.45
          ? "starter"
          : r() < 0.8
            ? "growth"
            : "scale";
    const id =
      i === 0 ? "demo-retail" : i === 1 ? "demo-festival" : `org-${String(i + 1).padStart(3, "0")}`;
    const ageDays = i >= SEED_ORGS.length - 2 ? 12 + (i % 2) * 11 : Math.floor(45 + r() * 520);
    const trial = ageDays < 30 && i > 1;
    const yearly = r() < 0.35;
    const p = planById(plan).price;
    const size = plan === "scale" ? 6 : plan === "growth" ? 2.5 : 1;
    const customers = Math.round((300 + r() * 2200) * size);
    const scans = Math.round(customers * (1.5 + r() * 3));
    const owner = `${OWNERS[i % OWNERS.length]} ${LAST[(i * 3) % LAST.length]}`;
    const org: PlatformOrg = {
      id,
      name,
      type,
      status: trial ? "trial" : "active",
      plan,
      billing: trial ? "trialing" : "paid",
      mrr: trial ? 0 : yearly ? Math.round(p.year / 12) : p.month,
      owner: { name: owner, email: `${owner.split(" ")[0].toLowerCase()}@${id}.invalid` },
      city,
      createdAt: iso(DEMO_NOW - ageDays * DAY),
      lastActiveAt: iso(DEMO_NOW - Math.floor(r() * 50) * HOUR),
      counts: {
        businesses:
          type === "festival"
            ? Math.round(8 + r() * 40)
            : Math.max(1, Math.round(size * (1 + r()))),
        locations: Math.round(size * (1 + r() * 4)),
        members: Math.round(2 + size * r() * 8),
        customers,
      },
      activeCampaigns: Math.round(r() * size * 2) + (type === "festival" ? 2 : 0),
      usage: {
        scans,
        verifiedActions: Math.round(scans * (0.35 + r() * 0.3)),
        redemptions: Math.round(scans * (0.04 + r() * 0.06)),
        apiRequests: Math.round(scans * (8 + r() * 6)),
      },
      flags: [],
      suspension: null,
    };
    return org;
  });
}

interface Store {
  orgs: PlatformOrg[];
  events: SecurityEvent[];
  users: PlatformUser[];
}
let store: Store | null = null;
let clock = DEMO_NOW;
const tick = () => (clock += 1000);

function s(): Store {
  if (store) return store;
  const orgs = buildOrgs();
  // A few situations an admin should notice. Fixed, so the demo always tells the same story.
  const pastDue = orgs[6];
  pastDue.billing = "past_due";
  pastDue.flags.push({
    kind: "payment_failed",
    note: "Card declined twice. Next retry in 2 days.",
  });
  const spike = orgs[9];
  spike.usage.scans *= 4;
  spike.flags.push({ kind: "usage_spike", note: "Scans are 4× the usual daily rate for 3 days." });
  const overLimit = orgs[12];
  overLimit.counts.locations = (planById(overLimit.plan).limits.locations ?? 0) + 2;
  overLimit.flags.push({ kind: "over_limit", note: "2 locations over the plan limit." });
  const logins = orgs[15];
  logins.flags.push({
    kind: "many_failed_logins",
    note: "41 failed sign-ins on one account in an hour.",
  });
  const suspended = orgs[18];
  suspended.status = "suspended";
  suspended.billing = "cancelled";
  suspended.mrr = 0;
  suspended.suspension = {
    reason: "Unpaid for 60 days after three reminders.",
    at: iso(DEMO_NOW - 9 * DAY),
    by: "Priya Platform (demo)",
  };
  store = { orgs, events: buildEvents(orgs), users: buildUsers(orgs) };
  return store;
}

function q(text: string, ...fields: string[]) {
  const t = text.trim().toLowerCase();
  return !t || fields.some((f) => f.toLowerCase().includes(t));
}

export function demoPlatformOrgs(f: PlatformOrgFilters): PlatformOrg[] {
  return structuredClone(
    s().orgs.filter(
      (o) =>
        q(f.q, o.name, o.city, o.owner.name, o.id) &&
        (f.status === "all" || o.status === f.status) &&
        (f.plan === "all" || o.plan === f.plan) &&
        (f.type === "all" || o.type === f.type) &&
        (!f.flagged || o.flags.length > 0),
    ),
  );
}

export function demoPlatformOrg(id: string): PlatformOrg {
  const o = s().orgs.find((x) => x.id === id);
  if (!o) throw new Error("No organisation has that id.");
  return structuredClone(o);
}

export function suspendDemoOrg(id: string, reason: string): PlatformOrg {
  const o = s().orgs.find((x) => x.id === id);
  if (!o) throw new Error("No organisation has that id.");
  if (o.status === "suspended") throw new Error(`${o.name} is already suspended.`);
  o.status = "suspended";
  o.suspension = { reason, at: iso(tick()), by: DEMO_ADMIN };
  logAdmin(o, `Suspended ${o.name}: ${reason}`);
  return structuredClone(o);
}

export function reactivateDemoOrg(id: string): PlatformOrg {
  const o = s().orgs.find((x) => x.id === id);
  if (!o) throw new Error("No organisation has that id.");
  if (o.status !== "suspended") throw new Error(`${o.name} isn’t suspended.`);
  o.status = o.billing === "trialing" ? "trial" : "active";
  o.suspension = null;
  logAdmin(o, `Reactivated ${o.name}`);
  return structuredClone(o);
}

function logAdmin(o: PlatformOrg, summary: string) {
  const t = tick();
  s().events.unshift({
    id: `se-${t}`,
    at: iso(t),
    kind: "admin_action",
    severity: "warning",
    actor: { kind: "platform_admin", label: DEMO_ADMIN },
    org: { id: o.id, name: o.name },
    ip: "198.51.100.x",
    summary,
    requestId: `req_${t.toString(36)}`,
  });
}

/* ---------- Usage ---------- */

export function demoPlatformUsage(days: 7 | 30 | 90): PlatformUsage {
  const orgs = s().orgs;
  const r = rng(days * 31);
  const scans30 = orgs.reduce((a, o) => a + o.usage.scans, 0);
  const verified30 = orgs.reduce((a, o) => a + o.usage.verifiedActions, 0);
  const daily = Array.from({ length: days }, (_, i) => {
    const t = DEMO_NOW - (days - 1 - i) * DAY;
    const weekend = [0, 6].includes(new Date(t).getUTCDay()) ? 1.35 : 1;
    const trend = 0.75 + (0.25 * i) / days;
    const scans = Math.round((scans30 / 30) * weekend * trend * (0.85 + r() * 0.3));
    return {
      date: iso(t).slice(0, 10),
      scans,
      verifiedActions: Math.round(scans * (verified30 / scans30) * (0.9 + r() * 0.2)),
      signups: r() < 0.12 ? 1 : 0,
    };
  });
  const sum = (k: "scans" | "verifiedActions") => daily.reduce((a, d) => a + d[k], 0);
  const active = orgs.filter((o) => o.status !== "suspended");
  const customers = orgs.reduce((a, o) => a + o.counts.customers, 0);
  const prev = (v: number, f: number) => Math.round(v * f);
  return {
    period: { from: daily[0].date, to: daily[daily.length - 1].date },
    stats: [
      {
        key: "orgs",
        label: "Active organisations",
        value: active.length,
        previous: active.length - 2,
        unit: "count",
        note: "Not suspended, including trials.",
      },
      {
        key: "customers",
        label: "Customers across all organisations",
        value: customers,
        previous: prev(customers, 0.93),
        unit: "count",
        note: "Counted once per organisation; one person in two organisations counts twice.",
      },
      {
        key: "scans",
        label: "QR scans",
        value: sum("scans"),
        previous: prev(sum("scans"), 0.88),
        unit: "count",
        note: "Every scan, including ones that didn’t lead to an action.",
      },
      {
        key: "verified",
        label: "Verified actions",
        value: sum("verifiedActions"),
        previous: prev(sum("verifiedActions"), 0.9),
        unit: "count",
        note: "Visits, check-ins and tasks the server verified.",
      },
      {
        key: "signups",
        label: "New organisations",
        value: daily.reduce((a, d) => a + d.signups, 0),
        previous: Math.max(1, Math.round(days / 12)),
        unit: "count",
        note: "Sign-ups in the period, trials included.",
      },
    ],
    daily,
    byType: (["business", "festival"] as const).map((type) => ({
      type,
      orgs: orgs.filter((o) => o.type === type).length,
      scans: orgs.filter((o) => o.type === type).reduce((a, o) => a + o.usage.scans, 0),
    })),
    topOrgs: [...orgs]
      .sort((a, b) => b.usage.scans - a.usage.scans)
      .slice(0, 6)
      .map((o) => ({
        id: o.id,
        name: o.name,
        scans: o.usage.scans,
        verifiedActions: o.usage.verifiedActions,
      })),
  };
}

/* ---------- Health ---------- */

export function demoSystemHealth(): SystemHealth {
  return {
    checkedAt: iso(DEMO_NOW - 40_000),
    services: [
      {
        id: "api",
        name: "Engage OS API",
        description: "NestJS, all dashboard and app requests",
        state: "operational",
        latencyMs: 84,
        uptime30d: 99.97,
        note: null,
      },
      {
        id: "db",
        name: "PostgreSQL",
        description: "Primary database",
        state: "operational",
        latencyMs: 6,
        uptime30d: 99.99,
        note: null,
      },
      {
        id: "auth",
        name: "Sign-in",
        description: "Accounts, sessions and one-time codes",
        state: "operational",
        latencyMs: 132,
        uptime30d: 99.95,
        note: null,
      },
      {
        id: "storage",
        name: "File storage",
        description: "Logos, contest photos and exports",
        state: "operational",
        latencyMs: 210,
        uptime30d: 99.98,
        note: null,
      },
      {
        id: "realtime",
        name: "Realtime",
        description: "Live leaderboards and dashboard updates",
        state: "operational",
        latencyMs: 48,
        uptime30d: 99.9,
        note: null,
      },
      {
        id: "whatsapp",
        name: "WhatsApp delivery",
        description: "Messages through the WhatsApp Business provider",
        state: "degraded",
        latencyMs: 2400,
        uptime30d: 99.2,
        note: "The provider is delivering slowly. Messages are queued and retried, none are lost.",
      },
      {
        id: "payments",
        name: "Payments",
        description: "Subscription billing provider",
        state: "operational",
        latencyMs: 380,
        uptime30d: 99.96,
        note: null,
      },
    ],
    queues: [
      {
        name: "notifications",
        description: "Email, SMS and WhatsApp sends",
        waiting: 1840,
        active: 12,
        failed24h: 37,
        oldestWaitSec: 540,
      },
      {
        name: "automations",
        description: "Workflow steps and waits",
        waiting: 64,
        active: 4,
        failed24h: 3,
        oldestWaitSec: 18,
      },
      {
        name: "exports",
        description: "CSV and report generation",
        waiting: 2,
        active: 1,
        failed24h: 0,
        oldestWaitSec: 6,
      },
      {
        name: "analytics",
        description: "Nightly aggregates and rollups",
        waiting: 0,
        active: 0,
        failed24h: 0,
        oldestWaitSec: 0,
      },
    ],
    database: {
      connectionsUsed: 46,
      connectionsMax: 200,
      storageGb: 38.4,
      storageMaxGb: 100,
      slowQueries24h: 12,
      lastBackupAt: iso(DEMO_NOW - 7 * HOUR),
    },
    incidents: [
      {
        id: "inc-3",
        title: "Slow WhatsApp delivery",
        impact: "minor",
        status: "monitoring",
        startedAt: iso(DEMO_NOW - 3 * HOUR),
        resolvedAt: null,
        updates: [
          {
            at: iso(DEMO_NOW - 3 * HOUR),
            text: "Delivery times from the WhatsApp provider rose above 2 seconds.",
          },
          {
            at: iso(DEMO_NOW - 1 * HOUR),
            text: "Provider confirmed the slowdown. Queue is draining; no messages lost.",
          },
        ],
      },
      {
        id: "inc-2",
        title: "Sign-in codes delayed",
        impact: "major",
        status: "resolved",
        startedAt: iso(DEMO_NOW - 6 * DAY - 5 * HOUR),
        resolvedAt: iso(DEMO_NOW - 6 * DAY - 4 * HOUR),
        updates: [
          {
            at: iso(DEMO_NOW - 6 * DAY - 5 * HOUR),
            text: "One-time sign-in codes arriving late by email.",
          },
          {
            at: iso(DEMO_NOW - 6 * DAY - 4 * HOUR),
            text: "Switched to the backup email route. Codes arrive normally.",
          },
        ],
      },
    ],
  };
}

/* ---------- API monitoring ---------- */

const ENDPOINTS: [ApiMonitoring["endpoints"][number]["method"], string, number, number, number][] =
  [
    ["POST", "/public/scans", 0.31, 0.004, 120],
    ["POST", "/public/actions/verify", 0.18, 0.012, 240],
    ["GET", "/public/campaigns/:slug", 0.16, 0.001, 90],
    ["GET", "/analytics/overview", 0.06, 0.002, 610],
    ["GET", "/customers", 0.05, 0.003, 180],
    ["POST", "/rewards/:id/claims", 0.05, 0.021, 310],
    ["GET", "/leaderboards/:id", 0.08, 0.001, 70],
    ["POST", "/counter/pickups/:code/redeem", 0.02, 0.009, 260],
    ["POST", "/auth/sign-in", 0.03, 0.084, 420],
    ["GET", "/admin/organizations", 0.001, 0, 150],
  ];

export function demoApiMonitoring(window: "24h" | "7d"): ApiMonitoring {
  const orgs = s().orgs;
  const r = rng(window === "24h" ? 24 : 168);
  const points = window === "24h" ? 24 : 28;
  const step = window === "24h" ? HOUR : 6 * HOUR;
  const daily = orgs.reduce((a, o) => a + o.usage.apiRequests, 0) / 30;
  const perPoint = (daily * (window === "24h" ? 1 : 7)) / points;
  const series = Array.from({ length: points }, (_, i) => {
    const t = DEMO_NOW - (points - 1 - i) * step;
    const h = new Date(t).getUTCHours();
    const curve =
      window === "24h" ? 0.3 + 1.4 * Math.max(0, Math.sin(((h - 2) / 24) * Math.PI)) : 1;
    const requests = Math.round(perPoint * curve * (0.85 + r() * 0.3));
    const spike = window === "24h" && i === points - 3;
    return {
      at: iso(t),
      requests,
      errors: Math.round(requests * (spike ? 0.03 : 0.004 + r() * 0.004)),
      p95Ms: Math.round((spike ? 900 : 260) + r() * 120),
    };
  });
  const requests = series.reduce((a, x) => a + x.requests, 0);
  const errors = series.reduce((a, x) => a + x.errors, 0);
  return {
    window,
    totals: {
      requests,
      errorRate: errors / requests,
      p50Ms: 72,
      p95Ms: Math.round(series.reduce((a, x) => a + x.p95Ms, 0) / series.length),
      rateLimited: Math.round(requests * 0.0011),
    },
    series,
    endpoints: ENDPOINTS.map(([method, path, share, errorRate, p95]) => ({
      method,
      path,
      requests: Math.round(requests * share),
      errorRate,
      p95Ms: p95,
    })),
    errors: [
      {
        status: 401,
        code: "INVALID_CREDENTIALS",
        count: Math.round(requests * 0.0021),
        lastAt: iso(DEMO_NOW - 120_000),
        example: "POST /auth/sign-in",
      },
      {
        status: 409,
        code: "ALREADY_CLAIMED",
        count: Math.round(requests * 0.0009),
        lastAt: iso(DEMO_NOW - 600_000),
        example: "POST /rewards/:id/claims",
      },
      {
        status: 422,
        code: "OUTSIDE_GEOFENCE",
        count: Math.round(requests * 0.0014),
        lastAt: iso(DEMO_NOW - 240_000),
        example: "POST /public/actions/verify",
      },
      {
        status: 429,
        code: "RATE_LIMITED",
        count: Math.round(requests * 0.0011),
        lastAt: iso(DEMO_NOW - 60_000),
        example: "POST /public/scans",
      },
      {
        status: 502,
        code: "PROVIDER_UNAVAILABLE",
        count: Math.round(requests * 0.0004),
        lastAt: iso(DEMO_NOW - 2 * HOUR),
        example: "POST /messages/whatsapp",
      },
    ],
    clients: [
      orgs[9],
      ...orgs.filter((o, i) => i !== 9 && o.plan !== "starter" && o.status === "active"),
    ]
      .slice(0, 6)
      .map((o, i) => ({
        id: `key-${o.id}`,
        label: i % 2 ? "POS integration" : "Website widget",
        keyPrefix: `eos_live_${o.id.slice(-3)}${"abcdef"[i]}…`,
        org: { id: o.id, name: o.name },
        requests: Math.round(o.usage.apiRequests / (window === "24h" ? 30 : 4.3) / 4),
        rateLimited: o.id === "org-010" ? 2140 : Math.round(r() * 20),
        lastSeenAt: iso(DEMO_NOW - Math.round(r() * 40) * 60_000),
      })),
  };
}

/* ---------- Billing ---------- */

export function demoPlatformBilling(): PlatformBilling {
  const orgs = s().orgs;
  const paying = orgs.filter((o) => o.mrr > 0 && o.status !== "suspended");
  const mrr = paying.reduce((a, o) => a + o.mrr, 0);
  const pastDue = orgs.filter((o) => o.billing === "past_due");
  const monthly = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(DEMO_NOW);
    d.setUTCMonth(d.getUTCMonth() - (11 - i), 1);
    const f = 0.42 + (0.58 * i) / 11;
    return {
      month: iso(d.getTime()).slice(0, 7),
      mrr: Math.round(mrr * f),
      newMrr: Math.round(mrr * 0.07 * (0.6 + ((i * 7) % 5) / 6)),
      churnedMrr: Math.round(mrr * 0.012 * (1 + (i % 3))),
    };
  });
  return {
    asOf: iso(DEMO_NOW),
    mrr,
    mrrPrevious: monthly[10].mrr,
    payingOrgs: paying.length,
    trialing: orgs.filter((o) => o.billing === "trialing").length,
    pastDue: {
      orgs: pastDue.length,
      amount: pastDue.reduce((a, o) => a + planById(o.plan).price.month, 0),
    },
    churned30d: 1,
    byPlan: (["starter", "growth", "scale"] as const).map((plan) => ({
      plan,
      orgs: paying.filter((o) => o.plan === plan).length,
      mrr: paying.filter((o) => o.plan === plan).reduce((a, o) => a + o.mrr, 0),
    })),
    monthly,
    failedPayments: pastDue.map((o) => ({
      id: `fp-${o.id}`,
      org: { id: o.id, name: o.name },
      amount: planById(o.plan).price.month,
      attempts: 2,
      reason: "Card declined by the bank",
      nextRetryAt: iso(DEMO_NOW + 2 * DAY),
    })),
    trialsEnding: orgs
      .filter((o) => o.billing === "trialing")
      .map((o) => ({
        org: { id: o.id, name: o.name },
        plan: o.plan,
        endsAt: iso(Date.parse(o.createdAt) + 30 * DAY),
      }))
      .sort((a, b) => a.endsAt.localeCompare(b.endsAt)),
  };
}

/* ---------- Security ---------- */

function buildEvents(orgs: PlatformOrg[]): SecurityEvent[] {
  const r = rng(77);
  const kinds: [SecurityKind, SecuritySeverity, number][] = [
    ["sign_in_failed", "info", 30],
    ["sign_in_new_device", "info", 14],
    ["permission_denied", "warning", 10],
    ["rate_limited", "warning", 8],
    ["api_key_created", "info", 4],
    ["api_key_revoked", "info", 2],
    ["data_export", "info", 6],
    ["mfa_disabled", "warning", 2],
  ];
  const total = kinds.reduce((a, k) => a + k[2], 0);
  const pick = () => {
    let x = r() * total;
    for (const k of kinds) if ((x -= k[2]) < 0) return k;
    return kinds[0];
  };
  const events: SecurityEvent[] = [];
  for (let i = 0; i < 90; i++) {
    const [kind, severity] = pick();
    const o = orgs[Math.floor(r() * orgs.length)];
    const t = DEMO_NOW - Math.floor(r() * 7 * DAY);
    const who = `${OWNERS[Math.floor(r() * OWNERS.length)]} ${LAST[Math.floor(r() * LAST.length)]}`;
    const summary: Record<SecurityKind, string> = {
      sign_in_failed: `Wrong password for ${who}`,
      sign_in_new_device: `${who} signed in from a new browser`,
      mfa_disabled: `${who} turned off two-step verification`,
      permission_denied: `${who} tried to open Billing without permission`,
      rate_limited: "Public scan endpoint limited a single address",
      api_key_created: `${who} created an API key`,
      api_key_revoked: `${who} revoked an API key`,
      data_export: `${who} exported the customer list (CSV)`,
      admin_action: "",
    };
    events.push({
      id: `se-${i}`,
      at: iso(t),
      kind,
      severity,
      actor:
        kind === "rate_limited"
          ? { kind: "unknown", label: "Unknown client" }
          : { kind: "user", label: who },
      org: { id: o.id, name: o.name },
      ip: `203.0.113.x`,
      summary: summary[kind],
      requestId: `req_${(t + i).toString(36)}`,
    });
  }
  // The story behind the "many failed sign-ins" flag.
  const flagged = orgs[15];
  events.push({
    id: "se-burst",
    at: iso(DEMO_NOW - 2 * HOUR),
    kind: "sign_in_failed",
    severity: "critical",
    actor: { kind: "unknown", label: "Unknown" },
    org: { id: flagged.id, name: flagged.name },
    ip: "192.0.2.x",
    summary:
      "41 failed sign-ins on one account within an hour. The account is locked for 30 minutes.",
    requestId: "req_burst41",
  });
  events.push({
    id: "se-susp",
    at: iso(DEMO_NOW - 9 * DAY),
    kind: "admin_action",
    severity: "warning",
    actor: { kind: "platform_admin", label: "Priya Platform (demo)" },
    org: { id: orgs[18].id, name: orgs[18].name },
    ip: "198.51.100.x",
    summary: `Suspended ${orgs[18].name}: Unpaid for 60 days after three reminders.`,
    requestId: "req_susp18",
  });
  return events.sort((a, b) => b.at.localeCompare(a.at));
}

export function demoSecurityEvents(f: SecurityFilters): SecurityEvent[] {
  return structuredClone(
    s().events.filter(
      (e) =>
        q(f.q, e.summary, e.actor.label, e.org?.name ?? "", e.requestId) &&
        (f.severity === "all" || e.severity === f.severity) &&
        (f.kind === "all" || e.kind === f.kind) &&
        (!f.orgId || e.org?.id === f.orgId),
    ),
  );
}

/* ---------- Users ---------- */

const MEMBER_ROLES: TeamRole[] = [
  "org_admin",
  "business_owner",
  "business_staff",
  "business_staff",
];

function buildUsers(orgs: PlatformOrg[]): PlatformUser[] {
  const r = rng(404);
  const users: PlatformUser[] = [];
  const seen = new Map<string, PlatformUser>();
  orgs.forEach((o, i) => {
    const add = (name: string, role: TeamRole, offset: number) => {
      const key = name.toLowerCase();
      const existing = seen.get(key);
      if (existing && r() < 0.5) {
        existing.memberships.push({ org: { id: o.id, name: o.name }, role });
        return;
      }
      const id = `u-${String(users.length + 1).padStart(3, "0")}`;
      const invited = r() < 0.08;
      const u: PlatformUser = {
        id,
        name: existing ? `${name.split(" ")[0]} ${LAST[(users.length + 3) % LAST.length]}` : name,
        email: `${name.split(" ")[0].toLowerCase()}.${users.length + 1}@${o.id}.invalid`,
        status: invited ? "invited" : "active",
        platformAdmin: false,
        twoStep: role === "org_owner" ? r() < 0.75 : r() < 0.4,
        memberships: [{ org: { id: o.id, name: o.name }, role }],
        createdAt: iso(Date.parse(o.createdAt) + offset * DAY),
        lastSignInAt: invited ? null : iso(DEMO_NOW - Math.floor(r() * 20 * DAY)),
        activeSessions: invited ? 0 : 1 + Math.floor(r() * 3),
        lock: null,
      };
      users.push(u);
      seen.set(key, u);
    };
    add(o.owner.name, "org_owner", 0);
    const extra = 1 + Math.floor(r() * 2) + (o.plan === "scale" ? 1 : 0);
    for (let k = 0; k < extra; k++)
      add(
        `${OWNERS[(i * 5 + k * 7 + 3) % OWNERS.length]} ${LAST[(i + k) % LAST.length]}`,
        MEMBER_ROLES[k % MEMBER_ROLES.length],
        3 + k * 9,
      );
  });
  // The account behind the failed sign-in burst on orgs[15].
  const burst = users.find((u) => u.memberships.some((m) => m.org.id === orgs[15].id))!;
  burst.status = "locked";
  burst.activeSessions = 0;
  burst.lock = {
    reason: "Locked automatically after 41 failed sign-ins in an hour.",
    at: iso(DEMO_NOW - 2 * HOUR),
    by: "System",
  };
  for (const name of ["Priya Platform (demo)", DEMO_ADMIN]) {
    users.push({
      id: `u-admin-${users.length}`,
      name,
      email: `${name.split(" ")[0].toLowerCase()}@platform.invalid`,
      status: "active",
      platformAdmin: true,
      twoStep: true,
      memberships: [],
      createdAt: iso(DEMO_NOW - 400 * DAY),
      lastSignInAt: iso(DEMO_NOW - (name === DEMO_ADMIN ? 0.2 : 30) * HOUR),
      activeSessions: 1,
      lock: null,
    });
  }
  return users;
}

export function demoPlatformUsers(f: PlatformUserFilters): PlatformUser[] {
  return structuredClone(
    s().users.filter(
      (u) =>
        q(f.q, u.name, u.email, ...u.memberships.map((m) => m.org.name)) &&
        (f.status === "all" || u.status === f.status) &&
        (f.twoStep === "all" || u.twoStep === (f.twoStep === "on")),
    ),
  );
}

function userById(id: string) {
  const u = s().users.find((x) => x.id === id);
  if (!u) throw new Error("No account has that id.");
  return u;
}

function logUser(u: PlatformUser, summary: string) {
  const t = tick();
  const org = u.memberships[0]?.org ?? null;
  s().events.unshift({
    id: `se-${t}`,
    at: iso(t),
    kind: "admin_action",
    severity: "warning",
    actor: { kind: "platform_admin", label: DEMO_ADMIN },
    org,
    ip: "198.51.100.x",
    summary,
    requestId: `req_${t.toString(36)}`,
  });
}

export function lockDemoUser(id: string, reason: string): PlatformUser {
  const u = userById(id);
  if (u.platformAdmin) throw new Error("Platform admin accounts are managed separately.");
  if (u.status === "locked") throw new Error(`${u.name} is already locked.`);
  u.status = "locked";
  u.activeSessions = 0;
  u.lock = { reason, at: iso(tick()), by: DEMO_ADMIN };
  logUser(u, `Locked ${u.name}’s account: ${reason}`);
  return structuredClone(u);
}

export function unlockDemoUser(id: string): PlatformUser {
  const u = userById(id);
  if (u.status !== "locked") throw new Error(`${u.name} isn’t locked.`);
  u.status = u.lastSignInAt ? "active" : "invited";
  u.lock = null;
  logUser(u, `Unlocked ${u.name}’s account`);
  return structuredClone(u);
}

export function revokeDemoSessions(id: string): PlatformUser {
  const u = userById(id);
  if (u.activeSessions === 0) throw new Error(`${u.name} isn’t signed in anywhere.`);
  const n = u.activeSessions;
  u.activeSessions = 0;
  logUser(u, `Signed ${u.name} out of ${n} session${n === 1 ? "" : "s"}`);
  return structuredClone(u);
}
