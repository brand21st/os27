import { createHmac, randomBytes, randomInt } from "node:crypto";
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  businesses,
  campaigns,
  checkpoints,
  type DatabaseHandle,
  locations,
  qrCodeAliases,
  qrCodes,
  type Transaction,
  withTenant,
} from "@engage/database";
import { alias } from "drizzle-orm/pg-core";
import { and, asc, desc, eq, getTableColumns, ilike, or, type SQL, sql } from "drizzle-orm";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { CampaignsService } from "../campaigns/campaigns.service.js";
import { recordChange } from "../common/changes.js";
import { ENV, type Env } from "../config/env.js";
import { DATABASE } from "../database/database.tokens.js";
import {
  type BulkQrBody,
  CODE_ALPHABET,
  type CreateQrBody,
  type ListQrQuery,
  type QrAnalyticsQuery,
  type QrDesign,
  SHORT_CODE,
  type UpdateQrBody,
} from "./qr.schemas.js";

type QrRow = typeof qrCodes.$inferSelect;

/** Matches `QrCodeSummary` in apps/web/lib/dashboard/contracts.ts. */
export interface QrView {
  id: string;
  code: string;
  shortUrl: string;
  type: QrRow["type"];
  label: string;
  status: QrRow["status"];
  createdAt: string;
  campaign: { id: string; name: string } | null;
  business: { id: string; name: string } | null;
  location: { id: string; name: string } | null;
  checkpointName: string | null;
  couponCode: string | null;
  destination: { kind: "default" | "custom"; url: string };
  style: { color: string; ecc: "M" | "Q" | "H" };
  /** Visual studio settings, or null for a plain code. */
  design: QrDesign | null;
  hasDesignImage: boolean;
  stats: {
    scans30d: number | null;
    uniqueVisitors30d: number | null;
    verifiedVisits30d: number | null;
  };
}

const RANGE_DAYS = { "7d": 7, "30d": 30, "90d": 90 } as const;
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const VERIFIES_VISITS = new Set(["location", "checkpoint"]);

// Location of the business QR codes, distinct from the code's own location.
const qrLocation = alias(locations, "qr_location");

// Every column except the (large) design picture, which only the detail endpoint reads.
const { designImage: _designImage, ...qrListColumns } = getTableColumns(qrCodes);

@Injectable()
export class QrService {
  private readonly logger = new Logger(QrService.name);
  private readonly visitorSecret: string;

  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(ENV) private readonly env: Env,
    private readonly campaigns: CampaignsService,
  ) {
    this.visitorSecret = env.QR_VISITOR_SECRET ?? randomBytes(32).toString("hex");
    if (!env.QR_VISITOR_SECRET && env.NODE_ENV === "production") {
      this.logger.warn("QR_VISITOR_SECRET is not set; unique visitor counts reset on restart.");
    }
  }

  /* ---------- Dashboard ---------- */

  async list(user: AuthUser, tenant: TenantAccess, query: ListQrQuery) {
    return this.tx(user, tenant, async (tx) => {
      const filters: SQL[] = [];
      if (query.type) filters.push(eq(qrCodes.type, query.type));
      if (query.status) filters.push(eq(qrCodes.status, query.status));
      if (query.locationId) filters.push(eq(qrCodes.locationId, query.locationId));
      if (query.campaignId) filters.push(eq(qrCodes.campaignId, query.campaignId));
      if (query.q) {
        const pattern = `%${escapeLike(query.q)}%`;
        filters.push(
          or(
            ilike(qrCodes.label, pattern),
            ilike(qrCodes.code, pattern),
            ilike(campaigns.name, pattern),
            ilike(qrLocation.name, pattern),
          )!,
        );
      }
      return { items: await this.rows(tx, tenant, filters, 500) };
    });
  }

  /** The detail view also carries the design picture and the code's old short links. */
  async get(user: AuthUser, tenant: TenantAccess, id: string) {
    return this.tx(user, tenant, async (tx) => {
      const qr = await this.one(tx, tenant, id);
      const [extra] = await tx
        .select({ designImage: qrCodes.designImage })
        .from(qrCodes)
        .where(this.where(tenant, id));
      const aliases = await tx
        .select({ code: qrCodeAliases.code })
        .from(qrCodeAliases)
        .where(
          and(
            eq(qrCodeAliases.organizationId, tenant.organizationId),
            eq(qrCodeAliases.qrCodeId, id),
          ),
        )
        .orderBy(asc(qrCodeAliases.createdAt));
      return {
        ...qr,
        designImage: extra?.designImage ?? null,
        previousShortUrls: aliases.map((a) => `${this.env.SHORT_LINK_BASE_URL}/${a.code}`),
      };
    });
  }

  async create(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, body: CreateQrBody) {
    if (body.type === "coupon") {
      // Coupon codes open the customer coupon page in the festival app, which isn't built yet.
      // Staff can accept coupon codes at the counter today.
      throw new UnprocessableEntityException(
        "Coupon QR codes are available once the customer coupon page is live.",
        { errorCode: "FEATURE_NOT_AVAILABLE" },
      );
    }
    return this.tx(user, tenant, async (tx) => {
      await this.assertRefs(tx, tenant, body);
      let checkpointId: string | null = null;
      if (body.type === "checkpoint") {
        const campaign = await this.campaigns.find(tx, tenant, body.campaignId!);
        checkpointId = await this.campaigns.insertCheckpoint(tx, tenant, campaign.id, {
          locationId: body.locationId!,
          name: body.checkpointName!,
          points: await this.campaigns.defaultPoints(tx, campaign),
        });
      }
      const [row] = await this.insertCodes(tx, [
        {
          organizationId: tenant.organizationId,
          type: body.type,
          label: body.label,
          campaignId: body.campaignId,
          businessId: body.type === "business" ? body.businessId : null,
          locationId: body.locationId,
          checkpointId,
          couponCode: body.type === "coupon" ? body.couponCode : null,
          customUrl: body.destination.kind === "custom" ? body.destination.url : null,
          color: body.style.color,
          ecc: body.style.ecc,
          createdBy: user.id,
        },
      ]);
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "qr_code.created",
        targetType: "qr_code",
        targetId: row!.id,
        eventMetadata: { type: body.type, code: row!.code, campaignId: body.campaignId },
      });
      return this.one(tx, tenant, row!.id);
    });
  }

  async bulk(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, body: BulkQrBody) {
    return this.tx(user, tenant, async (tx) => {
      const locs = await tx
        .select({ id: locations.id, name: locations.name })
        .from(locations)
        .where(
          and(
            eq(locations.organizationId, tenant.organizationId),
            sql`${locations.id} = any (${`{${body.locationIds.join(",")}}`}::uuid[])`,
          ),
        );
      if (locs.length !== body.locationIds.length) {
        throw new UnprocessableEntityException("One of the locations doesn't exist.", {
          errorCode: "UNKNOWN_LOCATION",
        });
      }
      const campaign =
        body.type === "checkpoint" ? await this.campaigns.find(tx, tenant, body.campaignId!) : null;
      const points = campaign ? await this.campaigns.defaultPoints(tx, campaign) : 0;

      const values: Omit<typeof qrCodes.$inferInsert, "code">[] = [];
      for (const loc of locs) {
        const count = body.type === "checkpoint" ? body.perLocation : 1;
        for (let i = 1; i <= count; i++) {
          let checkpointId: string | null = null;
          if (campaign) {
            checkpointId = await this.campaigns.insertCheckpoint(tx, tenant, campaign.id, {
              locationId: loc.id,
              name: count > 1 ? `Checkpoint ${i}` : "Checkpoint",
              points,
            });
          }
          values.push({
            organizationId: tenant.organizationId,
            type: body.type,
            label: (campaign
              ? `${loc.name} — ${count > 1 ? `checkpoint ${i}` : "checkpoint"}`
              : loc.name
            ).slice(0, 80),
            campaignId: campaign?.id ?? null,
            locationId: loc.id,
            checkpointId,
            color: body.color,
            ecc: body.ecc,
            createdBy: user.id,
          });
        }
      }
      const rows = await this.insertCodes(tx, values);
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "qr_code.bulk_created",
        targetType: campaign ? "campaign" : "organization",
        targetId: campaign?.id ?? tenant.organizationId,
        eventMetadata: { type: body.type, count: rows.length },
      });
      const ids = new Set(rows.map((r) => r.id));
      const items = await this.rows(
        tx,
        tenant,
        [sql`${qrCodes.id} = any (${`{${[...ids].join(",")}}`}::uuid[])`],
        200,
      );
      return { items };
    });
  }

  async update(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: UpdateQrBody,
  ) {
    return this.tx(user, tenant, async (tx) => {
      const [current] = await tx
        .select({ type: qrCodes.type, code: qrCodes.code })
        .from(qrCodes)
        .where(this.where(tenant, id));
      if (!current) throw new NotFoundException("QR code not found.");
      if (current.type === "checkpoint" && body.destination?.kind === "custom") {
        throw new UnprocessableEntityException(
          "Checkpoint codes must open the verification page.",
          { errorCode: "VALIDATION_FAILED" },
        );
      }
      const changes: Partial<typeof qrCodes.$inferInsert> = {};
      if (body.label !== undefined) changes.label = body.label;
      if (body.status !== undefined) changes.status = body.status;
      if (body.destination !== undefined) {
        changes.customUrl = body.destination.kind === "custom" ? body.destination.url : null;
      }
      if (body.ecc !== undefined) changes.ecc = body.ecc;
      if (body.design !== undefined) changes.design = body.design;
      if (body.designImage !== undefined) changes.designImage = body.designImage;
      if (body.code !== undefined && body.code !== current.code) {
        await this.changeCode(tx, user, tenant, id, current.code, body.code);
        changes.code = body.code;
      }
      changes.updatedAt = new Date();
      await tx.update(qrCodes).set(changes).where(this.where(tenant, id));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type:
          body.status !== undefined && Object.keys(body).length === 1
            ? `qr_code.${body.status === "active" ? "enabled" : "disabled"}`
            : "qr_code.updated",
        targetType: "qr_code",
        targetId: id,
        eventMetadata: {
          fields: Object.keys(body),
          ...(body.code !== undefined && body.code !== current.code
            ? { from: current.code, to: body.code }
            : {}),
        },
      });
      return this.one(tx, tenant, id);
    });
  }

  async analytics(user: AuthUser, tenant: TenantAccess, id: string, query: QrAnalyticsQuery) {
    return this.tx(user, tenant, async (tx) => {
      const qr = await this.one(tx, tenant, id);
      const days = RANGE_DAYS[query.range];
      const [row] = await tx
        .select({
          checkpointId: qrCodes.checkpointId,
          locationId: qrCodes.locationId,
          timezone: sql<string>`coalesce(${qrLocation.timezone}, 'UTC')`,
        })
        .from(qrCodes)
        .leftJoin(
          qrLocation,
          and(
            eq(qrLocation.organizationId, qrCodes.organizationId),
            eq(qrLocation.id, qrCodes.locationId),
          ),
        )
        .where(this.where(tenant, id));
      const verifies = VERIFIES_VISITS.has(qr.type);
      const visitFilter =
        qr.type === "checkpoint"
          ? sql`v.checkpoint_id = ${row!.checkpointId}::uuid`
          : sql`v.location_id = ${row!.locationId}::uuid`;
      const result = await tx.execute<{
        date: string;
        scans: number;
        unique_visitors: number;
        verified_visits: number;
      }>(sql`
        with days as (
          select generate_series(
            (now() at time zone ${row!.timezone})::date - ${days - 1}::int,
            (now() at time zone ${row!.timezone})::date,
            interval '1 day'
          )::date as day
        ),
        scans as (
          select (s.scanned_at at time zone ${row!.timezone})::date as day,
                 count(*)::int as scans,
                 count(distinct s.visitor_hash)::int as unique_visitors
          from public.qr_scans s
          where s.organization_id = ${tenant.organizationId}::uuid and s.qr_code_id = ${id}::uuid
            and s.scanned_at >= now() - make_interval(days => ${days + 1}::int)
          group by 1
        ),
        visits as (
          select v.visit_date as day, count(*)::int as verified_visits
          from public.visits v
          where v.organization_id = ${tenant.organizationId}::uuid
            and ${verifies ? visitFilter : sql`false`}
            and v.verified_at >= now() - make_interval(days => ${days + 1}::int)
          group by 1
        )
        select to_char(d.day, 'YYYY-MM-DD') as date,
               coalesce(s.scans, 0) as scans,
               coalesce(s.unique_visitors, 0) as unique_visitors,
               coalesce(v.verified_visits, 0) as verified_visits
        from days d
        left join scans s on s.day = d.day
        left join visits v on v.day = d.day
        order by d.day
      `);
      const series = result.rows.map((r) => ({
        date: r.date,
        scans: r.scans,
        uniqueVisitors: r.unique_visitors,
        verifiedVisits: verifies ? r.verified_visits : null,
      }));
      const totals = await tx.execute<{ unique_visitors: number }>(sql`
        select count(distinct s.visitor_hash)::int as unique_visitors from public.qr_scans s
        where s.organization_id = ${tenant.organizationId}::uuid and s.qr_code_id = ${id}::uuid
          and (s.scanned_at at time zone ${row!.timezone})::date >= ${series[0]!.date}::date
      `);
      return {
        range: query.range,
        totals: {
          scans: series.reduce((n, d) => n + d.scans, 0),
          uniqueVisitors: totals.rows[0]!.unique_visitors,
          verifiedVisits: verifies ? series.reduce((n, d) => n + (d.verifiedVisits ?? 0), 0) : null,
        },
        series,
      };
    });
  }

  /* ---------- Public short links ---------- */

  /**
   * Resolves `/q/:code`, records the scan and returns where to redirect. Scans are counted
   * with a daily-salted visitor hash; no IP address or user agent is stored.
   */
  async resolve(code: string, visitor: { ip: string | null; userAgent: string | null }) {
    const unavailable = `${this.env.WEB_APP_URL}/qr/unavailable`;
    const normalized = code.toUpperCase();
    if (!SHORT_CODE.test(normalized)) return unavailable;
    const day = new Date().toISOString().slice(0, 10);
    const visitorHash = createHmac("sha256", this.visitorSecret)
      .update(`${day}|${visitor.ip ?? "-"}|${visitor.userAgent ?? "-"}`)
      .digest("hex");
    const result = await this.database.pool.query<{
      type: QrRow["type"];
      status: QrRow["status"];
      code: string;
      campaign_id: string | null;
      business_id: string | null;
      location_id: string | null;
      custom_url: string | null;
    }>("select * from public.engage_resolve_qr($1, $2)", [normalized, visitorHash]);
    const row = result.rows[0];
    if (!row || row.status !== "active") return unavailable;
    return (
      row.custom_url ??
      this.defaultUrl({
        type: row.type,
        code: row.code,
        campaignId: row.campaign_id,
        businessId: row.business_id,
        locationId: row.location_id,
      })
    );
  }

  /* ---------- Internals ---------- */

  /**
   * Moves a code to a new short link. The old link becomes an alias so printed copies keep
   * working; taking back one of the code's own old links simply drops that alias.
   */
  private async changeCode(
    tx: Transaction,
    user: AuthUser,
    tenant: TenantAccess,
    id: string,
    from: string,
    to: string,
  ) {
    const taken = await tx.execute<{ taken: boolean }>(
      sql`select public.engage_qr_code_taken(${to}, ${id}::uuid) as taken`,
    );
    if (taken.rows[0]?.taken) {
      throw new ConflictException(`The short link ${to} is already taken. Try another one.`, {
        errorCode: "SHORT_LINK_TAKEN",
      });
    }
    await tx
      .delete(qrCodeAliases)
      .where(
        and(
          eq(qrCodeAliases.organizationId, tenant.organizationId),
          eq(qrCodeAliases.qrCodeId, id),
          eq(qrCodeAliases.code, to),
        ),
      );
    await tx
      .insert(qrCodeAliases)
      .values({
        code: from,
        organizationId: tenant.organizationId,
        qrCodeId: id,
        createdBy: user.id,
      })
      .onConflictDoNothing({ target: qrCodeAliases.code });
  }

  /** Inserts codes with fresh random short codes, retrying the rare collision. */
  private async insertCodes(tx: Transaction, values: Omit<typeof qrCodes.$inferInsert, "code">[]) {
    const inserted: { id: string; code: string }[] = [];
    let pending = values;
    for (let attempt = 0; attempt < 5 && pending.length > 0; attempt++) {
      const batch = pending.map((v) => ({ ...v, code: newCode() }));
      const rows = await tx
        .insert(qrCodes)
        .values(batch)
        .onConflictDoNothing({ target: qrCodes.code })
        .returning({ id: qrCodes.id, code: qrCodes.code });
      inserted.push(...rows);
      const done = new Set(rows.map((r) => r.code));
      pending = batch.filter((b) => !done.has(b.code));
    }
    if (pending.length > 0) throw new Error("Could not allocate unique QR codes");
    return inserted;
  }

  private async assertRefs(tx: Transaction, tenant: TenantAccess, body: CreateQrBody) {
    if (body.campaignId) await this.campaigns.find(tx, tenant, body.campaignId);
    if (body.type === "business") {
      const [b] = await tx
        .select({ id: businesses.id })
        .from(businesses)
        .where(
          and(
            eq(businesses.organizationId, tenant.organizationId),
            eq(businesses.id, body.businessId!),
          ),
        );
      if (!b) throw new NotFoundException("Business not found.");
    }
    if (body.locationId) {
      const [l] = await tx
        .select({ id: locations.id })
        .from(locations)
        .where(
          and(
            eq(locations.organizationId, tenant.organizationId),
            eq(locations.id, body.locationId),
          ),
        );
      if (!l) throw new NotFoundException("Location not found.");
    }
  }

  private async rows(tx: Transaction, tenant: TenantAccess, filters: SQL[], limit: number) {
    // Scan and visit counts need analytics or QR permissions; others see null.
    const withStats =
      tenant.permissions.has("analytics.read") || tenant.permissions.has("qr.manage");
    const scanStats = sql<{ scans: number; unique: number }>`(
      select json_build_object('scans', count(*)::int, 'unique', count(distinct s.visitor_hash)::int)
      from public.qr_scans s
      where s.organization_id = ${qrCodes.organizationId} and s.qr_code_id = ${qrCodes.id}
        and s.scanned_at >= now() - interval '30 days'
    )`;
    const visitStats = sql<number>`(
      select count(*)::int from public.visits v
      where v.organization_id = ${qrCodes.organizationId}
        and v.verified_at >= now() - interval '30 days'
        and case ${qrCodes.type}
          when 'checkpoint' then v.checkpoint_id = ${qrCodes.checkpointId}
          when 'location' then v.location_id = ${qrCodes.locationId}
          else false end
    )`;
    const rows = await tx
      .select({
        qr: qrListColumns,
        hasDesignImage: sql<boolean>`${qrCodes.designImage} is not null`,
        campaignName: campaigns.name,
        businessName: businesses.name,
        locationName: qrLocation.name,
        checkpointName: checkpoints.name,
        scanStats: withStats ? scanStats : sql<null>`null`,
        visitStats: withStats ? visitStats : sql<null>`null`,
      })
      .from(qrCodes)
      .leftJoin(
        campaigns,
        and(
          eq(campaigns.organizationId, qrCodes.organizationId),
          eq(campaigns.id, qrCodes.campaignId),
        ),
      )
      .leftJoin(
        businesses,
        and(
          eq(businesses.organizationId, qrCodes.organizationId),
          eq(businesses.id, qrCodes.businessId),
        ),
      )
      .leftJoin(
        qrLocation,
        and(
          eq(qrLocation.organizationId, qrCodes.organizationId),
          eq(qrLocation.id, qrCodes.locationId),
        ),
      )
      .leftJoin(
        checkpoints,
        and(
          eq(checkpoints.organizationId, qrCodes.organizationId),
          eq(checkpoints.id, qrCodes.checkpointId),
        ),
      )
      .where(and(eq(qrCodes.organizationId, tenant.organizationId), ...filters))
      .orderBy(desc(qrCodes.createdAt), desc(qrCodes.id))
      .limit(limit);
    return rows.map((r): QrView => {
      const q = r.qr;
      return {
        id: q.id,
        code: q.code,
        shortUrl: `${this.env.SHORT_LINK_BASE_URL}/${q.code}`,
        type: q.type,
        label: q.label,
        status: q.status,
        createdAt: q.createdAt.toISOString(),
        campaign:
          q.campaignId && r.campaignName ? { id: q.campaignId, name: r.campaignName } : null,
        business:
          q.businessId && r.businessName ? { id: q.businessId, name: r.businessName } : null,
        location:
          q.locationId && r.locationName ? { id: q.locationId, name: r.locationName } : null,
        checkpointName: r.checkpointName,
        couponCode: q.couponCode,
        destination: q.customUrl
          ? { kind: "custom", url: q.customUrl }
          : { kind: "default", url: this.defaultUrl(q) },
        style: { color: q.color, ecc: q.ecc },
        design: (q.design as QrDesign | null) ?? null,
        hasDesignImage: r.hasDesignImage,
        stats: {
          scans30d: r.scanStats?.scans ?? null,
          uniqueVisitors30d: r.scanStats?.unique ?? null,
          verifiedVisits30d: VERIFIES_VISITS.has(q.type) ? (r.visitStats ?? null) : null,
        },
      };
    });
  }

  private async one(tx: Transaction, tenant: TenantAccess, id: string) {
    const [row] = await this.rows(tx, tenant, [eq(qrCodes.id, id)], 1);
    if (!row) throw new NotFoundException("QR code not found.");
    return row;
  }

  /** Where a code goes when it has no custom destination. Pages live in the web app. */
  private defaultUrl(q: {
    type: QrRow["type"];
    code: string;
    campaignId: string | null;
    businessId: string | null;
    locationId: string | null;
  }): string {
    const web = this.env.WEB_APP_URL;
    switch (q.type) {
      case "campaign":
        return `${web}/c/${q.campaignId}`;
      case "business":
        return `${web}/b/${q.businessId}`;
      case "location":
        return `${web}/l/${q.locationId}/check-in`;
      case "checkpoint":
        return `${web}/c/${q.campaignId}/checkpoint/${q.code}`;
      case "coupon":
        return `${web}/c/${q.campaignId}/coupon/${q.code}`;
      default:
        return `${web}/qr/unavailable`;
    }
  }

  private where(tenant: TenantAccess, id: string) {
    return and(eq(qrCodes.organizationId, tenant.organizationId), eq(qrCodes.id, id));
  }

  private tx<T>(user: AuthUser, tenant: TenantAccess, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      fn,
    );
  }
}

function newCode(length = 6): string {
  let code = "";
  for (let i = 0; i < length; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}
