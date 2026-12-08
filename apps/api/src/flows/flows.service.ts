import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  campaignFlows,
  campaignFlowVersions,
  campaigns,
  type DatabaseHandle,
  flowRuns,
  flowRunSteps,
  type Transaction,
  withTenant,
} from "@engage/database";
import {
  catalogue,
  defaultRegistry,
  type FlowGraph,
  type FlowIssue,
  flowTemplates,
  type JourneyInput,
  type JourneyView,
  journeyView,
  starterFlow,
  validateFlow,
} from "@engage/flows";
import { and, count, desc, eq, sql } from "drizzle-orm";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { recordChange } from "../common/changes.js";
import { DATABASE } from "../database/database.tokens.js";

export interface FlowView {
  campaignId: string;
  /** 0 when nothing has been saved yet (the graph is the starter flow). */
  revision: number;
  publishedVersion: number | null;
  /** The draft differs from the published version. */
  hasUnpublishedChanges: boolean;
  graph: FlowGraph;
  issues: FlowIssue[];
  /** Whether the draft can be published as it is. */
  publishable: boolean;
  updatedAt: string | null;
}

export interface FlowVersionSummary {
  version: number;
  draftRevision: number;
  publishedBy: string | null;
  createdAt: string;
}

const invalidGraph = (issues: FlowIssue[]) =>
  new UnprocessableEntityException({
    message: "The flow has problems to fix first.",
    errorCode: "FLOW_INVALID",
    details: { issues },
  });

/** What `engage_my_flow_journey` returns. */
interface JourneyRow {
  status: JourneyInput["state"]["status"];
  state: Omit<JourneyInput["state"], "status">;
  graph: FlowGraph;
  steps: JourneyInput["steps"];
  grants: JourneyInput["grants"];
}

@Injectable()
export class FlowsService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  /** The node library and templates. Plain data: no handlers or schemas leave the server. */
  catalogue() {
    return {
      nodes: catalogue(defaultRegistry),
      templates: flowTemplates.map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description,
        graph: t.graph,
      })),
    };
  }

  validate(graph: unknown, forPublish: boolean) {
    const result = validateFlow(graph, { forPublish });
    return { ok: result.ok, issues: result.issues };
  }

  /**
   * The signed-in participant's own journey in a campaign, as plain progress: what to do next,
   * milestones reached and the closing message. Internal steps and the graph never leave the
   * server. `journey` is null when the campaign has no flow or the caller hasn't joined.
   */
  async myJourney(user: AuthUser, campaignId: string): Promise<{ journey: JourneyView | null }> {
    const row = await withTenant(this.database.db, { userId: user.id }, async (tx) => {
      const r = await tx.execute<{ j: JourneyRow | null }>(
        sql`select public.engage_my_flow_journey(${campaignId}::uuid) as j`,
      );
      return r.rows[0]?.j ?? null;
    });
    if (!row) return { journey: null };
    return {
      journey: journeyView({
        graph: row.graph,
        state: { ...row.state, status: row.status },
        steps: row.steps,
        grants: row.grants,
      }),
    };
  }

  async get(user: AuthUser, tenant: TenantAccess, campaignId: string): Promise<FlowView> {
    return this.tx(user, tenant, async (tx) => {
      await this.campaign(tx, tenant, campaignId);
      return this.view(tx, campaignId);
    });
  }

  /** Saves the draft. Drafts may have errors (work in progress) but must be well-formed. */
  async save(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    campaignId: string,
    revision: number,
    graph: unknown,
  ): Promise<FlowView> {
    const result = validateFlow(graph);
    if (!result.graph) throw invalidGraph(result.issues);
    return this.tx(user, tenant, async (tx) => {
      const campaign = await this.campaign(tx, tenant, campaignId, true);
      if (campaign.lifecycle === "archived") {
        throw new ConflictException({
          message: "Archived campaigns can't be edited.",
          errorCode: "INVALID_STATUS_TRANSITION",
        });
      }
      const [current] = await tx
        .select()
        .from(campaignFlows)
        .where(eq(campaignFlows.campaignId, campaignId))
        .for("update");
      const currentRevision = current?.revision ?? 0;
      if (currentRevision !== revision) {
        throw new ConflictException({
          message: "Someone else saved this flow. Reload to see their changes.",
          errorCode: "FLOW_REVISION_CONFLICT",
        });
      }
      if (!current) {
        await tx.insert(campaignFlows).values({
          organizationId: tenant.organizationId,
          campaignId,
          graph: result.graph,
          updatedBy: user.id,
        });
      } else {
        await tx
          .update(campaignFlows)
          .set({ graph: result.graph, revision: currentRevision + 1, updatedBy: user.id })
          .where(eq(campaignFlows.campaignId, campaignId));
      }
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "campaign_flow.saved",
        targetType: "campaign",
        targetId: campaignId,
        eventMetadata: { revision: currentRevision + 1, nodes: result.graph!.nodes.length },
      });
      return this.view(tx, campaignId);
    });
  }

  /** Publishes the reviewed draft as a new immutable version. Running journeys keep theirs. */
  async publish(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    campaignId: string,
    revision: number,
  ): Promise<FlowView & { version: number }> {
    return this.tx(user, tenant, async (tx) => {
      const campaign = await this.campaign(tx, tenant, campaignId, true);
      if (campaign.lifecycle === "archived") {
        throw new ConflictException({
          message: "Archived campaigns can't be published.",
          errorCode: "INVALID_STATUS_TRANSITION",
        });
      }
      const [flow] = await tx
        .select()
        .from(campaignFlows)
        .where(eq(campaignFlows.campaignId, campaignId))
        .for("update");
      if (!flow) throw new NotFoundException("Save the flow before publishing it.");
      if (flow.revision !== revision) {
        throw new ConflictException({
          message: "The flow changed since you reviewed it. Reload and publish again.",
          errorCode: "FLOW_REVISION_CONFLICT",
        });
      }
      const result = validateFlow(flow.graph, { forPublish: true });
      if (!result.ok || !result.graph) throw invalidGraph(result.issues);

      const [latest] = await tx
        .select({
          version: campaignFlowVersions.version,
          draftRevision: campaignFlowVersions.draftRevision,
        })
        .from(campaignFlowVersions)
        .where(eq(campaignFlowVersions.campaignId, campaignId))
        .orderBy(desc(campaignFlowVersions.version))
        .limit(1);
      if (latest?.draftRevision === revision && flow.publishedVersion === latest.version) {
        throw new ConflictException({
          message: "This version is already live.",
          errorCode: "FLOW_ALREADY_PUBLISHED",
        });
      }
      const version = (latest?.version ?? 0) + 1;
      await tx.insert(campaignFlowVersions).values({
        organizationId: tenant.organizationId,
        campaignId,
        version,
        graph: result.graph,
        draftRevision: revision,
        publishedBy: user.id,
      });
      await tx
        .update(campaignFlows)
        .set({ publishedVersion: version })
        .where(eq(campaignFlows.campaignId, campaignId));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "campaign_flow.published",
        targetType: "campaign",
        targetId: campaignId,
        eventMetadata: { version, revision },
      });
      return { ...(await this.view(tx, campaignId)), version };
    });
  }

  async versions(
    user: AuthUser,
    tenant: TenantAccess,
    campaignId: string,
  ): Promise<FlowVersionSummary[]> {
    return this.tx(user, tenant, async (tx) => {
      await this.campaign(tx, tenant, campaignId);
      const rows = await tx
        .select({
          version: campaignFlowVersions.version,
          draftRevision: campaignFlowVersions.draftRevision,
          publishedBy: campaignFlowVersions.publishedBy,
          createdAt: campaignFlowVersions.createdAt,
        })
        .from(campaignFlowVersions)
        .where(eq(campaignFlowVersions.campaignId, campaignId))
        .orderBy(desc(campaignFlowVersions.version));
      return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
    });
  }

  async version(user: AuthUser, tenant: TenantAccess, campaignId: string, version: number) {
    return this.tx(user, tenant, async (tx) => {
      await this.campaign(tx, tenant, campaignId);
      const [row] = await tx
        .select()
        .from(campaignFlowVersions)
        .where(
          and(
            eq(campaignFlowVersions.campaignId, campaignId),
            eq(campaignFlowVersions.version, version),
          ),
        );
      if (!row) throw new NotFoundException("Flow version not found.");
      return {
        version: row.version,
        draftRevision: row.draftRevision,
        graph: row.graph as FlowGraph,
        createdAt: row.createdAt.toISOString(),
      };
    });
  }

  /**
   * Journey counts by status and, per step, how many journeys are waiting there and how many
   * passed or ended there. Row-level security limits this to managers and analysts; others
   * see zeros.
   */
  async stats(user: AuthUser, tenant: TenantAccess, campaignId: string) {
    return this.tx(user, tenant, async (tx) => {
      await this.campaign(tx, tenant, campaignId);
      const byStatus = await tx
        .select({ status: flowRuns.status, n: count() })
        .from(flowRuns)
        .where(
          and(
            eq(flowRuns.organizationId, tenant.organizationId),
            eq(flowRuns.campaignId, campaignId),
          ),
        )
        .groupBy(flowRuns.status);
      const waiting = await tx
        .select({ nodeId: sql<string>`${flowRuns.state} ->> 'nodeId'`, n: count() })
        .from(flowRuns)
        .where(
          and(
            eq(flowRuns.organizationId, tenant.organizationId),
            eq(flowRuns.campaignId, campaignId),
            eq(flowRuns.status, "waiting"),
          ),
        )
        .groupBy(sql`${flowRuns.state} ->> 'nodeId'`);
      const steps = await tx
        .select({
          nodeId: flowRunSteps.nodeId,
          outcome: flowRunSteps.outcome,
          runs: sql<number>`count(distinct ${flowRunSteps.runId})::int`,
        })
        .from(flowRunSteps)
        .innerJoin(
          flowRuns,
          and(
            eq(flowRuns.organizationId, flowRunSteps.organizationId),
            eq(flowRuns.id, flowRunSteps.runId),
          ),
        )
        .where(
          and(
            eq(flowRuns.organizationId, tenant.organizationId),
            eq(flowRuns.campaignId, campaignId),
          ),
        )
        .groupBy(flowRunSteps.nodeId, flowRunSteps.outcome);

      const nodes: Record<
        string,
        { waiting: number; passed: number; completed: number; failed: number }
      > = {};
      const node = (id: string) =>
        (nodes[id] ??= { waiting: 0, passed: 0, completed: 0, failed: 0 });
      for (const w of waiting) if (w.nodeId) node(w.nodeId).waiting = w.n;
      for (const s of steps) {
        if (s.outcome === "passed" || s.outcome === "completed" || s.outcome === "failed") {
          node(s.nodeId)[s.outcome] = Number(s.runs);
        }
      }
      const status = Object.fromEntries(byStatus.map((r) => [r.status, r.n]));
      return {
        measured: true,
        journeys: {
          total: byStatus.reduce((a, r) => a + r.n, 0),
          active: (status.active ?? 0) + (status.waiting ?? 0),
          completed: status.completed ?? 0,
          failed: status.failed ?? 0,
        },
        nodes,
      };
    });
  }

  /* ---------- helpers ---------- */

  private async view(tx: Transaction, campaignId: string): Promise<FlowView> {
    const [flow] = await tx
      .select()
      .from(campaignFlows)
      .where(eq(campaignFlows.campaignId, campaignId));
    const graph = (flow?.graph as FlowGraph | undefined) ?? starterFlow();
    const draft = validateFlow(graph);
    const publish = validateFlow(graph, { forPublish: true });
    let hasUnpublishedChanges = true;
    if (flow?.publishedVersion) {
      const [published] = await tx
        .select({ draftRevision: campaignFlowVersions.draftRevision })
        .from(campaignFlowVersions)
        .where(
          and(
            eq(campaignFlowVersions.campaignId, campaignId),
            eq(campaignFlowVersions.version, flow.publishedVersion),
          ),
        );
      hasUnpublishedChanges = published?.draftRevision !== flow.revision;
    }
    return {
      campaignId,
      revision: flow?.revision ?? 0,
      publishedVersion: flow?.publishedVersion ?? null,
      hasUnpublishedChanges,
      graph: draft.graph ?? graph,
      // Publish-level issues, so the editor shows what blocks publishing.
      issues: publish.issues,
      publishable: publish.ok && !!flow,
      updatedAt: flow?.updatedAt.toISOString() ?? null,
    };
  }

  private async campaign(tx: Transaction, tenant: TenantAccess, id: string, lock = false) {
    const query = tx
      .select({ id: campaigns.id, lifecycle: campaigns.lifecycle })
      .from(campaigns)
      .where(and(eq(campaigns.organizationId, tenant.organizationId), eq(campaigns.id, id)));
    const [row] = lock ? await query.for("update") : await query;
    if (!row) throw new NotFoundException("Campaign not found.");
    return row;
  }

  private tx<T>(user: AuthUser, tenant: TenantAccess, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      fn,
    );
  }
}
