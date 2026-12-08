import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  customerSegments,
  type DatabaseHandle,
  type Transaction,
  withTenant,
} from "@engage/database";
import { describeSegment, SegmentDefinition } from "@engage/flows";
import { and, asc, eq, sql } from "drizzle-orm";
import {
  type AuthUser,
  hasPermission,
  type RequestMeta,
  type TenantAccess,
} from "../auth/auth.types.js";
import { recordChange } from "../common/changes.js";
import { asPgError, PgCode } from "../common/db-errors.js";
import { DATABASE } from "../database/database.tokens.js";
import type {
  CreateSegmentBody,
  ListSegmentsQuery,
  UpdateSegmentBody,
} from "./segments.schemas.js";

export interface SegmentView {
  id: string;
  name: string;
  description: string | null;
  /** `managed`: filled by journey steps; `definition` is null. */
  kind: "rules" | "managed";
  definition: SegmentDefinition | null;
  /** The rules in one plain sentence. */
  summary: string;
  status: "active" | "archived";
  /** Customers matching now, or members of a managed segment (active segments only). */
  size: number | null;
  createdAt: string;
  updatedAt: string;
}

type SegmentRow = typeof customerSegments.$inferSelect;

/**
 * Saved customer segments. Rules come from a closed list (@engage/flows) and are evaluated by
 * the database; the API only ever returns counts, never who is in a segment.
 */
@Injectable()
export class SegmentsService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  async list(user: AuthUser, tenant: TenantAccess, query: ListSegmentsQuery) {
    this.canRead(tenant);
    return this.tx(user, tenant, async (tx) => {
      const rows = await tx
        .select()
        .from(customerSegments)
        .where(
          and(
            eq(customerSegments.organizationId, tenant.organizationId),
            eq(customerSegments.status, query.status),
          ),
        )
        .orderBy(asc(customerSegments.name));
      const sizes = query.status === "active" ? await this.sizes(tx, tenant) : {};
      return { segments: rows.map((r) => toView(r, sizes[r.id] ?? null)) };
    });
  }

  async get(user: AuthUser, tenant: TenantAccess, id: string) {
    this.canRead(tenant);
    return this.tx(user, tenant, async (tx) => {
      const row = await this.row(tx, tenant, id);
      const sizes = row.status === "active" ? await this.sizes(tx, tenant) : {};
      return toView(row, sizes[row.id] ?? null);
    });
  }

  /** How many customers a definition matches right now. Counts only. */
  async preview(user: AuthUser, tenant: TenantAccess, definition: SegmentDefinition) {
    this.canRead(tenant);
    return this.tx(user, tenant, async (tx) => {
      const r = await tx.execute<{ r: { matching: number; total: number } | null }>(
        sql`select public.engage_segment_preview(${tenant.organizationId}::uuid,
          ${JSON.stringify(definition)}::jsonb) as r`,
      );
      const result = r.rows[0]?.r;
      if (!result) throw forbidden();
      return { ...result, summary: describeSegment(definition) };
    });
  }

  async create(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, body: CreateSegmentBody) {
    try {
      return await this.tx(user, tenant, async (tx) => {
        const [row] = await tx
          .insert(customerSegments)
          .values({
            organizationId: tenant.organizationId,
            name: body.name,
            description: body.description || null,
            kind: body.kind,
            definition: body.definition ?? {},
            createdBy: user.id,
          })
          .returning();
        await recordChange(tx, user, meta, {
          organizationId: tenant.organizationId,
          type: "segment.created",
          targetType: "customer_segment",
          targetId: row!.id,
          eventMetadata: { kind: body.kind, rules: body.definition?.rules.length ?? 0 },
        });
        const sizes = await this.sizes(tx, tenant);
        return toView(row!, sizes[row!.id] ?? null);
      });
    } catch (error) {
      throw nameTaken(error);
    }
  }

  async update(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: UpdateSegmentBody,
  ) {
    try {
      return await this.tx(user, tenant, async (tx) => {
        const current = await this.row(tx, tenant, id);
        if (current.kind === "managed" && body.definition !== undefined) {
          throw new BadRequestException({
            message: "Managed segments have no rules: journey steps add and remove customers.",
            errorCode: "SEGMENT_MANAGED",
          });
        }
        const changes: Partial<typeof customerSegments.$inferInsert> = {};
        if (body.name !== undefined) changes.name = body.name;
        if (body.description !== undefined) changes.description = body.description || null;
        if (body.definition !== undefined) changes.definition = body.definition;
        if (body.status !== undefined) changes.status = body.status;
        const [row] = await tx
          .update(customerSegments)
          .set(changes)
          .where(
            and(
              eq(customerSegments.organizationId, tenant.organizationId),
              eq(customerSegments.id, id),
            ),
          )
          .returning();
        if (!row) throw forbidden();
        await recordChange(tx, user, meta, {
          organizationId: tenant.organizationId,
          type:
            body.status === "archived"
              ? "segment.archived"
              : body.status === "active" && Object.keys(changes).length === 1
                ? "segment.restored"
                : "segment.updated",
          targetType: "customer_segment",
          targetId: id,
          eventMetadata: { fields: Object.keys(changes).sort() },
        });
        const sizes = row.status === "active" ? await this.sizes(tx, tenant) : {};
        return toView(row, sizes[row.id] ?? null);
      });
    } catch (error) {
      throw nameTaken(error);
    }
  }

  /* ---------- helpers ---------- */

  private canRead(tenant: TenantAccess) {
    if (!hasPermission(tenant, "customers.read") && !hasPermission(tenant, "campaigns.manage")) {
      throw forbidden();
    }
  }

  private async row(tx: Transaction, tenant: TenantAccess, id: string): Promise<SegmentRow> {
    const [row] = await tx
      .select()
      .from(customerSegments)
      .where(
        and(
          eq(customerSegments.organizationId, tenant.organizationId),
          eq(customerSegments.id, id),
        ),
      );
    if (!row) throw new NotFoundException("Segment not found.");
    return row;
  }

  private async sizes(tx: Transaction, tenant: TenantAccess): Promise<Record<string, number>> {
    const r = await tx.execute<{ s: Record<string, number> | null }>(
      sql`select public.engage_segment_sizes(${tenant.organizationId}::uuid) as s`,
    );
    return r.rows[0]?.s ?? {};
  }

  private tx<T>(user: AuthUser, tenant: TenantAccess, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      fn,
    );
  }
}

function toView(row: SegmentRow, size: number | null): SegmentView {
  const managed = row.kind === "managed";
  const parsed = SegmentDefinition.safeParse(row.definition);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    kind: managed ? "managed" : "rules",
    definition: managed
      ? null
      : parsed.success
        ? parsed.data
        : (row.definition as SegmentDefinition),
    summary: managed ? MANAGED_SUMMARY : parsed.success ? describeSegment(parsed.data) : "",
    status: row.status as SegmentView["status"],
    size,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export const MANAGED_SUMMARY = "Customers added by journey steps";

const forbidden = () =>
  new ForbiddenException({
    message: "You can't see or change customer segments.",
    errorCode: "SEGMENTS_FORBIDDEN",
  });

function nameTaken(error: unknown) {
  if (asPgError(error)?.code === PgCode.UNIQUE_VIOLATION) {
    return new ConflictException({
      message: "There's already a segment with that name.",
      errorCode: "SEGMENT_NAME_TAKEN",
    });
  }
  return error;
}
