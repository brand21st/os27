import { createHash, randomBytes, randomInt } from "node:crypto";
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  customerAttributes,
  customers,
  flowMessages,
  flowWebhookRequests,
  flowCodes,
  flowFormResponses,
  flowGamePlays,
  flowLocationChecks,
  flowRewardGrants,
  rewardClaims,
  rewards,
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
  checkResponse,
  defaultRegistry,
  drawPrize,
  isFormStep,
  isGameStep,
  MAX_ACCURACY_METERS,
  type Prize,
  notStartedView,
  publicForm,
  type FlowGraph,
  type FlowIssue,
  flowTemplates,
  type JourneyInput,
  type JourneyView,
  journeyView,
  starterFlow,
  validateFlow,
} from "@engage/flows";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import {
  type AuthUser,
  hasPermission,
  type RequestMeta,
  type TenantAccess,
} from "../auth/auth.types.js";
import { recordChange } from "../common/changes.js";

const invalidWebhookKey = () =>
  new UnauthorizedException({
    message: 'Send the journey\'s webhook key as "Authorization: Bearer <key>".',
    errorCode: "FLOW_WEBHOOK_KEY_INVALID",
  });

/**
 * What an AI step chose and why (phase 6), for the journey timeline. Only these keys leave the
 * step detail; the reason was written by the AI from non-identifying facts.
 */
function aiChoice(nodeType: string, detail: unknown) {
  if (!nodeType.startsWith("ai.") || !detail || typeof detail !== "object") return null;
  const d = detail as Record<string, unknown>;
  if (typeof d.option !== "string") return null;
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  return {
    option: d.option,
    by: d.by === "ai" ? ("ai" as const) : ("fallback" as const),
    reason: str(d.reason),
    fallbackReason: str(d.fallbackReason),
    model: str(d.model),
  };
}
import { DATABASE } from "../database/database.tokens.js";
import type { JourneyWebhookBody, ListFlowRunsQuery } from "./flows.schemas.js";

/** What a journey webhook call did (see engage_flow_webhook). */
/** What happened to a coupon code sent with a purchase (phase 9). */
export type WebhookCouponResult = "redeemed" | "not_found" | "below_min_spend";

export type JourneyWebhookStatus =
  | "started"
  | "recorded"
  | "already_started"
  | "duplicate"
  | "not_participant"
  | "wrong_trigger"
  | "not_live"
  | "invalid_key";

/** The webhook key of a campaign's journey, without the key itself. */
export interface WebhookKeyView {
  configured: boolean;
  /** Last four characters, to tell keys apart. */
  hint: string | null;
  createdAt: string | null;
  /** Path under the API base URL that receives calls. */
  path: string;
}

/** A campaign's webhook signing secret, without the secret itself (phase 10). */
export interface SigningSecretView {
  configured: boolean;
  /** Last four characters, to tell secrets apart. */
  hint: string | null;
  createdAt: string | null;
}

/**
 * "Webhook request" steps sign with the campaign's secret, so a flow that has them can't be
 * published without one (the calls would all fail).
 */
async function signingSecretIssues(
  tx: Transaction,
  campaignId: string,
  graph: FlowGraph,
): Promise<FlowIssue[]> {
  const hooks = graph.nodes.filter((n) => n.type === "automation.webhook_request");
  if (!hooks.length) return [];
  const r = await tx.execute<{ s: { configured: boolean } | null }>(
    sql`select public.engage_flow_signing_secret(${campaignId}::uuid) as s`,
  );
  if (r.rows[0]?.s?.configured) return [];
  return hooks.map((n) => ({
    level: "error" as const,
    code: "NODE_CHECK" as const,
    message: "Create the campaign's signing secret (in this step's settings) before publishing.",
    nodeId: n.id,
  }));
}

const hashKey = (key: string) => createHash("sha256").update(key, "utf8").digest("hex");
const webhookPath = (campaignId: string) => `/public/journeys/${campaignId}/webhook`;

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

type StepCounts = { waiting: number; passed: number; completed: number; failed: number };

/** What `engage_flow_insights` returns, plus `measured`. */
export interface FlowInsights {
  measured: true;
  journeys: { total: number; active: number; completed: number; failed: number };
  nodes: Record<string, StepCounts>;
  messages: Record<
    string,
    {
      queued: number;
      sent: number;
      failed: number;
      skipped: number;
      optedOut: number;
      testOnly: number;
    }
  >;
  /** `redeemed`: of the unlocked rewards, how many were redeemed (phase 9). */
  rewards: Record<string, { unlocked: number; unavailable: number; redeemed?: number }>;
  /** "Generate code" steps: codes created (phase 9). */
  codes?: Record<string, number>;
  /** Revenue recorded by "Track revenue" steps, per currency (phase 9). Never converted. */
  revenue?: { currency: string; amount: number; journeys: number }[];
  /** A/B test steps: journeys assigned to each variant path and how many of them completed. */
  variants: Record<string, Record<string, { entered: number; completed: number }>>;
  /**
   * AI steps (phase 6): per option, journeys that took it, how many completed, and how many of
   * those choices the AI made (the rest were fallbacks).
   */
  ai?: Record<string, Record<string, { entered: number; completed: number; byAi: number }>>;
  /** Named engagements recorded by "Track engagement" steps: journeys per name (phase 10). */
  engagement?: { name: string; journeys: number }[];
  /** "Webhook request" steps: calls delivered, failed and still being tried (phase 10). */
  webhooks?: Record<string, { delivered: number; failed: number; pending: number }>;
  /**
   * Form steps (phase 11): answers, quiz passes and average score, and counts of closed
   * answers keyed `question=value` (never free text).
   */
  forms?: Record<
    string,
    { responses: number; passed: number; avgScore: number | null; tally: Record<string, number> }
  >;
  /** Journeys started from the tracked link (phase 11). */
  linkClicks?: number;
  /** Game steps (phase 12): plays, plays without a prize, and prizes won per prize id. */
  games?: Record<string, { plays: number; lost: number; prizes: Record<string, number> }>;
  /** Location checks (phase 12): nearby and not nearby. */
  locations?: Record<string, { near: number; far: number }>;
}

export interface SegmentStats {
  /** Groups smaller than this are suppressed. */
  minGroup: number;
  items: {
    segmentId: string;
    name: string;
    suppressed: boolean;
    journeys: number | null;
    completed: number | null;
  }[];
}

/** An answer as text for the journey detail. */
function answerText(value: unknown): string {
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}

/** A participant's name, or a stable short label when they didn't give one. */
function participantLabel(name: string | null, customerId: string) {
  return name?.trim() || `Participant ${customerId.slice(0, 4).toUpperCase()}`;
}

/** What `engage_my_flow_journey` returns. */
type JourneyRow =
  | {
      status: JourneyInput["state"]["status"];
      state: Omit<JourneyInput["state"], "status">;
      version: number;
      graph: FlowGraph;
      steps: JourneyInput["steps"];
      grants: JourneyInput["grants"];
      codes?: JourneyInput["codes"];
      responses?: JourneyInput["responses"];
    }
  /** Joined, no journey yet (phase 11): the live flow, to show a start form. */
  | { status: "not_started"; version: number; graph: FlowGraph; answered: boolean };

const formNotOpen = () =>
  new ConflictException({
    message: "This form isn't open any more. Reload the page to see your next step.",
    errorCode: "FORM_NOT_OPEN",
  });

const notJoined = () =>
  new NotFoundException({ message: "Join the campaign first.", errorCode: "FORM_NOT_JOINED" });

const stepNotOpen = () =>
  new ConflictException({
    message: "This step isn't open any more. Reload the page to see your next step.",
    errorCode: "STEP_NOT_OPEN",
  });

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
    const row = await this.myJourneyRow(user, campaignId);
    if (!row) return { journey: null };
    if (row.status === "not_started") {
      // A start form already sent: the worker opens the journey in a moment.
      if (row.answered) {
        return {
          journey: {
            status: "in_progress",
            next: { title: "Getting your journey ready" },
            milestones: [],
            thankYou: null,
            redirect: null,
          },
        };
      }
      return { journey: notStartedView(row.graph) };
    }
    return {
      journey: journeyView({
        graph: row.graph,
        state: { ...row.state, status: row.status },
        steps: row.steps,
        grants: row.grants,
        codes: row.codes ?? [],
        responses: row.responses ?? [],
      }),
    };
  }

  private async myJourneyRow(user: AuthUser, campaignId: string) {
    return withTenant(this.database.db, { userId: user.id }, async (tx) => {
      const r = await tx.execute<{ j: JourneyRow | null }>(
        sql`select public.engage_my_flow_journey(${campaignId}::uuid) as j`,
      );
      return r.rows[0]?.j ?? null;
    });
  }

  /**
   * The participant answers the form their journey waits at, or the start form (phase 11).
   * Answers are checked and quizzes scored here; the database checks again that the step is
   * still open, stores the answer once and moves the journey on.
   */
  async answer(
    user: AuthUser,
    campaignId: string,
    nodeId: string,
    answers: Record<string, unknown>,
  ): Promise<{ status: "recorded"; score?: number; total?: number }> {
    const row = await this.myJourneyRow(user, campaignId);
    if (!row) throw notJoined();
    const node = row.graph.nodes.find((n) => n.id === nodeId);
    const open =
      !!node &&
      isFormStep(node.type) &&
      (row.status === "not_started"
        ? node.type === "trigger.form_submission" && !row.answered
        : row.status === "waiting" && row.state.nodeId === nodeId);
    if (!node || !open) throw formNotOpen();
    const checked = checkResponse(node, answers);
    if (!checked.ok) {
      throw new UnprocessableEntityException({
        message: "Check your answers.",
        errorCode: "FORM_INVALID",
        details: { errors: checked.errors },
      });
    }
    const r = await withTenant(this.database.db, { userId: user.id }, async (tx) => {
      const res = await tx.execute<{ r: { status: string } }>(
        sql`select public.engage_flow_submit_form(${campaignId}::uuid, ${nodeId}, ${row.version}::int,
          ${JSON.stringify(checked.answers)}::jsonb, array(select jsonb_array_elements_text(${JSON.stringify(checked.tally)}::jsonb)), ${checked.port},
          ${checked.score}::int, ${checked.total}::int, ${JSON.stringify(checked.saves)}::jsonb,
          ${checked.contact.name ?? null}::text, ${checked.contact.phone ?? null}::text) as r`,
      );
      return res.rows[0]!.r;
    });
    switch (r.status) {
      case "recorded":
        return node.type === "engagement.quiz" && node.config.showScore === true
          ? { status: "recorded", score: checked.score!, total: checked.total! }
          : { status: "recorded" };
      case "duplicate":
        throw new ConflictException({
          message: "You've already answered this.",
          errorCode: "FORM_ALREADY_ANSWERED",
        });
      case "not_joined":
        throw notJoined();
      default:
        throw formNotOpen();
    }
  }

  /**
   * The participant plays the spin-the-wheel or scratch card their journey waits at (phase 12).
   * The prize is drawn here with server-side randomness; the database enforces stock (a prize
   * that has run out becomes "no prize"), records the play once and moves the journey on.
   */
  async play(
    user: AuthUser,
    campaignId: string,
    nodeId: string,
  ): Promise<{ status: "recorded"; won: boolean; prize: string | null }> {
    const row = await this.myJourneyRow(user, campaignId);
    if (!row) throw notJoined();
    const node = row.graph.nodes.find((n) => n.id === nodeId);
    if (
      !node ||
      !isGameStep(node.type) ||
      row.status !== "waiting" ||
      row.state.nodeId !== nodeId
    ) {
      throw stepNotOpen();
    }
    const prizes = Array.isArray(node.config.prizes) ? (node.config.prizes as Prize[]) : [];
    const prize = drawPrize(prizes, randomInt(100));
    const r = await withTenant(this.database.db, { userId: user.id }, async (tx) => {
      const res = await tx.execute<{
        r: { status: string; port?: string; prize?: string | null };
      }>(
        sql`select public.engage_flow_play_game(${campaignId}::uuid, ${nodeId}, ${row.version}::int,
          ${prize?.id ?? null}::text) as r`,
      );
      return res.rows[0]!.r;
    });
    switch (r.status) {
      case "recorded":
        return { status: "recorded", won: !!r.prize, prize: r.prize ?? null };
      case "duplicate":
        throw new ConflictException({
          message: "You've already played this.",
          errorCode: "GAME_ALREADY_PLAYED",
        });
      case "not_joined":
        throw notJoined();
      default:
        throw stepNotOpen();
    }
  }

  /**
   * The participant shares their position for the location check their journey waits at
   * (phase 12). The database computes the distance to the step's checkpoints and keeps only the
   * result; the position is not stored or logged.
   */
  async checkLocation(
    user: AuthUser,
    campaignId: string,
    body: { nodeId: string; latitude: number; longitude: number; accuracy: number },
  ): Promise<{ status: "near" | "far"; distance?: number }> {
    if (body.accuracy > MAX_ACCURACY_METERS) {
      throw new UnprocessableEntityException({
        message: "Your location isn't precise enough. Turn on precise location and try again.",
        errorCode: "LOCATION_INACCURATE",
      });
    }
    const row = await this.myJourneyRow(user, campaignId);
    if (!row) throw notJoined();
    const node = row.graph.nodes.find((n) => n.id === body.nodeId);
    if (
      !node ||
      node.type !== "condition.location" ||
      row.status !== "waiting" ||
      row.state.nodeId !== body.nodeId
    ) {
      throw stepNotOpen();
    }
    const r = await withTenant(this.database.db, { userId: user.id }, async (tx) => {
      const res = await tx.execute<{
        r: { status: string; port?: "near" | "far"; distance?: number };
      }>(
        sql`select public.engage_flow_check_location(${campaignId}::uuid, ${body.nodeId},
          ${row.version}::int, ${body.latitude}::float8, ${body.longitude}::float8) as r`,
      );
      return res.rows[0]!.r;
    });
    switch (r.status) {
      case "recorded":
        return { status: r.port! };
      case "far":
        return { status: "far", distance: r.distance };
      case "duplicate":
        throw new ConflictException({
          message: "You've already checked in here.",
          errorCode: "LOCATION_ALREADY_CHECKED",
        });
      case "no_places":
        throw new ConflictException({
          message: "This check isn't set up yet. Please try again later.",
          errorCode: "LOCATION_NO_PLACES",
        });
      case "not_joined":
        throw notJoined();
      default:
        throw stepNotOpen();
    }
  }

  /**
   * The participant opened the campaign's tracked link (phase 11). Starts their journey when
   * it begins with "Link click"; `url` is where to send them (null: the campaign page).
   */
  async linkClick(user: AuthUser, campaignId: string) {
    const r = await withTenant(this.database.db, { userId: user.id }, async (tx) => {
      const res = await tx.execute<{
        r: {
          status: "started" | "already_started" | "not_link" | "not_joined";
          url: string | null;
        };
      }>(sql`select public.engage_flow_link_click(${campaignId}::uuid) as r`);
      return res.rows[0]!.r;
    });
    return { status: r.status, url: r.url ?? null };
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
      const secretIssues = await signingSecretIssues(tx, campaignId, result.graph);
      if (secretIssues.length) throw invalidGraph(secretIssues);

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
  /**
   * Aggregate journey results: journeys by status and, per step, how many passed, are waiting,
   * finished or failed, plus messages and rewards per step. Counts only; sponsors may read it.
   */
  async stats(user: AuthUser, tenant: TenantAccess, campaignId: string): Promise<FlowInsights> {
    return this.tx(user, tenant, async (tx) => {
      await this.campaign(tx, tenant, campaignId);
      const r = await tx.execute<{ i: Omit<FlowInsights, "measured"> | null }>(
        sql`select public.engage_flow_insights(${campaignId}::uuid) as i`,
      );
      const insights = r.rows[0]?.i;
      if (!insights) {
        throw new ForbiddenException({
          message: "You can't see this campaign's journey results.",
          errorCode: "FLOW_INSIGHTS_FORBIDDEN",
        });
      }
      return { measured: true, ...insights };
    });
  }

  /**
   * Journeys and completions per active customer segment (membership as of now). Groups under
   * five journeys are suppressed by the database. Counts only; sponsors may read it.
   */
  async segmentStats(user: AuthUser, tenant: TenantAccess, campaignId: string) {
    return this.tx(user, tenant, async (tx) => {
      await this.campaign(tx, tenant, campaignId);
      const r = await tx.execute<{ i: SegmentStats | null }>(
        sql`select public.engage_flow_segment_insights(${campaignId}::uuid) as i`,
      );
      const result = r.rows[0]?.i;
      if (!result) {
        throw new ForbiddenException({
          message: "You can't see this campaign's journey results.",
          errorCode: "FLOW_INSIGHTS_FORBIDDEN",
        });
      }
      return result;
    });
  }

  /** Individual journeys, most recent activity first. Campaign managers and analysts only. */
  async runs(user: AuthUser, tenant: TenantAccess, campaignId: string, query: ListFlowRunsQuery) {
    this.canSeeJourneys(tenant);
    return this.tx(user, tenant, async (tx) => {
      await this.campaign(tx, tenant, campaignId);
      const rows = await tx
        .select({
          id: flowRuns.id,
          status: flowRuns.status,
          nodeId: sql<string | null>`${flowRuns.state} ->> 'nodeId'`,
          flowVersion: flowRuns.flowVersion,
          customerId: flowRuns.customerId,
          customerName: customers.displayName,
          startedAt: flowRuns.startedAt,
          updatedAt: flowRuns.updatedAt,
          endedAt: flowRuns.endedAt,
        })
        .from(flowRuns)
        .leftJoin(
          customers,
          and(
            eq(customers.organizationId, flowRuns.organizationId),
            eq(customers.id, flowRuns.customerId),
          ),
        )
        .where(
          and(
            eq(flowRuns.organizationId, tenant.organizationId),
            eq(flowRuns.campaignId, campaignId),
            query.status ? eq(flowRuns.status, query.status) : undefined,
            query.before ? lt(flowRuns.updatedAt, new Date(query.before)) : undefined,
          ),
        )
        .orderBy(desc(flowRuns.updatedAt), desc(flowRuns.id))
        .limit(query.limit + 1);
      const page = rows.slice(0, query.limit);
      return {
        items: page.map((r) => ({
          id: r.id,
          status: r.status,
          nodeId: r.nodeId,
          flowVersion: r.flowVersion,
          customer: { id: r.customerId, label: participantLabel(r.customerName, r.customerId) },
          startedAt: r.startedAt.toISOString(),
          updatedAt: r.updatedAt.toISOString(),
          endedAt: r.endedAt?.toISOString() ?? null,
        })),
        nextBefore: rows.length > query.limit ? page.at(-1)!.updatedAt.toISOString() : null,
      };
    });
  }

  /** One journey: its step log, messages (without addresses or text) and rewards. */
  async run(user: AuthUser, tenant: TenantAccess, campaignId: string, runId: string) {
    this.canSeeJourneys(tenant);
    return this.tx(user, tenant, async (tx) => {
      await this.campaign(tx, tenant, campaignId);
      const [run] = await tx
        .select({
          id: flowRuns.id,
          status: flowRuns.status,
          nodeId: sql<string | null>`${flowRuns.state} ->> 'nodeId'`,
          flowVersion: flowRuns.flowVersion,
          customerId: flowRuns.customerId,
          participationId: flowRuns.participationId,
          customerName: customers.displayName,
          lastError: flowRuns.lastError,
          startedAt: flowRuns.startedAt,
          updatedAt: flowRuns.updatedAt,
          endedAt: flowRuns.endedAt,
        })
        .from(flowRuns)
        .leftJoin(
          customers,
          and(
            eq(customers.organizationId, flowRuns.organizationId),
            eq(customers.id, flowRuns.customerId),
          ),
        )
        .where(
          and(
            eq(flowRuns.organizationId, tenant.organizationId),
            eq(flowRuns.campaignId, campaignId),
            eq(flowRuns.id, runId),
          ),
        );
      if (!run) throw new NotFoundException("Journey not found.");
      const steps = await tx
        .select({
          seq: flowRunSteps.seq,
          nodeId: flowRunSteps.nodeId,
          nodeType: flowRunSteps.nodeType,
          outcome: flowRunSteps.outcome,
          port: flowRunSteps.port,
          detail: flowRunSteps.detail,
          at: flowRunSteps.createdAt,
        })
        .from(flowRunSteps)
        .where(
          and(
            eq(flowRunSteps.organizationId, tenant.organizationId),
            eq(flowRunSteps.runId, runId),
          ),
        )
        .orderBy(flowRunSteps.seq)
        .limit(500);
      const messages = await tx
        .select({
          nodeId: flowMessages.nodeId,
          channel: flowMessages.channel,
          status: flowMessages.status,
          skipReason: flowMessages.skipReason,
          provider: flowMessages.provider,
          attempts: flowMessages.attempts,
          lastError: flowMessages.lastError,
          sentAt: flowMessages.sentAt,
        })
        .from(flowMessages)
        .where(
          and(
            eq(flowMessages.organizationId, tenant.organizationId),
            eq(flowMessages.runId, runId),
          ),
        );
      const grants = await tx
        .select({
          nodeId: flowRewardGrants.nodeId,
          status: flowRewardGrants.status,
          reason: flowRewardGrants.reason,
          rewardId: flowRewardGrants.rewardId,
          rewardName: rewards.name,
          claimStatus: rewardClaims.status,
        })
        .from(flowRewardGrants)
        .leftJoin(
          rewards,
          and(
            eq(rewards.organizationId, flowRewardGrants.organizationId),
            eq(rewards.id, flowRewardGrants.rewardId),
          ),
        )
        .leftJoin(
          rewardClaims,
          and(
            eq(rewardClaims.organizationId, flowRewardGrants.organizationId),
            eq(rewardClaims.id, flowRewardGrants.claimId),
          ),
        )
        .where(
          and(
            eq(flowRewardGrants.organizationId, tenant.organizationId),
            eq(flowRewardGrants.runId, runId),
          ),
        );
      const codes = await tx
        .select({ nodeId: flowCodes.nodeId, code: flowCodes.code, createdAt: flowCodes.createdAt })
        .from(flowCodes)
        .where(and(eq(flowCodes.organizationId, tenant.organizationId), eq(flowCodes.runId, runId)))
        .orderBy(flowCodes.seq);
      // Outcomes only: the address and the body sent are not shown here.
      const webhooks = await tx
        .select({
          nodeId: flowWebhookRequests.nodeId,
          event: flowWebhookRequests.event,
          status: flowWebhookRequests.status,
          attempts: flowWebhookRequests.attempts,
          responseStatus: flowWebhookRequests.responseStatus,
          lastError: flowWebhookRequests.lastError,
          createdAt: flowWebhookRequests.createdAt,
          completedAt: flowWebhookRequests.completedAt,
        })
        .from(flowWebhookRequests)
        .where(
          and(
            eq(flowWebhookRequests.organizationId, tenant.organizationId),
            eq(flowWebhookRequests.runId, runId),
          ),
        );
      // Profile fields; empty for members without customers.read (row-level security).
      const attributes = await tx
        .select({ key: customerAttributes.key, value: customerAttributes.value })
        .from(customerAttributes)
        .where(
          and(
            eq(customerAttributes.organizationId, tenant.organizationId),
            eq(customerAttributes.customerId, run.customerId),
          ),
        )
        .orderBy(customerAttributes.key);
      // Form answers (phase 11), labelled from the version they were given on. Empty for
      // members without customers.read (row-level security).
      const responses = await tx
        .select({
          nodeId: flowFormResponses.nodeId,
          nodeType: flowFormResponses.nodeType,
          flowVersion: flowFormResponses.flowVersion,
          answers: flowFormResponses.answers,
          port: flowFormResponses.port,
          score: flowFormResponses.score,
          total: flowFormResponses.total,
          createdAt: flowFormResponses.createdAt,
        })
        .from(flowFormResponses)
        .where(
          and(
            eq(flowFormResponses.organizationId, tenant.organizationId),
            eq(flowFormResponses.participationId, run.participationId),
          ),
        )
        .orderBy(flowFormResponses.createdAt);
      // Game plays and location checks (phase 12), same rule.
      const plays = await tx
        .select({
          nodeId: flowGamePlays.nodeId,
          nodeType: flowGamePlays.nodeType,
          prizeLabel: flowGamePlays.prizeLabel,
          port: flowGamePlays.port,
          createdAt: flowGamePlays.createdAt,
        })
        .from(flowGamePlays)
        .where(
          and(
            eq(flowGamePlays.organizationId, tenant.organizationId),
            eq(flowGamePlays.participationId, run.participationId),
          ),
        );
      const checks = await tx
        .select({
          nodeId: flowLocationChecks.nodeId,
          port: flowLocationChecks.port,
          distanceM: flowLocationChecks.distanceM,
          createdAt: flowLocationChecks.createdAt,
        })
        .from(flowLocationChecks)
        .where(
          and(
            eq(flowLocationChecks.organizationId, tenant.organizationId),
            eq(flowLocationChecks.participationId, run.participationId),
          ),
        );
      const graphs = new Map<number, FlowGraph>();
      for (const v of new Set(responses.map((x) => x.flowVersion))) {
        const [g] = await tx
          .select({ graph: campaignFlowVersions.graph })
          .from(campaignFlowVersions)
          .where(
            and(
              eq(campaignFlowVersions.campaignId, campaignId),
              eq(campaignFlowVersions.version, v),
            ),
          );
        if (g) graphs.set(v, g.graph as FlowGraph);
      }
      return {
        id: run.id,
        status: run.status,
        nodeId: run.nodeId,
        flowVersion: run.flowVersion,
        customer: { id: run.customerId, label: participantLabel(run.customerName, run.customerId) },
        lastError: run.lastError,
        startedAt: run.startedAt.toISOString(),
        updatedAt: run.updatedAt.toISOString(),
        endedAt: run.endedAt?.toISOString() ?? null,
        steps: steps.map(({ detail, ...st }) => ({
          ...st,
          ai: aiChoice(st.nodeType, detail),
          at: st.at.toISOString(),
        })),
        messages: messages.map((m) => ({ ...m, sentAt: m.sentAt?.toISOString() ?? null })),
        rewards: grants.map((g) => ({
          nodeId: g.nodeId,
          status: g.status,
          reason: g.reason,
          reward: { id: g.rewardId, name: g.rewardName ?? "Deleted reward" },
          /** The claim's status (claimed, redeemed, expired, cancelled), when one was issued. */
          claim: g.claimStatus,
        })),
        codes: codes.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })),
        webhooks: webhooks.map((w) => ({
          ...w,
          createdAt: w.createdAt.toISOString(),
          completedAt: w.completedAt?.toISOString() ?? null,
        })),
        attributes,
        answers: [
          ...responses.map((x) => {
            const node = graphs.get(x.flowVersion)?.nodes.find((n) => n.id === x.nodeId);
            const form = node ? publicForm(node) : null;
            return {
              nodeId: x.nodeId,
              nodeType: x.nodeType,
              port: x.port,
              score: x.score,
              total: x.total,
              createdAt: x.createdAt.toISOString(),
              items: Object.entries(x.answers).map(([id, value]) => ({
                question: form?.questions.find((q) => q.id === id)?.label ?? id,
                value: answerText(value),
              })),
            };
          }),
          ...plays.map((x) => ({
            nodeId: x.nodeId,
            nodeType: x.nodeType,
            port: x.port,
            score: null,
            total: null,
            createdAt: x.createdAt.toISOString(),
            items: [{ question: "Prize", value: x.prizeLabel ?? "No prize" }],
          })),
          ...checks.map((x) => ({
            nodeId: x.nodeId,
            nodeType: "condition.location",
            port: x.port,
            score: null,
            total: null,
            createdAt: x.createdAt.toISOString(),
            items: [
              {
                question: "Location",
                value: `${x.port === "near" ? "Nearby" : "Not nearby"} (about ${x.distanceM} m from the nearest checkpoint)`,
              },
            ],
          })),
        ].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
      };
    });
  }

  /**
   * Starts the live journey (trigger.manual) for everyone who joined and hasn't started it, or
   * only for one segment's members. The worker starts each journey from the queued events.
   */
  async startManually(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    campaignId: string,
    segmentId: string | undefined,
  ): Promise<{ queued: number }> {
    return this.tx(user, tenant, async (tx) => {
      await this.campaign(tx, tenant, campaignId);
      const r = await tx.execute<{ n: number }>(
        sql`select public.engage_flow_start_manually(${campaignId}::uuid, ${segmentId ?? null}::uuid) as n`,
      );
      const queued = r.rows[0]?.n ?? 0;
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "campaign_flow.manual_start",
        targetType: "campaign",
        targetId: campaignId,
        eventMetadata: { segmentId: segmentId ?? null, queued },
      });
      return { queued };
    });
  }

  async webhookKey(
    user: AuthUser,
    tenant: TenantAccess,
    campaignId: string,
  ): Promise<WebhookKeyView> {
    return this.tx(user, tenant, async (tx) => {
      await this.campaign(tx, tenant, campaignId);
      const [flow] = await tx
        .select({
          hint: campaignFlows.webhookKeyHint,
          createdAt: campaignFlows.webhookKeyCreatedAt,
        })
        .from(campaignFlows)
        .where(eq(campaignFlows.campaignId, campaignId));
      return {
        configured: !!flow?.hint,
        hint: flow?.hint ?? null,
        createdAt: flow?.createdAt?.toISOString() ?? null,
        path: webhookPath(campaignId),
      };
    });
  }

  /**
   * Creates the campaign's webhook key, replacing any earlier one (calls with the old key stop
   * working at once). The key is returned only here; only its SHA-256 is stored.
   */
  async rotateWebhookKey(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    campaignId: string,
  ): Promise<WebhookKeyView & { key: string }> {
    return this.tx(user, tenant, async (tx) => {
      await this.campaign(tx, tenant, campaignId, true);
      const key = `whk_${randomBytes(32).toString("base64url")}`;
      const hint = key.slice(-4);
      const updated = await tx
        .update(campaignFlows)
        .set({
          webhookKeyHash: hashKey(key),
          webhookKeyHint: hint,
          webhookKeyCreatedAt: new Date(),
        })
        .where(eq(campaignFlows.campaignId, campaignId))
        .returning({ createdAt: campaignFlows.webhookKeyCreatedAt });
      if (!updated[0]) throw new NotFoundException("Save the flow before creating a webhook key.");
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "campaign_flow.webhook_key_created",
        targetType: "campaign",
        targetId: campaignId,
        eventMetadata: { hint },
      });
      return {
        key,
        configured: true,
        hint,
        createdAt: updated[0].createdAt!.toISOString(),
        path: webhookPath(campaignId),
      };
    });
  }

  async signingSecret(
    user: AuthUser,
    tenant: TenantAccess,
    campaignId: string,
  ): Promise<SigningSecretView> {
    return this.tx(user, tenant, async (tx) => {
      await this.campaign(tx, tenant, campaignId);
      const r = await tx.execute<{ s: SigningSecretView | null }>(
        sql`select public.engage_flow_signing_secret(${campaignId}::uuid) as s`,
      );
      const s = r.rows[0]?.s;
      return {
        configured: !!s?.configured,
        hint: s?.hint ?? null,
        createdAt: s?.createdAt ?? null,
      };
    });
  }

  /**
   * Creates the campaign's signing secret for "Webhook request" steps, replacing any earlier
   * one at once. The secret is returned only here.
   */
  async rotateSigningSecret(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    campaignId: string,
  ): Promise<SigningSecretView & { secret: string }> {
    return this.tx(user, tenant, async (tx) => {
      await this.campaign(tx, tenant, campaignId, true);
      const secret = `whsec_${randomBytes(32).toString("base64url")}`;
      const r = await tx.execute<{ s: SigningSecretView | null }>(
        sql`select public.engage_flow_rotate_signing_secret(${campaignId}::uuid, ${secret}) as s`,
      );
      const s = r.rows[0]?.s;
      if (!s) throw new NotFoundException("Campaign not found.");
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "campaign_flow.signing_secret_created",
        targetType: "campaign",
        targetId: campaignId,
        eventMetadata: { hint: s.hint },
      });
      return { secret, configured: true, hint: s.hint, createdAt: s.createdAt };
    });
  }

  /** A call to a journey webhook. No sign-in; the key is the proof. */
  async receiveWebhook(
    campaignId: string,
    authorization: string | undefined,
    body: JourneyWebhookBody,
  ): Promise<{ status: JourneyWebhookStatus; coupon?: WebhookCouponResult }> {
    const key = /^Bearer\s+(\S+)$/i.exec(authorization ?? "")?.[1];
    if (!key || key.length > 200) throw invalidWebhookKey();
    const r = await this.database.db.execute<{
      r: { status: JourneyWebhookStatus; trigger?: string; coupon?: WebhookCouponResult };
    }>(
      sql`select public.engage_flow_webhook(${campaignId}::uuid, ${hashKey(key)}, ${body.type},
        ${body.customerId ?? null}::uuid, ${body.email ?? null}, ${body.amount ?? null}::numeric,
        ${body.currency ?? null}, ${body.orderId ?? null}, ${body.couponCode ?? null}::text) as r`,
    );
    const { status, coupon } = r.rows[0]!.r;
    switch (status) {
      case "invalid_key":
        throw invalidWebhookKey();
      case "not_participant":
        throw new NotFoundException({
          message: "No one with that id or email has joined this campaign.",
          errorCode: "FLOW_WEBHOOK_NOT_PARTICIPANT",
        });
      case "not_live":
        throw new ConflictException({
          message: "This campaign or its journey isn't live.",
          errorCode: "FLOW_WEBHOOK_NOT_LIVE",
        });
      case "wrong_trigger":
        // Only plain start calls; purchases are recorded whatever the trigger (phase 9).
        throw new ConflictException({
          message:
            'This journey doesn\'t start from webhook calls. Change its trigger to "Webhook".',
          errorCode: "FLOW_WEBHOOK_WRONG_TRIGGER",
        });
      default:
        return coupon ? { status, coupon } : { status };
    }
  }

  /** One-click opt-out from a message link. No sign-in; the token is the proof. */
  async unsubscribe(token: string) {
    const r = await this.database.db.execute<{
      r: { channel: string; organization: string; alreadyOptedOut: boolean } | null;
    }>(sql`select public.engage_unsubscribe(${token}) as r`);
    const result = r.rows[0]?.r;
    if (!result) {
      throw new NotFoundException({
        message: "This unsubscribe link isn't valid.",
        errorCode: "UNSUBSCRIBE_LINK_INVALID",
      });
    }
    return result;
  }

  private canSeeJourneys(tenant: TenantAccess) {
    if (!hasPermission(tenant, "campaigns.manage") && !hasPermission(tenant, "analytics.read")) {
      throw new ForbiddenException({
        message: "Only campaign managers and analysts can see individual journeys.",
        errorCode: "FLOW_JOURNEYS_FORBIDDEN",
      });
    }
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
    const secretIssues = await signingSecretIssues(tx, campaignId, graph);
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
      issues: [...publish.issues, ...secretIssues],
      publishable: publish.ok && !secretIssues.length && !!flow,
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
