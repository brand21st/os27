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

export const ManualStartBody = z.object({
  /** Only members of this segment; leave out to start everyone who joined and hasn't started. */
  segmentId: z.uuid().toLowerCase().optional(),
});
export type ManualStartBody = z.infer<typeof ManualStartBody>;

/**
 * A call to a journey webhook from the organization's own system. The customer is named by
 * Engage customer id or by email; they must have joined the campaign.
 */
export const JourneyWebhookBody = z
  .object({
    type: z.enum(["start", "purchase"]).default("start"),
    customerId: z.uuid().toLowerCase().optional(),
    email: z.email().max(254).optional(),
    /** Purchases: the amount in your currency, and your order id (each order counts once). */
    amount: z.number().min(0).max(100_000_000).optional(),
    currency: z
      .string()
      .regex(/^[A-Za-z]{3}$/, "Use a three-letter currency code.")
      .optional(),
    orderId: z.string().trim().min(1).max(100).optional(),
    /**
     * Purchases (phase 9): the code of a discount or sponsor coupon the customer holds. It is
     * redeemed when the purchase meets the coupon's minimum spend.
     */
    couponCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-HJ-NP-Z2-9]{6}$/, "Coupon codes are 6 letters and digits.")
      .optional(),
  })
  .strict()
  .refine((b) => !!b.customerId !== !!b.email, {
    message: "Send either customerId or email.",
    path: ["customerId"],
  })
  .refine((b) => b.type !== "purchase" || (b.amount !== undefined && !!b.orderId), {
    message: "A purchase needs amount and orderId.",
    path: ["amount"],
  })
  .refine((b) => b.type === "purchase" || b.couponCode === undefined, {
    message: "A coupon code only comes with a purchase.",
    path: ["couponCode"],
  });
export type JourneyWebhookBody = z.infer<typeof JourneyWebhookBody>;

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

/** "AI content" steps (phase 10): the channel and what the message should say. */
export const DraftContentBody = z.object({
  channel: z.enum(["sms", "email", "push"]),
  brief: z.string().trim().min(10, "Describe the message in a sentence.").max(300),
});
export type DraftContentBody = z.infer<typeof DraftContentBody>;

/** A participant's answers to a form step (phase 11). Checked against the step's questions. */
export const AnswerFormBody = z.object({
  nodeId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  answers: z
    .record(
      z.string().max(40),
      z.union([
        z.string().max(600),
        z.number(),
        z.boolean(),
        z.array(z.string().max(60)).max(8),
        z.null(),
      ]),
    )
    .refine((a) => Object.keys(a).length <= 12, { message: "Too many answers." }),
});
export type AnswerFormBody = z.infer<typeof AnswerFormBody>;

export const PlayGameBody = z
  .object({ nodeId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) })
  .strict();
export type PlayGameBody = z.infer<typeof PlayGameBody>;

/** A position the participant shares once (phase 12). Never stored or logged. */
export const CheckLocationBody = z
  .object({
    nodeId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    /** Accuracy reported by the browser, in metres. */
    accuracy: z.number().min(0).max(100_000),
  })
  .strict();
export type CheckLocationBody = z.infer<typeof CheckLocationBody>;

const NODE_ID = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** A step id in a route (phase 13 contests). */
export const NodeIdParam = NODE_ID;

/** Phase 13: the number to send a WhatsApp code to (normalised on the server). */
export const SendOtpBody = z
  .object({ nodeId: NODE_ID, phone: z.string().trim().min(6).max(24) })
  .strict();
export type SendOtpBody = z.infer<typeof SendOtpBody>;

export const VerifyOtpBody = z
  .object({
    nodeId: NODE_ID,
    code: z
      .string()
      .trim()
      .regex(/^[0-9]{6}$/, "Enter the 6-digit code."),
  })
  .strict();
export type VerifyOtpBody = z.infer<typeof VerifyOtpBody>;

/** Phase 13: a written contest entry. The step's own limit is checked on the server. */
export const ContestEntryBody = z
  .object({ nodeId: NODE_ID, text: z.string().trim().min(1).max(2000) })
  .strict();
export type ContestEntryBody = z.infer<typeof ContestEntryBody>;

/** Phase 13: an organiser's call on a contest entry. A placing also shortlists it. */
export const JudgeEntryBody = z
  .object({
    shortlisted: z.boolean(),
    place: z.union([z.null(), z.string().regex(/^place[1-5]$/)]),
  })
  .strict();
export type JudgeEntryBody = z.infer<typeof JudgeEntryBody>;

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
