import { z } from "zod";

/**
 * AI steps inside journeys (phase 6): `ai.decision` and `ai.personalization`. The AI never
 * writes anything a customer sees and never acts on its own. It only picks one of the options
 * the organiser wrote and approved, from facts that identify nobody. When it can't answer (not
 * configured, rate-limited, slow, invalid answer), the step uses the organiser's fallback.
 */

/** The event the worker emits once a request is answered; AI steps wait for it. */
export const AI_DECIDED_EVENT = "flow.ai_decided";

export const AI_FALLBACK_REASONS = [
  "not_configured",
  "rate_limited",
  "invalid_answer",
  "error",
  "timeout",
] as const;
export type AiFallbackReason = (typeof AI_FALLBACK_REASONS)[number];

/**
 * Everything the AI is told about the customer. Counts, tags and segment names only: no name,
 * contact details, ids or free text from the customer.
 */
export interface AiStepFacts {
  pointsBalance: number;
  /** Verified visits in this campaign. */
  campaignVisits: number;
  checkpointsVisited: number;
  businessesVisited: number;
  /** Campaigns joined with this organization. */
  campaignsJoined: number;
  daysSinceJoined: number;
  /** Days since the last verified visit in any campaign; null if never. */
  daysSinceLastVisit: number | null;
  tags: string[];
  /** Names of the organization's segments the customer is in. */
  segments: string[];
  /** Message channels the customer can currently be reached on. */
  reachableBy: string[];
}

export interface AiStepOption {
  /** Port or variant id: "a", "b", "c" or "d". */
  id: string;
  label: string;
  description?: string;
}

export interface AiStepRequest {
  step: "decision" | "personalization";
  goal: string;
  options: AiStepOption[];
  facts: AiStepFacts;
}

export const AI_CHOICE_TOOL = {
  name: "choose_option",
  description: "Choose the one approved option that best serves the goal for this customer.",
  parameters: {
    type: "object",
    additionalProperties: false,
    required: ["choice", "reason"],
    properties: {
      choice: { type: "string", description: "The id of the chosen option." },
      reason: {
        type: "string",
        description:
          "One short sentence on why, citing the facts. No promises about what will happen.",
      },
    },
  },
} as const;

const SYSTEM = `You choose the next step in a customer journey for a local marketing campaign.
Pick exactly one of the approved options by its id, by calling choose_option.
Rules:
- Use only the facts given. They are counts, tags and segment names; you know nothing else about the customer.
- Never invent options, change their wording or write messages. You only choose.
- Give a one-sentence reason that cites the facts. Don't promise outcomes.
- If the facts don't clearly favour an option, choose the first one.`;

/** The system prompt and user message for one request. */
export function aiStepPrompt(request: AiStepRequest): { system: string; user: string } {
  const what =
    request.step === "decision"
      ? "Which path should this customer take next?"
      : "Which approved message version suits this customer best?";
  const options = request.options.map((o) => ({
    id: o.id,
    label: o.label,
    ...(o.description && { description: o.description }),
  }));
  return {
    system: SYSTEM,
    user: `${what}\n\nGoal set by the organiser: ${request.goal}\n\nOptions:\n${JSON.stringify(options, null, 2)}\n\nCustomer facts:\n${JSON.stringify(request.facts, null, 2)}`,
  };
}

const Answer = z.object({
  choice: z.string().trim().min(1).max(10),
  reason: z.string().trim().min(1).max(1000),
});

/** Checks the model's answer. Returns the choice and a trimmed reason, or null if unusable. */
export function parseAiChoice(
  input: unknown,
  options: readonly Pick<AiStepOption, "id">[],
): { choice: string; reason: string } | null {
  const parsed = Answer.safeParse(input);
  if (!parsed.success) return null;
  const choice = parsed.data.choice.toLowerCase();
  if (!options.some((o) => o.id === choice)) return null;
  const reason = parsed.data.reason.replace(/\s+/g, " ");
  return { choice, reason: reason.length > 200 ? `${reason.slice(0, 199)}…` : reason };
}
