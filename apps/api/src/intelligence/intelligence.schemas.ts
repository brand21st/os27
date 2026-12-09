import { z } from "zod";

// Mirrors the AI Intelligence section of apps/web/lib/dashboard/contracts.ts.

export const AskBody = z.object({
  question: z
    .string()
    .trim()
    .min(2, "Ask a question")
    .max(500, "Keep the question under 500 characters"),
  /** Accepted for compatibility; answers currently cover the whole organisation. */
  businessId: z.string().optional(),
});
export type AskBody = z.infer<typeof AskBody>;

export const DecisionBody = z.object({
  decision: z.enum(["approved", "dismissed"]),
});
export type DecisionBody = z.infer<typeof DecisionBody>;
