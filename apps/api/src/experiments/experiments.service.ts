import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  campaigns,
  type DatabaseHandle,
  experiments,
  locations,
  rewards,
  type Transaction,
  withTenant,
} from "@engage/database";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { displayStatus } from "../campaigns/campaigns.service.js";
import { recordChange } from "../common/changes.js";
import { DATABASE } from "../database/database.tokens.js";
import type { ExperimentBody, StopBody } from "./experiments.schemas.js";

const iso = (v: string | Date | null) => (v ? new Date(v).toISOString() : null);

const Z95 = 1.959964;
const Z80 = 0.841621;

/**
 * Customers needed per variant for an even split, at 95% confidence and 80% power. The same
 * formula as `sampleSize` in apps/web/lib/dashboard/experiment-stats.ts.
 */
export function sampleSize(baselinePct: number, minDetectablePts: number) {
  const p1 = baselinePct / 100;
  const p2 = Math.min(0.999, p1 + minDetectablePts / 100);
  const pBar = (p1 + p2) / 2;
  const d = p2 - p1;
  const n =
    (Z95 * Math.sqrt(2 * pBar * (1 - pBar)) + Z80 * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2 /
    (d * d);
  return Math.ceil(n);
}

interface VariantView {
  name: string;
  refId: string | null;
  headline: string;
  body: string;
}
interface VariantResult {
  exposed: number;
  converted: number;
}

/** `Experiment` in apps/web/lib/dashboard/contracts.ts. */
export interface ExperimentView {
  id: string;
  name: string;
  kind: ExperimentBody["kind"];
  objective: string;
  campaignId: string | null;
  audience: { segment: ExperimentBody["audience"]["segment"]; locationId: string | null };
  a: VariantView;
  b: VariantView;
  splitA: number;
  metric: ExperimentBody["metric"];
  baselineRate: number;
  minDetectable: number;
  durationDays: number;
  status: "draft" | "running" | "stopped" | "completed";
  plannedPerVariant: number;
  startedAt: string | null;
  endsAt: string | null;
  stoppedAt: string | null;
  stopReason: string | null;
  updatedAt: string;
  updatedBy: string;
  results: { a: VariantResult; b: VariantResult } | null;
  daily: { date: string; a: number | null; b: number | null }[];
}

/** `ExperimentOptions` in apps/web/lib/dashboard/experiment-stats.ts. */
export interface ExperimentOptionsView {
  campaigns: { id: string; name: string; status: string }[];
  rewards: { id: string; name: string; status: string }[];
  locations: { id: string; name: string }[];
}

const variantOf = (v: VariantView): VariantView => ({
  name: v.name,
  refId: v.refId ?? null,
  headline: v.headline ?? "",
  body: v.body ?? "",
});

@Injectable()
export class ExperimentsService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  async list(user: AuthUser, tenant: TenantAccess) {
    return this.tx(user, tenant, async (tx) => ({ items: await this.views(tx, tenant, null) }));
  }

  async get(user: AuthUser, tenant: TenantAccess, id: string) {
    return this.tx(user, tenant, (tx) => this.view(tx, tenant, id));
  }

  async options(user: AuthUser, tenant: TenantAccess): Promise<ExperimentOptionsView> {
    return this.tx(user, tenant, async (tx) => this.readOptions(tx, tenant));
  }

  async create(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, body: ExperimentBody) {
    return this.tx(user, tenant, async (tx) => {
      await this.assertRefs(tx, tenant, body);
      await this.assertName(tx, tenant, body.name, null);
      const [row] = await tx
        .insert(experiments)
        .values({
          organizationId: tenant.organizationId,
          ...this.columns(body),
          createdBy: user.id,
          updatedBy: user.id,
        })
        .returning({ id: experiments.id });
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "experiment.created",
        targetType: "experiment",
        targetId: row!.id,
        eventMetadata: { name: body.name, kind: body.kind, metric: body.metric },
      });
      return this.view(tx, tenant, row!.id);
    });
  }

  async update(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: ExperimentBody,
  ) {
    return this.tx(user, tenant, async (tx) => {
      const current = await this.view(tx, tenant, id);
      if (current.status !== "draft") {
        throw new ConflictException(
          "Only drafts can be edited. A started experiment keeps its plan so results stay valid.",
          { errorCode: "EXPERIMENT_LOCKED" },
        );
      }
      await this.assertRefs(tx, tenant, body);
      await this.assertName(tx, tenant, body.name, id);
      await tx
        .update(experiments)
        .set({ ...this.columns(body), updatedBy: user.id })
        .where(this.where(tenant, id));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "experiment.updated",
        targetType: "experiment",
        targetId: id,
        eventMetadata: { name: body.name },
      });
      return this.view(tx, tenant, id);
    });
  }

  async start(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, id: string) {
    return this.tx(user, tenant, async (tx) => {
      const e = await this.view(tx, tenant, id);
      if (e.status !== "draft") {
        throw new ConflictException("This experiment has already started.", {
          errorCode: "EXPERIMENT_STATUS",
        });
      }
      const problems = startProblems(e, await this.readOptions(tx, tenant));
      if (problems.length > 0) {
        throw new ConflictException(problems[0]!, { errorCode: "EXPERIMENT_NOT_READY" });
      }
      await tx
        .update(experiments)
        .set({
          status: "running",
          startedAt: sql`now()`,
          endsAt: sql`now() + make_interval(days => ${e.durationDays})`,
          updatedBy: user.id,
        })
        .where(this.where(tenant, id));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "experiment.started",
        targetType: "experiment",
        targetId: id,
        eventMetadata: { name: e.name, durationDays: e.durationDays },
      });
      return this.view(tx, tenant, id);
    });
  }

  async stop(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, id: string, body: StopBody) {
    return this.tx(user, tenant, async (tx) => {
      const e = await this.view(tx, tenant, id);
      if (e.status !== "running") {
        throw new ConflictException("Only a running experiment can be stopped.", {
          errorCode: "EXPERIMENT_STATUS",
        });
      }
      await tx
        .update(experiments)
        .set({
          status: "stopped",
          stoppedAt: sql`now()`,
          stopReason: body.reason,
          updatedBy: user.id,
        })
        .where(this.where(tenant, id));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "experiment.stopped",
        targetType: "experiment",
        targetId: id,
        eventMetadata: { name: e.name, reason: body.reason },
      });
      return this.view(tx, tenant, id);
    });
  }

  /** The caller's variants in running experiments, assigning them on first ask. */
  async exposures(user: AuthUser, orgId: string, campaignId: string | null) {
    return withTenant(this.database.db, { userId: user.id }, async (tx) => {
      const r = await tx.execute<{
        experiment_id: string;
        variant: "a" | "b";
        name: string;
        ref_id: string | null;
        headline: string | null;
        body: string | null;
      }>(
        sql`select * from public.engage_experiment_exposures(${orgId}::uuid, ${campaignId}::uuid)`,
      );
      return {
        items: r.rows.map((x) => ({
          experimentId: x.experiment_id,
          variant: x.variant,
          name: x.name,
          refId: x.ref_id,
          headline: x.headline,
          body: x.body,
        })),
      };
    });
  }

  /* ---------- Internals ---------- */

  private columns(body: ExperimentBody) {
    const ref = body.kind !== "message";
    const variant = (v: ExperimentBody["a"]) => ({
      name: v.name,
      refId: ref ? v.refId : null,
      headline: ref ? "" : v.headline,
      body: ref ? "" : v.body,
    });
    return {
      name: body.name,
      kind: body.kind,
      objective: body.objective,
      campaignId: body.kind === "campaign" ? null : body.campaignId,
      segment: body.audience.segment,
      locationId: body.audience.locationId,
      variantA: variant(body.a),
      variantB: variant(body.b),
      splitA: body.splitA,
      metric: body.metric,
      baselineRate: String(body.baselineRate),
      minDetectable: String(body.minDetectable),
      durationDays: body.durationDays,
      plannedPerVariant: sampleSize(body.baselineRate, body.minDetectable),
    };
  }

  private async assertName(tx: Transaction, tenant: TenantAccess, name: string, id: string | null) {
    const r = await tx.execute<{ id: string }>(sql`
      select e.id from public.experiments e
      where e.organization_id = ${tenant.organizationId}::uuid and lower(e.name) = lower(${name})
        ${id ? sql`and e.id <> ${id}::uuid` : sql``}`);
    if (r.rows.length > 0) {
      throw new ConflictException("An experiment with that name already exists.", {
        errorCode: "EXPERIMENT_NAME_TAKEN",
      });
    }
  }

  /** Campaigns, rewards and the location must belong to this organisation. */
  private async assertRefs(tx: Transaction, tenant: TenantAccess, body: ExperimentBody) {
    const org = tenant.organizationId;
    const bad = (message: string, errorCode: string) =>
      new UnprocessableEntityException(message, { errorCode });
    const campaignIds = [
      ...(body.kind === "campaign" ? [body.a.refId, body.b.refId] : [body.campaignId]),
    ].filter((x): x is string => !!x);
    if (campaignIds.length > 0) {
      const found = await tx
        .select({ id: campaigns.id })
        .from(campaigns)
        .where(and(eq(campaigns.organizationId, org), inArray(campaigns.id, campaignIds)));
      if (found.length !== new Set(campaignIds).size)
        throw bad("That campaign isn’t in this organisation.", "UNKNOWN_CAMPAIGN");
    }
    if (body.kind === "offer") {
      const ids = [body.a.refId, body.b.refId].filter((x): x is string => !!x);
      const found = await tx
        .select({ id: rewards.id })
        .from(rewards)
        .where(and(eq(rewards.organizationId, org), inArray(rewards.id, ids)));
      if (found.length !== new Set(ids).size)
        throw bad("That reward isn’t in this organisation.", "UNKNOWN_REWARD");
    }
    if (body.audience.locationId) {
      const found = await tx
        .select({ id: locations.id })
        .from(locations)
        .where(and(eq(locations.organizationId, org), eq(locations.id, body.audience.locationId)));
      if (found.length === 0)
        throw bad("That location isn’t in this organisation.", "UNKNOWN_LOCATION");
    }
  }

  private async readOptions(tx: Transaction, tenant: TenantAccess) {
    const org = tenant.organizationId;
    const [c, r, l] = await Promise.all([
      tx
        .select({ id: campaigns.id, name: campaigns.name, status: displayStatus })
        .from(campaigns)
        .where(eq(campaigns.organizationId, org))
        .orderBy(asc(campaigns.name)),
      tx
        .select({ id: rewards.id, name: rewards.name, status: rewards.status })
        .from(rewards)
        .where(eq(rewards.organizationId, org))
        .orderBy(asc(rewards.name)),
      tx
        .select({ id: locations.id, name: locations.name })
        .from(locations)
        .where(eq(locations.organizationId, org))
        .orderBy(asc(locations.name)),
    ]);
    return { campaigns: c, rewards: r, locations: l };
  }

  private where(tenant: TenantAccess, id: string) {
    return and(eq(experiments.organizationId, tenant.organizationId), eq(experiments.id, id));
  }

  private async view(tx: Transaction, tenant: TenantAccess, id: string) {
    const [v] = await this.views(tx, tenant, id);
    if (!v) throw new NotFoundException("Experiment not found.");
    return v;
  }

  private async views(
    tx: Transaction,
    tenant: TenantAccess,
    id: string | null,
  ): Promise<ExperimentView[]> {
    const rows = await tx
      .select({
        e: experiments,
        completed: sql<boolean>`(${experiments.status} = 'running' and ${experiments.endsAt} <= now())`,
        results: sql<{
          a: VariantResult;
          b: VariantResult;
          daily: ExperimentView["daily"];
        } | null>`public.engage_experiment_results(${experiments.id})`,
      })
      .from(experiments)
      .where(id ? this.where(tenant, id) : eq(experiments.organizationId, tenant.organizationId))
      .orderBy(desc(experiments.createdAt));
    const names = await this.userNames(
      tx,
      tenant.organizationId,
      rows.map((r) => r.e.updatedBy ?? r.e.createdBy).filter((x): x is string => !!x),
    );
    return rows.map(({ e, completed, results }) => ({
      id: e.id,
      name: e.name,
      kind: e.kind,
      objective: e.objective,
      campaignId: e.campaignId,
      audience: { segment: e.segment, locationId: e.locationId },
      a: variantOf(e.variantA),
      b: variantOf(e.variantB),
      splitA: e.splitA,
      metric: e.metric,
      baselineRate: Number(e.baselineRate),
      minDetectable: Number(e.minDetectable),
      durationDays: e.durationDays,
      status: completed ? "completed" : e.status,
      plannedPerVariant: e.plannedPerVariant,
      startedAt: iso(e.startedAt),
      endsAt: iso(e.endsAt),
      stoppedAt: iso(e.stoppedAt),
      stopReason: e.stopReason,
      updatedAt: iso(e.updatedAt)!,
      updatedBy: names.get(e.updatedBy ?? e.createdBy ?? "") ?? "Former member",
      results: results ? { a: results.a, b: results.b } : null,
      daily: results?.daily ?? [],
    }));
  }

  private async userNames(tx: Transaction, org: string, ids: string[]) {
    const wanted = [...new Set(ids)];
    if (wanted.length === 0) return new Map<string, string>();
    const r = await tx.execute<{ user_id: string; name: string }>(
      sql`select * from public.engage_org_user_names(${org}::uuid, ${`{${wanted.join(",")}}`}::uuid[])`,
    );
    return new Map(r.rows.map((x) => [x.user_id, x.name]));
  }

  private tx<T>(user: AuthUser, tenant: TenantAccess, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      fn,
    );
  }
}

/** Same checks as `startProblems` in apps/web/lib/dashboard/experiment-stats.ts. */
function startProblems(e: ExperimentView, o: ExperimentOptionsView): string[] {
  const out: string[] = [];
  const campaign = (id: string | null) => o.campaigns.find((c) => c.id === id);
  const running = (id: string | null) =>
    ["active", "scheduled"].includes(campaign(id)?.status ?? "");
  if (e.kind === "campaign") {
    for (const [k, v] of [
      ["A", e.a],
      ["B", e.b],
    ] as const)
      if (!running(v.refId))
        out.push(
          `Variant ${k}: ${campaign(v.refId)?.name ?? "the campaign"} isn’t running or scheduled.`,
        );
  } else if (!running(e.campaignId)) {
    out.push(
      `${campaign(e.campaignId)?.name ?? "The campaign"} isn’t running or scheduled, so nobody would see either variant.`,
    );
  }
  if (e.kind === "offer")
    for (const [k, v] of [
      ["A", e.a],
      ["B", e.b],
    ] as const) {
      const r = o.rewards.find((x) => x.id === v.refId);
      if (!r || r.status !== "active")
        out.push(
          `Variant ${k}: ${r?.name ?? "the reward"} is ${r?.status ?? "missing"}. Activate it first.`,
        );
    }
  return out;
}
