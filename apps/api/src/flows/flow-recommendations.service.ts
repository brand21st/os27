import { randomUUID } from "node:crypto";
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import {
  campaignFlows,
  campaignFlowVersions,
  campaigns,
  type DatabaseHandle,
  flowRecommendations,
  type Transaction,
  withTenant,
} from "@engage/database";
import { FlowGraph, graphForAi } from "@engage/flows";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { AiRateLimiter } from "../ai/ai-rate-limit.js";
import {
  AI_PROVIDER,
  type AiProvider,
  type AiToolRequest,
  aiFailed,
  aiUnavailable,
} from "../ai/ai.provider.js";
import {
  type AuthUser,
  hasPermission,
  type RequestMeta,
  type TenantAccess,
} from "../auth/auth.types.js";
import { recordChange } from "../common/changes.js";
import { DATABASE } from "../database/database.tokens.js";
import {
  buildMetrics,
  type FlowInsightsData,
  type LocationResult,
  type Metric,
  type MetricSet,
  type SegmentInsight,
} from "./flow-metrics.js";

export const RECOMMENDATION_KINDS = [
  "drop_off",
  "step",
  "message",
  "reward",
  "segment",
  "ab_test",
  "location",
  "retention",
] as const;
const CONFIDENCE = ["low", "medium", "high"] as const;
type Confidence = (typeof CONFIDENCE)[number];

/** Below this many journeys every recommendation is low confidence. */
export const MIN_JOURNEYS_FOR_CONFIDENCE = 30;
const MAX_RECOMMENDATIONS = 5;

const AiRecommendation = z.object({
  kind: z.enum(RECOMMENDATION_KINDS),
  title: z.string().trim().min(3).max(120),
  evidence: z.array(z.string().trim().min(1).max(200)).min(1).max(6),
  action: z.string().trim().min(3).max(600),
  expectedBenefit: z.string().trim().min(3).max(400),
  confidence: z.enum(CONFIDENCE),
  changeInstruction: z.string().trim().min(3).max(600).nullable().optional(),
});
type AiRecommendation = z.infer<typeof AiRecommendation>;
const AiRecommendations = z.object({
  recommendations: z.array(AiRecommendation).max(MAX_RECOMMENDATIONS),
});

const TOOL = {
  name: "submit_recommendations",
  description: "Submit your recommendations. This is the only way to answer.",
  parameters: {
    type: "object",
    additionalProperties: false,
    required: ["recommendations"],
    properties: {
      recommendations: {
        type: "array",
        maxItems: MAX_RECOMMENDATIONS,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["kind", "title", "evidence", "action", "expectedBenefit", "confidence"],
          properties: {
            kind: { type: "string", enum: [...RECOMMENDATION_KINDS] },
            title: { type: "string", maxLength: 120, description: "The finding, in a few words." },
            evidence: {
              type: "array",
              minItems: 1,
              maxItems: 6,
              items: { type: "string" },
              description: "Metric keys, exactly as given, that support this recommendation.",
            },
            action: { type: "string", maxLength: 600 },
            expectedBenefit: { type: "string", maxLength: 400 },
            confidence: { type: "string", enum: [...CONFIDENCE] },
            changeInstruction: {
              type: ["string", "null"],
              maxLength: 600,
              description:
                "One instruction for the flow-design assistant when the change can be made in the flow; null otherwise.",
            },
          },
        },
      },
    },
  },
};

const SYSTEM = `You analyse the results of a customer journey ("flow") in Engage OS, a platform for
local marketing campaigns such as festival treasure hunts and shop loyalty programmes. You answer
only by calling submit_recommendations.

Rules:
- Base every recommendation only on the metrics given. Cite the keys of the metrics that support
  it in "evidence" (1-6 keys, copied exactly). Never invent numbers or facts. The platform shows
  the real values next to your text.
- Look for: steps where many journeys stop (drop_off), steps or messages that perform poorly
  (step, message), rewards that unlock often or rarely (reward), segments that complete more or
  less often than average (segment), locations with few visits (location), chances to bring
  finishers back (retention), and A/B tests worth starting or concluding (ab_test).
- "action" says what to change, concretely and in plain language for a non-technical organiser.
- "expectedBenefit" is an estimate: what might improve and why. Never promise or guarantee a
  result; say "may", "could" or "likely".
- "confidence": high only with large numbers and a clear difference; low when numbers are small
  or the cause is unclear. For an A/B test, never exceed the confidence given in its metrics.
- "changeInstruction": when the change can be made in the flow editor, one short instruction
  for the flow-design assistant that names the step by its id (for example: Add an email step
  after "hunt" that reminds customers which shops are left). Use null for changes outside the
  flow, such as talking to a shop owner.
- At most ${MAX_RECOMMENDATIONS} recommendations, most useful first. Fewer is fine; if the data
  shows nothing worth changing, submit an empty list.
- The metrics are aggregate counts. You have no customer data and must not ask for any.`;

/** Words that present an estimate as a certainty. */
const PROMISE =
  /\bguarantee[sd]?\b|\bguaranteed\b|\bwill definitely\b|\bwill certainly\b|\bcertain to\b/i;

export interface RecommendationView {
  id: string;
  batchId: string;
  kind: (typeof RECOMMENDATION_KINDS)[number];
  title: string;
  evidence: Metric[];
  action: string;
  expectedBenefit: string;
  confidence: Confidence;
  changeInstruction: string | null;
  status: "open" | "applied" | "dismissed" | "superseded";
  model: string | null;
  flowVersion: number | null;
  periodStart: string | null;
  periodEnd: string;
  createdAt: string;
  decidedAt: string | null;
}

type Row = typeof flowRecommendations.$inferSelect;

/**
 * AI recommendations from a campaign's real, aggregate results. The model sees counts only and
 * must cite the metrics it relies on; the server replaces its citations with the true values.
 * Recommendations never change anything by themselves: applying one opens a proposed draft edit
 * for the organiser to review, and publishing stays a separate step.
 */
@Injectable()
export class FlowRecommendationsService {
  readonly #log = new Logger("FlowRecommendations");

  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(AI_PROVIDER) private readonly ai: AiProvider,
    private readonly limiter: AiRateLimiter,
  ) {}

  async list(user: AuthUser, tenant: TenantAccess, campaignId: string) {
    this.canRead(tenant);
    return this.tx(user, tenant, async (tx) => {
      await this.campaign(tx, tenant, campaignId);
      const rows = await tx
        .select()
        .from(flowRecommendations)
        .where(
          and(
            eq(flowRecommendations.organizationId, tenant.organizationId),
            eq(flowRecommendations.campaignId, campaignId),
            ne(flowRecommendations.status, "superseded"),
          ),
        )
        .orderBy(desc(flowRecommendations.createdAt))
        .limit(25);
      return {
        available: this.ai.available,
        canGenerate: hasPermission(tenant, "campaigns.manage"),
        recommendations: rows.map(toView),
      };
    });
  }

  async generate(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, campaignId: string) {
    // Checked before any database work so an unconfigured API answers fast.
    if (!this.ai.available) throw aiUnavailable();
    const input = await this.tx(user, tenant, (tx) => this.inputs(tx, tenant, campaignId));
    if (input.set.journeys === 0) {
      throw new ConflictException({
        message: "There are no journeys yet. Recommendations need real results to work from.",
        errorCode: "FLOW_NO_RESULTS",
      });
    }
    this.limiter.take(tenant.organizationId);
    const { items, model } = await this.ask(tenant, campaignId, input);

    const batchId = randomUUID();
    const periodEnd = new Date();
    return this.tx(user, tenant, async (tx) => {
      await tx
        .update(flowRecommendations)
        .set({ status: "superseded" })
        .where(
          and(
            eq(flowRecommendations.organizationId, tenant.organizationId),
            eq(flowRecommendations.campaignId, campaignId),
            eq(flowRecommendations.status, "open"),
          ),
        );
      const byKey = new Map(input.set.metrics.map((m) => [m.key, m]));
      const rows = items.length
        ? await tx
            .insert(flowRecommendations)
            .values(
              items.map((r) => ({
                organizationId: tenant.organizationId,
                campaignId,
                batchId,
                flowVersion: input.version,
                kind: r.kind,
                title: r.title,
                evidence: r.evidence.map((k) => byKey.get(k)!),
                action: r.action,
                expectedBenefit: r.expectedBenefit,
                confidence: cappedConfidence(r, input.set),
                changeInstruction: r.changeInstruction ?? null,
                model,
                periodStart: input.periodStart,
                periodEnd,
                metrics: { journeys: input.set.journeys, values: input.set.metrics },
                createdBy: user.id,
              })),
            )
            .returning()
        : [];
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "flow.recommendations_generated",
        targetType: "campaign",
        targetId: campaignId,
        eventMetadata: { batchId, count: rows.length, model },
      });
      return {
        available: true,
        canGenerate: true,
        recommendations: rows.map(toView),
      };
    });
  }

  async decide(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    campaignId: string,
    id: string,
    decision: "applied" | "dismissed",
  ) {
    return this.tx(user, tenant, async (tx) => {
      await this.campaign(tx, tenant, campaignId);
      const where = and(
        eq(flowRecommendations.organizationId, tenant.organizationId),
        eq(flowRecommendations.campaignId, campaignId),
        eq(flowRecommendations.id, id),
      );
      const [row] = await tx
        .update(flowRecommendations)
        .set({ status: decision, decidedBy: user.id, decidedAt: new Date() })
        .where(and(where, eq(flowRecommendations.status, "open")))
        .returning();
      if (!row) {
        const [existing] = await tx
          .select({ status: flowRecommendations.status })
          .from(flowRecommendations)
          .where(where);
        if (!existing) throw new NotFoundException("Recommendation not found.");
        throw new ConflictException({
          message: "This recommendation was already decided or replaced by newer ones.",
          errorCode: "RECOMMENDATION_CLOSED",
        });
      }
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: `flow.recommendation_${decision}`,
        targetType: "flow_recommendation",
        targetId: id,
        eventMetadata: { campaignId, kind: row.kind },
      });
      return toView(row);
    });
  }

  /* ---------- helpers ---------- */

  /** Everything the model gets: the live flow and aggregate results. No customer data. */
  private async inputs(tx: Transaction, tenant: TenantAccess, campaignId: string) {
    const campaign = await this.campaign(tx, tenant, campaignId);
    const [flow] = await tx
      .select({ version: campaignFlows.publishedVersion })
      .from(campaignFlows)
      .where(
        and(
          eq(campaignFlows.organizationId, tenant.organizationId),
          eq(campaignFlows.campaignId, campaignId),
        ),
      );
    if (!flow?.version) {
      throw new ConflictException({
        message: "Publish the flow first. Recommendations are based on the live flow's results.",
        errorCode: "FLOW_NOT_PUBLISHED",
      });
    }
    const [published] = await tx
      .select({ graph: campaignFlowVersions.graph })
      .from(campaignFlowVersions)
      .where(
        and(
          eq(campaignFlowVersions.organizationId, tenant.organizationId),
          eq(campaignFlowVersions.campaignId, campaignId),
          eq(campaignFlowVersions.version, flow.version),
        ),
      );
    const graph = FlowGraph.parse(published!.graph);
    const insights = (
      await tx.execute<{ i: FlowInsightsData | null }>(
        sql`select public.engage_flow_insights(${campaignId}::uuid) as i`,
      )
    ).rows[0]?.i;
    if (!insights) throw forbidden();
    const segments =
      (
        await tx.execute<{ i: { items: SegmentInsight[] } | null }>(
          sql`select public.engage_flow_segment_insights(${campaignId}::uuid) as i`,
        )
      ).rows[0]?.i?.items ?? [];
    const locations = (
      await tx.execute<{ id: string; name: string; visits: number; visitors: number }>(
        sql`select l.id, l.name,
              count(v.id)::int as visits, count(distinct v.customer_id)::int as visitors
            from public.campaign_locations cl
            join public.locations l on l.organization_id = cl.organization_id and l.id = cl.location_id
            left join public.visits v on v.organization_id = cl.organization_id
              and v.campaign_id = cl.campaign_id and v.location_id = cl.location_id
            where cl.organization_id = ${tenant.organizationId}::uuid
              and cl.campaign_id = ${campaignId}::uuid
            group by l.id, l.name
            order by l.name
            limit 40`,
      )
    ).rows as LocationResult[];
    const started = await tx.execute<{ at: string | null }>(
      sql`select min(started_at)::text as at from public.flow_runs
          where organization_id = ${tenant.organizationId}::uuid and campaign_id = ${campaignId}::uuid`,
    );
    const at = started.rows[0]?.at;
    return {
      campaign: { name: campaign.name, type: campaign.type, lifecycle: campaign.lifecycle },
      version: flow.version,
      graph,
      set: buildMetrics(graph, insights, segments, locations),
      periodStart: at ? new Date(at) : null,
    };
  }

  private async ask(
    tenant: TenantAccess,
    campaignId: string,
    input: Awaited<ReturnType<FlowRecommendationsService["inputs"]>>,
  ): Promise<{ items: AiRecommendation[]; model: string | null }> {
    const keys = new Set(input.set.metrics.map((m) => m.key));
    const request: AiToolRequest = {
      system: SYSTEM,
      maxTokens: 4000,
      messages: [
        {
          role: "user",
          content: [
            `Campaign: ${JSON.stringify(input.campaign)}`,
            `Live flow (version ${input.version}): ${JSON.stringify(graphForAi(input.graph))}`,
            `Analysis period: ${input.periodStart?.toISOString().slice(0, 10) ?? "start"} to today.`,
            "Metrics (key | meaning | value):",
            ...input.set.metrics.map((m) => `${m.key} | ${m.label} | ${m.value}`),
          ].join("\n"),
        },
      ],
      tool: TOOL,
    };
    const started = Date.now();
    let model: string | null = this.ai.model;
    let outcome = "error";
    let usage = { inputTokens: 0, outputTokens: 0 };
    try {
      for (let round = 0; round < 2; round++) {
        const result = await this.ai.callTool(request);
        model = result.model;
        if (result.usage) {
          usage = {
            inputTokens: usage.inputTokens + result.usage.inputTokens,
            outputTokens: usage.outputTokens + result.usage.outputTokens,
          };
        }
        const parsed = AiRecommendations.safeParse(result.input);
        let problems: string[];
        if (!parsed.success) {
          problems = parsed.error.issues
            .slice(0, 10)
            .map((i) => `${i.path.join(".") || "answer"}: ${i.message}`);
        } else {
          const checked = parsed.data.recommendations.map((r, i) => ({
            r,
            problems: problemsOf(r, keys).map((p) => `recommendation ${i + 1}: ${p}`),
          }));
          problems = checked.flatMap((c) => c.problems);
          if (problems.length === 0 || round === 1) {
            // Second round: keep only the sound ones rather than failing outright.
            const items = checked.filter((c) => c.problems.length === 0).map((c) => c.r);
            if (items.length === 0 && parsed.data.recommendations.length > 0) break;
            outcome = `ok:${items.length}`;
            return { items, model };
          }
        }
        request.messages.push(
          { role: "assistant", content: JSON.stringify(result.input).slice(0, 20_000) },
          {
            role: "user",
            content: `That answer has problems:\n- ${problems.join("\n- ")}\nCall submit_recommendations again with a corrected, complete answer.`,
          },
        );
      }
      throw aiFailed();
    } finally {
      // Metadata only: never the metrics or the model's text.
      this.#log.log({
        msg: "flow recommendations request",
        organizationId: tenant.organizationId,
        campaignId,
        model,
        outcome,
        ...usage,
        ms: Date.now() - started,
      });
    }
  }

  private canRead(tenant: TenantAccess) {
    if (!hasPermission(tenant, "campaigns.manage") && !hasPermission(tenant, "analytics.read")) {
      throw forbidden();
    }
  }

  private async campaign(tx: Transaction, tenant: TenantAccess, id: string) {
    const [row] = await tx
      .select({ name: campaigns.name, type: campaigns.type, lifecycle: campaigns.lifecycle })
      .from(campaigns)
      .where(and(eq(campaigns.organizationId, tenant.organizationId), eq(campaigns.id, id)));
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

function problemsOf(r: AiRecommendation, keys: Set<string>): string[] {
  const problems: string[] = [];
  const unknown = r.evidence.filter((k) => !keys.has(k));
  if (unknown.length) {
    problems.push(`evidence cites unknown metric keys (${unknown.slice(0, 3).join(", ")})`);
  }
  if (PROMISE.test(r.expectedBenefit) || PROMISE.test(r.action) || PROMISE.test(r.title)) {
    problems.push("it presents an estimate as guaranteed; describe it as possible or likely");
  }
  return problems;
}

const RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };
const lower = (a: Confidence, b: Confidence) => (RANK[a] <= RANK[b] ? a : b);

/** The model's confidence, never above what the data supports. */
export function cappedConfidence(r: AiRecommendation, set: MetricSet): Confidence {
  let c: Confidence = r.confidence;
  if (set.journeys < MIN_JOURNEYS_FOR_CONFIDENCE) c = "low";
  for (const key of r.evidence) {
    const m = /^ab\.([^.]+)\./.exec(key);
    const cmp = m ? set.comparisons[m[1]!] : undefined;
    if (cmp) c = lower(c, cmp.confidence === "insufficient" ? "low" : cmp.confidence);
  }
  return c;
}

function toView(row: Row): RecommendationView {
  return {
    id: row.id,
    batchId: row.batchId,
    kind: row.kind as RecommendationView["kind"],
    title: row.title,
    evidence: row.evidence as Metric[],
    action: row.action,
    expectedBenefit: row.expectedBenefit,
    confidence: row.confidence as Confidence,
    changeInstruction: row.changeInstruction,
    status: row.status as RecommendationView["status"],
    model: row.model,
    flowVersion: row.flowVersion,
    periodStart: row.periodStart?.toISOString() ?? null,
    periodEnd: row.periodEnd.toISOString(),
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
  };
}

const forbidden = () =>
  new ForbiddenException({
    message: "Only campaign managers and analysts can see recommendations.",
    errorCode: "RECOMMENDATIONS_FORBIDDEN",
  });
