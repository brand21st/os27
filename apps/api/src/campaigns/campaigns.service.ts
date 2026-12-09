import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  businesses,
  campaignLocations,
  campaigns,
  campaignVersions,
  checkpoints,
  type DatabaseHandle,
  locations,
  type Transaction,
  withTenant,
} from "@engage/database";
import { and, asc, count, desc, eq, ilike, inArray, notInArray, type SQL, sql } from "drizzle-orm";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { recordChange } from "../common/changes.js";
import { DATABASE } from "../database/database.tokens.js";
import { EnginesService } from "./engines.service.js";
import type {
  CampaignAction,
  CampaignConfig,
  CampaignStatus,
  CreateCampaignBody,
  CreateCheckpointBody,
  ListCampaignsQuery,
  UpdateCheckpointBody,
} from "./campaigns.schemas.js";

type Campaign = typeof campaigns.$inferSelect;

/** Matches `CampaignSummary` in apps/web/lib/dashboard/contracts.ts. */
export interface CampaignView {
  id: string;
  name: string;
  type: Campaign["type"];
  status: CampaignStatus;
  participants: number;
  engagements: number;
  verifiedConversions: number;
  budget: { amount: number; currency: string } | null;
  startsAt: string | null;
  endsAt: string | null;
  configVersion: number;
  updatedAt: string;
}

export interface CampaignDetailView extends CampaignView {
  lifecycle: Campaign["lifecycle"];
  publishedVersion: number | null;
  /** The current configuration has changes that aren't live yet. */
  hasUnpublishedChanges: boolean;
  config: CampaignConfig;
  /** Every saved configuration version, oldest first. */
  versions: CampaignVersionView[];
}

export interface CampaignVersionView {
  version: number;
  savedAt: string;
  /** Display name (or email) of the team member who saved it. */
  savedBy: string;
  /** Top-level config sections that differ from the previous version. Empty for version 1. */
  changed: string[];
}

/** Top-level config sections whose values differ between two versions. */
export function changedSections(prev: unknown, next: unknown): string[] {
  const a = (prev ?? {}) as Record<string, unknown>;
  const b = (next ?? {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  return keys.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).sort();
}

export interface CheckpointView {
  id: string;
  campaignId: string;
  name: string;
  points: number;
  status: "active" | "inactive";
  campaign: { id: string; name: string; status: CampaignStatus };
  location: { id: string; name: string };
  business: { id: string; name: string };
  verifiedVisits: number;
}

/** Campaign types whose engine is live, and the verification methods that are. */
const PUBLISHABLE_TYPES = new Set<string>([
  "treasure_hunt",
  "digital_passport",
  "loyalty",
  "coupon",
  "scan_and_win",
  "spin_and_win",
]);
const LIVE_VERIFICATION = new Set<string>(["rotating_qr", "merchant_confirm"]);

/** What the dashboard calls the status: lifecycle plus the campaign window. */
export const displayStatus = sql<CampaignStatus>`(case
  when ${campaigns.lifecycle} = 'published' then
    case when now() < ${campaigns.startsAt} then 'scheduled'
         when now() > ${campaigns.endsAt} then 'completed'
         else 'active' end
  else ${campaigns.lifecycle} end)`;

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class CampaignsService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    private readonly engines: EnginesService,
  ) {}

  /* ---------- Campaigns ---------- */

  async list(user: AuthUser, tenant: TenantAccess, query: ListCampaignsQuery) {
    return this.tx(user, tenant, async (tx) => {
      const filters: SQL[] = [eq(campaigns.organizationId, tenant.organizationId)];
      if (query.status) filters.push(sql`${displayStatus} = ${query.status}`);
      if (query.q) filters.push(ilike(campaigns.name, `%${escapeLike(query.q)}%`));
      const where = and(...filters);
      const [{ total } = { total: 0 }] = await tx
        .select({ total: count() })
        .from(campaigns)
        .where(where);
      const rows = await tx
        .select({ campaign: campaigns, status: displayStatus })
        .from(campaigns)
        .where(where)
        .orderBy(desc(campaigns.updatedAt), asc(campaigns.id))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize);
      const counts = await this.counts(
        tx,
        rows.map((r) => r.campaign.id),
      );
      return {
        items: rows.map((r) => toView(r.campaign, r.status, counts.get(r.campaign.id))),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  async get(user: AuthUser, tenant: TenantAccess, id: string): Promise<CampaignDetailView> {
    return this.tx(user, tenant, (tx) => this.detail(tx, tenant, id));
  }

  /**
   * What depends on this campaign: its QR codes (including its checkpoints' codes) and the
   * rewards it offers or that require joining it, and coupons tied to it. Hunts are listed once those
   * modules exist; until then the lists are empty rather than invented.
   */
  async links(user: AuthUser, tenant: TenantAccess, id: string) {
    return this.tx(user, tenant, async (tx) => {
      const detail = await this.detail(tx, tenant, id);
      // Scan counts follow the QR list's rule: analytics or QR permissions only.
      const withScans =
        tenant.permissions.has("analytics.read") || tenant.permissions.has("qr.manage");
      const qr = await tx.execute<{
        id: string;
        name: string;
        type: string;
        status: string;
        scans: number;
      }>(sql`
        select q.id::text, q.label as name, q.type, q.status,
               (select count(*)::int from public.qr_scans s
                 where s.organization_id = q.organization_id and s.qr_code_id = q.id) as scans
        from public.qr_codes q
        left join public.checkpoints cp
          on cp.organization_id = q.organization_id and cp.id = q.checkpoint_id
        where q.organization_id = ${tenant.organizationId}
          and (q.campaign_id = ${id} or cp.campaign_id = ${id})
        order by q.created_at desc`);
      const configured = (detail.config.rewards?.rewardIds ?? []).filter((r) => UUID.test(r));
      const rewardRows = await tx.execute<{
        id: string;
        name: string;
        status: string;
        configured: boolean;
      }>(sql`
        select r.id::text, r.name, r.status,
               r.id = any (${`{${configured.join(",")}}`}::uuid[]) as configured
        from public.rewards r
        where r.organization_id = ${tenant.organizationId}
          and (r.id = any (${`{${configured.join(",")}}`}::uuid[])
            or exists (
              select 1 from jsonb_array_elements(r.eligibility -> 'rules') rule
              where rule ->> 'type' = 'campaign_joined' and rule ->> 'refId' = ${id}))
        order by r.name`);
      // Row-level security hides coupons from callers who can't read rewards.
      const coupons = await tx.execute<{
        id: string;
        name: string;
        code: string;
        status: string;
      }>(sql`
        select c.id, c.name, c.code, c.status from public.coupons c
        where c.organization_id = ${tenant.organizationId}::uuid and c.campaign_id = ${id}::uuid
        order by c.created_at desc`);
      return {
        hunts: [] as { id: string; name: string; status: string }[],
        qrCodes: qr.rows.map((q) => ({ ...q, scans: withScans ? q.scans : null })),
        rewards: rewardRows.rows.map((r) => ({
          id: r.id,
          name: r.name,
          status: r.status,
          via: r.configured ? ("config" as const) : ("eligibility" as const),
        })),
        coupons: coupons.rows,
      };
    });
  }

  async create(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, body: CreateCampaignBody) {
    return this.tx(user, tenant, async (tx) => {
      const config = body.config;
      await this.assertLocations(tx, tenant, config.locationIds, false);
      const window = await this.window(tx, tenant, config);
      const [row] = await tx
        .insert(campaigns)
        .values({
          organizationId: tenant.organizationId,
          name: config.name,
          type: config.type,
          startsAt: window.startsAt,
          endsAt: window.endsAt,
          createdBy: user.id,
        })
        .returning();
      await tx.insert(campaignVersions).values({
        organizationId: tenant.organizationId,
        campaignId: row!.id,
        version: 1,
        config,
        createdBy: user.id,
      });
      await this.syncLocations(tx, tenant, row!.id, config.locationIds);
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "campaign.created",
        targetType: "campaign",
        targetId: row!.id,
        eventMetadata: { type: config.type, version: 1 },
      });
      if (body.publish) await this.publish(tx, user, tenant, meta, row!.id);
      return this.summary(tx, tenant, row!.id);
    });
  }

  /** Saves a new configuration version. Live campaigns keep running the published one. */
  async updateConfig(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    config: CampaignConfig,
  ) {
    return this.tx(user, tenant, async (tx) => {
      const current = await this.lock(tx, tenant, id);
      if (current.lifecycle === "archived") {
        throw new ConflictException("Archived campaigns can't be edited.", {
          errorCode: "INVALID_STATUS_TRANSITION",
        });
      }
      if (current.lifecycle !== "draft" && config.type !== current.type) {
        throw new ConflictException("A campaign's type can't change after it has been published.", {
          errorCode: "CAMPAIGN_TYPE_LOCKED",
        });
      }
      await this.assertLocations(tx, tenant, config.locationIds, false);
      const version = current.currentVersion + 1;
      await tx.insert(campaignVersions).values({
        organizationId: tenant.organizationId,
        campaignId: id,
        version,
        config,
        createdBy: user.id,
      });
      const changes: Partial<typeof campaigns.$inferInsert> = { currentVersion: version };
      if (current.lifecycle === "draft") {
        // Drafts show the new name and dates straight away; live campaigns change on publish.
        const window = await this.window(tx, tenant, config);
        Object.assign(changes, {
          name: config.name,
          type: config.type,
          startsAt: window.startsAt,
          endsAt: window.endsAt,
        });
        await this.syncLocations(tx, tenant, id, config.locationIds);
      }
      await tx.update(campaigns).set(changes).where(this.where(tenant, id));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "campaign.config_updated",
        targetType: "campaign",
        targetId: id,
        eventMetadata: { version },
      });
      return this.detail(tx, tenant, id);
    });
  }

  async transition(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    action: CampaignAction,
  ): Promise<CampaignView> {
    return this.tx(user, tenant, async (tx) => {
      if (action === "publish") {
        await this.startNowIfScheduled(tx, user, tenant, id);
        await this.publish(tx, user, tenant, meta, id);
        return this.summary(tx, tenant, id);
      }
      if (action === "duplicate") return this.duplicate(tx, user, tenant, meta, id);

      const current = await this.lock(tx, tenant, id);
      const rules: Record<
        "pause" | "resume" | "archive",
        { from: Campaign["lifecycle"][]; to: Campaign["lifecycle"]; event: string }
      > = {
        pause: { from: ["published"], to: "paused", event: "campaign.paused" },
        resume: { from: ["paused"], to: "published", event: "campaign.resumed" },
        archive: {
          from: ["draft", "published", "paused"],
          to: "archived",
          event: "campaign.archived",
        },
      };
      const rule = rules[action];
      if (!rule.from.includes(current.lifecycle)) {
        throw new ConflictException(
          `A ${current.lifecycle} campaign can't be ${pastTense(action)}.`,
          {
            errorCode: "INVALID_STATUS_TRANSITION",
          },
        );
      }
      await tx.update(campaigns).set({ lifecycle: rule.to }).where(this.where(tenant, id));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: rule.event,
        targetType: "campaign",
        targetId: id,
        eventMetadata: { from: current.lifecycle, to: rule.to },
      });
      return this.summary(tx, tenant, id);
    });
  }

  async versions(user: AuthUser, tenant: TenantAccess, id: string) {
    return this.tx(user, tenant, async (tx) => {
      const campaign = await this.find(tx, tenant, id);
      const rows = await tx
        .select({
          version: campaignVersions.version,
          createdAt: campaignVersions.createdAt,
          createdBy: campaignVersions.createdBy,
        })
        .from(campaignVersions)
        .where(
          and(
            eq(campaignVersions.organizationId, tenant.organizationId),
            eq(campaignVersions.campaignId, id),
          ),
        )
        .orderBy(desc(campaignVersions.version));
      return {
        items: rows.map((r) => ({
          version: r.version,
          createdAt: r.createdAt.toISOString(),
          createdBy: r.createdBy,
          published: r.version === campaign.publishedVersion,
          current: r.version === campaign.currentVersion,
        })),
      };
    });
  }

  /* ---------- Checkpoints ---------- */

  async listCheckpoints(user: AuthUser, tenant: TenantAccess, campaignId: string) {
    return this.tx(user, tenant, async (tx) => {
      await this.find(tx, tenant, campaignId);
      return {
        items: await this.checkpointRows(tx, tenant, eq(checkpoints.campaignId, campaignId)),
      };
    });
  }

  /** For staff screens: checkpoints at a location (or in a campaign) the caller can see. */
  async searchCheckpoints(
    user: AuthUser,
    tenant: TenantAccess,
    query: { locationId?: string; campaignId?: string },
  ) {
    return this.tx(user, tenant, async (tx) => {
      const filters: SQL[] = [sql`${campaigns.lifecycle} <> 'archived'`];
      if (query.locationId) filters.push(eq(checkpoints.locationId, query.locationId));
      if (query.campaignId) filters.push(eq(checkpoints.campaignId, query.campaignId));
      return { items: await this.checkpointRows(tx, tenant, and(...filters)!) };
    });
  }

  async createCheckpoint(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    campaignId: string,
    body: CreateCheckpointBody,
  ) {
    return this.tx(user, tenant, async (tx) => {
      const campaign = await this.find(tx, tenant, campaignId);
      if (campaign.lifecycle === "archived") {
        throw new ConflictException("Archived campaigns can't be changed.", {
          errorCode: "INVALID_STATUS_TRANSITION",
        });
      }
      const id = await this.insertCheckpoint(tx, tenant, campaignId, {
        locationId: body.locationId,
        name: body.name,
        points: body.points ?? (await this.defaultPoints(tx, campaign)),
      });
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "checkpoint.created",
        targetType: "checkpoint",
        targetId: id,
        eventMetadata: { campaignId, locationId: body.locationId },
      });
      return this.checkpoint(tx, tenant, id);
    });
  }

  async updateCheckpoint(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: UpdateCheckpointBody,
  ) {
    return this.tx(user, tenant, async (tx) => {
      const updated = await tx
        .update(checkpoints)
        .set({
          ...(body.name !== undefined && { name: body.name }),
          ...(body.points !== undefined && { points: body.points }),
          ...(body.status !== undefined && { status: body.status }),
        })
        .where(and(eq(checkpoints.organizationId, tenant.organizationId), eq(checkpoints.id, id)))
        .returning({ id: checkpoints.id });
      if (updated.length === 0) throw new NotFoundException("Checkpoint not found.");
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "checkpoint.updated",
        targetType: "checkpoint",
        targetId: id,
        eventMetadata: { fields: Object.keys(body) },
      });
      return this.checkpoint(tx, tenant, id);
    });
  }

  /**
   * Inserts a checkpoint at a location that belongs to the campaign. Shared with the QR module,
   * which creates one for each checkpoint code.
   */
  async insertCheckpoint(
    tx: Transaction,
    tenant: TenantAccess,
    campaignId: string,
    input: { locationId: string; name: string; points: number },
  ): Promise<string> {
    const [link] = await tx
      .select({ locationId: campaignLocations.locationId })
      .from(campaignLocations)
      .where(
        and(
          eq(campaignLocations.organizationId, tenant.organizationId),
          eq(campaignLocations.campaignId, campaignId),
          eq(campaignLocations.locationId, input.locationId),
        ),
      );
    if (!link) {
      throw new UnprocessableEntityException(
        "That location isn't part of this campaign. Add it to the campaign first.",
        { errorCode: "LOCATION_NOT_IN_CAMPAIGN" },
      );
    }
    const [row] = await tx
      .insert(checkpoints)
      .values({
        organizationId: tenant.organizationId,
        campaignId,
        locationId: input.locationId,
        name: input.name,
        points: input.points,
      })
      .returning({ id: checkpoints.id });
    return row!.id;
  }

  async defaultPoints(tx: Transaction, campaign: Campaign): Promise<number> {
    const [v] = await tx
      .select({ config: campaignVersions.config })
      .from(campaignVersions)
      .where(
        and(
          eq(campaignVersions.campaignId, campaign.id),
          eq(campaignVersions.version, campaign.currentVersion),
        ),
      );
    return (v?.config as CampaignConfig | undefined)?.rewards.pointsPerAction ?? 0;
  }

  /** Campaign in the tenant's org, or 404. */
  async find(tx: Transaction, tenant: TenantAccess, id: string): Promise<Campaign> {
    const [row] = await tx.select().from(campaigns).where(this.where(tenant, id));
    if (!row) throw new NotFoundException("Campaign not found.");
    return row;
  }

  /* ---------- Internals ---------- */

  /**
   * "Start now" on a scheduled campaign: publishing again with nothing new to publish saves a
   * version whose start date is today (in the first location's time zone), so the publish that
   * follows makes it live straight away and the history records the change.
   */
  private async startNowIfScheduled(
    tx: Transaction,
    user: AuthUser,
    tenant: TenantAccess,
    id: string,
  ) {
    const current = await this.lock(tx, tenant, id);
    const upToDate =
      current.publishedVersion !== null && current.currentVersion === current.publishedVersion;
    const scheduled = current.startsAt !== null && current.startsAt > new Date();
    if (current.lifecycle !== "published" || !upToDate || !scheduled) return;

    const [v] = await tx
      .select({ config: campaignVersions.config })
      .from(campaignVersions)
      .where(
        and(
          eq(campaignVersions.campaignId, id),
          eq(campaignVersions.version, current.currentVersion),
        ),
      );
    const config = v!.config as CampaignConfig;
    const today = await tx.execute<{ today: string }>(sql`
      select (now() at time zone coalesce(
        (select l.timezone from public.locations l
          where l.organization_id = ${tenant.organizationId}::uuid
            and l.id = ${config.locationIds[0] ?? null}::uuid),
        'UTC'))::date::text as today`);
    const version = current.currentVersion + 1;
    await tx.insert(campaignVersions).values({
      organizationId: tenant.organizationId,
      campaignId: id,
      version,
      config: { ...config, rules: { ...config.rules, startsAt: today.rows[0]!.today } },
      createdBy: user.id,
    });
    await tx.update(campaigns).set({ currentVersion: version }).where(this.where(tenant, id));
  }

  private async publish(
    tx: Transaction,
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
  ) {
    const current = await this.lock(tx, tenant, id);
    const republish =
      (current.lifecycle === "published" || current.lifecycle === "paused") &&
      current.publishedVersion !== null &&
      current.currentVersion > current.publishedVersion;
    if (current.lifecycle !== "draft" && !republish) {
      throw new ConflictException(
        current.lifecycle === "archived"
          ? "Archived campaigns can't be published."
          : "This campaign is already published with its latest changes.",
        { errorCode: "INVALID_STATUS_TRANSITION" },
      );
    }
    const [v] = await tx
      .select({ config: campaignVersions.config })
      .from(campaignVersions)
      .where(
        and(
          eq(campaignVersions.campaignId, id),
          eq(campaignVersions.version, current.currentVersion),
        ),
      );
    const config = v!.config as CampaignConfig;

    if (!PUBLISHABLE_TYPES.has(config.type)) {
      throw new UnprocessableEntityException("This campaign type can't go live yet.", {
        errorCode: "CAMPAIGN_TYPE_NOT_AVAILABLE",
      });
    }
    if (!LIVE_VERIFICATION.has(config.rules.verification)) {
      throw new UnprocessableEntityException(
        "Receipt verification isn't available yet. Use staff confirmation or a rotating code.",
        { errorCode: "VERIFICATION_NOT_AVAILABLE" },
      );
    }
    await this.assertLocations(tx, tenant, config.locationIds, true);
    await this.assertRewards(tx, tenant, config.rewards.rewardIds);
    await this.engines.assertReady(tx, tenant, id, config.type);
    const window = await this.window(tx, tenant, config);
    if (window.endsAt <= new Date()) {
      throw new UnprocessableEntityException("The end date has passed. Choose a later end date.", {
        errorCode: "CAMPAIGN_WINDOW_PAST",
        // Surfaced as a field error by the wizard.
      });
    }

    await this.syncLocations(tx, tenant, id, config.locationIds);
    // Locations dropped from the campaign stop verifying visits.
    await tx
      .update(checkpoints)
      .set({ status: "inactive" })
      .where(
        and(
          eq(checkpoints.organizationId, tenant.organizationId),
          eq(checkpoints.campaignId, id),
          notInArray(checkpoints.locationId, config.locationIds),
        ),
      );
    // Every location gets a checkpoint so the campaign works without extra setup.
    await tx.execute(sql`
      insert into public.checkpoints (organization_id, campaign_id, location_id, name, points)
      select l.organization_id, ${id}::uuid, l.id, left(l.name, 60), ${config.rewards.pointsPerAction}
      from public.locations l
      where l.organization_id = ${tenant.organizationId}::uuid
        and l.id = any (${`{${config.locationIds.join(",")}}`}::uuid[])
        and not exists (
          select 1 from public.checkpoints c
          where c.campaign_id = ${id}::uuid and c.location_id = l.id
        )
    `);

    await tx
      .update(campaigns)
      .set({
        name: config.name,
        type: config.type,
        lifecycle: current.lifecycle === "draft" ? "published" : current.lifecycle,
        publishedVersion: current.currentVersion,
        publishedAt: sql`now()`,
        startsAt: window.startsAt,
        endsAt: window.endsAt,
      })
      .where(this.where(tenant, id));
    await recordChange(tx, user, meta, {
      organizationId: tenant.organizationId,
      type: "campaign.published",
      targetType: "campaign",
      targetId: id,
      eventMetadata: { version: current.currentVersion, republish },
    });
  }

  private async duplicate(
    tx: Transaction,
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
  ): Promise<CampaignView> {
    const source = await this.find(tx, tenant, id);
    const [v] = await tx
      .select({ config: campaignVersions.config })
      .from(campaignVersions)
      .where(
        and(
          eq(campaignVersions.campaignId, id),
          eq(campaignVersions.version, source.currentVersion),
        ),
      );
    const original = v!.config as CampaignConfig;
    const name = `${original.name} (copy)`.slice(0, 80);
    const config: CampaignConfig = { ...original, name };
    const [row] = await tx
      .insert(campaigns)
      .values({
        organizationId: tenant.organizationId,
        name,
        type: source.type,
        startsAt: source.startsAt,
        endsAt: source.endsAt,
        budgetAmount: source.budgetAmount,
        budgetCurrency: source.budgetCurrency,
        createdBy: user.id,
      })
      .returning({ id: campaigns.id });
    await tx.insert(campaignVersions).values({
      organizationId: tenant.organizationId,
      campaignId: row!.id,
      version: 1,
      config,
      createdBy: user.id,
    });
    await this.syncLocations(tx, tenant, row!.id, config.locationIds);
    await this.engines.copyPrizes(tx, tenant.organizationId, id, row!.id);
    await recordChange(tx, user, meta, {
      organizationId: tenant.organizationId,
      type: "campaign.duplicated",
      targetType: "campaign",
      targetId: row!.id,
      eventMetadata: { sourceCampaignId: id },
    });
    return this.summary(tx, tenant, row!.id);
  }

  /** Locations must exist in the org; to publish they must be active at an active business. */
  private async assertLocations(
    tx: Transaction,
    tenant: TenantAccess,
    ids: string[],
    mustBeLive: boolean,
  ) {
    const rows = await tx
      .select({ id: locations.id, status: locations.status, businessStatus: businesses.status })
      .from(locations)
      .innerJoin(
        businesses,
        and(
          eq(businesses.organizationId, locations.organizationId),
          eq(businesses.id, locations.businessId),
        ),
      )
      .where(and(eq(locations.organizationId, tenant.organizationId), inArray(locations.id, ids)));
    if (rows.length !== ids.length) {
      throw new UnprocessableEntityException("One of the locations doesn't exist.", {
        errorCode: "UNKNOWN_LOCATION",
      });
    }
    if (mustBeLive && rows.some((r) => r.status !== "active" || r.businessStatus !== "active")) {
      throw new UnprocessableEntityException(
        "Every location must be active, at an active business, before the campaign goes live.",
        { errorCode: "LOCATION_INACTIVE" },
      );
    }
  }

  /**
   * Campaign window from the config. Whole days (`YYYY-MM-DD`) are read in the timezone of the
   * first location: the start of the first day to the end of the last.
   */
  /** A published campaign may only offer rewards that exist and aren't archived. */
  private async assertRewards(tx: Transaction, tenant: TenantAccess, ids: string[]) {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return;
    const valid = unique.every((id) => UUID_RE.test(id));
    const found = valid
      ? await tx.execute<{ n: number }>(sql`
          select count(*)::int as n from public.rewards r
          where r.organization_id = ${tenant.organizationId}::uuid and r.status <> 'archived'
            and r.id = any (${`{${unique.join(",")}}`}::uuid[])`)
      : null;
    if (!found || found.rows[0]!.n !== unique.length) {
      throw new UnprocessableEntityException(
        "One of the rewards doesn't exist or is archived. Remove it from the campaign.",
        { errorCode: "UNKNOWN_REWARD" },
      );
    }
  }

  private async window(tx: Transaction, tenant: TenantAccess, config: CampaignConfig) {
    const result = await tx.execute<{ starts_at: string; ends_at: string }>(sql`
      with tz as (
        select coalesce(
          (select l.timezone from public.locations l
            where l.organization_id = ${tenant.organizationId}::uuid
              and l.id = ${config.locationIds[0]}::uuid),
          'UTC') as name
      )
      select
        case when ${config.rules.startsAt} ~ '^\\d{4}-\\d{2}-\\d{2}$'
          then (${config.rules.startsAt}::date)::timestamp at time zone tz.name
          else ${config.rules.startsAt}::timestamptz end as starts_at,
        case when ${config.rules.endsAt} ~ '^\\d{4}-\\d{2}-\\d{2}$'
          then ((${config.rules.endsAt}::date + 1)::timestamp at time zone tz.name) - interval '1 millisecond'
          else ${config.rules.endsAt}::timestamptz end as ends_at
      from tz
    `);
    const row = result.rows[0]!;
    const startsAt = new Date(row.starts_at);
    const endsAt = new Date(row.ends_at);
    if (endsAt < startsAt) {
      throw new UnprocessableEntityException("End date must be on or after the start date.", {
        errorCode: "VALIDATION_FAILED",
      });
    }
    return { startsAt, endsAt };
  }

  private async syncLocations(tx: Transaction, tenant: TenantAccess, id: string, ids: string[]) {
    await tx
      .delete(campaignLocations)
      .where(
        and(
          eq(campaignLocations.organizationId, tenant.organizationId),
          eq(campaignLocations.campaignId, id),
          notInArray(campaignLocations.locationId, ids),
        ),
      );
    await tx
      .insert(campaignLocations)
      .values(
        ids.map((locationId) => ({
          organizationId: tenant.organizationId,
          campaignId: id,
          locationId,
        })),
      )
      .onConflictDoNothing();
  }

  private async lock(tx: Transaction, tenant: TenantAccess, id: string): Promise<Campaign> {
    const [row] = await tx.select().from(campaigns).where(this.where(tenant, id)).for("update");
    if (!row) throw new NotFoundException("Campaign not found.");
    return row;
  }

  private async counts(tx: Transaction, ids: string[]) {
    const map = new Map<string, { participants: number; engagements: number; visits: number }>();
    if (ids.length === 0) return map;
    const result = await tx.execute<{
      campaign_id: string;
      participants: number;
      engagements: number;
      verified_visits: number;
    }>(sql`select * from public.engage_campaign_counts(${`{${ids.join(",")}}`}::uuid[])`);
    for (const r of result.rows) {
      map.set(r.campaign_id, {
        participants: r.participants,
        engagements: r.engagements,
        visits: r.verified_visits,
      });
    }
    return map;
  }

  private async summary(tx: Transaction, tenant: TenantAccess, id: string): Promise<CampaignView> {
    const [row] = await tx
      .select({ campaign: campaigns, status: displayStatus })
      .from(campaigns)
      .where(this.where(tenant, id));
    if (!row) throw new NotFoundException("Campaign not found.");
    const counts = await this.counts(tx, [id]);
    return toView(row.campaign, row.status, counts.get(id));
  }

  private async detail(
    tx: Transaction,
    tenant: TenantAccess,
    id: string,
  ): Promise<CampaignDetailView> {
    const view = await this.summary(tx, tenant, id);
    const campaign = await this.find(tx, tenant, id);
    const rows = await tx
      .select({
        version: campaignVersions.version,
        config: campaignVersions.config,
        createdAt: campaignVersions.createdAt,
        createdBy: campaignVersions.createdBy,
      })
      .from(campaignVersions)
      .where(
        and(
          eq(campaignVersions.organizationId, tenant.organizationId),
          eq(campaignVersions.campaignId, id),
        ),
      )
      .orderBy(asc(campaignVersions.version));
    const current = rows.find((r) => r.version === campaign.currentVersion);

    // Names come from the org directory, which returns nothing without members.read.
    const names = new Map<string, string>();
    if (rows.some((r) => r.createdBy)) {
      const dir = await tx.execute<{
        user_id: string;
        email: string | null;
        display_name: string | null;
      }>(sql`select user_id::text, email, display_name
             from public.engage_org_member_directory(${tenant.organizationId}::uuid)`);
      for (const m of dir.rows) names.set(m.user_id, m.display_name ?? m.email ?? "A team member");
    }

    return {
      ...view,
      lifecycle: campaign.lifecycle,
      publishedVersion: campaign.publishedVersion,
      hasUnpublishedChanges:
        campaign.publishedVersion !== null && campaign.currentVersion > campaign.publishedVersion,
      config: current!.config as CampaignConfig,
      versions: rows.map((r, i) => ({
        version: r.version,
        savedAt: r.createdAt.toISOString(),
        savedBy: r.createdBy ? (names.get(r.createdBy) ?? "A team member") : "System",
        changed: i === 0 ? [] : changedSections(rows[i - 1]!.config, r.config),
      })),
    };
  }

  private async checkpointRows(tx: Transaction, tenant: TenantAccess, filter: SQL) {
    const rows = await tx
      .select({
        checkpoint: checkpoints,
        campaignName: campaigns.name,
        campaignStatus: displayStatus,
        locationName: locations.name,
        businessId: businesses.id,
        businessName: businesses.name,
        verifiedVisits: sql<number>`(
          select count(*)::int from public.visits v
          where v.organization_id = ${checkpoints.organizationId} and v.checkpoint_id = ${checkpoints.id}
        )`,
      })
      .from(checkpoints)
      .innerJoin(
        campaigns,
        and(
          eq(campaigns.organizationId, checkpoints.organizationId),
          eq(campaigns.id, checkpoints.campaignId),
        ),
      )
      .innerJoin(
        locations,
        and(
          eq(locations.organizationId, checkpoints.organizationId),
          eq(locations.id, checkpoints.locationId),
        ),
      )
      .innerJoin(
        businesses,
        and(
          eq(businesses.organizationId, locations.organizationId),
          eq(businesses.id, locations.businessId),
        ),
      )
      .where(and(eq(checkpoints.organizationId, tenant.organizationId), filter))
      .orderBy(asc(businesses.name), asc(locations.name), asc(checkpoints.name));
    return rows.map((r): CheckpointView => ({
      id: r.checkpoint.id,
      campaignId: r.checkpoint.campaignId,
      name: r.checkpoint.name,
      points: r.checkpoint.points,
      status: r.checkpoint.status,
      campaign: { id: r.checkpoint.campaignId, name: r.campaignName, status: r.campaignStatus },
      location: { id: r.checkpoint.locationId, name: r.locationName },
      business: { id: r.businessId, name: r.businessName },
      verifiedVisits: r.verifiedVisits,
    }));
  }

  private async checkpoint(tx: Transaction, tenant: TenantAccess, id: string) {
    const [row] = await this.checkpointRows(tx, tenant, eq(checkpoints.id, id));
    if (!row) throw new NotFoundException("Checkpoint not found.");
    return row;
  }

  private where(tenant: TenantAccess, id: string) {
    return and(eq(campaigns.organizationId, tenant.organizationId), eq(campaigns.id, id));
  }

  private tx<T>(user: AuthUser, tenant: TenantAccess, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      fn,
    );
  }
}

function toView(
  c: Campaign,
  status: CampaignStatus,
  counts: { participants: number; engagements: number; visits: number } | undefined,
): CampaignView {
  return {
    id: c.id,
    name: c.name,
    type: c.type,
    status,
    participants: counts?.participants ?? 0,
    engagements: counts?.engagements ?? 0,
    verifiedConversions: counts?.visits ?? 0,
    budget:
      c.budgetAmount !== null && c.budgetCurrency !== null
        ? { amount: Number(c.budgetAmount), currency: c.budgetCurrency }
        : null,
    startsAt: iso(c.startsAt),
    endsAt: iso(c.endsAt),
    configVersion: c.currentVersion,
    updatedAt: c.updatedAt.toISOString(),
  };
}

function pastTense(action: "pause" | "resume" | "archive") {
  return { pause: "paused", resume: "resumed", archive: "archived" }[action];
}
