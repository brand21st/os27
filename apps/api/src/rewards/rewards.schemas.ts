import { claimStatuses, ledgerReasons, rewardStatuses, rewardTypes } from "@engage/database";
import { z } from "zod";

// Mirrors the dashboard's reward form payload (`rewardPayload` in apps/web/lib/dashboard). The API
// re-validates everything; the dashboard's checks are for form feedback only.

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-01-15")
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), "Use a date like 2027-01-15");

export const EligibilityCondition = z.enum([
  "points_balance",
  "verified_visits",
  "unique_businesses",
  "verified_purchases",
  "campaign_joined",
  "hunt_completed",
  "loyalty_tier",
]);
export type EligibilityCondition = z.infer<typeof EligibilityCondition>;

/** Conditions that need a reference (campaign, hunt or tier) instead of a minimum. */
export const REF_CONDITIONS = new Set<EligibilityCondition>([
  "campaign_joined",
  "hunt_completed",
  "loyalty_tier",
]);

const EligibilityRuleBody = z
  .object({
    type: EligibilityCondition,
    min: z.coerce.number().int().min(1).max(1_000_000).nullish(),
    days: z.coerce.number().int().min(1).max(3650).nullish(),
    refId: z.string().trim().max(100).nullish(),
  })
  .superRefine((r, ctx) => {
    if (REF_CONDITIONS.has(r.type)) {
      if (!r.refId) ctx.addIssue({ code: "custom", path: ["refId"], message: "Choose one" });
    } else if (!r.min) {
      ctx.addIssue({ code: "custom", path: ["min"], message: "Enter 1 or more" });
    }
  })
  .transform((r) => ({
    type: r.type,
    min: REF_CONDITIONS.has(r.type) ? null : (r.min ?? null),
    days:
      r.type === "verified_visits" ||
      r.type === "unique_businesses" ||
      r.type === "verified_purchases"
        ? (r.days ?? null)
        : null,
    refId: REF_CONDITIONS.has(r.type) ? (r.refId ?? null) : null,
  }));

export const RewardBody = z
  .object({
    name: z.string().trim().min(2, "Use at least 2 characters").max(80),
    description: z.string().trim().max(300).default(""),
    type: z.enum(rewardTypes),
    pointsCost: z.coerce.number().int().min(0).max(1_000_000),
    discount: z
      .object({
        kind: z.enum(["percent", "amount"]),
        value: z.coerce.number().positive("Enter more than 0").max(1_000_000),
        minSpend: z.coerce.number().min(0).max(100_000_000).nullish(),
      })
      .nullish(),
    pointsAmount: z.coerce.number().int().min(1).max(1_000_000).nullish(),
    sponsor: z.string().trim().min(1).max(80).nullish(),
    fulfilment: z.enum(["pickup", "digital", "automatic"]),
    redeemAt: z
      .array(z.uuid("Unknown location").toLowerCase())
      .max(200)
      .default([])
      .transform((ids) => [...new Set(ids)]),
    /** null = unlimited stock. */
    total: z.coerce.number().int().min(0).max(10_000_000).nullable(),
    perCustomerLimit: z.coerce.number().int().min(1).max(1000),
    claimValidDays: z.coerce.number().int().min(1).max(3650),
    validFrom: day.nullish(),
    validUntil: day.nullish(),
    eligibility: z.object({
      match: z.enum(["all", "any"]),
      rules: z.array(EligibilityRuleBody).max(8),
    }),
  })
  .superRefine((b, ctx) => {
    if (b.type === "discount_coupon") {
      if (!b.discount)
        ctx.addIssue({ code: "custom", path: ["discount"], message: "Set the discount" });
      else if (b.discount.kind === "percent" && b.discount.value > 100)
        ctx.addIssue({ code: "custom", path: ["discount", "value"], message: "Use 100% or less" });
    }
    if (b.type === "points" && !b.pointsAmount)
      ctx.addIssue({ code: "custom", path: ["pointsAmount"], message: "Enter the points to give" });
    if (b.type === "sponsor" && !b.sponsor)
      ctx.addIssue({ code: "custom", path: ["sponsor"], message: "Name the sponsor" });
    if (b.type !== "points" && b.fulfilment === "automatic")
      ctx.addIssue({
        code: "custom",
        path: ["fulfilment"],
        message: "Only points rewards are fulfilled automatically",
      });
    if (b.validFrom && b.validUntil && b.validUntil < b.validFrom)
      ctx.addIssue({
        code: "custom",
        path: ["validUntil"],
        message: "End date must be on or after the start date",
      });
  })
  // Fields that don't apply to the type are dropped rather than rejected.
  .transform((b) => ({
    ...b,
    discount: b.type === "discount_coupon" ? b.discount! : null,
    pointsAmount: b.type === "points" ? b.pointsAmount! : null,
    sponsor: b.type === "sponsor" ? b.sponsor! : null,
    fulfilment: b.type === "points" ? ("automatic" as const) : b.fulfilment,
    redeemAt: b.type === "points" || b.fulfilment !== "pickup" ? [] : b.redeemAt,
    validFrom: b.validFrom ?? null,
    validUntil: b.validUntil ?? null,
  }));
export type RewardBody = z.infer<typeof RewardBody>;

export const RewardStatusBody = z.object({ status: z.enum(rewardStatuses) });
export type RewardStatusBody = z.infer<typeof RewardStatusBody>;

export const InventoryBody = z.object({
  change: z.coerce
    .number()
    .int()
    .min(-10_000_000)
    .max(10_000_000)
    .refine((v) => v !== 0, "Enter a number other than 0"),
  reason: z.string().trim().min(3, "Say why").max(200),
});
export type InventoryBody = z.infer<typeof InventoryBody>;

export const ListRewardsQuery = z.object({
  q: z.string().trim().max(100).optional(),
  type: z.enum(rewardTypes).optional(),
  status: z.enum(rewardStatuses).optional(),
});
export type ListRewardsQuery = z.infer<typeof ListRewardsQuery>;

const paging = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
};

export const ListClaimsQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(claimStatuses).optional(),
  rewardId: z.uuid().toLowerCase().optional(),
  ...paging,
});
export type ListClaimsQuery = z.infer<typeof ListClaimsQuery>;

export const ListRedemptionsQuery = z.object({
  rewardId: z.uuid().toLowerCase().optional(),
  /** A location id, or `online` for rewards redeemed without a location. */
  locationId: z.union([z.literal("online"), z.uuid().toLowerCase()]).optional(),
  ...paging,
});
export type ListRedemptionsQuery = z.infer<typeof ListRedemptionsQuery>;

export const ListLedgerQuery = z.object({
  q: z.string().trim().max(100).optional(),
  reason: z.enum(ledgerReasons).optional(),
  customerId: z.uuid().toLowerCase().optional(),
  ...paging,
});
export type ListLedgerQuery = z.infer<typeof ListLedgerQuery>;

export const CancelClaimBody = z.object({
  reason: z.string().trim().min(3, "Say why").max(200),
});
export type CancelClaimBody = z.infer<typeof CancelClaimBody>;

export const AdjustPointsBody = z.object({
  customerId: z.uuid().toLowerCase(),
  delta: z.coerce
    .number()
    .int()
    .min(-1_000_000)
    .max(1_000_000)
    .refine((v) => v !== 0, "Enter a number other than 0"),
  note: z.string().trim().min(3, "Say why").max(150),
});
export type AdjustPointsBody = z.infer<typeof AdjustPointsBody>;

/* ---------- Staff ---------- */

const token = z.string().trim().min(20).max(200);
const staffCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-HJ-NP-Z2-9]{6}$/, "Enter the 6-character code");

export const LookupClaimQuery = z
  .object({
    token: token.optional(),
    code: staffCode.optional(),
    /** The counter location, to say whether the reward can be collected there. */
    locationId: z.uuid().toLowerCase().optional(),
  })
  .refine((q) => Boolean(q.token) !== Boolean(q.code), "Send either token or code");
export type LookupClaimQuery = z.infer<typeof LookupClaimQuery>;

export const RedeemBody = z
  .object({
    token: token.optional(),
    staffCode: staffCode.optional(),
    /** Where the reward is handed over. Optional for digital rewards redeemed by org staff. */
    locationId: z.uuid().toLowerCase().nullish(),
  })
  .refine((b) => Boolean(b.token) !== Boolean(b.staffCode), "Send either token or staffCode");
export type RedeemBody = z.infer<typeof RedeemBody>;

/* ---------- Customers ---------- */

export const LedgerLimitQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type LedgerLimitQuery = z.infer<typeof LedgerLimitQuery>;
