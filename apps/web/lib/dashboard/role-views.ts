/*
 * Role-based dashboard experiences (spec §19).
 *
 * Which modules each role's navigation shows, and where each role lands. This shapes the
 * interface only: it is NOT access control. The NestJS API enforces every permission and
 * returns 403 for anything outside the caller's role, whatever the browser shows.
 *
 * In demo mode, "View as" previews each role with the demo data. In live mode the role comes
 * from the signed-in member's session (M3).
 */
import type { TeamRole } from "./contracts";
import type { OrgType } from "./modules";
import { ROLES } from "./team-roles";

const ADMIN_MODULES = "all-but-role-pages" as const;

/** Module ids each role works with. Role-only pages are listed explicitly. */
export const ROLE_MODULES: Record<TeamRole, readonly string[] | typeof ADMIN_MODULES> = {
  org_owner: ADMIN_MODULES,
  org_admin: ADMIN_MODULES,
  festival_admin: [
    "overview",
    "festival",
    "campaigns",
    "customers",
    "qr",
    "gamification",
    "treasure-hunts",
    "contests",
    "challenges",
    "leaderboards",
    "rewards",
    "loyalty",
    "coupons",
    "businesses",
    "locations",
    "sponsors",
    "analytics",
    "counter",
    "team",
  ],
  business_owner: ["overview", "counter", "locations", "analytics"],
  business_staff: ["counter"],
  sponsor: ["sponsor-portal"],
  contest_judge: ["judging"],
};

/** Pages that exist for one role's job and would only clutter an admin's navigation. */
export const ROLE_PAGES = ["sponsor-portal", "judging"];

export function roleAllows(role: TeamRole, moduleId: string) {
  const m = ROLE_MODULES[role];
  return m === ADMIN_MODULES ? !ROLE_PAGES.includes(moduleId) : m.includes(moduleId);
}

export const ROLE_HOME: Record<TeamRole, string> = {
  org_owner: "/dashboard",
  org_admin: "/dashboard",
  festival_admin: "/dashboard/festival",
  business_owner: "/dashboard",
  business_staff: "/dashboard/counter",
  sponsor: "/dashboard/sponsor-portal",
  contest_judge: "/dashboard/judging",
};

/** Roles that work inside a single business; their business selector is fixed to it. */
export const BUSINESS_SCOPED: TeamRole[] = ["business_owner", "business_staff"];

/** Roles offered in "View as" for an organisation type. */
export function rolesFor(orgType: OrgType): TeamRole[] {
  const all = Object.keys(ROLES) as TeamRole[];
  return orgType === "festival" ? all : all.filter((r) => r !== "festival_admin");
}

/** How the spec names each experience, for the "View as" menu. */
export const ROLE_EXPERIENCE: Record<TeamRole, string> = {
  org_owner: "Business owner · everything",
  org_admin: "Admin · everything",
  festival_admin: "Festival admin",
  business_owner: "Merchant owner · one business",
  business_staff: "Merchant staff · counter",
  sponsor: "Sponsor",
  contest_judge: "Contest judge",
};
