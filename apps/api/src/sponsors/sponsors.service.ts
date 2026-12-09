import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  type DatabaseHandle,
  type PlacementKind,
  sponsorContributions,
  sponsorPackages,
  sponsorPlacements,
  sponsors,
  type SponsorStatus,
  type Transaction,
  withTenant,
} from "@engage/database";
import { and, eq, sql } from "drizzle-orm";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { SPONSOR_MIN_COUNT } from "../analytics/analytics.service.js";
import { recordChange } from "../common/changes.js";
import { asPgError, PgCode } from "../common/db-errors.js";
import { DATABASE } from "../database/database.tokens.js";
import type { SponsorBody, SponsorPackageBody } from "./sponsors.schemas.js";

const iso = (v: string | Date) => new Date(v).toISOString();

/** `SponsorPackage` in apps/web/lib/dashboard/contracts.ts. */
export interface SponsorPackageView {
  id: string;
  name: string;
  price: number;
  benefits: string[];
  placements: PlacementKind[];
  slots: number | null;
  sold: number;
  updatedAt: string;
}

/** `Sponsor` in apps/web/lib/dashboard/contracts.ts. */
export interface SponsorView {
  id: string;
  name: string;
  website: string;
  contact: { name: string; email: string; phone: string };
  status: SponsorStatus;
  package: { id: string; name: string } | null;
  contractValue: number | null;
  startsAt: string | null;
  endsAt: string | null;
  /** Placement views aren't tracked yet, so `impressions` is always null. */
  placements: { id: string; kind: PlacementKind; label: string; impressions: null }[];
  contributions: {
    id: string;
    campaign: { id: string; name: string };
    kind: "cash" | "in_kind";
    amount: number;
    note: string;
  }[];
  rewards: { id: string; name: string }[];
  notes: string;
  updatedAt: string;
}

type Metric = {
  key: string;
  label: string;
  value: number | null;
  kind: "measured" | "estimated" | "unavailable" | "suppressed";
  note: string;
};

/** `SponsorReport` in apps/web/lib/dashboard/contracts.ts. Aggregates only. */
export interface SponsorReportView {
  sponsor: { id: string; name: string };
  period: { from: string | null; to: string };
  generatedAt: string;
  privacyThreshold: number;
  metrics: Metric[];
  placements: { label: string; kind: PlacementKind; impressions: null; measurable: boolean }[];
  rewards: {
    id: string;
    name: string;
    claims: number | null;
    redeemed: number | null;
    suppressed: boolean;
  }[];
  campaigns: { id: string; name: string; contributed: number }[];
}

/** Placements the platform could count views of, once view tracking exists. */
const MEASURABLE: Record<PlacementKind, boolean> = {
  app_logo: true,
  reward_card: true,
  push_message: true,
  hunt_checkpoint: true,
  qr_poster: false,
  big_screen: false,
  venue_banner: false,
};

const STATUS_WORD: Record<SponsorStatus, string> = {
  prospect: "a prospect",
  active: "active",
  ended: "ended",
};

const hidden = (n: number) => n > 0 && n < SPONSOR_MIN_COUNT;

const nameTaken = (name: string) =>
  new ConflictException(`There is already a sponsor called ${name}.`, {
    errorCode: "SPONSOR_NAME_TAKEN",
  });
const packageNameTaken = (name: string) =>
  new ConflictException(`There is already a package called ${name}.`, {
    errorCode: "PACKAGE_NAME_TAKEN",
  });

type SponsorRow = {
  id: string;
  name: string;
  website: string;
  contact_name: string;
  contact_email: string;
  contact_phone: string;
  status: SponsorStatus;
  package_id: string | null;
  package_name: string | null;
  contract_value: number | null;
  starts_at: string | null;
  ends_at: string | null;
  notes: string;
  updated_at: string;
  placements: { id: string; kind: PlacementKind; label: string }[];
  contributions: SponsorView["contributions"];
  rewards: { id: string; name: string }[];
};

@Injectable()
export class SponsorsService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  /* ---------- Sponsors ---------- */

  async list(user: AuthUser, tenant: TenantAccess) {
    return this.tx(user, tenant, async (tx) => ({ items: await this.views(tx, tenant, null) }));
  }

  async get(user: AuthUser, tenant: TenantAccess, id: string) {
    return this.tx(user, tenant, (tx) => this.view(tx, tenant, id));
  }

  async create(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, body: SponsorBody) {
    return this.write(body.name, () =>
      this.tx(user, tenant, async (tx) => {
        await this.checkRefs(tx, tenant, body, null);
        const [row] = await tx
          .insert(sponsors)
          .values({ organizationId: tenant.organizationId, ...columns(body), createdBy: user.id })
          .returning({ id: sponsors.id });
        const id = row!.id;
        await this.replaceChildren(tx, tenant, id, body, new Set(), new Set());
        await recordChange(tx, user, meta, {
          organizationId: tenant.organizationId,
          type: "sponsor.created",
          targetType: "sponsor",
          targetId: id,
          eventMetadata: { name: body.name, status: body.status },
        });
        return this.view(tx, tenant, id);
      }),
    );
  }

  async update(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: SponsorBody,
  ) {
    return this.write(body.name, () =>
      this.tx(user, tenant, async (tx) => {
        const [current] = await tx
          .select({ status: sponsors.status })
          .from(sponsors)
          .where(this.where(tenant, id))
          .for("update");
        if (!current) throw new NotFoundException("Sponsor not found.");
        await this.checkRefs(tx, tenant, body, id);
        await tx.update(sponsors).set(columns(body)).where(this.where(tenant, id));
        const keep = async (table: typeof sponsorPlacements | typeof sponsorContributions) =>
          new Set(
            (
              await tx
                .select({ id: table.id })
                .from(table)
                .where(
                  and(eq(table.organizationId, tenant.organizationId), eq(table.sponsorId, id)),
                )
            ).map((r) => r.id),
          );
        await this.replaceChildren(
          tx,
          tenant,
          id,
          body,
          await keep(sponsorPlacements),
          await keep(sponsorContributions),
        );
        const statusChanged = current.status !== body.status;
        await recordChange(tx, user, meta, {
          organizationId: tenant.organizationId,
          type: statusChanged ? `sponsor.${body.status}` : "sponsor.updated",
          targetType: "sponsor",
          targetId: id,
          eventMetadata: { name: body.name, status: body.status, from: current.status },
        });
        return this.view(tx, tenant, id);
      }),
    );
  }

  async remove(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, id: string) {
    return this.tx(user, tenant, async (tx) => {
      const [current] = await tx
        .select({ status: sponsors.status, name: sponsors.name })
        .from(sponsors)
        .where(this.where(tenant, id))
        .for("update");
      if (!current) throw new NotFoundException("Sponsor not found.");
      if (current.status !== "prospect") {
        throw new ConflictException(
          "Only prospects can be deleted. Mark it as ended instead, to keep the record.",
          { errorCode: "SPONSOR_NOT_PROSPECT" },
        );
      }
      await tx.delete(sponsors).where(this.where(tenant, id));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "sponsor.deleted",
        targetType: "sponsor",
        targetId: id,
        eventMetadata: { name: current.name },
      });
      return { id, name: current.name };
    });
  }

  /**
   * Aggregate figures for one sponsor. Counts of people, claims and redemptions under
   * SPONSOR_MIN_COUNT are withheld. Placement views aren't tracked yet, so impressions are
   * reported as unavailable rather than estimated.
   */
  async report(user: AuthUser, tenant: TenantAccess, id: string): Promise<SponsorReportView> {
    return this.tx(user, tenant, async (tx) => {
      const s = await this.view(tx, tenant, id);
      const org = tenant.organizationId;
      const rewardIds = s.rewards.map((r) => r.id);
      const perReward = rewardIds.length
        ? (
            await tx.execute<{ id: string; claims: number; redeemed: number }>(sql`
              select rc.reward_id as id,
                     count(*) filter (where rc.status <> 'cancelled')::int as claims,
                     count(*) filter (where rc.status = 'redeemed')::int as redeemed
              from public.reward_claims rc
              where rc.organization_id = ${org}::uuid
                and rc.reward_id in (${sql.join(
                  rewardIds.map((r) => sql`${r}::uuid`),
                  sql`, `,
                )})
              group by rc.reward_id`)
          ).rows
        : [];
      const people = rewardIds.length
        ? Number(
            (
              await tx.execute<{ n: number }>(sql`
                select count(distinct rc.customer_id)::int as n
                from public.reward_claims rc
                where rc.organization_id = ${org}::uuid and rc.status <> 'cancelled'
                  and rc.reward_id in (${sql.join(
                    rewardIds.map((r) => sql`${r}::uuid`),
                    sql`, `,
                  )})`)
            ).rows[0]?.n ?? 0,
          )
        : 0;
      const campaignIds = [...new Set(s.contributions.map((c) => c.campaign.id))];
      const participants = campaignIds.length
        ? Number(
            (
              await tx.execute<{ n: number }>(sql`
                select count(distinct p.customer_id)::int as n
                from public.participations p
                where p.organization_id = ${org}::uuid
                  and p.campaign_id in (${sql.join(
                    campaignIds.map((c) => sql`${c}::uuid`),
                    sql`, `,
                  )})`)
            ).rows[0]?.n ?? 0,
          )
        : 0;
      const today = (
        await tx.execute<{ today: string }>(sql`
          select to_char((now() at time zone o.timezone)::date, 'YYYY-MM-DD')
                   as today
          from public.organizations o where o.id = ${org}::uuid`)
      ).rows[0]?.today;

      const byReward = new Map(perReward.map((r) => [r.id, r]));
      const claims = perReward.reduce((a, r) => a + r.claims, 0);
      const redeemed = perReward.reduce((a, r) => a + r.redeemed, 0);
      const funds = s.rewards.length > 0;
      const counted = (n: number, note: string): Pick<Metric, "value" | "kind" | "note"> =>
        !funds
          ? { value: null, kind: "unavailable", note: "This sponsor doesn't fund a reward." }
          : hidden(n)
            ? {
                value: null,
                kind: "suppressed",
                note: `Fewer than ${SPONSOR_MIN_COUNT}, so it's hidden to protect privacy.`,
              }
            : { value: n, kind: "measured", note };
      const contributed = s.contributions.reduce((a, c) => a + c.amount, 0);

      const metrics: Metric[] = [
        {
          key: "impressions",
          label: "Brand impressions",
          value: null,
          kind: "unavailable",
          note: "Views of in-app placements aren't counted yet. Posters, screens and banners can't be counted.",
        },
        {
          key: "participants",
          label: "Participants in supported campaigns",
          ...(campaignIds.length === 0
            ? { value: null, kind: "unavailable", note: "No campaign contributions recorded." }
            : hidden(participants)
              ? {
                  value: null,
                  kind: "suppressed",
                  note: `Fewer than ${SPONSOR_MIN_COUNT}, so it's hidden to protect privacy.`,
                }
              : {
                  value: participants,
                  kind: "measured",
                  note: "Everyone who joined the campaigns this sponsor contributed to, not only those who saw the brand.",
                }),
        },
        {
          key: "people",
          label: "People who claimed a funded reward",
          ...counted(people, "Unique people. Counted once however many times they claimed."),
        },
        {
          key: "claims",
          label: "Funded reward claims",
          ...counted(claims, "Cancelled claims aren't counted."),
        },
        {
          key: "redeemed",
          label: "Funded rewards redeemed",
          ...counted(redeemed, "Handed over and verified by staff."),
        },
        {
          key: "poster_scans",
          label: "Scans of sponsor posters",
          value: null,
          kind: "unavailable",
          note: "QR codes aren't linked to sponsors yet, so poster scans can't be attributed.",
        },
        {
          key: "contributed",
          label: "Contributed (₹)",
          value: contributed,
          kind: "measured",
          note: "Cash plus the agreed value of in-kind support.",
        },
      ];

      return {
        sponsor: { id: s.id, name: s.name },
        period: { from: s.startsAt, to: today ?? new Date().toISOString().slice(0, 10) },
        generatedAt: new Date().toISOString(),
        privacyThreshold: SPONSOR_MIN_COUNT,
        metrics,
        placements: s.placements.map((p) => ({
          label: p.label,
          kind: p.kind,
          impressions: null,
          measurable: MEASURABLE[p.kind],
        })),
        rewards: s.rewards.map((r) => {
          const c = byReward.get(r.id) ?? { claims: 0, redeemed: 0 };
          const hide = hidden(c.claims) || hidden(c.redeemed);
          return {
            id: r.id,
            name: r.name,
            claims: hide ? null : c.claims,
            redeemed: hide ? null : c.redeemed,
            suppressed: hide,
          };
        }),
        campaigns: campaignIds.map((cid) => {
          const of = s.contributions.filter((c) => c.campaign.id === cid);
          return {
            id: cid,
            name: of[0]!.campaign.name,
            contributed: of.reduce((a, c) => a + c.amount, 0),
          };
        }),
      };
    });
  }

  /* ---------- Packages ---------- */

  async packages(user: AuthUser, tenant: TenantAccess) {
    return this.tx(user, tenant, async (tx) => ({ items: await this.packageViews(tx, tenant) }));
  }

  async createPackage(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    body: SponsorPackageBody,
  ) {
    return this.writePackage(body.name, () =>
      this.tx(user, tenant, async (tx) => {
        await this.checkPackageName(tx, tenant, body.name, null);
        const [row] = await tx
          .insert(sponsorPackages)
          .values({
            organizationId: tenant.organizationId,
            ...packageColumns(body),
            createdBy: user.id,
          })
          .returning({ id: sponsorPackages.id });
        await recordChange(tx, user, meta, {
          organizationId: tenant.organizationId,
          type: "sponsor_package.created",
          targetType: "sponsor_package",
          targetId: row!.id,
          eventMetadata: { name: body.name },
        });
        return this.packageView(tx, tenant, row!.id);
      }),
    );
  }

  async updatePackage(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: SponsorPackageBody,
  ) {
    return this.writePackage(body.name, () =>
      this.tx(user, tenant, async (tx) => {
        const [current] = await tx
          .select({ id: sponsorPackages.id })
          .from(sponsorPackages)
          .where(this.packageWhere(tenant, id))
          .for("update");
        if (!current) throw new NotFoundException("Package not found.");
        await this.checkPackageName(tx, tenant, body.name, id);
        // The database refuses fewer slots than the active sponsors already on it.
        await tx
          .update(sponsorPackages)
          .set(packageColumns(body))
          .where(this.packageWhere(tenant, id));
        await recordChange(tx, user, meta, {
          organizationId: tenant.organizationId,
          type: "sponsor_package.updated",
          targetType: "sponsor_package",
          targetId: id,
          eventMetadata: { name: body.name },
        });
        return this.packageView(tx, tenant, id);
      }),
    );
  }

  async removePackage(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, id: string) {
    try {
      return await this.tx(user, tenant, async (tx) => {
        const [current] = await tx
          .select({ name: sponsorPackages.name })
          .from(sponsorPackages)
          .where(this.packageWhere(tenant, id))
          .for("update");
        if (!current) throw new NotFoundException("Package not found.");
        const used = await tx
          .select({ name: sponsors.name })
          .from(sponsors)
          .where(
            and(eq(sponsors.organizationId, tenant.organizationId), eq(sponsors.packageId, id)),
          )
          .orderBy(sponsors.name);
        if (used.length) throw packageInUse(used.map((u) => u.name));
        await tx.delete(sponsorPackages).where(this.packageWhere(tenant, id));
        await recordChange(tx, user, meta, {
          organizationId: tenant.organizationId,
          type: "sponsor_package.deleted",
          targetType: "sponsor_package",
          targetId: id,
          eventMetadata: { name: current.name },
        });
        return { id, name: current.name };
      });
    } catch (error) {
      // A sponsor moved onto the package while it was being deleted.
      if (asPgError(error)?.code === PgCode.FOREIGN_KEY_VIOLATION) throw packageInUse([]);
      throw error;
    }
  }

  /* ---------- Helpers ---------- */

  private tx<T>(user: AuthUser, tenant: TenantAccess, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      fn,
    );
  }

  private where(tenant: TenantAccess, id: string) {
    return and(eq(sponsors.organizationId, tenant.organizationId), eq(sponsors.id, id));
  }

  private packageWhere(tenant: TenantAccess, id: string) {
    return and(
      eq(sponsorPackages.organizationId, tenant.organizationId),
      eq(sponsorPackages.id, id),
    );
  }

  /** Two people saving the same name at once: the unique index decides. */
  private async write<T>(name: string, fn: () => Promise<T>) {
    try {
      return await fn();
    } catch (error) {
      if (asPgError(error)?.code === PgCode.UNIQUE_VIOLATION) throw nameTaken(name);
      throw error;
    }
  }

  private async writePackage<T>(name: string, fn: () => Promise<T>) {
    try {
      return await fn();
    } catch (error) {
      if (asPgError(error)?.code === PgCode.UNIQUE_VIOLATION) throw packageNameTaken(name);
      throw error;
    }
  }

  private async checkRefs(
    tx: Transaction,
    tenant: TenantAccess,
    body: SponsorBody,
    id: string | null,
  ) {
    const org = tenant.organizationId;
    const clash = await tx.execute<{ name: string }>(sql`
      select s.name from public.sponsors s
      where s.organization_id = ${org}::uuid and lower(s.name) = lower(${body.name})
        and (${id}::uuid is null or s.id <> ${id}::uuid)`);
    if (clash.rows[0]) throw nameTaken(clash.rows[0].name);
    if (body.packageId) {
      const p = await tx.execute(sql`
        select 1 from public.sponsor_packages p
        where p.organization_id = ${org}::uuid and p.id = ${body.packageId}::uuid`);
      if (p.rows.length === 0) {
        throw new UnprocessableEntityException("That package no longer exists.", {
          errorCode: "UNKNOWN_PACKAGE",
        });
      }
    }
    const campaignIds = [...new Set(body.contributions.map((c) => c.campaignId))];
    if (campaignIds.length) {
      const found = await tx.execute<{ id: string }>(sql`
        select c.id from public.campaigns c
        where c.organization_id = ${org}::uuid
          and c.id in (${sql.join(
            campaignIds.map((c) => sql`${c}::uuid`),
            sql`, `,
          )})`);
      if (found.rows.length !== campaignIds.length) {
        throw new UnprocessableEntityException("One of the campaigns no longer exists.", {
          errorCode: "UNKNOWN_CAMPAIGN",
        });
      }
    }
  }

  private async checkPackageName(
    tx: Transaction,
    tenant: TenantAccess,
    name: string,
    id: string | null,
  ) {
    const clash = await tx.execute<{ name: string }>(sql`
      select p.name from public.sponsor_packages p
      where p.organization_id = ${tenant.organizationId}::uuid and lower(p.name) = lower(${name})
        and (${id}::uuid is null or p.id <> ${id}::uuid)`);
    if (clash.rows[0]) throw packageNameTaken(clash.rows[0].name);
  }

  /**
   * Replaces a sponsor's placements and contributions with the submitted lists, keeping the
   * ids of rows that already belonged to this sponsor.
   */
  private async replaceChildren(
    tx: Transaction,
    tenant: TenantAccess,
    sponsorId: string,
    body: SponsorBody,
    placementIds: Set<string>,
    contributionIds: Set<string>,
  ) {
    const org = tenant.organizationId;
    const mine = (ids: Set<string>, id?: string) => (id && ids.has(id) ? { id } : {});
    await tx
      .delete(sponsorPlacements)
      .where(
        and(eq(sponsorPlacements.organizationId, org), eq(sponsorPlacements.sponsorId, sponsorId)),
      );
    await tx
      .delete(sponsorContributions)
      .where(
        and(
          eq(sponsorContributions.organizationId, org),
          eq(sponsorContributions.sponsorId, sponsorId),
        ),
      );
    if (body.placements.length) {
      await tx.insert(sponsorPlacements).values(
        body.placements.map((p, position) => ({
          ...mine(placementIds, p.id),
          organizationId: org,
          sponsorId,
          kind: p.kind,
          label: p.label,
          position,
        })),
      );
    }
    if (body.contributions.length) {
      await tx.insert(sponsorContributions).values(
        body.contributions.map((c, position) => ({
          ...mine(contributionIds, c.id),
          organizationId: org,
          sponsorId,
          campaignId: c.campaignId,
          kind: c.kind,
          amount: c.amount,
          note: c.note,
          position,
        })),
      );
    }
  }

  private async view(tx: Transaction, tenant: TenantAccess, id: string) {
    const [v] = await this.views(tx, tenant, id);
    if (!v) throw new NotFoundException("Sponsor not found.");
    return v;
  }

  private async views(
    tx: Transaction,
    tenant: TenantAccess,
    id: string | null,
  ): Promise<SponsorView[]> {
    const r = await tx.execute<SponsorRow>(sql`
      select s.id, s.name, s.website, s.contact_name, s.contact_email, s.contact_phone,
             s.status, s.package_id, p.name as package_name, s.contract_value,
             to_char(s.starts_at, 'YYYY-MM-DD') as starts_at,
             to_char(s.ends_at, 'YYYY-MM-DD') as ends_at,
             s.notes, s.updated_at,
             coalesce((
               select jsonb_agg(jsonb_build_object('id', pl.id, 'kind', pl.kind, 'label', pl.label)
                                order by pl.position)
               from public.sponsor_placements pl
               where pl.organization_id = s.organization_id and pl.sponsor_id = s.id
             ), '[]'::jsonb) as placements,
             coalesce((
               select jsonb_agg(jsonb_build_object(
                        'id', sc.id, 'campaign', jsonb_build_object('id', c.id, 'name', c.name),
                        'kind', sc.kind, 'amount', sc.amount, 'note', sc.note)
                      order by sc.position)
               from public.sponsor_contributions sc
               join public.campaigns c
                 on c.organization_id = sc.organization_id and c.id = sc.campaign_id
               where sc.organization_id = s.organization_id and sc.sponsor_id = s.id
             ), '[]'::jsonb) as contributions,
             -- Rewards funded by this sponsor: sponsor rewards whose sponsor field matches.
             coalesce((
               select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) order by r.name)
               from public.rewards r
               where r.organization_id = s.organization_id and r.type = 'sponsor'
                 and lower(btrim(r.sponsor_name)) = lower(s.name)
             ), '[]'::jsonb) as rewards
      from public.sponsors s
      left join public.sponsor_packages p
        on p.organization_id = s.organization_id and p.id = s.package_id
      where s.organization_id = ${tenant.organizationId}::uuid
        ${id ? sql`and s.id = ${id}::uuid` : sql``}
      order by case s.status when 'active' then 0 when 'prospect' then 1 else 2 end,
               s.updated_at desc, s.id`);
    return r.rows.map((s) => ({
      id: s.id,
      name: s.name,
      website: s.website,
      contact: { name: s.contact_name, email: s.contact_email, phone: s.contact_phone },
      status: s.status,
      package: s.package_id ? { id: s.package_id, name: s.package_name ?? "" } : null,
      contractValue: s.contract_value,
      startsAt: s.starts_at,
      endsAt: s.ends_at,
      placements: s.placements.map((p) => ({ ...p, impressions: null })),
      contributions: s.contributions,
      rewards: s.rewards,
      notes: s.notes,
      updatedAt: iso(s.updated_at),
    }));
  }

  private async packageView(tx: Transaction, tenant: TenantAccess, id: string) {
    const v = (await this.packageViews(tx, tenant)).find((p) => p.id === id);
    if (!v) throw new NotFoundException("Package not found.");
    return v;
  }

  private async packageViews(tx: Transaction, tenant: TenantAccess) {
    const r = await tx.execute<{
      id: string;
      name: string;
      price: number;
      benefits: string[];
      placements: PlacementKind[];
      slots: number | null;
      sold: number;
      updated_at: string;
    }>(sql`
      select p.id, p.name, p.price, p.benefits, p.placements, p.slots, p.updated_at,
             (select count(*)::int from public.sponsors s
              where s.organization_id = p.organization_id and s.package_id = p.id
                and s.status = 'active') as sold
      from public.sponsor_packages p
      where p.organization_id = ${tenant.organizationId}::uuid
      order by p.price desc, p.name`);
    return r.rows.map((p): SponsorPackageView => ({
      id: p.id,
      name: p.name,
      price: p.price,
      benefits: p.benefits,
      placements: p.placements,
      slots: p.slots,
      sold: p.sold,
      updatedAt: iso(p.updated_at),
    }));
  }
}

function columns(b: SponsorBody) {
  return {
    name: b.name,
    website: b.website,
    contactName: b.contactName,
    contactEmail: b.contactEmail,
    contactPhone: b.contactPhone,
    status: b.status,
    packageId: b.packageId,
    contractValue: b.contractValue,
    startsAt: b.startsAt,
    endsAt: b.endsAt,
    notes: b.notes,
  };
}

function packageColumns(b: SponsorPackageBody) {
  return {
    name: b.name,
    price: b.price,
    slots: b.slots,
    benefits: b.benefits,
    placements: b.placements,
  };
}

function packageInUse(names: string[]) {
  return new ConflictException(
    names.length
      ? `${names.join(", ")} ${names.length === 1 ? "is" : "are"} on this package. Move them first.`
      : "A sponsor is on this package. Move them first.",
    { errorCode: "PACKAGE_IN_USE" },
  );
}
