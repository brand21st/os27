/*
 * Demo team per demo organisation. The rules here mirror what the API enforces (and the
 * database trigger that protects the last owner), so the demo refuses the same things.
 * Business staff use the same first names that confirm pickups in the demo rewards data.
 */
import type {
  BusinessRole,
  InviteParsed,
  MemberActivity,
  MemberStatus,
  OrgRole,
  TeamInvite,
  TeamMember,
} from "./contracts";
import { demoCouponRedemptions } from "./coupon-queries";
import { DEMO_NOW } from "./demo-rewards";
import { demoNetworkSnapshot } from "./network-queries";
import { demoState as demoRewards } from "./reward-queries";
import { recordDemoAudit, demoAllowedDomains } from "./demo-settings";
import { isInviteExpired, roleLabel } from "./team-roles";

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString();
const ago = (days: number, hours = 0) => iso(DEMO_NOW - days * DAY - hours * 3_600_000);

/** The signed-in demo user is always an owner, so every action can be tried. */
const YOU = "m-you";

type Biz = [id: string, name: string, role: BusinessRole];

function member(
  id: string,
  name: string,
  domain: string,
  orgRole: OrgRole | null,
  businesses: Biz[],
  joinedDays: number,
  lastActive: [number, number] | null,
  status: MemberStatus = "active",
  invitedBy: string | null = "Alex Demo",
): TeamMember {
  const first = name.split(" ")[0].toLowerCase();
  return {
    id,
    name,
    email: `${first}@${domain}`,
    orgRole,
    businesses: businesses.map(([bid, bname, role]) => ({ id: bid, name: bname, role })),
    status,
    joinedAt: ago(joinedDays),
    lastActiveAt: lastActive ? ago(lastActive[0], lastActive[1]) : null,
    invitedBy,
    isYou: id === YOU,
  };
}

function seed(): Record<string, { members: TeamMember[]; invites: TeamInvite[] }> {
  const F = "festival.demo.invalid";
  const R = "retail.demo.invalid";
  const cafe = ["b-cafe", "Corner Café"] as const;
  const books = ["b-books", "Hilltop Books"] as const;
  const spice = ["b-spice", "Spice Market"] as const;
  const main = ["b-main", "Main Street Store"] as const;
  const mall = ["b-mall", "City Mall Kiosk"] as const;
  return {
    "demo-festival": {
      members: [
        member(YOU, "Alex Demo", F, "org_owner", [], 240, [0, 0], "active", null),
        member("m-lakshmi", "Lakshmi Nair", F, "org_admin", [], 200, [0, 3]),
        member("m-vivek", "Vivek Menon", F, "festival_admin", [], 120, [1, 2]),
        member("m-rina", "Rina Thomas", F, "sponsor", [], 60, [6, 0], "active", "Lakshmi Nair"),
        member("m-hari", "Hari Das", F, "contest_judge", [], 9, null, "active", "Vivek Menon"),
        member("m-thomas", "Thomas Kurian", F, null, [[...cafe, "business_owner"]], 110, [2, 5]),
        member("m-meera", "Meera Pillai", F, null, [[...cafe, "business_staff"]], 90, [0, 1]),
        member("m-joseph", "Joseph Mathew", F, null, [[...cafe, "business_staff"]], 85, [0, 2]),
        member("m-anand", "Anand Varma", F, null, [[...books, "business_owner"]], 100, [0, 4]),
        member("m-fathima", "Fathima Rahman", F, null, [[...spice, "business_owner"]], 95, [0, 1]),
        member(
          "m-ravi",
          "Ravi Shankar",
          F,
          null,
          [[...spice, "business_staff"]],
          70,
          [12, 0],
          "suspended",
          "Fathima Rahman",
        ),
        member(
          "m-sana",
          "Sana Iqbal",
          F,
          null,
          [[...spice, "business_staff"]],
          30,
          [0, 6],
          "active",
          "Fathima Rahman",
        ),
      ],
      invites: [
        {
          id: "inv-1",
          email: "george@festival.demo.invalid",
          orgRole: null,
          business: { id: cafe[0], name: cafe[1], role: "business_staff" },
          invitedBy: "Thomas Kurian",
          sentAt: ago(2),
          expiresAt: ago(-5),
        },
        {
          id: "inv-2",
          email: "devika@festival.demo.invalid",
          orgRole: "festival_admin",
          business: null,
          invitedBy: "Alex Demo",
          sentAt: ago(6, 20),
          expiresAt: ago(0, -4),
        },
        {
          id: "inv-3",
          email: "kiran@sponsor.demo.invalid",
          orgRole: "sponsor",
          business: null,
          invitedBy: "Lakshmi Nair",
          sentAt: ago(11),
          expiresAt: ago(4),
        },
      ],
    },
    "demo-retail": {
      members: [
        member(YOU, "Alex Demo", R, "org_owner", [], 300, [0, 0], "active", null),
        member("m-priya", "Priya Shah", R, "org_admin", [], 210, [0, 5]),
        member("m-deepa", "Deepa Rao", R, null, [[...main, "business_owner"]], 180, [0, 2]),
        member("m-arjun", "Arjun Nair", R, null, [[...main, "business_staff"]], 150, [0, 3]),
        member("m-nikhil", "Nikhil Jain", R, null, [[...mall, "business_staff"]], 140, [0, 1]),
      ],
      invites: [
        {
          id: "inv-r1",
          email: "sara@retail.demo.invalid",
          orgRole: null,
          business: { id: mall[0], name: mall[1], role: "business_owner" },
          invitedBy: "Alex Demo",
          sentAt: ago(1),
          expiresAt: ago(-6),
        },
      ],
    },
  };
}

let store: ReturnType<typeof seed> | null = null;
function state(orgId: string) {
  store ??= seed();
  return (store[orgId] ??= { members: [], invites: [] });
}

/** Strictly increasing demo "now", so consecutive writes keep their order. */
let lastWrite = DEMO_NOW;
const writeTime = () => iso((lastWrite = Math.max(lastWrite + 1000, DEMO_NOW)));

const refuse = (message: string) => {
  throw new Error(message);
};

const owners = (orgId: string) =>
  state(orgId).members.filter((m) => m.orgRole === "org_owner" && m.status === "active");

function find(orgId: string, id: string) {
  return state(orgId).members.find((m) => m.id === id) ?? refuse("Member not found");
}

function guardOthers(m: TeamMember, what: string) {
  if (m.isYou) refuse(`You can’t ${what} yourself. Ask another owner.`);
}

function guardLastOwner(orgId: string, m: TeamMember) {
  if (m.orgRole === "org_owner" && m.status === "active" && owners(orgId).length === 1)
    refuse("This is the only owner. Make someone else an owner first.");
}

const target = (m: TeamMember) => ({ type: "member", id: m.id, name: m.name });
const access = (orgRole: OrgRole | null, b: { name: string; role: BusinessRole } | null) =>
  b ? `${b.role === "business_owner" ? "owner" : "staff"} at ${b.name}` : roleLabel(orgRole!);

export function demoTeam(orgId: string) {
  const s = state(orgId);
  return structuredClone({ members: s.members, invites: s.invites });
}

export function demoMember(orgId: string, id: string) {
  const m = state(orgId).members.find((x) => x.id === id);
  return m ? structuredClone(m) : undefined;
}

/**
 * Pickups and coupon uses this member confirmed. Demo records only carry the staff first
 * name, so they're matched on first name at the member's own businesses' locations.
 */
export function demoMemberActivity(orgId: string, id: string): MemberActivity {
  const m = find(orgId, id);
  const first = m.name.split(" ")[0];
  const bizIds = new Set(m.businesses.map((b) => b.id));
  const locIds = new Set(
    demoNetworkSnapshot(orgId)
      .locations.filter((l) => bizIds.has(l.businessId))
      .map((l) => l.id),
  );
  const at = (loc: { id: string } | null) => !!loc && locIds.has(loc.id);
  const items: MemberActivity["confirmed"]["items"] = [
    ...demoRewards(orgId)
      .claims.filter(
        (c) => c.status === "redeemed" && c.verifiedBy === first && at(c.location) && c.redeemedAt,
      )
      .map((c) => ({
        key: c.id,
        kind: "pickup" as const,
        what: { id: c.reward.id, name: c.reward.name },
        customer: c.customer,
        location: c.location,
        at: c.redeemedAt!,
      })),
    ...demoCouponRedemptions(orgId)
      .filter((r) => r.verifiedBy === first && at(r.location))
      .map((r) => ({
        key: `${r.coupon.id}:${r.code}:${r.customer.id}`,
        kind: "coupon" as const,
        what: r.coupon,
        customer: r.customer,
        location: r.location,
        at: r.redeemedAt,
      })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return { confirmed: { total: items.length, items: items.slice(0, 12) } };
}

/* ---------- Writes ---------- */

export function inviteDemo(orgId: string, input: InviteParsed, invitedBy: string): TeamInvite {
  const s = state(orgId);
  const email = input.email.trim().toLowerCase();
  const domains = demoAllowedDomains(orgId);
  if (domains.length && !domains.includes(email.split("@")[1]))
    refuse(`Invites are limited to ${domains.join(", ")}. Change this in Settings → Security.`);
  if (s.members.some((m) => m.email === email))
    refuse(`${email} is already on the team. Change their roles from their profile instead.`);
  if (s.invites.some((i) => i.email === email && !isInviteExpired(i, DEMO_NOW)))
    refuse(`${email} already has a pending invite. Resend it instead.`);
  let business: TeamInvite["business"] = null;
  if (input.scope === "business") {
    const b = demoNetworkSnapshot(orgId).businesses.find((x) => x.id === input.businessId);
    if (!b || b.status === "archived") refuse("Business not found");
    business = { id: b!.id, name: b!.name, role: input.businessRole! };
  }
  const sentAt = writeTime();
  const invite: TeamInvite = {
    id: `inv-${Date.parse(sentAt)}`,
    email,
    orgRole: input.scope === "org" ? input.orgRole! : null,
    business,
    invitedBy,
    sentAt,
    expiresAt: iso(Date.parse(sentAt) + 7 * DAY),
  };
  // Drop an expired invite for the same address; the new one replaces it.
  s.invites = [invite, ...s.invites.filter((i) => i.email !== email)];
  recordDemoAudit(orgId, {
    action: "invitation.sent",
    category: "team",
    summary: `Invited ${email} as ${access(invite.orgRole, invite.business)}`,
  });
  return invite;
}

export function resendDemoInvite(orgId: string, id: string): TeamInvite {
  const i = state(orgId).invites.find((x) => x.id === id) ?? refuse("Invite not found");
  i.sentAt = writeTime();
  i.expiresAt = iso(Date.parse(i.sentAt) + 7 * DAY);
  recordDemoAudit(orgId, {
    action: "invitation.resent",
    category: "team",
    summary: `Resent the invite to ${i.email}`,
  });
  return { ...i };
}

export function revokeDemoInvite(orgId: string, id: string): TeamInvite {
  const s = state(orgId);
  const i = s.invites.find((x) => x.id === id) ?? refuse("Invite not found");
  s.invites = s.invites.filter((x) => x.id !== id);
  recordDemoAudit(orgId, {
    action: "invitation.revoked",
    category: "team",
    summary: `Revoked the invite to ${i.email}`,
  });
  return i;
}

export function setDemoOrgRole(orgId: string, id: string, role: OrgRole | null): TeamMember {
  const m = find(orgId, id);
  guardOthers(m, "change the role of");
  if (role === m.orgRole) return structuredClone(m);
  if (m.orgRole === "org_owner") guardLastOwner(orgId, m);
  if (!role && m.businesses.length === 0)
    refuse("They’d have no access left. Remove them from the team instead.");
  m.orgRole = role;
  recordDemoAudit(orgId, {
    action: "member.role_changed",
    category: "team",
    summary: role
      ? `Changed ${m.name}’s organisation role to ${roleLabel(role)}`
      : `Removed ${m.name}’s organisation role`,
    target: target(m),
  });
  return structuredClone(m);
}

export function setDemoBusinessRole(
  orgId: string,
  id: string,
  businessId: string,
  role: BusinessRole | null,
): TeamMember {
  const m = find(orgId, id);
  guardOthers(m, "change the access of");
  if (!role) {
    if (!m.orgRole && m.businesses.length === 1 && m.businesses[0].id === businessId)
      refuse("They’d have no access left. Remove them from the team instead.");
    const gone = m.businesses.find((b) => b.id === businessId);
    m.businesses = m.businesses.filter((b) => b.id !== businessId);
    if (gone)
      recordDemoAudit(orgId, {
        action: "member.business_removed",
        category: "team",
        summary: `Removed ${m.name}’s access to ${gone.name}`,
        target: target(m),
      });
    return structuredClone(m);
  }
  const existing = m.businesses.find((b) => b.id === businessId);
  if (existing) existing.role = role;
  else {
    const b =
      demoNetworkSnapshot(orgId).businesses.find((x) => x.id === businessId) ??
      refuse("Business not found");
    if (b.status === "archived") refuse(`${b.name} is archived`);
    m.businesses.push({ id: b.id, name: b.name, role });
  }
  const now = m.businesses.find((b) => b.id === businessId)!;
  recordDemoAudit(orgId, {
    action: "member.business_role_set",
    category: "team",
    summary: `Made ${m.name} ${access(null, now)}`,
    target: target(m),
  });
  return structuredClone(m);
}

export function setDemoMemberStatus(orgId: string, id: string, status: MemberStatus): TeamMember {
  const m = find(orgId, id);
  guardOthers(m, "suspend");
  if (status === "suspended") guardLastOwner(orgId, m);
  if (m.status === status) return structuredClone(m);
  m.status = status;
  recordDemoAudit(orgId, {
    action: "member.status_changed",
    category: "team",
    summary: `${status === "suspended" ? "Suspended" : "Reactivated"} ${m.name}`,
    target: target(m),
  });
  return structuredClone(m);
}

export function removeDemoMember(orgId: string, id: string): TeamMember {
  const s = state(orgId);
  const m = find(orgId, id);
  guardOthers(m, "remove");
  guardLastOwner(orgId, m);
  s.members = s.members.filter((x) => x.id !== id);
  recordDemoAudit(orgId, {
    action: "member.removed",
    category: "team",
    summary: `Removed ${m.name} from the team`,
    target: target(m),
  });
  return m;
}
