"use client";

/*
 * Demo customers are not a separate seed. They are everyone who appears in the demo points
 * ledger, reward claims or coupon redemptions of the organisation, so counts here agree with
 * the Rewards, Loyalty and Coupons pages. Contact details and consent are generated
 * deterministically from the customer id and are masked, as the API would send them.
 */

import type {
  ConsentChannel,
  ConsentEvent,
  CustomerActivity,
  CustomerDetail,
  CustomerSummary,
  LedgerEntry,
  TimelineItem,
} from "./contracts";
import { demoCouponRedemptions } from "./coupon-queries";
import { DEMO_USER } from "./demo";
import { DEMO_NOW } from "./demo-rewards";
import { recordDemoAudit } from "./demo-settings";
import { demoLoyaltySnapshot } from "./loyalty-queries";
import { demoState as demoRewards } from "./reward-queries";

const DAY = 86_400_000;
const EARNING = new Set(["checkpoint_verified", "campaign_rule", "points_reward", "adjustment"]);
const VERIFIED = new Set(["checkpoint_verified", "campaign_rule"]);
const CHANNELS: ConsentChannel[] = ["email", "sms", "whatsapp"];
export const NEW_DAYS = 7;
export const LAPSED_DAYS = 21;
export const STAFF_NAME = `${DEMO_USER.firstName} ${DEMO_USER.lastName}`;

/** Stable 0..1 value per (id, salt). */
function hash(id: string, salt: number) {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10_000) / 10_000;
}

/** Consent recorded by staff this session (withdrawals only), per organisation. */
const recorded: Record<string, ConsentEvent[]> = {};

interface Acc {
  id: string;
  label: string;
  times: number[];
  firstSource: string | null;
  verified: number;
  claimed: number;
  coupons: number;
  inLedger: boolean;
  balance: number;
  earned: number;
}

function collect(orgId: string) {
  const r = demoRewards(orgId);
  const program = demoLoyaltySnapshot(orgId);
  const since12m = DEMO_NOW - 365 * DAY;
  const map = new Map<string, Acc>();
  const get = (c: { id: string; label: string }) => {
    let a = map.get(c.id);
    if (!a) {
      a = {
        id: c.id,
        label: c.label,
        times: [],
        firstSource: null,
        verified: 0,
        claimed: 0,
        coupons: 0,
        inLedger: false,
        balance: 0,
        earned: 0,
      };
      map.set(c.id, a);
    }
    return a;
  };
  // Ledger is newest first: the first entry seen per customer holds the balance, and the
  // last one seen is their earliest activity.
  for (const e of r.ledger) {
    const a = get(e.customer);
    const t = Date.parse(e.createdAt);
    if (!a.inLedger) {
      a.inLedger = true;
      a.balance = e.balanceAfter;
    }
    a.times.push(t);
    a.firstSource = e.source.split(" · ")[0];
    if (VERIFIED.has(e.reason) && e.delta > 0) a.verified++;
    if (
      e.delta > 0 &&
      EARNING.has(e.reason) &&
      (program?.qualifyBy !== "rolling_12m" || t >= since12m)
    )
      a.earned += e.delta;
  }
  for (const c of r.claims) {
    const a = get(c.customer);
    a.times.push(Date.parse(c.claimedAt));
    if (c.redeemedAt) a.times.push(Date.parse(c.redeemedAt));
    if (c.status !== "cancelled") a.claimed++;
  }
  for (const x of demoCouponRedemptions(orgId)) {
    const a = get(x.customer);
    a.times.push(Date.parse(x.redeemedAt));
    a.coupons++;
    a.firstSource ??= x.coupon.name;
  }
  return { map, program };
}

function consentOf(orgId: string, a: Acc, firstSeen: number) {
  const hasEmail = hash(a.id, 1) < 0.7;
  const odds: Record<ConsentChannel, number> = {
    email: hasEmail ? 0.5 : 0,
    sms: 0.4,
    whatsapp: 0.6,
  };
  const source = `Joined via ${a.firstSource ?? "a campaign"}`;
  const events: ConsentEvent[] = [];
  CHANNELS.forEach((ch, i) => {
    if (hash(a.id, 10 + i) >= odds[ch]) return;
    events.push({
      id: `${a.id}-${ch}-1`,
      channel: ch,
      granted: true,
      at: new Date(firstSeen).toISOString(),
      source,
    });
    // About one in ten later opted out themselves.
    if (hash(a.id, 20 + i) < 0.1) {
      const at = firstSeen + Math.floor(hash(a.id, 30 + i) * (DEMO_NOW - firstSeen));
      events.push({
        id: `${a.id}-${ch}-2`,
        channel: ch,
        granted: false,
        at: new Date(at).toISOString(),
        source: ch === "email" ? "Unsubscribe link in email" : "Replied STOP",
      });
    }
  });
  events.push(...(recorded[orgId] ?? []).filter((e) => e.id.startsWith(`${a.id}-`)));
  events.sort((x, y) => x.at.localeCompare(y.at));
  const current = Object.fromEntries(CHANNELS.map((c) => [c, false])) as Record<
    ConsentChannel,
    boolean
  >;
  for (const e of events) current[e.channel] = e.granted;
  return { events, current, hasEmail };
}

function summarise(
  orgId: string,
  a: Acc,
  program: ReturnType<typeof collect>["program"],
): CustomerSummary {
  const first = Math.min(...a.times);
  const last = Math.max(...a.times);
  const activity: CustomerActivity =
    last < DEMO_NOW - LAPSED_DAYS * DAY
      ? "lapsed"
      : first >= DEMO_NOW - NEW_DAYS * DAY
        ? "new"
        : "active";
  const tiers = program?.tiers ?? [];
  const tier = tiers.reduce((acc, t) => (a.earned >= t.threshold ? t : acc), tiers[0]);
  return {
    id: a.id,
    label: a.label,
    firstSeenAt: new Date(first).toISOString(),
    lastActiveAt: new Date(last).toISOString(),
    activity,
    loyalty:
      a.inLedger && tier
        ? { tierId: tier.id, tierName: tier.name, balance: a.balance, earned: a.earned }
        : null,
    counts: { verifiedActions: a.verified, rewardsClaimed: a.claimed, couponsRedeemed: a.coupons },
    consent: consentOf(orgId, a, first).current,
  };
}

export function demoCustomers(orgId: string): CustomerSummary[] {
  const { map, program } = collect(orgId);
  return [...map.values()].map((a) => summarise(orgId, a, program));
}

export function demoCustomer(orgId: string, id: string): CustomerDetail | undefined {
  const { map, program } = collect(orgId);
  const a = map.get(id);
  if (!a) return undefined;
  const s = summarise(orgId, a, program);
  const { events, hasEmail } = consentOf(orgId, a, Date.parse(s.firstSeenAt));
  const digits = String(Math.floor(hash(a.id, 2) * 90) + 10);
  const tiers = program?.tiers ?? [];
  const next = s.loyalty ? tiers.find((t) => t.threshold > s.loyalty!.earned) : undefined;
  return {
    ...s,
    contact: {
      phone: `+91 ••••• •••${digits}`,
      email: hasEmail ? `${a.label[0].toLowerCase()}•••@•••` : null,
    },
    consentHistory: events,
    nextTier: next ? { name: next.name, pointsNeeded: next.threshold - s.loyalty!.earned } : null,
  };
}

export function demoTimeline(orgId: string, id: string): TimelineItem[] {
  const r = demoRewards(orgId);
  const out: TimelineItem[] = [];
  for (const e of r.ledger) {
    if (e.customer.id !== id) continue;
    // Claims and refunds are shown on the claim itself.
    if (e.reason === "reward_claim" || e.reason === "claim_refund") continue;
    out.push({
      id: e.id,
      at: e.createdAt,
      kind:
        e.reason === "adjustment"
          ? "points_adjusted"
          : e.delta < 0
            ? "points_spent"
            : "points_earned",
      title:
        e.reason === "adjustment"
          ? e.delta > 0
            ? "Points added by staff"
            : "Points removed by staff"
          : e.reason === "expiry"
            ? "Points expired"
            : e.reason === "points_reward"
              ? "Bonus points reward"
              : "Earned points",
      detail: e.source,
      points: e.delta,
      href: null,
    });
  }
  for (const c of r.claims) {
    if (c.customer.id !== id) continue;
    const href = `/dashboard/rewards/${c.reward.id}`;
    out.push({
      id: `${c.id}-c`,
      at: c.claimedAt,
      kind: "reward_claimed",
      title: `Claimed ${c.reward.name}`,
      detail: c.status === "expired" ? "Not picked up in time" : null,
      points: c.status === "cancelled" || !c.pointsSpent ? null : -c.pointsSpent,
      href,
    });
    if (c.redeemedAt)
      out.push({
        id: `${c.id}-r`,
        at: c.redeemedAt,
        kind: "reward_redeemed",
        title: `Redeemed ${c.reward.name}`,
        detail:
          [c.location?.name, c.verifiedBy && `verified by ${c.verifiedBy}`]
            .filter(Boolean)
            .join(" · ") || null,
        points: null,
        href,
      });
    if (c.status === "cancelled")
      out.push({
        id: `${c.id}-x`,
        at: new Date(Date.parse(c.claimedAt) + 3_600_000).toISOString(),
        kind: "reward_cancelled",
        title: `Claim cancelled · ${c.reward.name}`,
        detail: c.cancelledReason ? `${c.cancelledReason}. Points refunded.` : "Points refunded.",
        points: null,
        href,
      });
  }
  for (const x of demoCouponRedemptions(orgId)) {
    if (x.customer.id !== id) continue;
    out.push({
      id: `${x.coupon.id}-${x.code}-${x.redeemedAt}`,
      at: x.redeemedAt,
      kind: "coupon_redeemed",
      title: `Used coupon ${x.code}`,
      detail: [x.coupon.name, x.location?.name].filter(Boolean).join(" · "),
      points: null,
      href: `/dashboard/coupons/${x.coupon.id}`,
    });
  }
  for (const e of demoCustomer(orgId, id)?.consentHistory ?? []) {
    const ch = e.channel === "sms" ? "SMS" : e.channel === "whatsapp" ? "WhatsApp" : "email";
    out.push({
      id: e.id,
      at: e.at,
      kind: "consent",
      title: e.granted ? `Opted in to ${ch} offers` : `Opted out of ${ch} offers`,
      detail: e.source,
      points: null,
      href: null,
    });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

/**
 * Time for demo writes: real time, but never before the newest seeded entry, and always
 * after the previous write so the newest-first order stays correct.
 */
let lastWrite = 0;
function writeTime() {
  lastWrite = Math.max(Date.now(), DEMO_NOW + 60_000, lastWrite + 1000);
  return new Date(lastWrite).toISOString();
}

/** Appends one immutable ledger entry. Refuses to take a balance below zero. */
export function adjustDemoPoints(orgId: string, id: string, delta: number, reason: string) {
  const c = demoCustomer(orgId, id);
  if (!c) throw new Error("Customer not found");
  const balance = c.loyalty?.balance ?? 0;
  if (balance + delta < 0)
    throw new Error(`Only ${balance} points available, so ${-delta} can’t be removed`);
  const r = demoRewards(orgId);
  const entry: LedgerEntry = {
    id: `le-${r.ledger.length + 1}`,
    customer: { id: c.id, label: c.label },
    delta,
    balanceAfter: balance + delta,
    reason: "adjustment",
    source: `${reason} · by ${STAFF_NAME}`,
    createdAt: writeTime(),
  };
  r.ledger.unshift(entry);
  recordDemoAudit(orgId, {
    action: "customer.points_adjusted",
    category: "customers",
    summary: `${delta > 0 ? "Added" : "Removed"} ${Math.abs(delta)} points: ${reason}`,
    target: { type: "customer", id: c.id, name: c.label },
  });
  return entry;
}

/** Staff can record an opt-out on the customer's behalf. Only the customer can opt in. */
export function withdrawDemoConsent(
  orgId: string,
  id: string,
  channel: ConsentChannel,
  note: string,
) {
  const c = demoCustomer(orgId, id);
  if (!c) throw new Error("Customer not found");
  if (!c.consent[channel]) throw new Error("Already opted out");
  const list = (recorded[orgId] ??= []);
  list.push({
    id: `${id}-${channel}-s${list.length + 1}`,
    channel,
    granted: false,
    at: writeTime(),
    source: `Recorded by ${STAFF_NAME}${note ? ` · ${note}` : ""}`,
  });
  recordDemoAudit(orgId, {
    action: "customer.consent_withdrawn",
    category: "customers",
    summary: `Recorded a ${channel === "whatsapp" ? "WhatsApp" : channel === "sms" ? "SMS" : "email"} opt-out${note ? `: ${note}` : ""}`,
    target: { type: "customer", id: c.id, name: c.label },
  });
}
