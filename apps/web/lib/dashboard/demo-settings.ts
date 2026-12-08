/*
 * Demo organisation settings and audit log, per demo organisation. Demo writes on the Team and
 * Settings pages append to this log the way the API would; older entries are seeded history.
 */
import type {
  AuditCategory,
  AuditEntry,
  OrganizationProfileParsed,
  OrganizationSettings,
} from "./contracts";
import { DEMO_ORGS, DEMO_USER } from "./demo";
import { DEMO_NOW } from "./demo-rewards";

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString();
const YOU = { id: "m-you", name: `${DEMO_USER.firstName} ${DEMO_USER.lastName}` };

const BASE: Record<string, Omit<OrganizationSettings, "id" | "name" | "type">> = {
  "demo-festival": {
    slug: "demo-town-festival",
    status: "active",
    contactEmail: "hello@festival.demo.invalid",
    website: "https://festival.demo.invalid",
    country: "IN",
    timezone: "Asia/Kolkata",
    currency: "INR",
    security: { allowedEmailDomains: [] },
    createdAt: iso(DEMO_NOW - 240 * DAY),
    updatedAt: iso(DEMO_NOW - 12 * DAY),
    updatedBy: "Lakshmi Nair",
  },
  "demo-retail": {
    slug: "demo-retail",
    status: "active",
    contactEmail: null,
    website: null,
    country: "IN",
    timezone: "Asia/Kolkata",
    currency: "INR",
    security: { allowedEmailDomains: ["retail.demo.invalid"] },
    createdAt: iso(DEMO_NOW - 300 * DAY),
    updatedAt: iso(DEMO_NOW - 40 * DAY),
    updatedBy: "Alex Demo",
  },
};

type Seed = [
  hoursAgo: number,
  actor: [string, string] | null,
  action: string,
  category: AuditCategory,
  summary: string,
  target?: [type: string, id: string, name: string],
];

const SEEDS: Record<string, Seed[]> = {
  "demo-festival": [
    [
      3,
      ["m-fathima", "Fathima Rahman"],
      "member.status_changed",
      "team",
      "Suspended Ravi Shankar at Spice Market",
      ["member", "m-ravi", "Ravi Shankar"],
    ],
    [
      7,
      ["m-lakshmi", "Lakshmi Nair"],
      "customers.exported",
      "customers",
      "Exported the customer list (names shortened, no contact details)",
    ],
    [20, null, "invitation.expired", "team", "Invite to kiran@sponsor.demo.invalid expired"],
    [
      26,
      ["m-vivek", "Vivek Menon"],
      "campaign.published",
      "campaigns",
      "Published version 3 of Town Treasure Hunt",
      ["campaign", "c1", "Town Treasure Hunt"],
    ],
    [
      30,
      ["m-thomas", "Thomas Kurian"],
      "invitation.sent",
      "team",
      "Invited george@festival.demo.invalid as staff at Corner Café",
    ],
    [
      44,
      ["m-fathima", "Fathima Rahman"],
      "coupon.codes_exported",
      "rewards",
      "Exported the codes of Spice Market flyer codes",
      ["coupon", "cp-spice", "Spice Market flyer codes"],
    ],
    [
      70,
      ["m-vivek", "Vivek Menon"],
      "reward.updated",
      "rewards",
      "Updated the description of Festival tote bag",
      ["reward", "r-tote", "Festival tote bag"],
    ],
    [
      96,
      ["m-you", "Alex Demo"],
      "business.approved",
      "network",
      "Approved Hilltop Books",
      ["business", "b-books", "Hilltop Books"],
    ],
    [
      130,
      ["m-anand", "Anand Varma"],
      "location.updated",
      "network",
      "Updated the address of Hilltop Books",
      ["location", "loc-books", "Hilltop Books"],
    ],
    [
      160,
      ["m-you", "Alex Demo"],
      "invitation.sent",
      "team",
      "Invited devika@festival.demo.invalid as Festival admin",
    ],
    [
      200,
      ["m-lakshmi", "Lakshmi Nair"],
      "coupon.created",
      "rewards",
      "Created Lantern night 10% off",
      ["coupon", "cp-lantern", "Lantern night 10% off"],
    ],
    [
      216,
      ["m-hari", "Hari Das"],
      "member.joined",
      "team",
      "Joined as Contest judge",
      ["member", "m-hari", "Hari Das"],
    ],
    [
      264,
      ["m-lakshmi", "Lakshmi Nair"],
      "invitation.sent",
      "team",
      "Invited kiran@sponsor.demo.invalid as Sponsor",
    ],
    [
      288,
      ["m-lakshmi", "Lakshmi Nair"],
      "organization.updated",
      "settings",
      "Changed the contact email",
    ],
    [
      340,
      ["m-vivek", "Vivek Menon"],
      "hunt.created",
      "campaigns",
      "Created the Winter Lights Trail treasure hunt as a draft",
    ],
    [
      420,
      ["m-fathima", "Fathima Rahman"],
      "member.role_changed",
      "team",
      "Gave Sana Iqbal staff access at Spice Market",
      ["member", "m-sana", "Sana Iqbal"],
    ],
    [
      520,
      null,
      "campaign.ended",
      "campaigns",
      "Diwali Coupon Drop ended on schedule",
      ["campaign", "c5", "Diwali Coupon Drop"],
    ],
    [
      610,
      ["m-you", "Alex Demo"],
      "member.role_changed",
      "team",
      "Made Vivek Menon a Festival admin",
      ["member", "m-vivek", "Vivek Menon"],
    ],
    [
      700,
      ["m-lakshmi", "Lakshmi Nair"],
      "loyalty.updated",
      "rewards",
      "Changed the Gold tier threshold to 800 points",
    ],
  ],
  "demo-retail": [
    [
      5,
      ["m-priya", "Priya Shah"],
      "customers.exported",
      "customers",
      "Exported the customer list (names shortened, no contact details)",
    ],
    [
      24,
      ["m-you", "Alex Demo"],
      "invitation.sent",
      "team",
      "Invited sara@retail.demo.invalid as owner of City Mall Kiosk",
    ],
    [
      50,
      ["m-priya", "Priya Shah"],
      "coupon.paused",
      "rewards",
      "Paused Weekend 20% over ₹1,000",
      ["coupon", "cp-weekend", "Weekend 20% over ₹1,000"],
    ],
    [
      120,
      ["m-priya", "Priya Shah"],
      "campaign.published",
      "campaigns",
      "Published Scan & Win Weekend",
      ["campaign", "c2", "Scan & Win Weekend"],
    ],
    [
      300,
      ["m-deepa", "Deepa Rao"],
      "location.updated",
      "network",
      "Changed the opening hours of Main Street Store",
      ["business", "b-main", "Main Street Store"],
    ],
    [
      520,
      ["m-you", "Alex Demo"],
      "security.updated",
      "settings",
      "Limited invites to retail.demo.invalid",
    ],
    [
      640,
      ["m-you", "Alex Demo"],
      "member.role_changed",
      "team",
      "Made Priya Shah an Admin",
      ["member", "m-priya", "Priya Shah"],
    ],
  ],
};

const IPS = ["203.0.113.24", "198.51.100.7", "203.0.113.88", "198.51.100.42"];

function seedLog(orgId: string): AuditEntry[] {
  return (SEEDS[orgId] ?? []).map(([h, actor, action, category, summary, target], i) => ({
    id: `al-${orgId}-${i + 1}`,
    at: iso(DEMO_NOW - h * 3_600_000),
    actor: actor ? { id: actor[0], name: actor[1] } : null,
    action,
    category,
    summary,
    target: target ? { type: target[0], id: target[1], name: target[2] } : null,
    ip: actor ? IPS[i % IPS.length] : null,
    requestId: actor ? `req_${(0x5f3a1 * (i + 7)).toString(16)}` : null,
  }));
}

interface State {
  settings: OrganizationSettings;
  log: AuditEntry[];
}

const store: Record<string, State> = {};
function state(orgId: string): State {
  if (!store[orgId]) {
    const org = DEMO_ORGS.find((o) => o.id === orgId);
    store[orgId] = {
      settings: {
        id: orgId,
        name: org?.name ?? "Demo organisation",
        type: org?.type ?? "business",
        ...structuredClone(BASE[orgId] ?? BASE["demo-retail"]),
      },
      log: seedLog(orgId),
    };
  }
  return store[orgId];
}

/** Strictly increasing demo "now", so entries written back to back keep their order. */
let last = DEMO_NOW;
const writeTime = () => iso((last = Math.max(last + 1000, DEMO_NOW)));

/** Append an entry as the signed-in demo user. Called by every demo write that the API audits. */
export function recordDemoAudit(
  orgId: string,
  entry: Pick<AuditEntry, "action" | "category" | "summary"> & { target?: AuditEntry["target"] },
) {
  const s = state(orgId);
  const at = writeTime();
  s.log.unshift({
    id: `al-${Date.parse(at)}`,
    at,
    actor: YOU,
    target: entry.target ?? null,
    ip: "203.0.113.10",
    requestId: `req_${Date.parse(at).toString(16)}`,
    ...entry,
  });
}

export function demoSettings(orgId: string) {
  return structuredClone(state(orgId).settings);
}

export function demoAuditLog(orgId: string) {
  return structuredClone(state(orgId).log);
}

export function demoAllowedDomains(orgId: string) {
  return state(orgId).settings.security.allowedEmailDomains;
}

const LABELS: Record<keyof OrganizationProfileParsed, string> = {
  name: "name",
  slug: "short name",
  contactEmail: "contact email",
  website: "website",
  country: "country",
  timezone: "time zone",
  currency: "currency",
};

export function saveDemoProfile(orgId: string, input: OrganizationProfileParsed) {
  const s = state(orgId).settings;
  const next = {
    ...input,
    contactEmail: input.contactEmail || null,
    website: input.website || null,
  };
  const changed = (Object.keys(LABELS) as (keyof typeof LABELS)[]).filter(
    (k) => (next[k] ?? null) !== (s[k] ?? null),
  );
  if (changed.length === 0) return structuredClone(s);
  Object.assign(s, next, { updatedAt: writeTime(), updatedBy: YOU.name });
  const list = changed.map((k) => LABELS[k]);
  recordDemoAudit(orgId, {
    action: "organization.updated",
    category: "settings",
    summary: `Changed the ${list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : list[0]}`,
  });
  return structuredClone(s);
}

export function saveDemoSecurity(orgId: string, domains: string[]) {
  const s = state(orgId).settings;
  const unique = [...new Set(domains)];
  const before = s.security.allowedEmailDomains;
  if (unique.join() === before.join()) return structuredClone(s);
  s.security.allowedEmailDomains = unique;
  s.updatedAt = writeTime();
  s.updatedBy = YOU.name;
  recordDemoAudit(orgId, {
    action: "security.updated",
    category: "settings",
    summary: unique.length
      ? `Limited invites to ${unique.join(", ")}`
      : "Allowed invites to any email domain",
  });
  return structuredClone(s);
}
