/*
 * DEMO MODE — Counter (merchant staff). Nothing is recorded anywhere real.
 *
 * Visit requests come from the demo customers at the organisation's real locations and running
 * campaigns. Pickups are the demo reward claims: handing one over marks that claim redeemed in the
 * same demo store the Rewards page reads, so both pages agree. Member and pickup codes are what the
 * customer's phone would show; in the product they are generated and checked by the API.
 */
import { demoCouponStore } from "./coupon-queries";
import type {
  CounterCustomer,
  CounterEvent,
  CouponCode,
  CouponLookup,
  PickupLookup,
  RewardClaim,
  VisitRequest,
} from "./contracts";
import { demoCampaignList } from "./demo-campaigns";
import { demoCustomers, STAFF_NAME } from "./demo-customers";
import { DEMO_NOW } from "./demo-rewards";
import { demoNetworkSnapshot } from "./network-queries";
import { demoState } from "./reward-queries";

const iso = (t: number) => new Date(t).toISOString();
let clock = DEMO_NOW;
const now = () => (clock += 1000);

/** Stable short code from an id (what the customer's app would display). */
function codeFrom(id: string, alphabet: string, length: number) {
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  let out = "";
  for (let i = 0; i < length; i++) {
    out += alphabet[h % alphabet.length];
    h = Math.floor(h / alphabet.length) || Math.imul(h ^ (i + 7), 2654435761) >>> 0;
  }
  return out;
}
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const pickupCode = (claimId: string) => codeFrom(`p:${claimId}`, LETTERS, 6);
export const memberCode = (customerId: string) => `M-${codeFrom(`m:${customerId}`, LETTERS, 5)}`;
const normal = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

interface OrgState {
  visits: VisitRequest[];
  checkIns: { customerId: string; locationId: string; day: string }[];
  events: CounterEvent[];
}
const store: Record<string, OrgState> = {};

function locations(orgId: string) {
  return demoNetworkSnapshot(orgId).locations;
}

function state(orgId: string): OrgState {
  if (store[orgId]) return store[orgId];
  const locs = locations(orgId);
  const running = demoCampaignList().filter((c) => c.status === "active");
  const people = demoCustomers(orgId).filter((c) => c.activity !== "lapsed");
  const checkpoints =
    orgId === "demo-festival" ? ["Lantern window", "Spice trail", "Café clue", null] : [null];
  const visits: VisitRequest[] = [];
  for (let i = 0; i < Math.min(7, people.length); i++) {
    const c = people[(i * 7) % people.length];
    const loc = locs[i % locs.length];
    const camp = running[i % running.length];
    const id = `vr-${orgId}-${i + 1}`;
    visits.push({
      id,
      code: codeFrom(id, "0123456789", 6),
      customer: { id: c.id, label: c.label },
      campaign: { id: camp.id, name: camp.name },
      checkpoint: checkpoints[i % checkpoints.length],
      location: { id: loc.id, name: loc.name },
      requestedAt: iso(DEMO_NOW - (i + 1) * 4 * 60_000),
      status: "pending",
      decidedAt: null,
      decidedBy: null,
      reason: null,
    });
  }
  return (store[orgId] = { visits, checkIns: [], events: [] });
}

function locationOf(orgId: string, locationId: string) {
  const l = locations(orgId).find((x) => x.id === locationId);
  if (!l) throw new Error("That location isn’t part of this organisation.");
  return { id: l.id, name: l.name };
}

function log(orgId: string, e: Omit<CounterEvent, "id" | "at" | "by">) {
  const t = now();
  state(orgId).events.unshift({ ...e, id: `ce-${t}`, at: iso(t), by: STAFF_NAME });
}

/* ---------- Visits ---------- */

export function demoVisitQueue(orgId: string, locationId: string | null): VisitRequest[] {
  return structuredClone(
    state(orgId).visits.filter(
      (v) => v.status === "pending" && (!locationId || v.location.id === locationId),
    ),
  );
}

export function decideDemoVisit(
  orgId: string,
  id: string,
  decision: "confirmed" | "rejected",
  reason: string | null,
): VisitRequest {
  const v = state(orgId).visits.find((x) => x.id === id);
  if (!v) throw new Error("That request no longer exists.");
  if (v.status !== "pending") throw new Error(`Someone already ${v.status} this visit.`);
  Object.assign(v, {
    status: decision,
    decidedAt: iso(now()),
    decidedBy: STAFF_NAME,
    reason: decision === "rejected" ? reason : null,
  });
  log(orgId, {
    kind: decision === "confirmed" ? "visit_confirmed" : "visit_rejected",
    summary:
      decision === "confirmed"
        ? `Confirmed ${v.customer.label}’s visit for ${v.campaign.name}`
        : `Rejected ${v.customer.label}’s visit: ${reason}`,
    location: v.location,
  });
  return structuredClone(v);
}

/* ---------- Check-in ---------- */

const today = () => iso(clock).slice(0, 10);

export function lookupDemoMember(orgId: string, code: string, locationId: string): CounterCustomer {
  const c = demoCustomers(orgId).find((x) => normal(memberCode(x.id)) === normal(code));
  if (!c) throw new Error("No member has that code. Ask them to open their card in the app again.");
  return {
    id: c.id,
    label: c.label,
    memberCode: memberCode(c.id),
    tier: c.loyalty?.tierName ?? null,
    points: c.loyalty?.balance ?? null,
    verifiedVisits: c.counts.verifiedActions,
    lastActiveAt: c.lastActiveAt,
    checkedInToday: state(orgId).checkIns.some(
      (x) => x.customerId === c.id && x.locationId === locationId && x.day === today(),
    ),
  };
}

export function checkInDemo(orgId: string, customerId: string, locationId: string) {
  const s = state(orgId);
  const loc = locationOf(orgId, locationId);
  const c = demoCustomers(orgId).find((x) => x.id === customerId);
  if (!c) throw new Error("That customer isn’t in this organisation.");
  if (
    s.checkIns.some(
      (x) => x.customerId === customerId && x.locationId === locationId && x.day === today(),
    )
  )
    throw new Error(`${c.label} is already checked in here today.`);
  s.checkIns.push({ customerId, locationId, day: today() });
  log(orgId, { kind: "check_in", summary: `Checked in ${c.label}`, location: loc });
  return { label: c.label };
}

/* ---------- Pickups ---------- */

function findClaim(orgId: string, code: string) {
  const want = normal(code);
  return demoState(orgId).claims.find((c) => pickupCode(c.id) === want);
}

function problemFor(
  claim: RewardClaim,
  redeemAt: { id: string; name: string }[],
  locationId: string,
) {
  if (claim.status === "redeemed")
    return `Already handed over${claim.redeemedAt ? ` on ${claim.redeemedAt.slice(0, 10)}` : ""}${claim.location ? ` at ${claim.location.name}` : ""}.`;
  if (claim.status === "cancelled")
    return "This claim was cancelled, so there’s nothing to hand over.";
  if (claim.status === "reserved")
    return "Still being confirmed. Ask the customer to wait a moment and try again.";
  if (claim.status === "expired" || (claim.expiresAt && Date.parse(claim.expiresAt) < clock))
    return "This claim has expired.";
  if (redeemAt.length && !redeemAt.some((l) => l.id === locationId))
    return `Can only be collected at ${redeemAt.map((l) => l.name).join(", ")}.`;
  return null;
}

export function lookupDemoPickup(orgId: string, code: string, locationId: string): PickupLookup {
  const claim = findClaim(orgId, code);
  if (!claim) throw new Error("No reward matches that code. Check it with the customer’s screen.");
  const reward = demoState(orgId).rewards.find((r) => r.id === claim.reward.id);
  const redeemAt = reward?.redeemAt ?? [];
  return {
    code: pickupCode(claim.id),
    claim: structuredClone(claim),
    redeemAt: structuredClone(redeemAt),
    problem: problemFor(claim, redeemAt, locationId),
  };
}

export function redeemDemoPickup(orgId: string, code: string, locationId: string) {
  const claim = findClaim(orgId, code);
  if (!claim) throw new Error("No reward matches that code.");
  const reward = demoState(orgId).rewards.find((r) => r.id === claim.reward.id);
  const problem = problemFor(claim, reward?.redeemAt ?? [], locationId);
  if (problem) throw new Error(problem);
  const loc = locationOf(orgId, locationId);
  Object.assign(claim, {
    status: "redeemed",
    redeemedAt: iso(now()),
    location: loc,
    verifiedBy: STAFF_NAME,
    method: "staff_code",
  });
  log(orgId, {
    kind: "redeemed",
    summary: `Handed over ${claim.reward.name} to ${claim.customer.label}`,
    location: loc,
  });
  return structuredClone(claim);
}

/* ---------- Coupons ---------- */

/** The manual coupon behind a code, and the single-use code row if it is one. */
function findCoupon(orgId: string, code: string) {
  const s = demoCouponStore(orgId);
  const want = code.trim().toUpperCase();
  for (const c of s.coupons) {
    if (c.source.kind !== "manual" || c.kind !== "single_use") continue;
    const row = (s.codes[c.id] ?? []).find((x) => x.code === want);
    if (row) return { coupon: c, row, code: want };
  }
  const shared = s.coupons
    .filter((c) => c.source.kind === "manual" && c.kind === "shared" && c.code === want)
    .sort((a, b) => Number(a.status === "ended") - Number(b.status === "ended"))[0];
  return shared ? { coupon: shared, row: null, code: want } : null;
}

type Found = NonNullable<ReturnType<typeof findCoupon>>;

/** Same checks, in the same order, as engage_coupon_problem in the API. */
function couponProblem(orgId: string, f: Found, locationId: string, customerId: string | null) {
  const { coupon: c, row } = f;
  const day = iso(clock).slice(0, 10);
  const uses = demoCouponStore(orgId).codes[c.id] ?? [];
  if (c.status === "ended" || row?.status === "void") return "This coupon has ended.";
  if (row?.status === "redeemed") return "This code has already been used.";
  if (c.status === "paused") return "This coupon is paused.";
  if (c.validFrom && day < c.validFrom) return `This coupon starts on ${c.validFrom}.`;
  if (c.validUntil && day > c.validUntil) return `This coupon expired on ${c.validUntil}.`;
  const business = demoNetworkSnapshot(orgId).locations.find(
    (l) => l.id === locationId,
  )?.businessId;
  if (c.businesses !== "all" && !c.businesses.some((b) => b.id === business))
    return "This coupon isn’t valid at this business.";
  if (c.kind === "shared") {
    if (c.usageLimit !== null && uses.length >= c.usageLimit)
      return "This coupon has been used up.";
    if (customerId && uses.filter((u) => u.customer?.id === customerId).length >= c.perCustomer)
      return "This customer has already used this coupon the most times allowed.";
  }
  return null;
}

export function lookupDemoCoupon(orgId: string, code: string, locationId: string): CouponLookup {
  locationOf(orgId, locationId);
  const f = findCoupon(orgId, code);
  if (!f) throw new Error("No coupon has that code.");
  const c = f.coupon;
  const uses = (demoCouponStore(orgId).codes[c.id] ?? []).length;
  return structuredClone({
    code: f.code,
    coupon: {
      id: c.id,
      name: c.name,
      kind: c.kind,
      discount: c.discount,
      validUntil: c.validUntil,
      perCustomer: c.perCustomer,
    },
    usesLeft:
      c.kind === "shared" && c.usageLimit !== null ? Math.max(c.usageLimit - uses, 0) : null,
    needsMember: c.kind === "shared",
    problem: couponProblem(orgId, f, locationId, null),
  });
}

export function redeemDemoCoupon(
  orgId: string,
  code: string,
  locationId: string,
  member: string | null,
) {
  const loc = locationOf(orgId, locationId);
  const f = findCoupon(orgId, code);
  if (!f) throw new Error("No coupon has that code.");
  const customer = member ? lookupDemoMember(orgId, member, locationId) : null;
  if (f.coupon.kind === "shared" && !customer)
    throw new Error("Enter the customer’s member code to use a shared coupon.");
  const problem = couponProblem(orgId, f, locationId, customer?.id ?? null);
  if (problem) throw new Error(problem);
  const used: Partial<CouponCode> = {
    status: "redeemed",
    customer: customer ? { id: customer.id, label: customer.label } : null,
    redeemedAt: iso(now()),
    location: loc,
    verifiedBy: STAFF_NAME,
  };
  if (f.row) Object.assign(f.row, used);
  else
    (demoCouponStore(orgId).codes[f.coupon.id] ??= []).unshift({
      code: f.code,
      issuedAt: used.redeemedAt!,
      ...(used as Omit<CouponCode, "code" | "issuedAt">),
    });
  log(orgId, {
    kind: "coupon_redeemed",
    summary: `Accepted ${f.coupon.name}${customer ? ` from ${customer.label}` : ""}`,
    location: loc,
  });
  return { coupon: { id: f.coupon.id, name: f.coupon.name } };
}

/* ---------- Activity ---------- */

export function demoCounterActivity(orgId: string, locationId: string | null): CounterEvent[] {
  return structuredClone(
    state(orgId).events.filter((e) => !locationId || e.location.id === locationId),
  );
}

/** Demo only: a few codes customers would be showing, so the counter can be tried out. */
export function demoSampleCodes(orgId: string, locationId: string) {
  const s = demoState(orgId);
  const pickups = s.claims
    .filter((c) => {
      const r = s.rewards.find((x) => x.id === c.reward.id);
      return problemFor(c, r?.redeemAt ?? [], locationId) === null;
    })
    .slice(0, 2)
    .map((c) => ({ code: pickupCode(c.id), what: `${c.reward.name} · ${c.customer.label}` }));
  const used = s.claims.find((c) => c.status === "redeemed");
  const members = demoCustomers(orgId)
    .slice(0, 2)
    .map((c) => ({ code: memberCode(c.id), what: c.label }));
  const coupons = demoCouponStore(orgId)
    .coupons.flatMap((c) => {
      const f =
        c.kind === "shared"
          ? findCoupon(orgId, c.code)
          : findCoupon(
              orgId,
              (demoCouponStore(orgId).codes[c.id] ?? []).find((x) => x.status === "issued")?.code ??
                "",
            );
      return f && f.coupon.id === c.id && couponProblem(orgId, f, locationId, null) === null
        ? [{ code: f.code, what: c.name }]
        : [];
    })
    .slice(0, 3);
  return {
    pickups: used
      ? [...pickups, { code: pickupCode(used.id), what: "Already handed over" }]
      : pickups,
    members,
    coupons,
  };
}

/* ---------- From the player app (/play) ---------- */

/** A player asks staff to confirm a visit; it joins this location's queue on the Counter page. */
export function requestDemoVisit(
  orgId: string,
  v: Pick<VisitRequest, "customer" | "campaign" | "checkpoint" | "location">,
): VisitRequest {
  const s = state(orgId);
  const existing = s.visits.find(
    (x) =>
      x.status === "pending" &&
      x.customer.id === v.customer.id &&
      x.checkpoint === v.checkpoint &&
      x.location.id === v.location.id,
  );
  if (existing) return structuredClone(existing);
  const t = now();
  const id = `vr-${orgId}-p${t}`;
  const req: VisitRequest = {
    ...v,
    id,
    code: codeFrom(id, "0123456789", 6),
    requestedAt: iso(t),
    status: "pending",
    decidedAt: null,
    decidedBy: null,
    reason: null,
  };
  s.visits.unshift(req);
  return structuredClone(req);
}

export function demoVisitById(orgId: string, id: string): VisitRequest | null {
  const v = state(orgId).visits.find((x) => x.id === id);
  return v ? structuredClone(v) : null;
}
