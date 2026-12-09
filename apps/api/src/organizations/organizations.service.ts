import { createHash, randomBytes } from "node:crypto";
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  businesses,
  type DatabaseHandle,
  invitations,
  orgMembers,
  organizations,
  type Transaction,
  withTenant,
} from "@engage/database";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { canOnBusiness, hasPermission } from "../auth/auth.types.js";
import { recordChange } from "../common/changes.js";
import { asPgError, PgCode } from "../common/db-errors.js";
import { ENV, type Env } from "../config/env.js";
import { DATABASE } from "../database/database.tokens.js";
import type {
  AcceptInvitationBody,
  CreateInvitationBody,
  CreateOrganizationBody,
  ListInvitationsQuery,
  UpdateOrganizationBody,
  UpdateSecurityBody,
} from "./organizations.schemas.js";

export interface OrganizationView {
  id: string;
  slug: string;
  name: string;
  role: string | null;
  createdAt: string;
}

/** A membership row: used by the business roster (`/businesses/:id/members`). */
export interface MemberView {
  id: string;
  userId: string;
  email: string | null;
  name: string | null;
  role: string;
  status: string;
  joinedAt: string;
}

/** The dashboard's OrganizationSettings, plus the caller's access. */
export interface OrganizationSettingsView {
  id: string;
  slug: string;
  name: string;
  type: string;
  status: string;
  contactEmail: string | null;
  website: string | null;
  country: string;
  timezone: string;
  currency: string;
  security: { allowedEmailDomains: string[] };
  role: string | null;
  permissions: string[];
  businessRoles: { businessId: string; role: string }[];
  createdAt: string;
  updatedAt: string;
  /** Name of whoever last changed the settings. */
  updatedBy: string | null;
}

/** The dashboard's TeamInvite, plus the raw role, scope and status. */
export interface InvitationView {
  id: string;
  email: string;
  role: string;
  orgRole: string | null;
  businessId: string | null;
  business: { id: string; name: string; role: string } | null;
  status: string;
  invitedBy: string;
  sentAt: string;
  expiresAt: string;
  createdAt: string;
}

const INVITE_TTL_DAYS = 7;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const iso = (d: Date | string) => (d instanceof Date ? d : new Date(d)).toISOString();
const hashToken = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");

@Injectable()
export class OrganizationsService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Organizations the user belongs to, as an org member or through a business. */
  async listMine(user: AuthUser): Promise<OrganizationView[]> {
    return withTenant(this.database.db, { userId: user.id }, async (tx) => {
      const rows = await tx
        .select({
          id: organizations.id,
          slug: organizations.slug,
          name: organizations.name,
          createdAt: organizations.createdAt,
          role: orgMembers.role,
        })
        .from(organizations)
        .leftJoin(
          orgMembers,
          and(
            eq(orgMembers.organizationId, organizations.id),
            eq(orgMembers.userId, user.id),
            eq(orgMembers.status, "active"),
          ),
        )
        .orderBy(organizations.name);
      return rows.map((r) => ({ ...r, role: r.role ?? null, createdAt: iso(r.createdAt) }));
    });
  }

  async create(user: AuthUser, meta: RequestMeta, body: CreateOrganizationBody) {
    try {
      return await withTenant(this.database.db, { userId: user.id }, async (tx) => {
        const result = await tx.execute<{ id: string }>(
          sql`select public.engage_create_organization(${body.slug}, ${body.name}) as id`,
        );
        const id = result.rows[0]!.id;
        await tx.execute(sql`select set_config('app.org_id', ${id}, true)`);
        await recordChange(tx, user, meta, {
          organizationId: id,
          type: "organization.created",
          targetType: "organization",
          targetId: id,
          eventMetadata: { slug: body.slug },
        });
        const [org] = await tx.select().from(organizations).where(eq(organizations.id, id));
        return {
          id,
          slug: org!.slug,
          name: org!.name,
          role: "org_owner",
          createdAt: iso(org!.createdAt),
        } satisfies OrganizationView;
      });
    } catch (error) {
      if (asPgError(error)?.code === PgCode.UNIQUE_VIOLATION) {
        throw new ConflictException("That organization URL is already taken.", {
          errorCode: "SLUG_TAKEN",
        });
      }
      throw error;
    }
  }

  async current(user: AuthUser, tenant: TenantAccess): Promise<OrganizationSettingsView> {
    return withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
      const [org] = await tx
        .select()
        .from(organizations)
        .where(eq(organizations.id, tenant.organizationId));
      if (!org) throw new NotFoundException("Organization not found.");
      const names = await userNames(tx, tenant.organizationId, [org.updatedBy]);
      return {
        id: org.id,
        slug: org.slug,
        name: org.name,
        type: org.type,
        status: org.status,
        contactEmail: org.contactEmail,
        website: org.website,
        country: org.country,
        timezone: org.timezone,
        currency: org.currency,
        security: { allowedEmailDomains: org.allowedEmailDomains },
        role: tenant.orgRole,
        permissions: [...tenant.permissions].sort(),
        businessRoles: [...tenant.businessRoles].map(([businessId, role]) => ({
          businessId,
          role,
        })),
        createdAt: iso(org.createdAt),
        updatedAt: iso(org.updatedAt),
        updatedBy: org.updatedBy ? (names.get(org.updatedBy) ?? null) : null,
      };
    });
  }

  /** Profile, address (slug) and regional defaults. Only the fields sent are changed. */
  async update(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    body: UpdateOrganizationBody,
  ) {
    const fields = Object.keys(body).sort();
    try {
      await withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
        const [before] = await tx
          .select({ slug: organizations.slug })
          .from(organizations)
          .where(eq(organizations.id, tenant.organizationId));
        await tx
          .update(organizations)
          .set({
            ...body,
            // "" clears an optional field.
            ...(body.contactEmail !== undefined && { contactEmail: body.contactEmail || null }),
            ...(body.website !== undefined && { website: body.website || null }),
            updatedBy: user.id,
          })
          .where(eq(organizations.id, tenant.organizationId));
        await recordChange(tx, user, meta, {
          organizationId: tenant.organizationId,
          type: "organization.updated",
          targetType: "organization",
          targetId: tenant.organizationId,
          eventMetadata: {
            fields,
            ...(body.slug && body.slug !== before?.slug && { slug: body.slug }),
          },
        });
      });
    } catch (error) {
      if (asPgError(error)?.code === PgCode.UNIQUE_VIOLATION) {
        throw new ConflictException("That organization URL is already taken.", {
          errorCode: "SLUG_TAKEN",
        });
      }
      throw error;
    }
    return this.current(user, tenant);
  }

  /** The invite domain rule. Existing members and pending invitations are not affected. */
  async updateSecurity(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    body: UpdateSecurityBody,
  ) {
    await withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
      await tx
        .update(organizations)
        .set({ allowedEmailDomains: body.allowedEmailDomains, updatedBy: user.id })
        .where(eq(organizations.id, tenant.organizationId));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "organization.security_updated",
        targetType: "organization",
        targetId: tenant.organizationId,
        eventMetadata: { allowedEmailDomains: body.allowedEmailDomains },
      });
    });
    return this.current(user, tenant);
  }

  /* ---------- Invitations ---------- */

  async invitations(user: AuthUser, tenant: TenantAccess, query: ListInvitationsQuery) {
    return withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
      const filters = [eq(invitations.organizationId, tenant.organizationId)];
      if (query.status !== "all") filters.push(eq(invitations.status, query.status));
      if (query.businessId) filters.push(eq(invitations.businessId, query.businessId));
      // Row-level security limits this to invitations the caller may manage.
      const rows = await tx
        .select()
        .from(invitations)
        .where(and(...filters))
        .orderBy(desc(invitations.createdAt))
        .limit(200);
      return { items: await invitationViews(tx, tenant.organizationId, rows) };
    });
  }

  /** Creates (or re-sends) an invitation. The token is returned once and never stored. */
  async invite(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    body: CreateInvitationBody,
  ) {
    const businessId = body.businessId ?? null;
    const allowed = businessId
      ? canOnBusiness(tenant, businessId, "businesses.manage")
      : hasPermission(tenant, "members.manage") &&
        (body.role !== "org_owner" || tenant.orgRole === "org_owner");
    if (!allowed) {
      throw new ForbiddenException(
        body.role === "org_owner"
          ? "Only an organization owner can invite another owner."
          : "You don't have permission to invite people here.",
      );
    }

    const token = randomBytes(32).toString("base64url");
    return withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
      const [org] = await tx
        .select({ domains: organizations.allowedEmailDomains })
        .from(organizations)
        .where(eq(organizations.id, tenant.organizationId));
      const domains = org?.domains ?? [];
      if (domains.length > 0 && !domains.includes(body.email.split("@")[1] ?? "")) {
        throw new UnprocessableEntityException(
          `Invitations can only go to ${domains.join(", ")}.`,
          { errorCode: "DOMAIN_NOT_ALLOWED" },
        );
      }
      // Re-inviting the same email for the same scope replaces the pending invitation.
      await tx
        .update(invitations)
        .set({ status: "revoked" })
        .where(
          and(
            eq(invitations.organizationId, tenant.organizationId),
            eq(invitations.email, body.email),
            eq(invitations.status, "pending"),
            businessId
              ? eq(invitations.businessId, businessId)
              : sql`${invitations.businessId} is null`,
          ),
        );
      let row;
      try {
        [row] = await tx
          .insert(invitations)
          .values({
            organizationId: tenant.organizationId,
            businessId,
            email: body.email,
            role: body.role,
            tokenHash: hashToken(token),
            invitedBy: user.id,
          })
          .returning();
      } catch (error) {
        if (asPgError(error)?.code === PgCode.FOREIGN_KEY_VIOLATION) {
          throw new NotFoundException("Business not found.");
        }
        throw error;
      }
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "invitation.created",
        targetType: "invitation",
        targetId: row!.id,
        auditMetadata: { email: body.email },
        eventMetadata: { role: body.role, businessId },
      });
      const [view] = await invitationViews(tx, tenant.organizationId, [row!]);
      return {
        ...view!,
        invitation: view!,
        // Shown once to the inviter until invitation emails ship (SMTP, decision D6).
        acceptUrl: this.acceptUrl(token),
      };
    });
  }

  /**
   * Re-sends a pending (or expired) invitation: a fresh link, valid for another week.
   * The old link stops working.
   */
  async resendInvitation(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, id: string) {
    const token = randomBytes(32).toString("base64url");
    return withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
      const [row] = await tx
        .update(invitations)
        .set({
          tokenHash: hashToken(token),
          expiresAt: sql`now() + make_interval(days => ${INVITE_TTL_DAYS})`,
          createdAt: sql`now()`,
          invitedBy: user.id,
        })
        .where(
          and(
            eq(invitations.id, id),
            eq(invitations.organizationId, tenant.organizationId),
            eq(invitations.status, "pending"),
          ),
        )
        .returning();
      if (!row) throw new NotFoundException("No pending invitation with that ID.");
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "invitation.resent",
        targetType: "invitation",
        targetId: id,
        auditMetadata: { email: row.email },
      });
      const [view] = await invitationViews(tx, tenant.organizationId, [row]);
      return { ...view!, acceptUrl: this.acceptUrl(token) };
    });
  }

  async revokeInvitation(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, id: string) {
    return withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
      const [row] = await tx
        .update(invitations)
        .set({ status: "revoked" })
        .where(
          and(
            eq(invitations.id, id),
            eq(invitations.organizationId, tenant.organizationId),
            eq(invitations.status, "pending"),
          ),
        )
        .returning();
      if (!row) throw new NotFoundException("No pending invitation with that ID.");
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "invitation.revoked",
        targetType: "invitation",
        targetId: id,
        auditMetadata: { email: row.email },
      });
      const [view] = await invitationViews(tx, tenant.organizationId, [row]);
      return view!;
    });
  }

  async acceptInvitation(user: AuthUser, meta: RequestMeta, body: AcceptInvitationBody) {
    let accepted: { organization_id: string; business_id: string | null; role: string };
    try {
      accepted = await withTenant(this.database.db, { userId: user.id }, async (tx) => {
        const result = await tx.execute<typeof accepted>(
          sql`select * from public.engage_accept_invitation(${body.token})`,
        );
        return result.rows[0]!;
      });
    } catch (error) {
      const pg = asPgError(error);
      if (pg?.code === PgCode.NO_DATA_FOUND) {
        throw new NotFoundException("This invitation is invalid or has expired.", {
          errorCode: "INVITATION_INVALID",
        });
      }
      if (pg?.code === PgCode.INSUFFICIENT_PRIVILEGE) {
        const unverified = /Verify your email/.test(pg.message);
        throw new ForbiddenException(
          unverified
            ? "Verify your email address, then open the invitation again."
            : "This invitation was sent to a different email address. Sign in with that address.",
          { errorCode: unverified ? "EMAIL_NOT_VERIFIED" : "INVITATION_EMAIL_MISMATCH" },
        );
      }
      throw error;
    }

    await withTenant(
      this.database.db,
      { userId: user.id, organizationId: accepted.organization_id },
      (tx) =>
        recordChange(tx, user, meta, {
          organizationId: accepted.organization_id,
          type: "invitation.accepted",
          targetType: accepted.business_id ? "business" : "organization",
          targetId: accepted.business_id ?? accepted.organization_id,
          eventMetadata: { role: accepted.role },
        }),
    );
    return {
      organizationId: accepted.organization_id,
      businessId: accepted.business_id,
      role: accepted.role,
    };
  }

  private acceptUrl(token: string) {
    return `${this.env.WEB_APP_URL}/invite/${token}`;
  }

  private ctx(user: AuthUser, tenant: TenantAccess) {
    return { userId: user.id, organizationId: tenant.organizationId };
  }
}

/** Display names of people tied to the organisation, keyed by user id. */
export async function userNames(
  tx: Transaction,
  organizationId: string,
  ids: (string | null | undefined)[],
): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => !!id && UUID.test(id)))];
  if (wanted.length === 0) return new Map();
  const list = `{${wanted.join(",")}}`;
  const result = await tx.execute<{ user_id: string; name: string }>(
    sql`select * from public.engage_org_user_names(${organizationId}, ${list}::uuid[])`,
  );
  return new Map(result.rows.map((r) => [r.user_id, r.name]));
}

async function invitationViews(
  tx: Transaction,
  organizationId: string,
  rows: (typeof invitations.$inferSelect)[],
): Promise<InvitationView[]> {
  const businessIds = [...new Set(rows.map((r) => r.businessId).filter((b): b is string => !!b))];
  const names = new Map(
    businessIds.length === 0
      ? []
      : (
          await tx
            .select({ id: businesses.id, name: businesses.name })
            .from(businesses)
            .where(
              and(
                eq(businesses.organizationId, organizationId),
                inArray(businesses.id, businessIds),
              ),
            )
        ).map((b) => [b.id, b.name] as const),
  );
  const people = await userNames(
    tx,
    organizationId,
    rows.map((r) => r.invitedBy),
  );
  return rows.map((row) => ({
    id: row.id,
    email: row.email,
    role: row.role,
    orgRole: row.businessId ? null : row.role,
    businessId: row.businessId,
    business: row.businessId
      ? { id: row.businessId, name: names.get(row.businessId) ?? "Business", role: row.role }
      : null,
    // Pending invitations past their expiry are reported as expired.
    status: row.status === "pending" && row.expiresAt <= new Date() ? "expired" : row.status,
    invitedBy: (row.invitedBy && people.get(row.invitedBy)) || "A teammate",
    sentAt: iso(row.createdAt),
    expiresAt: iso(row.expiresAt),
    createdAt: iso(row.createdAt),
  }));
}
