import { Inject, Injectable } from "@nestjs/common";
import {
  businesses,
  campaigns,
  customers,
  type DatabaseHandle,
  locations,
  organizations,
  qrCodes,
  rewards,
  type Transaction,
  withTenant,
} from "@engage/database";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { AuthUser, TenantAccess } from "../auth/auth.types.js";
import { DATABASE } from "../database/database.tokens.js";
import type { AuditLogQuery } from "./organizations.schemas.js";
import { iso } from "./organizations.service.js";
import { customerLabel } from "./team.service.js";

/** Audit actions are `<subject>.<verb>`; the subject decides the dashboard category. */
const CATEGORY_OF: Record<string, string> = {
  organization: "settings",
  member: "team",
  invitation: "team",
  business_member: "team",
  business: "network",
  location: "network",
  campaign: "campaigns",
  checkpoint: "campaigns",
  qr_code: "campaigns",
  participation: "campaigns",
  visit: "campaigns",
  visit_claim: "campaigns",
  reward: "rewards",
  reward_claim: "rewards",
  loyalty: "rewards",
  coupon: "rewards",
  sponsor: "sponsors",
  sponsor_package: "sponsors",
  leaderboard: "leaderboards",
  challenge: "challenges",
  gamification: "gamification",
  achievement: "gamification",
  api_key: "integrations",
  webhook: "integrations",
  points: "customers",
  customer: "customers",
  consent: "customers",
  check_in: "customers",
};

export const AUDIT_CATEGORIES = [...new Set(Object.values(CATEGORY_OF))];

const subjectsFor = (category: string) =>
  Object.entries(CATEGORY_OF)
    .filter(([, c]) => c === category)
    .map(([subject]) => subject);

const TARGET_LABEL: Record<string, string> = {
  organization: "Organisation",
  business: "Business",
  location: "Location",
  campaign: "Campaign",
  checkpoint: "Checkpoint",
  qr_code: "QR code",
  reward: "Reward",
  reward_claim: "Reward claim",
  coupon: "Coupon",
  sponsor: "Sponsor",
  sponsor_package: "Sponsorship package",
  leaderboard: "Leaderboard",
  challenge: "Challenge",
  gamification: "Levels and XP",
  achievement: "Achievement",
  api_key: "API key",
  webhook_endpoint: "Webhook endpoint",
  visit_claim: "Visit request",
  invitation: "Invitation",
  user: "Team member",
  org_member: "Team member",
  business_member: "Business access",
  customer: "Customer",
};

type AuditRow = {
  id: string;
  created_at: string;
  actor_user_id: string | null;
  actor_name: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  metadata: Record<string, unknown>;
  ip_address: string | null;
  request_id: string | null;
};

export interface AuditEntryView {
  id: string;
  at: string;
  actor: { id: string; name: string } | null;
  action: string;
  category: string;
  summary: string;
  target: { type: string; id: string; name: string } | null;
  ip: string | null;
  requestId: string | null;
}

@Injectable()
export class AuditService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  async list(user: AuthUser, tenant: TenantAccess, query: AuditLogQuery) {
    const subjects = query.category ? subjectsFor(query.category) : null;
    if (subjects?.length === 0) return { items: [], nextBefore: null };
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      async (tx) => {
        const list = subjects ? `{${subjects.join(",")}}` : null;
        const result = await tx.execute<AuditRow>(
          sql`select * from public.engage_audit_log(
                ${tenant.organizationId}, ${query.limit}, ${query.before ?? null}::timestamptz,
                ${list}::text[])`,
        );
        const rows = result.rows;
        const names = await targetNames(tx, tenant.organizationId, rows);
        const items = rows.map((r) => toEntry(r, names));
        return {
          items,
          nextBefore: rows.length === query.limit ? items.at(-1)!.at : null,
        };
      },
    );
  }
}

/** Current names of the targets, so the log reads "Campaign Summer Trail", not an ID. */
async function targetNames(tx: Transaction, org: string, rows: AuditRow[]) {
  const ids = (type: string) => [
    ...new Set(rows.filter((r) => r.target_type === type && r.target_id).map((r) => r.target_id!)),
  ];
  const names = new Map<string, string>();
  const load = async (
    type: string,
    fetch: (wanted: string[]) => Promise<{ id: string; name: string }[]>,
  ) => {
    const wanted = ids(type);
    if (wanted.length === 0) return;
    for (const f of await fetch(wanted)) names.set(`${type}:${f.id}`, f.name);
  };
  await load("business", (w) =>
    tx
      .select({ id: businesses.id, name: businesses.name })
      .from(businesses)
      .where(and(eq(businesses.organizationId, org), inArray(businesses.id, w))),
  );
  await load("location", (w) =>
    tx
      .select({ id: locations.id, name: locations.name })
      .from(locations)
      .where(and(eq(locations.organizationId, org), inArray(locations.id, w))),
  );
  await load("campaign", (w) =>
    tx
      .select({ id: campaigns.id, name: campaigns.name })
      .from(campaigns)
      .where(and(eq(campaigns.organizationId, org), inArray(campaigns.id, w))),
  );
  await load("reward", (w) =>
    tx
      .select({ id: rewards.id, name: rewards.name })
      .from(rewards)
      .where(and(eq(rewards.organizationId, org), inArray(rewards.id, w))),
  );
  await load("qr_code", (w) =>
    tx
      .select({ id: qrCodes.id, name: qrCodes.label })
      .from(qrCodes)
      .where(and(eq(qrCodes.organizationId, org), inArray(qrCodes.id, w))),
  );

  const customerIds = ids("customer");
  if (customerIds.length > 0) {
    const found = await tx
      .select({ id: customers.id, name: customers.displayName })
      .from(customers)
      .where(and(eq(customers.organizationId, org), inArray(customers.id, customerIds)));
    for (const f of found) names.set(`customer:${f.id}`, customerLabel(f.id, f.name));
  }
  if (ids("organization").length > 0) {
    const [o] = await tx
      .select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, org));
    if (o) names.set(`organization:${org}`, o.name);
  }
  return names;
}

function toEntry(r: AuditRow, names: Map<string, string>): AuditEntryView {
  const [subject = r.action, verb = ""] = r.action.split(".");
  const m = r.metadata ?? {};
  const type = r.target_type ?? subject;
  const name =
    (r.target_id && names.get(`${type}:${r.target_id}`)) ||
    (typeof m.name === "string" && m.name) ||
    (typeof m.email === "string" && m.email) ||
    TARGET_LABEL[type] ||
    type;
  return {
    id: r.id,
    at: iso(r.created_at),
    actor: r.actor_user_id ? { id: r.actor_user_id, name: r.actor_name ?? "Unknown user" } : null,
    action: r.action,
    category: CATEGORY_OF[subject] ?? "settings",
    summary: summarize(subject, verb, name, m),
    target: r.target_id ? { type, id: r.target_id, name } : null,
    ip: r.ip_address,
    requestId: r.request_id,
  };
}

const words = (s: string) => s.replace(/_/g, " ");

/** A plain sentence for the log. Unknown actions fall back to "<verb> <subject>". */
export function summarize(
  subject: string,
  verb: string,
  name: string,
  m: Record<string, unknown>,
): string {
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  switch (`${subject}.${verb}`) {
    case "organization.created":
      return `Created the organisation ${name}`;
    case "organization.updated": {
      const fields = list(m.fields).map(words);
      return fields.length
        ? `Updated organisation ${fields.join(", ")}`
        : "Updated the organisation";
    }
    case "organization.security_updated": {
      const domains = list(m.allowedEmailDomains);
      return domains.length
        ? `Limited invitations to ${domains.join(", ")}`
        : "Allowed invitations to any email domain";
    }
    case "invitation.created":
      return `Invited ${name} as ${words(String(m.role ?? "a member"))}`;
    case "invitation.resent":
      return `Resent the invitation to ${name}`;
    case "invitation.revoked":
      return `Revoked the invitation to ${name}`;
    case "invitation.accepted":
      return `Joined as ${words(String(m.role ?? "a member"))}`;
    case "member.updated":
      if (m.status === "suspended") return `Suspended ${name}`;
      if (m.status === "active") return `Reactivated ${name}`;
      if (m.orgRole === null) return `Removed ${name}'s organisation role`;
      if (m.orgRole) return `Made ${name} ${words(String(m.orgRole))}`;
      if (m.role) return `Made ${name} ${words(String(m.role))}`;
      return `Updated ${name}`;
    case "member.removed":
      return `Removed ${name} from the team`;
    case "business_member.added":
      return `Gave ${name} access to a business as ${words(String(m.role ?? "staff"))}`;
    case "business_member.updated":
      return `Changed ${name}'s business role`;
    case "business_member.removed":
      return `Removed ${name}'s business access`;
    case "visit_claim.confirmed":
      return "Confirmed a visit at the counter";
    case "visit_claim.rejected":
      return "Turned down a visit at the counter";
    case "reward_claim.cancelled":
      return "Cancelled a reward claim";
    case "check_in.recorded":
      return `Checked in ${name} at the counter`;
    case "consent.withdrawn":
      return `Recorded ${name}'s opt-out from ${String(m.channel ?? "marketing")}`;
    case "loyalty.created":
      return `Set up the loyalty programme ${String(m.name ?? "")}`.trim();
    case "loyalty.updated":
      return "Updated the loyalty programme";
    case "coupon.created":
      return `Created the coupon ${name}`;
    case "coupon.paused":
      return `Paused the coupon ${name}`;
    case "coupon.resumed":
      return `Resumed the coupon ${name}`;
    case "coupon.ended":
      return `Ended the coupon ${name}`;
    case "coupon.codes_issued":
      return `Added ${Number(m.quantity ?? 0).toLocaleString("en-IN")} codes to ${name}`;
    case "sponsor.created":
      return `Added the sponsor ${name}`;
    case "sponsor.updated":
      return `Updated the sponsor ${name}`;
    case "sponsor.active":
      return `Marked ${name} as active`;
    case "sponsor.prospect":
      return `Marked ${name} as a prospect`;
    case "sponsor.ended":
      return `Marked ${name} as ended`;
    case "sponsor.deleted":
      return `Deleted the prospect ${name}`;
    case "sponsor_package.created":
      return `Created the sponsorship package ${name}`;
    case "sponsor_package.updated":
      return `Updated the sponsorship package ${name}`;
    case "sponsor_package.deleted":
      return `Deleted the sponsorship package ${name}`;
    case "leaderboard.created":
      return `Created the leaderboard ${name}`;
    case "leaderboard.updated":
      return `Updated the leaderboard ${name}`;
    case "leaderboard.published":
      return `Published the leaderboard ${name}`;
    case "leaderboard.closed":
      return `Closed the leaderboard ${name} and froze its standings`;
    case "leaderboard.deleted":
      return `Deleted the draft leaderboard ${name}`;
    case "challenge.created":
      return `Created the challenge ${name}`;
    case "challenge.updated":
      return `Updated the challenge ${name}`;
    case "challenge.activate":
      return m.status === "scheduled"
        ? `Scheduled the challenge ${name}`
        : `Started the challenge ${name}`;
    case "challenge.pause":
      return `Paused the challenge ${name}`;
    case "challenge.resume":
      return `Resumed the challenge ${name}`;
    case "challenge.end":
      return `Ended the challenge ${name}`;
    case "gamification.levels_updated":
      return `Updated the levels and XP rules (${String(m.levels ?? "")} levels)`;
    case "achievement.created":
      return `Created the achievement ${name}`;
    case "achievement.updated":
      return `Updated the achievement ${name}`;
    case "achievement.retire":
      return `Retired the achievement ${name}`;
    case "achievement.restore":
      return `Restored the achievement ${name}`;
    case "achievement.delete":
      return `Deleted the achievement ${name}`;
    case "api_key.created":
      return `Created the API key ${name}`;
    case "api_key.revoked":
      return `Revoked the API key ${name}`;
    case "webhook.created":
      return `Added the webhook endpoint ${String(m.url ?? name)}`;
    case "webhook.updated":
      return `Updated the webhook endpoint ${String(m.url ?? name)}`;
    case "webhook.enabled":
      return `Turned on the webhook endpoint ${String(m.url ?? name)}`;
    case "webhook.disabled":
      return `Paused the webhook endpoint ${String(m.url ?? name)}`;
    case "webhook.secret_rotated":
      return `Rotated the signing secret for ${String(m.url ?? name)}`;
    case "webhook.deleted":
      return `Deleted the webhook endpoint ${String(m.url ?? name)}`;
    case "webhook.test_sent":
      return `Sent a test ${String(m.event ?? "event")} to ${String(m.url ?? name)}`;
    case "points.adjusted":
      return `Adjusted ${name}'s points`;
    default: {
      const label = TARGET_LABEL[subject]?.toLowerCase() ?? words(subject);
      const v = words(verb) || "changed";
      return `${v.charAt(0).toUpperCase()}${v.slice(1)} ${label} ${name === TARGET_LABEL[subject] ? "" : name}`.trim();
    }
  }
}
