import {
  AI_CHOICE_TOOL,
  type AiFallbackReason,
  type AiStepKind,
  type AiStepFacts,
  type AiStepOption,
  aiStepPrompt,
  parseAiChoice,
} from "@engage/flows";
import type pg from "pg";
import type { Logger } from "pino";
import { z } from "zod";

// Answers AI steps (ai.decision, ai.personalization, ai.segmentation, ai.recommendation). The model only ever picks one of the
// options the organiser approved, from facts that identify nobody; the database records the
// choice and emits the event the waiting journey resumes on. Logs carry ids and outcomes only,
// never the facts or the prompt.

/** One model call that must answer with the choose_option tool. */
export interface AiChooser {
  readonly model: string;
  choose(prompt: { system: string; user: string }): Promise<{ input: unknown; model: string }>;
}

/** OpenRouter's OpenAI-compatible chat API. The key stays in the worker. */
export class OpenRouterChooser implements AiChooser {
  constructor(
    private readonly apiKey: string,
    readonly model: string,
    private readonly timeoutMs: number,
    private readonly referer: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async choose(prompt: { system: string; user: string }) {
    const res = await this.fetchImpl("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      signal: AbortSignal.timeout(this.timeoutMs),
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        "content-type": "application/json",
        "HTTP-Referer": this.referer,
        "X-Title": "Engage OS",
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 300,
        temperature: 0,
        messages: [
          { role: "system", content: prompt.system },
          { role: "user", content: prompt.user },
        ],
        tools: [{ type: "function", function: AI_CHOICE_TOOL }],
        tool_choice: { type: "function", function: { name: AI_CHOICE_TOOL.name } },
      }),
    });
    if (!res.ok) throw new Error(`AI provider answered ${res.status}`);
    const body = (await res.json()) as {
      model?: string;
      choices?: {
        message?: { tool_calls?: { function?: { name?: string; arguments?: string } }[] };
      }[];
    };
    const call = body.choices?.[0]?.message?.tool_calls?.find(
      (c) => c.function?.name === AI_CHOICE_TOOL.name,
    );
    let input: unknown = null;
    try {
      input = call?.function?.arguments ? JSON.parse(call.function.arguments) : null;
    } catch {
      input = null;
    }
    return { input, model: body.model ?? this.model };
  }
}

interface ClaimedRequest {
  id: string;
  organization_id: string;
  step: AiStepKind;
  options: string[];
  config: unknown;
  facts: AiStepFacts;
  rate_limited: boolean;
  attempts: number;
}

const DecisionConfig = z.object({
  goal: z.string().min(1),
  options: z.array(z.object({ label: z.string(), description: z.string().optional() })),
});
const PersonalizationConfig = z.object({
  goal: z.string().min(1),
  channel: z.string(),
  variants: z.array(z.object({ label: z.string(), subject: z.string(), body: z.string() })),
});

const SegmentationConfig = z.object({ goal: z.string().min(1) });
const RecommendationConfig = z.object({
  goal: z.string().min(1),
  campaigns: z.array(z.object({ label: z.string(), note: z.string().optional() })),
});

/**
 * Per-option context from `engage_flow_ai_option_context` (segmentation and recommendation):
 * the segment or campaign name, whether it can be used, and the customer's relation to it.
 */
export const OptionContext = z.array(
  z.object({
    id: z.string(),
    available: z.boolean(),
    name: z.string().optional(),
    alreadyMember: z.boolean().optional(),
    alreadyJoined: z.boolean().optional(),
  }),
);
export type OptionContext = z.infer<typeof OptionContext>;

/**
 * The step's goal and its options as the model sees them, or null if the config is unusable.
 * Segments or campaigns that can't be used (archived, not live) are left out, so the AI can't
 * pick them; with none left the step falls back.
 */
export function stepOptions(
  step: AiStepKind,
  ids: string[],
  config: unknown,
  context: OptionContext | null = null,
): { goal: string; options: AiStepOption[] } | null {
  if (step === "segmentation" || step === "recommendation") {
    if (!context) return null;
    const usable = (id: string) => context.find((c) => c.id === id && c.available);
    if (step === "segmentation") {
      const c = SegmentationConfig.safeParse(config);
      if (!c.success) return null;
      const options = ids.flatMap((id): AiStepOption[] => {
        const ctx = usable(id);
        return ctx?.name
          ? [{ id, label: ctx.name, alreadyMember: ctx.alreadyMember ?? false }]
          : [];
      });
      return options.length ? { goal: c.data.goal, options } : null;
    }
    const c = RecommendationConfig.safeParse(config);
    if (!c.success || c.data.campaigns.length < ids.length) return null;
    const options = ids.flatMap((id, i): AiStepOption[] => {
      const ctx = usable(id);
      if (!ctx?.name) return [];
      const row = c.data.campaigns[i]!;
      return [
        {
          id,
          label: row.label,
          description: `Campaign "${ctx.name}"${row.note ? `: ${row.note}` : ""}`,
          alreadyJoined: ctx.alreadyJoined ?? false,
        },
      ];
    });
    return options.length ? { goal: c.data.goal, options } : null;
  }
  if (step === "decision") {
    const c = DecisionConfig.safeParse(config);
    if (!c.success || c.data.options.length < ids.length) return null;
    return {
      goal: c.data.goal,
      options: ids.map((id, i) => ({
        id,
        label: c.data.options[i]!.label,
        ...(c.data.options[i]!.description && { description: c.data.options[i]!.description }),
      })),
    };
  }
  const c = PersonalizationConfig.safeParse(config);
  if (!c.success || c.data.variants.length < ids.length) return null;
  return {
    goal: c.data.goal,
    options: ids.map((id, i) => {
      const v = c.data.variants[i]!;
      return {
        id,
        label: v.label,
        description: `${c.data.channel} message: ${v.subject ? `${v.subject} — ` : ""}${v.body}`,
      };
    }),
  };
}

export interface AiStepRunResult {
  decided: number;
  fallback: number;
  stale: number;
}

export class AiStepRunner {
  constructor(
    private readonly db: pg.Pool,
    /** Null when no AI is configured: every request takes its fallback straight away. */
    private readonly chooser: AiChooser | null,
    private readonly log: Logger,
    private readonly options: { perOrgHour: number; leaseSeconds?: number },
  ) {}

  async run(limit = 10): Promise<AiStepRunResult> {
    const { rows } = await this.db.query<ClaimedRequest>(
      "select * from public.engage_flow_claim_ai($1, $2, $3)",
      [limit, this.options.leaseSeconds ?? 120, this.options.perOrgHour],
    );
    const result: AiStepRunResult = { decided: 0, fallback: 0, stale: 0 };
    for (const row of rows) {
      const outcome = await this.answer(row);
      result[outcome === "decided" ? "decided" : outcome === "fallback" ? "fallback" : "stale"] +=
        1;
    }
    return result;
  }

  private async answer(row: ClaimedRequest): Promise<string> {
    if (!this.chooser) return this.fallback(row, "not_configured", null);
    if (row.rate_limited) return this.fallback(row, "rate_limited", null);
    let context: OptionContext | null = null;
    if (row.step === "segmentation" || row.step === "recommendation") {
      const { rows } = await this.db.query<{ c: unknown }>(
        "select public.engage_flow_ai_option_context($1::uuid) as c",
        [row.id],
      );
      const parsed = OptionContext.safeParse(rows[0]?.c);
      context = parsed.success ? parsed.data : null;
    }
    const step = stepOptions(row.step, row.options, row.config, context);
    if (!step) return this.fallback(row, "error", null);
    let model: string | null = this.chooser.model;
    try {
      const out = await this.chooser.choose(
        aiStepPrompt({ step: row.step, goal: step.goal, options: step.options, facts: row.facts }),
      );
      model = out.model;
      const choice = parseAiChoice(out.input, step.options);
      if (!choice) return this.fallback(row, "invalid_answer", model);
      return this.record(row, choice.choice, choice.reason, model, null);
    } catch (error) {
      this.log.warn(
        { requestId: row.id, attempt: row.attempts, err: (error as Error).message },
        "AI step call failed; using the fallback",
      );
      return this.fallback(row, "error", model);
    }
  }

  private fallback(row: ClaimedRequest, reason: AiFallbackReason, model: string | null) {
    return this.record(row, null, null, model, reason);
  }

  private async record(
    row: ClaimedRequest,
    choice: string | null,
    reason: string | null,
    model: string | null,
    fallbackReason: AiFallbackReason | null,
  ): Promise<string> {
    const { rows } = await this.db.query<{ r: string }>(
      "select public.engage_flow_ai_result($1::uuid, $2, $3, $4, $5) as r",
      [row.id, choice, reason, model, fallbackReason],
    );
    const outcome = rows[0]?.r ?? "stale";
    this.log.debug(
      { requestId: row.id, organizationId: row.organization_id, outcome, fallbackReason },
      "AI step answered",
    );
    return outcome;
  }
}
