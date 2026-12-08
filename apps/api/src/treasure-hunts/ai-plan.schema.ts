import { z } from "zod";

/*
 * Mirrors HuntAiPlanRequest / HuntAiPlan in apps/web/lib/dashboard/contracts.ts.
 * Move both into packages/validation when that package exists.
 */

const location = z.object({
  id: z.string().min(1).max(100),
  name: z.string().max(120),
  businessId: z.string().min(1).max(100),
  businessName: z.string().max(120),
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
});

export const aiPlanRequestSchema = z.object({
  brief: z.string().trim().min(10).max(2000),
  audience: z.string().trim().max(120),
  durationMinutes: z
    .number()
    .int()
    .min(15)
    .max(24 * 60)
    .nullable(),
  prizeBudget: z.string().trim().max(60),
  locations: z.array(location).min(1).max(100),
});
export type AiPlanRequest = z.infer<typeof aiPlanRequestSchema>;

const physicalVerification = ["merchant_confirm", "rotating_qr", "purchase_receipt"] as const;
const digitalVerification = ["quiz", "secret_code"] as const;

const checkpoint = z.object({
  kind: z.enum(["physical", "digital"]),
  name: z.string(),
  clue: z.string(),
  points: z.number().int(),
  locationId: z.string(),
  verification: z.enum([...physicalVerification, ...digitalVerification]),
  question: z.string(),
  answer: z.string(),
  why: z.string(),
});

export const aiPlanSchema = z.object({
  name: z.string(),
  description: z.string(),
  summary: z.string(),
  estimatedMinutes: z.number().int(),
  checkpoints: z.array(checkpoint),
  rules: z.object({
    order: z.enum(["any", "sequential"]),
    requireAll: z.boolean(),
    required: z.number().int(),
    completionBonus: z.number().int(),
  }),
  reward: z.object({
    enabled: z.boolean(),
    description: z.string(),
    minCheckpoints: z.number().int(),
    limited: z.boolean(),
    quantity: z.number().int(),
  }),
  leaderboard: z.object({
    enabled: z.boolean(),
    rankBy: z.enum(["points", "checkpoints", "fastest"]),
    visibility: z.enum(["public", "participants"]),
    display: z.enum(["nickname", "anonymous"]),
  }),
  prizes: z.array(z.object({ name: z.string(), forWhom: z.string(), estimatedCost: z.string() })),
  organiserTips: z.array(z.string()),
});
export type AiPlan = z.infer<typeof aiPlanSchema>;

/** JSON Schema for the model's structured output (strict mode: every key required). */
export const AI_PLAN_JSON_SCHEMA = z.toJSONSchema(aiPlanSchema, { target: "draft-7" }) as Record<
  string,
  unknown
>;
