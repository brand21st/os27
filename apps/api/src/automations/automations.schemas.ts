import { z } from "zod";

// Mirrors the workflow types in apps/web/lib/dashboard/contracts.ts (WorkflowTrigger,
// WorkflowStep, TestProfile). The database checks the trigger kind and status rules again.

const uuidOrNull = z
  .union([z.uuid().toLowerCase(), z.literal(""), z.null()])
  .optional()
  .transform((v) => v || null);

export const Trigger = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("joined_campaign"), campaignId: uuidOrNull }),
  z.object({ kind: z.literal("visit_verified"), locationId: uuidOrNull }),
  z.object({ kind: z.literal("reward_claimed"), rewardId: uuidOrNull }),
  z.object({
    kind: z.literal("purchase_completed"),
    minAmount: z.number().int().min(0).max(10_000_000).nullable().default(null),
  }),
  z.object({ kind: z.literal("became_inactive"), days: z.number().int().min(1).max(365) }),
]);
export type Trigger = z.output<typeof Trigger>;

export const Rule = z
  .object({
    field: z.enum([
      "points_balance",
      "verified_visits",
      "loyalty_tier",
      "has_tag",
      "whatsapp_consent",
      "days_since_last_visit",
    ]),
    op: z.enum(["gte", "lte", "is", "is_not"]),
    value: z.string().trim().max(40),
  })
  .superRefine((r, ctx) => {
    const numeric = ["points_balance", "verified_visits", "days_since_last_visit"].includes(
      r.field,
    );
    if (numeric !== ["gte", "lte"].includes(r.op))
      ctx.addIssue({ code: "custom", path: ["op"], message: "That comparison doesn’t fit" });
    if (numeric && r.value && !/^\d+$/.test(r.value))
      ctx.addIssue({ code: "custom", path: ["value"], message: "Enter a whole number" });
    if (r.field === "whatsapp_consent" && r.value && !["yes", "no"].includes(r.value))
      ctx.addIssue({ code: "custom", path: ["value"], message: "Choose yes or no" });
  });
export type Rule = z.output<typeof Rule>;

const name40 = z.string().trim().max(40);

export const Action = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("award_points"),
    points: z.number().int().min(0).max(100_000),
    reason: z.string().trim().max(120).default(""),
  }),
  z.object({ kind: z.literal("assign_tag"), tag: name40 }),
  z.object({ kind: z.literal("generate_coupon"), couponId: uuidOrNull }),
  z.object({ kind: z.literal("send_whatsapp"), templateId: z.string().max(80).nullable() }),
  z.object({ kind: z.literal("add_to_segment"), segment: name40 }),
  z.object({ kind: z.literal("trigger_campaign"), campaignId: uuidOrNull }),
]);
export type Action = z.output<typeof Action>;

const stepId = z.string().trim().min(1).max(40);

export type Step =
  | { id: string; type: "condition"; rule: Rule }
  | { id: string; type: "wait"; amount: number; unit: "minutes" | "hours" | "days" }
  | { id: string; type: "action"; action: Action }
  | { id: string; type: "branch"; rule: Rule; yes: Step[]; no: Step[] }
  | { id: string; type: "end" };

export const Step: z.ZodType<Step> = z.lazy(() =>
  z.discriminatedUnion("type", [
    z.object({ id: stepId, type: z.literal("condition"), rule: Rule }),
    z.object({
      id: stepId,
      type: z.literal("wait"),
      amount: z.number().int().min(0).max(1000),
      unit: z.enum(["minutes", "hours", "days"]),
    }),
    z.object({ id: stepId, type: z.literal("action"), action: Action }),
    z.object({
      id: stepId,
      type: z.literal("branch"),
      rule: Rule,
      yes: z.array(Step).max(50),
      no: z.array(Step).max(50),
    }),
    z.object({ id: stepId, type: z.literal("end") }),
  ]),
) as z.ZodType<Step>;

/** At most 60 steps in all, with unique ids. */
const Steps = z
  .array(Step)
  .max(50)
  .superRefine((steps, ctx) => {
    const ids: string[] = [];
    const walk = (list: Step[]) => {
      for (const s of list) {
        ids.push(s.id);
        if (s.type === "branch") {
          walk(s.yes);
          walk(s.no);
        }
      }
    };
    walk(steps);
    if (ids.length > 60)
      ctx.addIssue({ code: "custom", message: "Keep a workflow to 60 steps or fewer" });
    if (new Set(ids).size !== ids.length)
      ctx.addIssue({ code: "custom", message: "Each step needs its own id" });
  });

const meta = {
  name: z.string().trim().min(1, "Give the workflow a name").max(80, "Keep it under 80 characters"),
  description: z.string().trim().max(240, "Keep it under 240 characters").default(""),
};

export const CreateWorkflowBody = z.object({ ...meta, trigger: Trigger });
export type CreateWorkflowBody = z.output<typeof CreateWorkflowBody>;

export const SaveWorkflowBody = z.object({
  ...meta,
  trigger: Trigger,
  steps: Steps,
  version: z.number().int().min(1),
});
export type SaveWorkflowBody = z.output<typeof SaveWorkflowBody>;

export const TestWorkflowBody = z.object({
  trigger: Trigger,
  steps: Steps,
  profile: z.object({
    pointsBalance: z.number().int().min(0).max(100_000_000),
    verifiedVisits: z.number().int().min(0).max(1_000_000),
    tier: z.string().trim().max(40),
    tags: z.string().trim().max(400),
    whatsappConsent: z.boolean(),
    daysSinceLastVisit: z.number().int().min(0).max(10_000),
  }),
});
export type TestWorkflowBody = z.output<typeof TestWorkflowBody>;
