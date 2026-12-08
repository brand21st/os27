import { z } from "zod";

// The graph itself is checked by @engage/flows (validateFlow), which reports issues per node.
// Here we only bound the request.

export const SaveFlowBody = z.object({
  /** The revision the editor loaded (0 when the campaign had no flow yet). */
  revision: z.number().int().min(0),
  graph: z.unknown(),
});
export type SaveFlowBody = z.infer<typeof SaveFlowBody>;

export const ValidateFlowBody = z.object({
  graph: z.unknown(),
  forPublish: z.boolean().default(false),
});
export type ValidateFlowBody = z.infer<typeof ValidateFlowBody>;

export const PublishFlowBody = z.object({
  /** Publishes exactly the draft the user reviewed. */
  revision: z.number().int().min(1),
});
export type PublishFlowBody = z.infer<typeof PublishFlowBody>;

export const VersionParam = z.coerce.number().int().min(1).max(1_000_000);

const AiText = z
  .string()
  .trim()
  .min(3, "Say a little more.")
  .max(2000, "Keep it under 2,000 characters.");

export const GenerateFlowBody = z.object({
  brief: AiText,
  /** Answers to the questions from a previous call. */
  answers: z
    .array(
      z.object({ question: z.string().trim().min(1).max(200), answer: z.string().trim().max(500) }),
    )
    .max(3)
    .optional(),
});
export type GenerateFlowBody = z.infer<typeof GenerateFlowBody>;

export const EditFlowBody = z.object({
  instruction: AiText,
  /** The graph on the canvas, which may have unsaved changes. */
  graph: z.unknown(),
});
export type EditFlowBody = z.infer<typeof EditFlowBody>;

export const ListFlowRunsQuery = z.object({
  status: z.enum(["active", "waiting", "completed", "failed", "cancelled"]).optional(),
  /** Journeys updated before this time (from the previous page's `nextBefore`). */
  before: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListFlowRunsQuery = z.infer<typeof ListFlowRunsQuery>;

export const RecommendationDecisionBody = z.object({
  /** applied: the organiser accepted it and saved the change as a draft. */
  decision: z.enum(["applied", "dismissed"]),
});
export type RecommendationDecisionBody = z.infer<typeof RecommendationDecisionBody>;

export const UnsubscribeBody = z.object({
  token: z.string().regex(/^[0-9a-f]{64}$/, "This link isn't valid."),
});
export type UnsubscribeBody = z.infer<typeof UnsubscribeBody>;
