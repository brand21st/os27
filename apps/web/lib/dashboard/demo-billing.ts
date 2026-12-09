/*
 * Demo billing per demo organisation. Plans and prices are examples for the demo, not real
 * pricing; live mode reads them from GET /billing/plans, priced from Razorpay. Usage is counted
 * from the other demo stores, so it matches what the rest of the dashboard shows. Demo mode
 * never opens Razorpay Checkout.
 */
import type {
  BillingChangeResult,
  BillingDetailsParsed,
  BillingInterval,
  BillingOverview,
  Invoice,
  Plan,
  PlanId,
  UsageMetric,
} from "./contracts";
import { demoCampaignList } from "./demo-campaigns";
import { demoCustomers } from "./demo-customers";
import { DEMO_NOW } from "./demo-rewards";
import { recordDemoAudit } from "./demo-settings";
import { demoTeam } from "./demo-team";
import { demoNetworkSnapshot } from "./network-queries";
import { demoQrSnapshot } from "./qr-queries";

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString();

export const DEMO_PLANS: (Plan & { price: Record<BillingInterval, number> })[] = [
  {
    id: "starter",
    name: "Starter",
    summary: "One business getting started with QR campaigns and rewards.",
    price: { month: 2499, year: 24990 },
    currency: "INR",
    limits: { locations: 3, team: 10, campaigns: 3, qrCodes: 25, customers: 1000 },
    features: ["Smart QR codes", "Rewards and coupons", "Loyalty points", "Email support"],
  },
  {
    id: "growth",
    name: "Growth",
    summary: "Growing networks running several campaigns at once.",
    price: { month: 7999, year: 79990 },
    currency: "INR",
    limits: { locations: 15, team: 30, campaigns: 10, qrCodes: 250, customers: 10000 },
    features: [
      "Everything in Starter",
      "Treasure hunts",
      "Customer timelines and consent history",
      "Audit log",
    ],
  },
  {
    id: "scale",
    name: "Scale",
    summary: "Festivals and multi-location brands with large audiences.",
    price: { month: 19999, year: 199990 },
    currency: "INR",
    limits: { locations: 60, team: 100, campaigns: null, qrCodes: 2000, customers: 50000 },
    features: [
      "Everything in Growth",
      "Unlimited active campaigns",
      "Room for large events",
      "Priority support",
    ],
  },
];

export const planById = (id: PlanId) => DEMO_PLANS.find((p) => p.id === id)!;
const RANK: Record<PlanId, number> = { starter: 0, growth: 1, scale: 2 };
export const isUpgrade = (from: PlanId, to: PlanId) => RANK[to] > RANK[from];

export const USAGE_LABEL: Record<UsageMetric, string> = {
  locations: "Active locations",
  team: "Team members",
  campaigns: "Active campaigns",
  qrCodes: "QR codes",
  customers: "Customers active in 30 days",
};

/** Counted live from the demo stores. */
function usage(orgId: string): BillingOverview["usage"] {
  const since = DEMO_NOW - 30 * DAY;
  return {
    locations: demoNetworkSnapshot(orgId).locations.filter((l) => l.status === "active").length,
    team: demoTeam(orgId).members.filter((m) => m.status === "active").length,
    campaigns: demoCampaignList().filter((c) => c.status === "active").length,
    qrCodes: demoQrSnapshot(orgId).length,
    customers: demoCustomers(orgId).filter((c) => Date.parse(c.lastActiveAt) >= since).length,
  };
}

type State = Omit<BillingOverview, "usage">;

function invoices(prefix: string, plan: PlanId, count: number, periodStart: number): Invoice[] {
  const p = planById(plan);
  return Array.from({ length: count }, (_, i) => {
    const start = periodStart - (i + 1) * 30 * DAY;
    const total = p.price.month;
    const tax = Math.round((total * 18) / 118);
    return {
      id: `${prefix}-inv-${count - i}`,
      number: `EOS-${prefix.toUpperCase()}-${String(1000 + count - i)}`,
      issuedAt: iso(start),
      periodStart: iso(start),
      periodEnd: iso(start + 30 * DAY),
      description: `${p.name} plan, monthly`,
      subtotal: total - tax,
      tax,
      total,
      currency: p.currency,
      status: "paid" as const,
      url: null,
    };
  });
}

const base = { ready: true, setupNote: null, environment: "test" as const };

function seed(): Record<string, State> {
  const festStart = DEMO_NOW - 18 * DAY;
  const retailStart = DEMO_NOW - 27 * DAY;
  return {
    "demo-festival": {
      ...base,
      plan: "growth",
      interval: "month",
      status: "active",
      currentPeriodStart: iso(festStart),
      currentPeriodEnd: iso(festStart + 30 * DAY),
      cancelAtPeriodEnd: false,
      scheduledChange: null,
      paymentMethod: { label: "Visa •••• 4242" },
      details: {
        legalName: "Demo Town Festival Committee",
        email: "accounts@festival.demo.invalid",
        taxId: "32ABCDE1234F1Z5",
        address: "Town Hall, Main Road, Demo Town, Kerala 673592, India",
      },
      invoices: invoices("fest", "growth", 8, festStart + 30 * DAY),
    },
    "demo-retail": {
      ...base,
      plan: "starter",
      interval: "month",
      status: "past_due",
      currentPeriodStart: iso(retailStart),
      currentPeriodEnd: iso(retailStart + 30 * DAY),
      cancelAtPeriodEnd: false,
      scheduledChange: null,
      paymentMethod: { label: "Mastercard •••• 4444" },
      details: {
        legalName: "Demo Retail Private Limited",
        email: "finance@retail.demo.invalid",
        taxId: null,
        address: "12 Main Street, Demo Town, Kerala 673592, India",
      },
      // The latest charge failed; Razorpay is retrying it.
      invoices: invoices("rtl", "starter", 9, retailStart + 30 * DAY).map((inv, i) =>
        i === 0 ? { ...inv, status: "open" as const } : inv,
      ),
    },
  };
}

let store: Record<string, State> | null = null;
function state(orgId: string): State {
  store ??= seed();
  return (store[orgId] ??= structuredClone(seed()["demo-retail"]));
}

export function demoBilling(orgId: string): BillingOverview {
  return structuredClone({ ...state(orgId), usage: usage(orgId) });
}

const money = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** Limits the current usage would break on `plan`, as readable lines. */
export function overLimits(u: BillingOverview["usage"], plan: Plan) {
  return (Object.keys(USAGE_LABEL) as UsageMetric[])
    .filter((k) => plan.limits[k] !== null && u[k] > plan.limits[k]!)
    .map(
      (k) =>
        `${USAGE_LABEL[k]}: ${u[k].toLocaleString("en-IN")} in use, ${plan.name} allows ${plan.limits[k]!.toLocaleString("en-IN")}`,
    );
}

const result = (orgId: string): BillingChangeResult => ({
  billing: demoBilling(orgId),
  checkout: null,
});

/**
 * Same rules as the API: every switch starts when the paid period ends, so nothing already paid
 * for is lost. Choosing the current plan drops a scheduled switch, or keeps a cancelled
 * subscription going after it ends.
 */
export function changeDemoPlan(
  orgId: string,
  plan: PlanId,
  interval: BillingInterval,
): BillingChangeResult {
  const s = state(orgId);
  if (s.status === "past_due")
    throw new Error("The last payment didn’t go through. Plan changes wait until it’s paid.");
  const p = planById(plan);
  const label = `${p.name}, ${interval === "month" ? "monthly" : "yearly"}`;
  if (plan === s.plan && interval === s.interval) {
    if (!s.scheduledChange && !s.cancelAtPeriodEnd)
      throw new Error(`You’re already on ${label}.`);
    if (s.scheduledChange) {
      recordDemoAudit(orgId, {
        action: "billing.change_cancelled",
        category: "billing",
        summary: "Kept the current plan and dropped the scheduled switch",
      });
    }
    if (s.cancelAtPeriodEnd) {
      recordDemoAudit(orgId, {
        action: "billing.renewed",
        category: "billing",
        summary: `Kept the subscription going on ${label} after the current period`,
      });
    }
    s.scheduledChange = null;
    s.cancelAtPeriodEnd = false;
    return result(orgId);
  }
  if (s.scheduledChange?.plan === plan && s.scheduledChange.interval === interval)
    throw new Error("That change is already scheduled.");
  s.scheduledChange = { plan, interval, at: s.currentPeriodEnd ?? iso(DEMO_NOW) };
  s.cancelAtPeriodEnd = false;
  recordDemoAudit(orgId, {
    action: "billing.change_scheduled",
    category: "billing",
    summary: `Scheduled a switch to ${label} (${money(p.price[interval])}) at the end of the billing period`,
  });
  return result(orgId);
}

export function cancelDemoSubscription(orgId: string) {
  const s = state(orgId);
  if (s.cancelAtPeriodEnd && !s.scheduledChange) return demoBilling(orgId);
  s.cancelAtPeriodEnd = true;
  s.scheduledChange = null;
  recordDemoAudit(orgId, {
    action: "billing.cancel_scheduled",
    category: "billing",
    summary: "Set the subscription to end at the close of the billing period",
  });
  return demoBilling(orgId);
}

export function saveDemoBillingDetails(orgId: string, input: BillingDetailsParsed) {
  const s = state(orgId);
  const next = { ...input, taxId: input.taxId || null };
  if (JSON.stringify(next) === JSON.stringify(s.details)) return demoBilling(orgId);
  s.details = next;
  recordDemoAudit(orgId, {
    action: "billing.details_updated",
    category: "billing",
    summary: "Updated the billing details",
  });
  return demoBilling(orgId);
}
