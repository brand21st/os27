import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  businesses,
  businessMembers,
  type DatabaseHandle,
  locations,
  type Transaction,
  withTenant,
} from "@engage/database";
import { and, asc, count, desc, eq, ilike, ne, or, type SQL, sql } from "drizzle-orm";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { canOnBusiness } from "../auth/auth.types.js";
import { recordChange } from "../common/changes.js";
import { asPgError, PgCode } from "../common/db-errors.js";
import { DATABASE } from "../database/database.tokens.js";
import type { MemberView } from "../organizations/organizations.service.js";
import type {
  BusinessAction,
  CreateBusinessBody,
  CreateLocationBody,
  ListBusinessesQuery,
  ListLocationsQuery,
  UpdateBusinessBody,
  UpdateBusinessMemberBody,
  UpdateLocationBody,
} from "./businesses.schemas.js";

type BusinessStatus = (typeof businesses.$inferSelect)["status"];

/** Matches `BusinessSummary` in apps/web/lib/dashboard/contracts.ts. */
export interface BusinessView {
  id: string;
  slug: string;
  name: string;
  category: string | null;
  description: string | null;
  status: BusinessStatus;
  createdAt: string;
  logoUrl: string | null;
  contact: { phone: string | null; email: string | null; website: string | null };
  openingHours: (typeof businesses.$inferSelect)["openingHours"];
  stats: { locations: number; activeCampaigns: number; verifiedVisits30d: number | null };
}

/** Matches `LocationSummary` in apps/web/lib/dashboard/contracts.ts. */
export interface LocationView {
  id: string;
  businessId: string;
  businessName: string;
  name: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  timezone: string;
  status: "active" | "inactive";
  stats: {
    checkpoints: number;
    staff: number;
    verifiedVisits30d: number | null;
    qrScans30d: number | null;
  };
  campaigns: { id: string; name: string; verifiedVisits: number }[];
}

/** Allowed status changes. Anything else is a 409. */
const TRANSITIONS: Record<BusinessAction, { from: BusinessStatus[]; to: BusinessStatus }> = {
  approve: { from: ["pending"], to: "active" },
  suspend: { from: ["active", "pending"], to: "suspended" },
  reactivate: { from: ["suspended"], to: "active" },
  archive: { from: ["pending", "active", "suspended"], to: "archived" },
};

const iso = (d: Date) => d.toISOString();
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const num = (v: string | null) => (v === null ? null : Number(v));

const locationCount = sql<number>`(
  select count(*)::int from public.locations l
  where l.organization_id = ${businesses.organizationId} and l.business_id = ${businesses.id}
)`;

@Injectable()
export class BusinessesService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  /* ---------- Businesses ---------- */

  async list(user: AuthUser, tenant: TenantAccess, query: ListBusinessesQuery) {
    return this.tx(user, tenant, async (tx) => {
      const filters: SQL[] = [eq(businesses.organizationId, tenant.organizationId)];
      // Archived businesses only appear when asked for explicitly.
      filters.push(
        query.status ? eq(businesses.status, query.status) : ne(businesses.status, "archived"),
      );
      if (query.category) filters.push(eq(businesses.category, query.category));
      if (query.q) {
        const pattern = `%${escapeLike(query.q)}%`;
        filters.push(or(ilike(businesses.name, pattern), ilike(businesses.slug, pattern))!);
      }
      const where = and(...filters);
      const [{ total } = { total: 0 }] = await tx
        .select({ total: count() })
        .from(businesses)
        .where(where);
      const rows = await tx
        .select({ business: businesses, locations: locationCount })
        .from(businesses)
        .where(where)
        .orderBy(desc(businesses.createdAt), asc(businesses.id))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize);
      return {
        items: rows.map((r) => toBusinessView(r.business, r.locations)),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  async get(user: AuthUser, tenant: TenantAccess, id: string): Promise<BusinessView> {
    return this.tx(user, tenant, (tx) => this.find(tx, tenant, id));
  }

  async create(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, body: CreateBusinessBody) {
    try {
      return await this.tx(user, tenant, async (tx) => {
        const [row] = await tx
          .insert(businesses)
          .values({
            organizationId: tenant.organizationId,
            slug: body.slug,
            name: body.name,
            category: body.category,
            description: body.description,
            contactPhone: body.contact?.phone ?? null,
            contactEmail: body.contact?.email ?? null,
            website: body.contact?.website ?? null,
            logoUrl: body.logoUrl ?? null,
            openingHours: body.openingHours ?? null,
            // Created by organization staff, so it starts active. Self-registered merchants
            // will start as pending once merchant sign-up ships.
            status: "active",
          })
          .returning();
        await recordChange(tx, user, meta, {
          organizationId: tenant.organizationId,
          type: "business.created",
          targetType: "business",
          targetId: row!.id,
          eventMetadata: { slug: body.slug, category: body.category },
        });
        return toBusinessView(row!, 0);
      });
    } catch (error) {
      throw slugConflict(error);
    }
  }

  async update(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: UpdateBusinessBody,
  ) {
    this.assertCan(tenant, id, "businesses.manage");
    return this.tx(user, tenant, async (tx) => {
      const changes: Partial<typeof businesses.$inferInsert> = {};
      if (body.name !== undefined) changes.name = body.name;
      if (body.category !== undefined) changes.category = body.category;
      if (body.description !== undefined) changes.description = body.description;
      if (body.logoUrl !== undefined) changes.logoUrl = body.logoUrl;
      if (body.openingHours !== undefined) changes.openingHours = body.openingHours;
      if (body.contact !== undefined) {
        changes.contactPhone = body.contact.phone;
        changes.contactEmail = body.contact.email;
        changes.website = body.contact.website;
      }
      if (Object.keys(changes).length > 0) {
        const updated = await tx
          .update(businesses)
          .set(changes)
          .where(this.businessWhere(tenant, id))
          .returning({ id: businesses.id });
        if (updated.length === 0) throw new NotFoundException("Business not found.");
        await recordChange(tx, user, meta, {
          organizationId: tenant.organizationId,
          type: "business.updated",
          targetType: "business",
          targetId: id,
          eventMetadata: { fields: Object.keys(body) },
        });
      }
      return this.find(tx, tenant, id);
    });
  }

  async transition(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    action: BusinessAction,
  ) {
    const rule = TRANSITIONS[action];
    return this.tx(user, tenant, async (tx) => {
      const [current] = await tx
        .select({ status: businesses.status })
        .from(businesses)
        .where(this.businessWhere(tenant, id))
        .for("update");
      if (!current) throw new NotFoundException("Business not found.");
      if (!rule.from.includes(current.status)) {
        throw new ConflictException(`A ${current.status} business can't be ${pastTense(action)}.`, {
          errorCode: "INVALID_STATUS_TRANSITION",
        });
      }
      await tx.update(businesses).set({ status: rule.to }).where(this.businessWhere(tenant, id));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: `business.${pastTense(action)}`,
        targetType: "business",
        targetId: id,
        eventMetadata: { from: current.status, to: rule.to },
      });
      return this.find(tx, tenant, id);
    });
  }

  /* ---------- Business members ---------- */

  async members(user: AuthUser, tenant: TenantAccess, businessId: string): Promise<MemberView[]> {
    return this.tx(user, tenant, async (tx) => {
      await this.find(tx, tenant, businessId);
      const result = await tx.execute<{
        member_id: string;
        user_id: string;
        role: string;
        status: string;
        email: string | null;
        display_name: string | null;
        created_at: string;
      }>(
        sql`select * from public.engage_business_member_directory(${tenant.organizationId}, ${businessId})`,
      );
      return result.rows.map((r) => ({
        id: r.member_id,
        userId: r.user_id,
        email: r.email,
        name: r.display_name,
        role: r.role,
        status: r.status,
        joinedAt: new Date(r.created_at).toISOString(),
      }));
    });
  }

  async updateMember(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    businessId: string,
    memberId: string,
    body: UpdateBusinessMemberBody,
  ) {
    this.assertCan(tenant, businessId, "businesses.manage");
    await this.tx(user, tenant, async (tx) => {
      const updated = await tx
        .update(businessMembers)
        .set({ ...(body.role && { role: body.role }), ...(body.status && { status: body.status }) })
        .where(this.memberWhere(tenant, businessId, memberId))
        .returning({ id: businessMembers.id });
      if (updated.length === 0) throw new NotFoundException("Member not found.");
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "business_member.updated",
        targetType: "business_member",
        targetId: memberId,
        eventMetadata: { businessId, ...body },
      });
    });
    const member = (await this.members(user, tenant, businessId)).find((m) => m.id === memberId);
    if (!member) throw new NotFoundException("Member not found.");
    return member;
  }

  async removeMember(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    businessId: string,
    memberId: string,
  ) {
    this.assertCan(tenant, businessId, "businesses.manage");
    await this.tx(user, tenant, async (tx) => {
      const removed = await tx
        .delete(businessMembers)
        .where(this.memberWhere(tenant, businessId, memberId))
        .returning({ userId: businessMembers.userId });
      if (removed.length === 0) throw new NotFoundException("Member not found.");
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "business_member.removed",
        targetType: "business_member",
        targetId: memberId,
        eventMetadata: { businessId, userId: removed[0]!.userId },
      });
    });
  }

  /* ---------- Locations ---------- */

  async listLocations(user: AuthUser, tenant: TenantAccess, query: ListLocationsQuery) {
    return this.tx(user, tenant, async (tx) => {
      const filters: SQL[] = [
        eq(locations.organizationId, tenant.organizationId),
        ne(businesses.status, "archived"),
      ];
      if (query.businessId) filters.push(eq(locations.businessId, query.businessId));
      if (query.status) filters.push(eq(locations.status, query.status));
      if (query.q) {
        const pattern = `%${escapeLike(query.q)}%`;
        filters.push(or(ilike(locations.name, pattern), ilike(locations.address, pattern))!);
      }
      const rows = await this.locationQuery(tx)
        .where(and(...filters))
        .orderBy(asc(businesses.name), asc(locations.name))
        .limit(500);
      return { items: rows.map(toLocationView) };
    });
  }

  async getLocation(user: AuthUser, tenant: TenantAccess, id: string) {
    return this.tx(user, tenant, (tx) => this.findLocation(tx, tenant, id));
  }

  async createLocation(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    body: CreateLocationBody,
  ) {
    this.assertCan(tenant, body.businessId, "locations.manage");
    return this.tx(user, tenant, async (tx) => {
      const business = await this.find(tx, tenant, body.businessId);
      if (business.status === "archived") throw new NotFoundException("Business not found.");
      const [row] = await tx
        .insert(locations)
        .values({
          organizationId: tenant.organizationId,
          businessId: body.businessId,
          name: body.name,
          address: body.address,
          latitude: body.latitude?.toString() ?? null,
          longitude: body.longitude?.toString() ?? null,
          timezone: body.timezone,
        })
        .returning({ id: locations.id });
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "location.created",
        targetType: "location",
        targetId: row!.id,
        eventMetadata: { businessId: body.businessId },
      });
      return this.findLocation(tx, tenant, row!.id);
    });
  }

  async updateLocation(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: UpdateLocationBody,
  ) {
    return this.tx(user, tenant, async (tx) => {
      const current = await this.findLocation(tx, tenant, id);
      this.assertCan(tenant, current.businessId, "locations.manage");
      const changes: Partial<typeof locations.$inferInsert> = {};
      if (body.name !== undefined) changes.name = body.name;
      if (body.address !== undefined) changes.address = body.address;
      if (body.latitude !== undefined) changes.latitude = body.latitude?.toString() ?? null;
      if (body.longitude !== undefined) changes.longitude = body.longitude?.toString() ?? null;
      if (body.timezone !== undefined) changes.timezone = body.timezone;
      if (body.status !== undefined) changes.status = body.status;
      if (Object.keys(changes).length === 0) return current;
      await tx
        .update(locations)
        .set(changes)
        .where(and(eq(locations.organizationId, tenant.organizationId), eq(locations.id, id)));
      const statusChanged = body.status !== undefined && body.status !== current.status;
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: statusChanged
          ? body.status === "active"
            ? "location.activated"
            : "location.deactivated"
          : "location.updated",
        targetType: "location",
        targetId: id,
        eventMetadata: { businessId: current.businessId, fields: Object.keys(changes) },
      });
      return this.findLocation(tx, tenant, id);
    });
  }

  /* ---------- Helpers ---------- */

  private tx<T>(user: AuthUser, tenant: TenantAccess, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      fn,
    );
  }

  /** Friendly 403 before the database's own check (row-level security) would reject it. */
  private assertCan(tenant: TenantAccess, businessId: string, permission: string) {
    if (!canOnBusiness(tenant, businessId, permission)) {
      // Staff of another business must not learn that this business exists.
      const visible = tenant.orgRole !== null || tenant.businessRoles.has(businessId);
      if (!visible) throw new NotFoundException("Business not found.");
      throw new ForbiddenException("You don't have permission to change this business.");
    }
  }

  private businessWhere(tenant: TenantAccess, id: string) {
    return and(eq(businesses.organizationId, tenant.organizationId), eq(businesses.id, id));
  }

  private memberWhere(tenant: TenantAccess, businessId: string, memberId: string) {
    return and(
      eq(businessMembers.organizationId, tenant.organizationId),
      eq(businessMembers.businessId, businessId),
      eq(businessMembers.id, memberId),
    );
  }

  private async find(tx: Transaction, tenant: TenantAccess, id: string): Promise<BusinessView> {
    const [row] = await tx
      .select({ business: businesses, locations: locationCount })
      .from(businesses)
      .where(this.businessWhere(tenant, id));
    if (!row) throw new NotFoundException("Business not found.");
    return toBusinessView(row.business, row.locations);
  }

  private locationQuery(tx: Transaction) {
    return tx
      .select({
        location: locations,
        businessName: businesses.name,
        staff: sql<number>`(
          select count(*)::int from public.business_members bm
          where bm.organization_id = ${locations.organizationId}
            and bm.business_id = ${locations.businessId}
            and bm.status = 'active'
        )`,
      })
      .from(locations)
      .innerJoin(
        businesses,
        and(
          eq(businesses.organizationId, locations.organizationId),
          eq(businesses.id, locations.businessId),
        ),
      );
  }

  private async findLocation(tx: Transaction, tenant: TenantAccess, id: string) {
    const [row] = await this.locationQuery(tx).where(
      and(
        eq(locations.organizationId, tenant.organizationId),
        eq(locations.id, id),
        ne(businesses.status, "archived"),
      ),
    );
    if (!row) throw new NotFoundException("Location not found.");
    return toLocationView(row);
  }
}

function toBusinessView(row: typeof businesses.$inferSelect, locationTotal: number): BusinessView {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    category: row.category,
    description: row.description,
    status: row.status,
    createdAt: iso(row.createdAt),
    logoUrl: row.logoUrl,
    contact: { phone: row.contactPhone, email: row.contactEmail, website: row.website },
    openingHours: row.openingHours,
    // Campaigns arrive in M4 and visit analytics in M6.
    stats: { locations: locationTotal, activeCampaigns: 0, verifiedVisits30d: null },
  };
}

function toLocationView(row: {
  location: typeof locations.$inferSelect;
  businessName: string;
  staff: number;
}): LocationView {
  const l = row.location;
  return {
    id: l.id,
    businessId: l.businessId,
    businessName: row.businessName,
    name: l.name,
    address: l.address,
    latitude: num(l.latitude),
    longitude: num(l.longitude),
    timezone: l.timezone,
    status: l.status as LocationView["status"],
    // Checkpoints and campaigns arrive in M4; scan and visit analytics in M6.
    stats: { checkpoints: 0, staff: row.staff, verifiedVisits30d: null, qrScans30d: null },
    campaigns: [],
  };
}

function pastTense(action: BusinessAction) {
  return {
    approve: "approved",
    suspend: "suspended",
    reactivate: "reactivated",
    archive: "archived",
  }[action];
}

function slugConflict(error: unknown) {
  if (asPgError(error)?.code === PgCode.UNIQUE_VIOLATION) {
    return new ConflictException("That URL slug is already used in this organisation.", {
      errorCode: "SLUG_TAKEN",
    });
  }
  return error;
}
