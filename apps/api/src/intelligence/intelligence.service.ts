import { ConflictException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import {
  type DatabaseHandle,
  intelligenceAnalyses,
  intelligenceAnswers,
  intelligenceRecommendations,
  type RecommendationKind,
  type Transaction,
  withTenant,
} from "@engage/database";
import { and, desc, eq, gte, inArray, ne, or, sql } from "drizzle-orm";
import { AiProvider, AiProviderError } from "../ai/ai-provider.js";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { recordChange } from "../common/changes.js";
import { DATABASE } from "../database/database.tokens.js";
import {
  answerFor,
  type BuiltAnswer,
  type Facts,
  grounded,
  growthPlan,
  type GrowthPlanGoal,
  matchTopic,
  type MetricReference,
  performanceSummary,
  type PerformanceSummary,
  type Proposal,
  ruleRecommendations,
  SCOPE_LABEL,
  type Topic,
  TOPICS,
} from "./intelligence.rules.js";
import type { AskBody, DecisionBody } from "./intelligence.schemas.js";

/** `Recommendation` in apps/web/lib/dashboard/contracts.ts. */
export interface RecommendationView {
  id: string;
  kind: RecommendationKind;
  title: string;
  evidence: { label: string; value: string }[];
  objective: string;
  suggestedAction: string;
  analysisPeriod: { from: string; to: string };
  priority: "high" | "medium" | "low";
  approval: "pending" | "approved" | "dismissed";
  isExample: false;
  origin: "analysis" | "assistant";
  createdAt: string;
  decision: { by: string; at: string } | null;
  section?: string;
}

/** `AssistantAnswer` in apps/web/lib/dashboard/contracts.ts. */
export interface AnswerView {
  id: string;
  question: string;
  askedAt: string;
  scope: string;
  paragraphs: string[];
  references: MetricReference[];
  proposal: Proposal | null;
  recommendationId: string | null;
  alreadyOpen: boolean;
  unanswered: boolean;
  /** "ai" when a model worded the answer from the figures; "rules" when the fixed text was used. */
  wording: "ai" | "rules";
}

/** The scheduled analysis runs at most this often per organisation. */
const ANALYSIS_EVERY_MS = 24 * 60 * 60 * 1000;
/** A decided recommendation keeps the same kind from reopening for this long. */
const DECISION_COOLDOWN_DAYS = 30;

const SYSTEM_CLASSIFY =
  "You sort questions from people who run loyalty and footfall campaigns for shops, venues and " +
  "festivals. Pick the one topic the question is about. Use 'none' when it fits no topic.\n" +
  "Topics: revenue (sales, spend, money), audience (which customers to target or win back), " +
  "repeat (repeat visits, retention, loyalty), campaigns (campaign performance), locations " +
  "(which store or location does best), rewards (rewards and redemptions), timing (busy days " +
  "and hours), sponsors (sponsor results), none.";

const SYSTEM_WORDING =
  "You are the analyst inside Engage OS, a dashboard for loyalty and footfall campaigns. " +
  "Answer the question in 1 to 4 short paragraphs of plain British English, using only the " +
  "figures in the draft and references you are given. Never introduce a number that isn't in " +
  "them, never estimate, and never mention individual customers. If the draft says something " +
  "can't be answered, say the same. Keep the draft's advice; you may reorder or tighten it.";

@Injectable()
export class IntelligenceService {
  private readonly logger = new Logger("Intelligence");

  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    private readonly ai: AiProvider,
  ) {}

  /* ---------- Recommendations ---------- */

  async recommendations(user: AuthUser, tenant: TenantAccess) {
    return this.tx(user, tenant, async (tx) => {
      await this.refreshAnalysis(tx, user, tenant);
      const rows = await tx
        .select()
        .from(intelligenceRecommendations)
        .where(eq(intelligenceRecommendations.organizationId, tenant.organizationId))
        .orderBy(desc(intelligenceRecommendations.createdAt))
        .limit(100);
      return { items: await this.recViews(tx, tenant, rows) };
    });
  }

  async decide(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: DecisionBody,
  ): Promise<RecommendationView> {
    return this.tx(user, tenant, async (tx) => {
      const [row] = await tx
        .select()
        .from(intelligenceRecommendations)
        .where(
          and(
            eq(intelligenceRecommendations.organizationId, tenant.organizationId),
            eq(intelligenceRecommendations.id, id),
          ),
        )
        .for("update");
      if (!row) throw new NotFoundException("Recommendation not found.");
      if (row.approval !== "pending") {
        throw new ConflictException(`This recommendation was already ${row.approval}.`, {
          errorCode: "ALREADY_DECIDED",
        });
      }
      const [updated] = await tx
        .update(intelligenceRecommendations)
        .set({ approval: body.decision, decidedBy: user.id, decidedAt: sql`now()` })
        .where(eq(intelligenceRecommendations.id, id))
        .returning();
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: `recommendation.${body.decision}`,
        targetType: "recommendation",
        targetId: id,
        eventMetadata: { name: row.title, kind: row.kind },
      });
      return (await this.recViews(tx, tenant, [updated!]))[0]!;
    });
  }

  /* ---------- Summary and plan ---------- */

  async summary(user: AuthUser, tenant: TenantAccess): Promise<PerformanceSummary> {
    return this.tx(user, tenant, async (tx) => performanceSummary(await this.facts(tx, tenant)));
  }

  async growthPlan(user: AuthUser, tenant: TenantAccess): Promise<{ items: GrowthPlanGoal[] }> {
    return this.tx(user, tenant, async (tx) => {
      await this.refreshAnalysis(tx, user, tenant);
      const facts = await this.facts(tx, tenant);
      const recs = await tx
        .select()
        .from(intelligenceRecommendations)
        .where(
          and(
            eq(intelligenceRecommendations.organizationId, tenant.organizationId),
            ne(intelligenceRecommendations.approval, "dismissed"),
            gte(intelligenceRecommendations.createdAt, sql`now() - interval '90 days'`),
          ),
        )
        .orderBy(desc(intelligenceRecommendations.createdAt));
      return { items: growthPlan(recs, facts) };
    });
  }

  /* ---------- Assistant ---------- */

  async answers(user: AuthUser, tenant: TenantAccess): Promise<{ items: AnswerView[] }> {
    return this.tx(user, tenant, async (tx) => {
      const rows = await tx
        .select()
        .from(intelligenceAnswers)
        .where(eq(intelligenceAnswers.organizationId, tenant.organizationId))
        .orderBy(desc(intelligenceAnswers.askedAt))
        .limit(50);
      return { items: rows.map(answerView) };
    });
  }

  async ask(user: AuthUser, tenant: TenantAccess, body: AskBody): Promise<AnswerView> {
    // Figures first, in their own short transaction; the model call happens outside it.
    const facts = await this.tx(user, tenant, (tx) => this.facts(tx, tenant));
    let topic = matchTopic(body.question);
    if (topic === "none") topic = await this.classify(body.question);
    const built = answerFor(topic, facts);
    const worded = await this.word(body.question, built);

    return this.tx(user, tenant, async (tx) => {
      const open = built.proposal
        ? await this.openOfKind(tx, tenant, built.proposal.kind)
        : undefined;
      const [row] = await tx
        .insert(intelligenceAnswers)
        .values({
          organizationId: tenant.organizationId,
          askedBy: user.id,
          question: body.question,
          scope: SCOPE_LABEL,
          topic,
          paragraphs: worded ?? built.paragraphs,
          refs: built.references,
          proposal: built.proposal as Record<string, unknown> | null,
          recommendationId: open?.id ?? null,
          alreadyOpen: !!open,
          unanswered: built.unanswered,
          wording: worded ? "ai" : "rules",
        })
        .returning();
      return answerView(row!);
    });
  }

  /** Turns an answer's proposal into a pending recommendation. It runs nothing. */
  async sendProposal(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    answerId: string,
  ): Promise<RecommendationView> {
    return this.tx(user, tenant, async (tx) => {
      await this.lock(tx, tenant);
      const [a] = await tx
        .select()
        .from(intelligenceAnswers)
        .where(
          and(
            eq(intelligenceAnswers.organizationId, tenant.organizationId),
            eq(intelligenceAnswers.id, answerId),
          ),
        )
        .for("update");
      if (!a) throw new NotFoundException("Answer not found.");
      const proposal = a.proposal as Proposal | null;
      if (!proposal) {
        throw new ConflictException("This answer has no suggestion to send.", {
          errorCode: "NO_PROPOSAL",
        });
      }
      if (a.recommendationId) {
        const [existing] = await tx
          .select()
          .from(intelligenceRecommendations)
          .where(eq(intelligenceRecommendations.id, a.recommendationId));
        if (existing) return (await this.recViews(tx, tenant, [existing]))[0]!;
      }
      const open = await this.openOfKind(tx, tenant, proposal.kind);
      if (open) {
        await tx
          .update(intelligenceAnswers)
          .set({ recommendationId: open.id, alreadyOpen: true })
          .where(eq(intelligenceAnswers.id, a.id));
        return (await this.recViews(tx, tenant, [open]))[0]!;
      }

      const facts = await this.facts(tx, tenant);
      const draft = ruleRecommendations(facts).find((r) => r.kind === proposal.kind);
      const [rec] = await tx
        .insert(intelligenceRecommendations)
        .values({
          organizationId: tenant.organizationId,
          kind: proposal.kind,
          title: proposal.title,
          evidence: draft?.evidence ?? [],
          objective: proposal.objective,
          suggestedAction: proposal.suggestedAction,
          priority: proposal.priority,
          section: draft?.section ?? null,
          origin: "assistant",
          analysisFrom: facts.from,
          analysisTo: facts.to,
          createdBy: user.id,
        })
        .returning();
      await tx
        .update(intelligenceAnswers)
        .set({ recommendationId: rec!.id, alreadyOpen: false })
        .where(eq(intelligenceAnswers.id, a.id));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "recommendation.requested",
        targetType: "recommendation",
        targetId: rec!.id,
        eventMetadata: { name: rec!.title, kind: rec!.kind, answerId: a.id },
      });
      return (await this.recViews(tx, tenant, [rec!]))[0]!;
    });
  }

  /* ---------- Internals ---------- */

  private async facts(tx: Transaction, tenant: TenantAccess): Promise<Facts> {
    const r = await tx.execute<{ f: Facts }>(
      sql`select public.engage_intelligence_facts(${tenant.organizationId}::uuid) as f`,
    );
    return r.rows[0]!.f;
  }

  private lock(tx: Transaction, tenant: TenantAccess) {
    return tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`intelligence:${tenant.organizationId}`}, 0))`,
    );
  }

  /** Re-runs the rules once a day and opens recommendations for kinds that aren't open. */
  private async refreshAnalysis(tx: Transaction, user: AuthUser, tenant: TenantAccess) {
    const org = tenant.organizationId;
    const [last] = await tx
      .select()
      .from(intelligenceAnalyses)
      .where(eq(intelligenceAnalyses.organizationId, org));
    if (last && Date.now() - last.analysedAt.getTime() < ANALYSIS_EVERY_MS) return;

    await this.lock(tx, tenant);
    const [again] = await tx
      .select()
      .from(intelligenceAnalyses)
      .where(eq(intelligenceAnalyses.organizationId, org));
    if (again && Date.now() - again.analysedAt.getTime() < ANALYSIS_EVERY_MS) return;

    const facts = await this.facts(tx, tenant);
    const drafts = ruleRecommendations(facts);
    if (drafts.length > 0) {
      const blocked = await tx
        .select({ kind: intelligenceRecommendations.kind })
        .from(intelligenceRecommendations)
        .where(
          and(
            eq(intelligenceRecommendations.organizationId, org),
            inArray(
              intelligenceRecommendations.kind,
              drafts.map((d) => d.kind),
            ),
            or(
              eq(intelligenceRecommendations.approval, "pending"),
              gte(
                intelligenceRecommendations.decidedAt,
                sql`now() - make_interval(days => ${DECISION_COOLDOWN_DAYS})`,
              ),
            ),
          ),
        );
      const skip = new Set(blocked.map((b) => b.kind));
      const fresh = drafts.filter((d) => !skip.has(d.kind));
      if (fresh.length > 0) {
        await tx.insert(intelligenceRecommendations).values(
          fresh.map((d) => ({
            organizationId: org,
            ...d,
            origin: "analysis" as const,
            analysisFrom: facts.from,
            analysisTo: facts.to,
            createdBy: user.id,
          })),
        );
      }
    }
    await tx
      .insert(intelligenceAnalyses)
      .values({ organizationId: org })
      .onConflictDoUpdate({
        target: intelligenceAnalyses.organizationId,
        set: { analysedAt: sql`now()` },
      });
  }

  /** A recommendation of this kind that's waiting, or was approved recently. */
  private async openOfKind(tx: Transaction, tenant: TenantAccess, kind: RecommendationKind) {
    const [row] = await tx
      .select()
      .from(intelligenceRecommendations)
      .where(
        and(
          eq(intelligenceRecommendations.organizationId, tenant.organizationId),
          eq(intelligenceRecommendations.kind, kind),
          or(
            eq(intelligenceRecommendations.approval, "pending"),
            and(
              eq(intelligenceRecommendations.approval, "approved"),
              gte(
                intelligenceRecommendations.decidedAt,
                sql`now() - make_interval(days => ${DECISION_COOLDOWN_DAYS})`,
              ),
            ),
          ),
        ),
      )
      .orderBy(desc(intelligenceRecommendations.createdAt))
      .limit(1);
    return row;
  }

  private async recViews(
    tx: Transaction,
    tenant: TenantAccess,
    rows: (typeof intelligenceRecommendations.$inferSelect)[],
  ): Promise<RecommendationView[]> {
    const ids = [...new Set(rows.map((r) => r.decidedBy).filter((x): x is string => !!x))];
    const names = new Map<string, string>();
    if (ids.length > 0) {
      const r = await tx.execute<{ user_id: string; name: string }>(
        sql`select * from public.engage_org_user_names(${tenant.organizationId}::uuid, ${`{${ids.join(",")}}`}::uuid[])`,
      );
      for (const x of r.rows) names.set(x.user_id, x.name);
    }
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      title: r.title,
      evidence: r.evidence,
      objective: r.objective,
      suggestedAction: r.suggestedAction,
      analysisPeriod: { from: r.analysisFrom, to: r.analysisTo },
      priority: r.priority,
      approval: r.approval,
      isExample: false,
      origin: r.origin,
      createdAt: r.createdAt.toISOString(),
      decision:
        r.decidedAt && r.approval !== "pending"
          ? {
              by: (r.decidedBy && names.get(r.decidedBy)) || "A former team member",
              at: r.decidedAt.toISOString(),
            }
          : null,
      ...(r.section ? { section: r.section } : {}),
    }));
  }

  /** Picks a topic with the model when keywords didn't. Falls back to "none". */
  private async classify(question: string): Promise<Topic> {
    try {
      const reply = (await this.ai.completeJson({
        system: SYSTEM_CLASSIFY,
        user: question,
        schemaName: "topic",
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["topic"],
          properties: { topic: { type: "string", enum: [...TOPICS] } },
        },
        maxTokens: 50,
      })) as { topic?: string };
      return (TOPICS as readonly string[]).includes(reply?.topic ?? "")
        ? (reply.topic as Topic)
        : "none";
    } catch (error) {
      this.noteAiFailure(error);
      return "none";
    }
  }

  /**
   * Has the model word the answer from the rule-based draft. Returns null (use the draft) when
   * AI isn't set up, fails, or cites a number that isn't in the figures it was given.
   */
  private async word(question: string, built: BuiltAnswer): Promise<string[] | null> {
    if (built.unanswered || built.paragraphs.length === 0) return null;
    try {
      const reply = (await this.ai.completeJson({
        system: SYSTEM_WORDING,
        user: JSON.stringify({
          question,
          draft: built.paragraphs,
          references: built.references.map((r) => ({ label: r.label, value: r.value })),
        }),
        schemaName: "answer",
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["paragraphs"],
          properties: { paragraphs: { type: "array", items: { type: "string" } } },
        },
        maxTokens: 1200,
      })) as { paragraphs?: unknown };
      const paragraphs = Array.isArray(reply?.paragraphs)
        ? reply.paragraphs
            .filter((p): p is string => typeof p === "string")
            .map((p) => p.trim())
            .filter(Boolean)
        : [];
      if (paragraphs.length === 0 || paragraphs.length > 4) return null;
      if (paragraphs.some((p) => p.length > 800)) return null;
      const sources = [
        question,
        ...built.paragraphs,
        ...built.references.flatMap((r) => [r.label, r.value]),
      ];
      if (!grounded(paragraphs, sources)) {
        this.logger.warn("AI answer cited figures that weren't given; using the fixed wording.");
        return null;
      }
      return paragraphs;
    } catch (error) {
      this.noteAiFailure(error);
      return null;
    }
  }

  private noteAiFailure(error: unknown) {
    if (!(error instanceof AiProviderError)) throw error;
    if (error.failure !== "not_configured") {
      this.logger.warn(`AI wording skipped: ${error.message}`);
    }
  }

  private tx<T>(user: AuthUser, tenant: TenantAccess, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      fn,
    );
  }
}

function answerView(r: typeof intelligenceAnswers.$inferSelect): AnswerView {
  return {
    id: r.id,
    question: r.question,
    askedAt: r.askedAt.toISOString(),
    scope: r.scope,
    paragraphs: r.paragraphs,
    references: r.refs as MetricReference[],
    proposal: r.proposal as Proposal | null,
    recommendationId: r.recommendationId,
    alreadyOpen: r.alreadyOpen,
    unanswered: r.unanswered,
    wording: r.wording,
  };
}
