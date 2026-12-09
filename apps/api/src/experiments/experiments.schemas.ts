import { z } from "zod";

// Mirrors `ExperimentInput` in apps/web/lib/dashboard/contracts.ts. The database checks the plan
// again and keeps it fixed once the experiment starts.

const optionalUuid = z
  .union([z.uuid().toLowerCase(), z.literal(""), z.null()])
  .optional()
  .transform((v) => v || null);

const Variant = z.object({
  name: z.string().trim().min(1, "Name this variant").max(60, "Keep it under 60 characters"),
  refId: optionalUuid,
  headline: z.string().trim().max(80, "Keep it under 80 characters").default(""),
  body: z.string().trim().max(280, "Keep it under 280 characters").default(""),
});

export const ExperimentBody = z
  .object({
    name: z.string().trim().min(1, "Give the experiment a name").max(80),
    kind: z.enum(["campaign", "offer", "message"]),
    objective: z
      .string()
      .trim()
      .min(10, "Say what you want to learn, in a sentence")
      .max(400, "Keep it under 400 characters"),
    campaignId: optionalUuid,
    audience: z.object({
      segment: z.enum(["all", "new", "active", "lapsed"]),
      locationId: optionalUuid,
    }),
    a: Variant,
    b: Variant,
    splitA: z.coerce.number().int().min(10, "At least 10%").max(90, "At most 90%"),
    metric: z.enum(["join_rate", "verified_visit_rate", "claim_rate", "redemption_rate"]),
    baselineRate: z.coerce.number().min(0.5).max(95),
    minDetectable: z.coerce.number().min(0.5).max(50),
    durationDays: z.coerce.number().int().min(7, "Run it for at least 7 days").max(90),
  })
  .superRefine((v, ctx) => {
    const add = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    const needsRef = v.kind !== "message";
    for (const key of ["a", "b"] as const) {
      if (needsRef && !v[key].refId)
        add([key, "refId"], v.kind === "campaign" ? "Choose a campaign" : "Choose a reward");
      if (!needsRef && !v[key].headline) add([key, "headline"], "Write a headline");
    }
    if (needsRef && v.a.refId && v.a.refId === v.b.refId)
      add(["b", "refId"], "Pick something different from A");
    if (!needsRef && v.a.headline === v.b.headline && v.a.body === v.b.body)
      add(["b", "headline"], "B has to differ from A");
    if (v.kind !== "campaign" && !v.campaignId)
      add(["campaignId"], "Choose the campaign it runs in");
  });
export type ExperimentBody = z.output<typeof ExperimentBody>;

export const StopBody = z.object({
  reason: z.string().trim().min(3, "Say why, in a few words").max(200),
});
export type StopBody = z.output<typeof StopBody>;

export const ExposuresBody = z.object({ campaignId: optionalUuid });
export type ExposuresBody = z.output<typeof ExposuresBody>;
