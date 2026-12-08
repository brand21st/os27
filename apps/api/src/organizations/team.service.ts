import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  businessMembers,
  customers,
  type DatabaseHandle,
  locations,
  orgMembers,
  rewardClaims,
  rewards,
  type Transaction,
  withTenant,
} from "@engage/database";
import { and, desc, eq, sql } from "drizzle-orm";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { canOnBusiness } from "../auth/auth.types.js";
import { recordChange } from "../common/changes.js";
import { asPgError, PgCode } from "../common/db-errors.js";
import { customerName } from "../customers/customers.service.js";
import { DATABASE } from "../database/database.tokens.js";
import { iso } from "./organizations.service.js";
import type { SetBusinessRoleBody, UpdateMemberBody } from "./organizations.schemas.js";

/** One person on the team: the dashboard's TeamMember. `id` is the person's user id. */
export interface TeamMemberView {
  id: string;
  name: string;
  email: string;
  orgRole: string | null;
  businesses: { id: string; name: string; role: string }[];
  status: "active" | "suspended";
  joinedAt: string;
  lastActiveAt: string | null;
  invitedBy: string | null;
  isYou: boolean;
}

type DirectoryRow = {
  user_id: string;
  email: string | null;
  display_name: string | null;
  org_member_id: string | null;
  org_role: string | null;
  org_status: string | null;
  invited_by_name: string | null;
  businesses: { id: string; name: string; role: string; status: string }[];
  joined_at: string;
  last_active_at: string | null;
};

const ACTIVITY_LIMIT = 50;

@Injectable()
export class TeamService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  async list(user: AuthUser, tenant: TenantAccess): Promise<TeamMemberView[]> {
    return withTenant(this.database.db, this.ctx(user, tenant), (tx) =>
      this.directory(tx, user, tenant),
    );
  }

  async get(user: AuthUser, tenant: TenantAccess, id: string): Promise<TeamMemberView> {
    const member = (await this.list(user, tenant)).find((m) => m.id === id);
    if (!member) throw new NotFoundException("Member not found.");
    return member;
  }

  /**
   * Gives, changes or takes away the person's organisation role, and/or suspends or
   * reactivates them everywhere in the organisation. Owners are guarded by the database:
   * only an owner can grant or take the owner role, and the last active owner stays.
   */
  async update(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: UpdateMemberBody,
  ): Promise<TeamMemberView> {
    await withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
      const person = await this.find(tx, tenant, id);
      if (body.orgRole !== undefined) {
        if (body.orgRole === null) {
          if (person.org_member_id) {
            if (person.businesses.length === 0) {
              throw new ConflictException(
                "This person has no business access left. Remove them from the team instead.",
                { errorCode: "LAST_ROLE" },
              );
            }
            await tx
              .delete(orgMembers)
              .where(
                and(
                  eq(orgMembers.organizationId, tenant.organizationId),
                  eq(orgMembers.id, person.org_member_id),
                ),
              );
          }
        } else if (person.org_member_id) {
          await tx
            .update(orgMembers)
            .set({ role: body.orgRole })
            .where(
              and(
                eq(orgMembers.organizationId, tenant.organizationId),
                eq(orgMembers.id, person.org_member_id),
              ),
            );
        } else {
          await tx.insert(orgMembers).values({
            organizationId: tenant.organizationId,
            userId: id,
            role: body.orgRole,
            status: memberStatus(person),
            invitedBy: user.id,
          });
        }
      }
      if (body.status) {
        if (id === user.id && body.status === "suspended") {
          throw new ConflictException("You can't suspend yourself.", {
            errorCode: "CANNOT_SUSPEND_SELF",
          });
        }
        await tx
          .update(orgMembers)
          .set({ status: body.status })
          .where(
            and(eq(orgMembers.organizationId, tenant.organizationId), eq(orgMembers.userId, id)),
          );
        await tx
          .update(businessMembers)
          .set({ status: body.status })
          .where(
            and(
              eq(businessMembers.organizationId, tenant.organizationId),
              eq(businessMembers.userId, id),
            ),
          );
      }
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "member.updated",
        targetType: "user",
        targetId: id,
        auditMetadata: { name: person.display_name ?? person.email },
        eventMetadata: { ...body },
      });
    });
    return this.get(user, tenant, id);
  }

  /** Removes the person from the organisation and every business in it. */
  async remove(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, id: string) {
    await withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
      const person = await this.find(tx, tenant, id);
      if (id === user.id) {
        throw new ConflictException("You can't remove yourself from the team.", {
          errorCode: "CANNOT_REMOVE_SELF",
        });
      }
      await tx
        .delete(orgMembers)
        .where(
          and(eq(orgMembers.organizationId, tenant.organizationId), eq(orgMembers.userId, id)),
        );
      await tx
        .delete(businessMembers)
        .where(
          and(
            eq(businessMembers.organizationId, tenant.organizationId),
            eq(businessMembers.userId, id),
          ),
        );
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "member.removed",
        targetType: "user",
        targetId: id,
        auditMetadata: { name: person.display_name ?? person.email },
        eventMetadata: { orgRole: person.org_role, businesses: person.businesses.length },
      });
    });
  }

  /** Gives a team member access to a business, or changes their role there. */
  async setBusinessRole(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    businessId: string,
    body: SetBusinessRoleBody,
  ): Promise<TeamMemberView> {
    this.assertCanManageBusiness(tenant, businessId);
    await withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
      const person = await this.find(tx, tenant, id);
      const existing = person.businesses.find((b) => b.id === businessId);
      if (existing) {
        await tx
          .update(businessMembers)
          .set({ role: body.role })
          .where(
            and(
              eq(businessMembers.organizationId, tenant.organizationId),
              eq(businessMembers.businessId, businessId),
              eq(businessMembers.userId, id),
            ),
          );
      } else {
        const inserted = await tx
          .insert(businessMembers)
          .values({
            organizationId: tenant.organizationId,
            businessId,
            userId: id,
            role: body.role,
            status: memberStatus(person),
          })
          .onConflictDoNothing()
          .returning({ id: businessMembers.id })
          .catch((error: unknown) => {
            if (asPgError(error)?.code === PgCode.FOREIGN_KEY_VIOLATION) return [];
            throw error;
          });
        if (inserted.length === 0) throw new NotFoundException("Business not found.");
      }
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: existing ? "business_member.updated" : "business_member.added",
        targetType: "business",
        targetId: businessId,
        auditMetadata: { name: person.display_name ?? person.email },
        eventMetadata: { userId: id, role: body.role },
      });
    });
    return this.get(user, tenant, id);
  }

  /** Takes a team member's access to one business away. */
  async removeBusinessRole(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    businessId: string,
  ): Promise<TeamMemberView> {
    this.assertCanManageBusiness(tenant, businessId);
    await withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
      const person = await this.find(tx, tenant, id);
      if (!person.businesses.some((b) => b.id === businessId)) {
        throw new NotFoundException("This person has no access to that business.");
      }
      if (!person.org_member_id && person.businesses.length === 1) {
        throw new ConflictException(
          "This is their only access. Remove them from the team instead.",
          { errorCode: "LAST_ROLE" },
        );
      }
      await tx
        .delete(businessMembers)
        .where(
          and(
            eq(businessMembers.organizationId, tenant.organizationId),
            eq(businessMembers.businessId, businessId),
            eq(businessMembers.userId, id),
          ),
        );
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "business_member.removed",
        targetType: "business",
        targetId: businessId,
        auditMetadata: { name: person.display_name ?? person.email },
        eventMetadata: { userId: id },
      });
    });
    return this.get(user, tenant, id);
  }

  /** Reward pickups the member confirmed at the counter, newest first. */
  async activity(user: AuthUser, tenant: TenantAccess, id: string) {
    return withTenant(this.database.db, this.ctx(user, tenant), async (tx) => {
      await this.find(tx, tenant, id);
      const where = and(
        eq(rewardClaims.organizationId, tenant.organizationId),
        eq(rewardClaims.redeemedBy, id),
        eq(rewardClaims.status, "redeemed"),
      );
      const [count] = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(rewardClaims)
        .where(where);
      const rows = await tx
        .select({
          id: rewardClaims.id,
          rewardId: rewards.id,
          rewardName: rewards.name,
          customerId: customers.id,
          customerName: customers.displayName,
          locationId: locations.id,
          locationName: locations.name,
          at: rewardClaims.redeemedAt,
        })
        .from(rewardClaims)
        .innerJoin(
          rewards,
          and(
            eq(rewards.organizationId, rewardClaims.organizationId),
            eq(rewards.id, rewardClaims.rewardId),
          ),
        )
        .innerJoin(
          customers,
          and(
            eq(customers.organizationId, rewardClaims.organizationId),
            eq(customers.id, rewardClaims.customerId),
          ),
        )
        .leftJoin(
          locations,
          and(
            eq(locations.organizationId, rewardClaims.organizationId),
            eq(locations.id, rewardClaims.redeemedLocationId),
          ),
        )
        .where(where)
        .orderBy(desc(rewardClaims.redeemedAt))
        .limit(ACTIVITY_LIMIT);
      return {
        confirmed: {
          total: count?.total ?? 0,
          items: rows.map((r) => ({
            key: `pickup-${r.id}`,
            kind: "pickup" as const,
            what: { id: r.rewardId, name: r.rewardName },
            customer: { id: r.customerId, label: customerLabel(r.customerId, r.customerName) },
            location: r.locationId ? { id: r.locationId, name: r.locationName! } : null,
            at: iso(r.at!),
          })),
        },
      };
    });
  }

  /* ---------- helpers ---------- */

  private async directory(tx: Transaction, user: AuthUser, tenant: TenantAccess) {
    const result = await tx.execute<DirectoryRow>(
      sql`select * from public.engage_team_directory(${tenant.organizationId})`,
    );
    return result.rows.map((r) => toView(r, user.id));
  }

  private async find(tx: Transaction, tenant: TenantAccess, id: string) {
    const result = await tx.execute<DirectoryRow>(
      sql`select * from public.engage_team_directory(${tenant.organizationId}) where user_id = ${id}`,
    );
    const row = result.rows[0];
    if (!row) throw new NotFoundException("Member not found.");
    return row;
  }

  private assertCanManageBusiness(tenant: TenantAccess, businessId: string) {
    if (!canOnBusiness(tenant, businessId, "businesses.manage")) {
      throw new ForbiddenException("You don't have permission to manage access to that business.");
    }
  }

  private ctx(user: AuthUser, tenant: TenantAccess) {
    return { userId: user.id, organizationId: tenant.organizationId };
  }
}

/** Suspended when every role the person holds is suspended. */
function memberStatus(r: DirectoryRow): "active" | "suspended" {
  const statuses = [r.org_status, ...r.businesses.map((b) => b.status)].filter(Boolean);
  return statuses.length > 0 && statuses.every((s) => s === "suspended") ? "suspended" : "active";
}

function toView(r: DirectoryRow, you: string): TeamMemberView {
  return {
    id: r.user_id,
    name: r.display_name ?? r.email ?? "Unnamed",
    email: r.email ?? "",
    orgRole: r.org_role,
    businesses: r.businesses.map(({ id, name, role }) => ({ id, name, role })),
    status: memberStatus(r),
    joinedAt: iso(r.joined_at),
    lastActiveAt: r.last_active_at ? iso(r.last_active_at) : null,
    invitedBy: r.invited_by_name,
    isYou: r.user_id === you,
  };
}

/** Staff see a customer's first name and initial, or a short reference, never contact details. */
export const customerLabel = customerName;
