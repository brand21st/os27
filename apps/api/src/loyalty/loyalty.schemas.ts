import { loyaltyEvents, loyaltyTierIds } from "@engage/database";
import { z } from "zod";

// Mirrors the dashboard's loyalty form payload (`payload` in apps/web/lib/dashboard/loyalty-queries).
// The database checks the tier order again.

/** Earning rules the server can pay out today. Purchases aren't recorded yet. */
export const LIVE_EVENTS = new Set<string>(["verified_visit", "campaign_joined"]);

const Tier = z.object({
  id: z.enum(loyaltyTierIds),
  name: z.string().trim().min(2, "Name the tier").max(30),
  threshold: z.number().int().min(0).max(10_000_000),
  multiplier: z.number().min(1, "At least 1×").max(5, "5× at most"),
  benefits: z
    .array(z.string().trim().max(120))
    .max(8)
    .transform((b) => b.filter(Boolean)),
});

const Rule = z.object({
  event: z.enum(loyaltyEvents),
  enabled: z.boolean(),
  points: z.number().int().min(1, "At least 1").max(10_000),
  dailyCap: z.number().int().min(1, "At least 1").max(1_000_000).nullable(),
});

export const LoyaltyProgramBody = z
  .object({
    name: z.string().trim().min(2, "Name the programme").max(60),
    qualifyBy: z.enum(["lifetime", "rolling_12m"]),
    expiry: z.object({ enabled: z.boolean(), months: z.number().int().min(3).max(60) }),
    tiers: z.array(Tier).length(3),
    rules: z.array(Rule).max(4),
  })
  .superRefine((v, ctx) => {
    v.tiers.forEach((t, i) => {
      if (t.id !== loyaltyTierIds[i])
        ctx.addIssue({
          code: "custom",
          path: ["tiers", i, "id"],
          message: "Tiers are bronze, silver and gold, in that order",
        });
      if (i === 0 && t.threshold !== 0)
        ctx.addIssue({
          code: "custom",
          path: ["tiers", 0, "threshold"],
          message: "The first tier starts at 0",
        });
      const prev = v.tiers[i - 1];
      if (prev && t.threshold <= prev.threshold)
        ctx.addIssue({
          code: "custom",
          path: ["tiers", i, "threshold"],
          message: `Must be more than ${prev.name}`,
        });
      if (prev && t.multiplier < prev.multiplier)
        ctx.addIssue({
          code: "custom",
          path: ["tiers", i, "multiplier"],
          message: `Can't be lower than ${prev.name}`,
        });
    });
    const seen = new Set<string>();
    v.rules.forEach((r, i) => {
      if (seen.has(r.event))
        ctx.addIssue({ code: "custom", path: ["rules", i, "event"], message: "Listed twice" });
      seen.add(r.event);
    });
  });
export type LoyaltyProgramBody = z.infer<typeof LoyaltyProgramBody>;
