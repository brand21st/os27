/*
 * Role → permission mapping, mirrored from the role_permissions seed in
 * insforge/migrations/20261207063217_platform-foundation.sql. The database is the source of
 * truth and the API enforces it; this copy only explains roles in the dashboard.
 */
import type { BusinessRole, OrgRole, TeamInvite, TeamMember, TeamRole } from "./contracts";

export interface RoleInfo {
  id: TeamRole;
  label: string;
  scope: "org" | "business";
  summary: string;
  permissions: readonly string[];
}

const ADMIN = [
  "org.read",
  "org.update",
  "members.read",
  "members.manage",
  "businesses.read",
  "businesses.manage",
  "locations.manage",
  "customers.read",
  "customers.manage",
  "campaigns.read",
  "campaigns.manage",
  "rewards.manage",
  "redemptions.verify",
  "analytics.read",
  "audit.read",
  "sponsors.read",
  "sponsors.manage",
  "integrations.manage",
] as const;

export const ROLES: Record<TeamRole, RoleInfo> = {
  org_owner: {
    id: "org_owner",
    label: "Owner",
    scope: "org",
    summary: "Full control, including other owners. Every organisation keeps at least one.",
    permissions: ADMIN,
  },
  org_admin: {
    id: "org_admin",
    label: "Admin",
    scope: "org",
    summary: "Runs the organisation day to day: team, merchants, customers and campaigns.",
    permissions: ADMIN,
  },
  festival_admin: {
    id: "festival_admin",
    label: "Festival admin",
    scope: "org",
    summary: "Runs merchants, campaigns and rewards. Can see the team but not change it.",
    permissions: [
      "org.read",
      "members.read",
      "businesses.read",
      "businesses.manage",
      "locations.manage",
      "customers.read",
      "campaigns.read",
      "campaigns.manage",
      "rewards.manage",
      "redemptions.verify",
      "analytics.read",
      "sponsors.read",
      "sponsors.manage",
    ],
  },
  sponsor: {
    id: "sponsor",
    label: "Sponsor",
    scope: "org",
    summary: "Sees campaigns and combined results only. No customer-level data.",
    permissions: ["org.read", "campaigns.read", "analytics.aggregate.read"],
  },
  contest_judge: {
    id: "contest_judge",
    label: "Contest judge",
    scope: "org",
    summary: "Sees campaigns and scores contest entries.",
    permissions: ["org.read", "campaigns.read", "contests.judge"],
  },
  business_owner: {
    id: "business_owner",
    label: "Business owner",
    scope: "business",
    summary: "Manages one business: its staff and locations, and confirms pickups there.",
    permissions: [
      "business.read",
      "business.update",
      "business.members.manage",
      "locations.manage",
      "redemptions.verify",
      "business.analytics.read",
    ],
  },
  business_staff: {
    id: "business_staff",
    label: "Business staff",
    scope: "business",
    summary: "Confirms visits, reward pickups and coupon uses at the counter.",
    permissions: ["business.read", "redemptions.verify"],
  },
};

export const ORG_ROLES: OrgRole[] = [
  "org_owner",
  "org_admin",
  "festival_admin",
  "sponsor",
  "contest_judge",
];
export const BUSINESS_ROLES: BusinessRole[] = ["business_owner", "business_staff"];

/** Plain-language names for permission strings, grouped for the roles table. */
export const PERMISSION_GROUPS: { label: string; items: { id: string; label: string }[] }[] = [
  {
    label: "Organisation",
    items: [
      { id: "org.read", label: "View the organisation" },
      { id: "org.update", label: "Edit organisation settings" },
      { id: "members.read", label: "View the team" },
      { id: "members.manage", label: "Invite and manage members" },
      { id: "audit.read", label: "Read the audit log" },
    ],
  },
  {
    label: "Merchants",
    items: [
      { id: "businesses.read", label: "View all businesses" },
      { id: "businesses.manage", label: "Add and edit businesses" },
      { id: "locations.manage", label: "Add and edit locations" },
    ],
  },
  {
    label: "Customers and campaigns",
    items: [
      { id: "customers.read", label: "View customers" },
      { id: "customers.manage", label: "Adjust points and consent" },
      { id: "campaigns.read", label: "View campaigns" },
      { id: "campaigns.manage", label: "Create and publish campaigns" },
      { id: "rewards.manage", label: "Manage rewards, loyalty and coupons" },
      { id: "redemptions.verify", label: "Confirm pickups and coupon uses" },
      { id: "contests.judge", label: "Score contest entries" },
    ],
  },
  {
    label: "Sponsors",
    items: [
      { id: "sponsors.read", label: "View sponsors, contracts and reports" },
      { id: "sponsors.manage", label: "Add sponsors and sell packages" },
    ],
  },
  {
    label: "Integrations",
    items: [{ id: "integrations.manage", label: "Manage API keys and webhooks" }],
  },
  {
    label: "Results",
    items: [
      { id: "analytics.read", label: "Full analytics" },
      { id: "analytics.aggregate.read", label: "Combined results only" },
    ],
  },
  {
    label: "Own business only",
    items: [
      { id: "business.read", label: "View their business" },
      { id: "business.update", label: "Edit their business" },
      { id: "business.members.manage", label: "Manage their staff" },
      { id: "business.analytics.read", label: "Their business’s results" },
    ],
  },
];

export const roleLabel = (r: TeamRole) => ROLES[r].label;

export const isInviteExpired = (i: TeamInvite, now: number) => Date.parse(i.expiresAt) <= now;

/** One-line summary of someone's access, e.g. "Admin · Staff at Corner Café". */
export function accessSummary(m: Pick<TeamMember, "orgRole" | "businesses">) {
  const parts: string[] = [];
  if (m.orgRole) parts.push(roleLabel(m.orgRole));
  for (const b of m.businesses)
    parts.push(`${b.role === "business_owner" ? "Owner" : "Staff"} at ${b.name}`);
  return parts.join(" · ") || "No access";
}
