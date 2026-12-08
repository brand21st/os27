import { createHash, randomBytes } from "node:crypto";
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  type DatabaseHandle,
  invitations,
  orgMembers,
  organizations,
  withTenant,
} from "@engage/database";
import { and, desc, eq, sql } from "drizzle-orm";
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
  UpdateMemberBody,
  UpdateOrganizationBody,
} from "./organizations.schemas.js";

export interface OrganizationView {
  id: string;
  slug: string;
  name: string;
  role: string | null;
  createdAt: string;
}

export interface MemberView {
  id: string;
  userId: string;
  email: string | null;
  name: string | null;
  role: string;
  status: string;
  joinedAt: string;
}

export interface InvitationView {
  id: string;
  email: string;
  role: string;
  businessId: string | null;
  status: string;
  expiresAt: string;
  createdAt: string;
}

const iso = (d: Date | string) => (d instanceof Date ? d : new Date(d)).toISOString();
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

  async current(user: AuthUser, tenant: TenantAccess) {
    return withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
      const [org] = await tx
        .select()
        .from(organizations)
        .where(eq(organizations.id, tenant.organizationId));
      if (!org) throw new NotFoundException("Organization not found.");
      return {
        id: org.id,
        slug: org.slug,
        name: org.name,
        role: tenant.orgRole,
        permissions: [...tenant.permissions].sort(),
        businessRoles: [...tenant.businessRoles].map(([businessId, role]) => ({
          businessId,
          role,
        })),
        createdAt: iso(org.createdAt),
      };
    });
  }

  async update(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    body: UpdateOrganizationBody,
  ) {
    await withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
      await tx
        .update(organizations)
        .set({ name: body.name })
        .where(eq(organizations.id, tenant.organizationId));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "organization.updated",
        targetType: "organization",
        targetId: tenant.organizationId,
        eventMetadata: { fields: ["name"] },
      });
    });
    return this.current(user, tenant);
  }

  /* ---------- Members ---------- */

  async members(user: AuthUser, tenant: TenantAccess): Promise<MemberView[]> {
    return withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
      const result = await tx.execute<{
        member_id: string;
        user_id: string;
        role: string;
        status: string;
        email: string | null;
        display_name: string | null;
        created_at: string;
      }>(sql`select * from public.engage_org_member_directory(${tenant.organizationId})`);
      return result.rows.map((r) => ({
        id: r.member_id,
        userId: r.user_id,
        email: r.email,
        name: r.display_name,
        role: r.role,
        status: r.status,
        joinedAt: iso(r.created_at),
      }));
    });
  }

  async updateMember(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    memberId: string,
    body: UpdateMemberBody,
  ) {
    await withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
      const updated = await tx
        .update(orgMembers)
        .set({ ...(body.role && { role: body.role }), ...(body.status && { status: body.status }) })
        .where(
          and(eq(orgMembers.id, memberId), eq(orgMembers.organizationId, tenant.organizationId)),
        )
        .returning({ id: orgMembers.id });
      if (updated.length === 0) throw new NotFoundException("Member not found.");
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "member.updated",
        targetType: "org_member",
        targetId: memberId,
        eventMetadata: { ...body },
      });
    });
    const member = (await this.members(user, tenant)).find((m) => m.id === memberId);
    if (!member) throw new NotFoundException("Member not found.");
    return member;
  }

  async removeMember(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, memberId: string) {
    await withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
      const removed = await tx
        .delete(orgMembers)
        .where(
          and(eq(orgMembers.id, memberId), eq(orgMembers.organizationId, tenant.organizationId)),
        )
        .returning({ userId: orgMembers.userId, role: orgMembers.role });
      if (removed.length === 0) throw new NotFoundException("Member not found.");
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "member.removed",
        targetType: "org_member",
        targetId: memberId,
        eventMetadata: { userId: removed[0]!.userId, role: removed[0]!.role },
      });
    });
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
      return { items: rows.map(toInvitationView) };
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
    const invitation = await withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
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
      return row!;
    });

    return {
      invitation: toInvitationView(invitation),
      // Shown once to the inviter until invitation emails ship (SMTP, decision D6).
      acceptUrl: `${this.env.WEB_APP_URL}/invite/${token}`,
    };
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
      });
      return toInvitationView(row);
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

  private ctx(user: AuthUser, tenant: TenantAccess) {
    return { userId: user.id, organizationId: tenant.organizationId };
  }
}

function toInvitationView(row: typeof invitations.$inferSelect): InvitationView {
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    businessId: row.businessId,
    // Pending invitations past their expiry are reported as expired.
    status: row.status === "pending" && row.expiresAt <= new Date() ? "expired" : row.status,
    expiresAt: iso(row.expiresAt),
    createdAt: iso(row.createdAt),
  };
}
