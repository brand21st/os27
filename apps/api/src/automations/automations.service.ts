import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  automationWorkflows,
  campaigns,
  coupons,
  type DatabaseHandle,
  locations,
  loyaltyPrograms,
  rewards,
  type Transaction,
  withTenant,
} from "@engage/database";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { displayStatus } from "../campaigns/campaigns.service.js";
import { recordChange } from "../common/changes.js";
import { DATABASE } from "../database/database.tokens.js";
import {
  type AutomationOptions,
  indexSteps,
  simulate,
  stepLabel,
  UNAVAILABLE_ACTIONS,
  workflowProblems,
} from "./automations.format.js";
import type {
  CreateWorkflowBody,
  SaveWorkflowBody,
  Step,
  TestWorkflowBody,
  Trigger,
} from "./automations.schemas.js";

const iso = (v: string | Date | null) => (v ? new Date(v).toISOString() : null);

/** `WorkflowSummary` in apps/web/lib/dashboard/contracts.ts. */
export interface WorkflowView {
  id: string;
  name: string;
  description: string;
  status: "draft" | "active" | "paused";
  trigger: Trigger;
  steps: Step[];
  version: number;
  updatedAt: string;
  updatedBy: string;
  stats: { runs30d: number; completed30d: number; failed30d: number; waiting: number };
  lastRunAt: string | null;
}

/** `WorkflowRun` in apps/web/lib/dashboard/contracts.ts. */
export interface WorkflowRunView {
  id: string;
  customer: string;
  startedAt: string;
  finishedAt: string | null;
  status: "completed" | "waiting" | "stopped" | "failed";
  trigger: string;
  steps: { stepId: string; label: string; outcome: string; detail: string; at: string }[];
}

type Command = "activate" | "pause" | "resume";

@Injectable()
export class AutomationsService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  async list(user: AuthUser, tenant: TenantAccess) {
    return this.tx(user, tenant, async (tx) => ({ items: await this.views(tx, tenant, null) }));
  }

  async get(user: AuthUser, tenant: TenantAccess, id: string) {
    return this.tx(user, tenant, (tx) => this.view(tx, tenant, id));
  }

  async options(user: AuthUser, tenant: TenantAccess): Promise<AutomationOptions> {
    return this.tx(user, tenant, (tx) => this.readOptions(tx, tenant));
  }

  async create(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, body: CreateWorkflowBody) {
    return this.tx(user, tenant, async (tx) => {
      await this.assertRefs(tx, tenant, body.trigger, []);
      await this.assertName(tx, tenant, body.name, null);
      const [row] = await tx
        .insert(automationWorkflows)
        .values({
          organizationId: tenant.organizationId,
          name: body.name,
          description: body.description,
          trigger: body.trigger,
          steps: [],
          createdBy: user.id,
          updatedBy: user.id,
        })
        .returning({ id: automationWorkflows.id });
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "workflow.created",
        targetType: "workflow",
        targetId: row!.id,
        eventMetadata: { name: body.name, trigger: body.trigger.kind },
      });
      return this.view(tx, tenant, row!.id);
    });
  }

  async save(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: SaveWorkflowBody,
  ) {
    return this.tx(user, tenant, async (tx) => {
      const current = await this.lock(tx, tenant, id);
      if (current.status === "active") {
        throw new ConflictException("Pause the workflow before editing it.", {
          errorCode: "WORKFLOW_ACTIVE",
        });
      }
      if (current.version !== body.version) {
        throw new ConflictException(
          "Someone else saved this workflow since you opened it. Reload to see their changes.",
          { errorCode: "VERSION_CONFLICT" },
        );
      }
      await this.assertRefs(tx, tenant, body.trigger, body.steps);
      await this.assertName(tx, tenant, body.name, id);
      const version = current.version + 1;
      await tx
        .update(automationWorkflows)
        .set({
          name: body.name,
          description: body.description,
          trigger: body.trigger,
          steps: body.steps,
          version,
          updatedBy: user.id,
        })
        .where(this.where(tenant, id));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "workflow.updated",
        targetType: "workflow",
        targetId: id,
        eventMetadata: { name: body.name, version },
      });
      return this.view(tx, tenant, id);
    });
  }

  async command(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, id: string, cmd: Command) {
    return this.tx(user, tenant, async (tx) => {
      const current = await this.lock(tx, tenant, id);
      const from: Record<Command, string[]> = {
        activate: ["draft"],
        pause: ["active"],
        resume: ["paused"],
      };
      if (!from[cmd].includes(current.status)) {
        const message =
          cmd === "pause"
            ? "Only a workflow that’s on can be paused."
            : cmd === "resume"
              ? "Only a paused workflow can be resumed."
              : "This workflow has already been switched on.";
        throw new ConflictException(message, { errorCode: "WORKFLOW_STATUS" });
      }
      if (cmd !== "pause") {
        const problems = workflowProblems(
          { trigger: current.trigger as Trigger, steps: current.steps as Step[] },
          await this.readOptions(tx, tenant),
        );
        if (problems.length > 0) {
          throw new ConflictException(problems[0]!, { errorCode: "WORKFLOW_NOT_READY" });
        }
      }
      await tx
        .update(automationWorkflows)
        .set({
          status: cmd === "pause" ? "paused" : "active",
          ...(cmd === "activate" ? { activatedAt: sql`now()` } : {}),
          updatedBy: user.id,
        })
        .where(this.where(tenant, id));
      const type = { activate: "activated", pause: "paused", resume: "resumed" }[cmd];
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: `workflow.${type}`,
        targetType: "workflow",
        targetId: id,
        eventMetadata: { name: current.name, version: current.version },
      });
      return this.view(tx, tenant, id);
    });
  }

  async runs(user: AuthUser, tenant: TenantAccess, id: string) {
    return this.tx(user, tenant, async (tx) => {
      await this.view(tx, tenant, id);
      const options = await this.readOptions(tx, tenant);
      const r = await tx.execute<{
        id: string;
        label: string | null;
        started_at: string;
        finished_at: string | null;
        status: WorkflowRunView["status"] | "running";
        trigger_label: string;
        steps: Step[];
        log: { stepId: string; outcome: string; detail: string; at: string }[] | null;
      }>(sql`
        select r.id, public.engage_customer_label(r.organization_id, r.customer_id) as label,
               r.started_at, r.finished_at, r.status, r.trigger_label, r.steps,
               (select jsonb_agg(jsonb_build_object('stepId', s.step_id, 'outcome', s.outcome,
                                                    'detail', s.detail, 'at', s.at) order by s.id)
                from public.automation_run_steps s where s.run_id = r.id) as log
        from public.automation_runs r
        where r.organization_id = ${tenant.organizationId}::uuid and r.workflow_id = ${id}::uuid
        order by r.started_at desc
        limit 100`);
      const items: WorkflowRunView[] = r.rows.map((run) => {
        const byId = indexSteps(run.steps ?? []);
        return {
          id: run.id,
          customer: run.label ?? "Guest",
          startedAt: iso(run.started_at)!,
          finishedAt: iso(run.finished_at),
          // A run is only "running" inside the transaction that advances it.
          status: run.status === "running" ? "waiting" : run.status,
          trigger: run.trigger_label,
          steps: (run.log ?? []).map((s) => {
            const step = byId.get(s.stepId);
            return {
              stepId: s.stepId,
              label: step ? stepLabel(step, options) : "Workflow error",
              outcome: s.outcome,
              detail: s.detail,
              at: iso(s.at)!,
            };
          }),
        };
      });
      return { items };
    });
  }

  /** Walks the steps for a made-up customer. Nothing is sent or saved. */
  async test(user: AuthUser, tenant: TenantAccess, id: string, body: TestWorkflowBody) {
    return this.tx(user, tenant, async (tx) => {
      await this.view(tx, tenant, id);
      return { steps: simulate(body.steps, body.profile, await this.readOptions(tx, tenant)) };
    });
  }

  /* ---------- Internals ---------- */

  private async lock(tx: Transaction, tenant: TenantAccess, id: string) {
    const [row] = await tx
      .select()
      .from(automationWorkflows)
      .where(this.where(tenant, id))
      .for("update");
    if (!row) throw new NotFoundException("Workflow not found.");
    return row;
  }

  private async assertName(tx: Transaction, tenant: TenantAccess, name: string, id: string | null) {
    const r = await tx.execute<{ id: string }>(sql`
      select w.id from public.automation_workflows w
      where w.organization_id = ${tenant.organizationId}::uuid and lower(w.name) = lower(${name})
        ${id ? sql`and w.id <> ${id}::uuid` : sql``}`);
    if (r.rows.length > 0) {
      throw new ConflictException("A workflow with that name already exists.", {
        errorCode: "WORKFLOW_NAME_TAKEN",
      });
    }
  }

  /** Campaigns, locations, rewards and coupons a workflow names must belong to this organisation. */
  private async assertRefs(tx: Transaction, tenant: TenantAccess, trigger: Trigger, steps: Step[]) {
    const o = await this.readOptions(tx, tenant);
    const bad = (message: string, errorCode: string) =>
      new UnprocessableEntityException(message, { errorCode });
    const has = (list: { id: string }[], id: string | null) => !id || list.some((x) => x.id === id);
    if (trigger.kind === "joined_campaign" && !has(o.campaigns, trigger.campaignId))
      throw bad("That campaign isn’t in this organisation.", "UNKNOWN_CAMPAIGN");
    if (trigger.kind === "visit_verified" && !has(o.locations, trigger.locationId))
      throw bad("That location isn’t in this organisation.", "UNKNOWN_LOCATION");
    if (trigger.kind === "reward_claimed" && !has(o.rewards, trigger.rewardId))
      throw bad("That reward isn’t in this organisation.", "UNKNOWN_REWARD");
    for (const s of indexSteps(steps).values()) {
      if (s.type !== "action") continue;
      if (s.action.kind === "generate_coupon" && !has(o.coupons, s.action.couponId))
        throw bad("That coupon isn’t in this organisation.", "UNKNOWN_COUPON");
      if (s.action.kind === "trigger_campaign" && !has(o.campaigns, s.action.campaignId))
        throw bad("That campaign isn’t in this organisation.", "UNKNOWN_CAMPAIGN");
    }
  }

  private async readOptions(tx: Transaction, tenant: TenantAccess): Promise<AutomationOptions> {
    const org = tenant.organizationId;
    const [c, l, r, k, p] = await Promise.all([
      tx
        .select({ id: campaigns.id, name: campaigns.name, status: displayStatus })
        .from(campaigns)
        .where(eq(campaigns.organizationId, org))
        .orderBy(asc(campaigns.name)),
      tx
        .select({ id: locations.id, name: locations.name })
        .from(locations)
        .where(eq(locations.organizationId, org))
        .orderBy(asc(locations.name)),
      tx
        .select({ id: rewards.id, name: rewards.name, status: rewards.status })
        .from(rewards)
        .where(eq(rewards.organizationId, org))
        .orderBy(asc(rewards.name)),
      tx
        .select({ id: coupons.id, name: coupons.name, status: coupons.status })
        .from(coupons)
        .where(eq(coupons.organizationId, org))
        .orderBy(asc(coupons.name)),
      tx
        .select({ tiers: loyaltyPrograms.tiers })
        .from(loyaltyPrograms)
        .where(eq(loyaltyPrograms.organizationId, org)),
    ]);
    return {
      campaigns: c,
      locations: l,
      rewards: r,
      coupons: k,
      tiers: (p[0]?.tiers ?? []).map((t) => t.name),
      // No WhatsApp provider or POS integration is connected yet.
      templates: [],
      integrations: { whatsapp: false, pos: false },
      unavailableActions: UNAVAILABLE_ACTIONS,
    };
  }

  private where(tenant: TenantAccess, id: string) {
    return and(
      eq(automationWorkflows.organizationId, tenant.organizationId),
      eq(automationWorkflows.id, id),
    );
  }

  private async view(tx: Transaction, tenant: TenantAccess, id: string) {
    const [v] = await this.views(tx, tenant, id);
    if (!v) throw new NotFoundException("Workflow not found.");
    return v;
  }

  private async views(
    tx: Transaction,
    tenant: TenantAccess,
    id: string | null,
  ): Promise<WorkflowView[]> {
    const rows = await tx
      .select({
        w: automationWorkflows,
        stats: sql<{
          runs30d: number;
          completed30d: number;
          failed30d: number;
          waiting: number;
          lastRunAt: string | null;
        }>`(
          select jsonb_build_object(
            'runs30d', count(*) filter (where r.started_at > now() - interval '30 days'),
            'completed30d', count(*) filter (
              where r.started_at > now() - interval '30 days' and r.status = 'completed'),
            'failed30d', count(*) filter (
              where r.started_at > now() - interval '30 days' and r.status = 'failed'),
            'waiting', count(*) filter (where r.status in ('waiting', 'running')),
            'lastRunAt', max(r.started_at))
          from public.automation_runs r where r.workflow_id = "automation_workflows"."id")`,
      })
      .from(automationWorkflows)
      .where(
        id ? this.where(tenant, id) : eq(automationWorkflows.organizationId, tenant.organizationId),
      )
      .orderBy(desc(automationWorkflows.updatedAt));
    const ids = [
      ...new Set(rows.map((r) => r.w.updatedBy ?? r.w.createdBy).filter((x): x is string => !!x)),
    ];
    const names = new Map<string, string>();
    if (ids.length > 0) {
      const r = await tx.execute<{ user_id: string; name: string }>(
        sql`select * from public.engage_org_user_names(${tenant.organizationId}::uuid, ${`{${ids.join(",")}}`}::uuid[])`,
      );
      for (const x of r.rows) names.set(x.user_id, x.name);
    }
    return rows.map(({ w, stats }) => ({
      id: w.id,
      name: w.name,
      description: w.description,
      status: w.status,
      trigger: w.trigger as Trigger,
      steps: w.steps as Step[],
      version: w.version,
      updatedAt: iso(w.updatedAt)!,
      updatedBy: names.get(w.updatedBy ?? w.createdBy ?? "") ?? "Former member",
      stats: {
        runs30d: stats.runs30d,
        completed30d: stats.completed30d,
        failed30d: stats.failed30d,
        waiting: stats.waiting,
      },
      lastRunAt: iso(stats.lastRunAt),
    }));
  }

  private tx<T>(user: AuthUser, tenant: TenantAccess, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      fn,
    );
  }
}
