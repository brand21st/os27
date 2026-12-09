import { couponCodeStatuses, couponKinds, couponStatuses } from "@engage/database";
import { z } from "zod";

// Mirrors the dashboard's coupon form payload (`useCreateCoupon` in
// apps/web/lib/dashboard/coupon-queries.ts). The database checks the same rules again.

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-01-15")
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), "Use a date like 2027-01-15");

const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9-]{3,20}$/, "3–20 letters, numbers or dashes");

export const CouponBody = z
  .object({
    name: z.string().trim().min(2, "Name the coupon").max(80),
    kind: z.enum(couponKinds),
    code,
    /** Single-use: how many codes to make now. */
    quantity: z.coerce.number().int().min(1).max(5000).nullish(),
    discount: z.object({
      kind: z.enum(["percent", "amount"]),
      value: z.coerce.number().positive("Enter the discount").max(1_000_000),
      minSpend: z.coerce.number().min(0).max(100_000_000).nullish(),
    }),
    /** null = every business in the organisation. */
    businessIds: z
      .array(z.uuid("Unknown business").toLowerCase())
      .max(200)
      .nullish()
      .transform((ids) => (ids ? [...new Set(ids)] : null)),
    campaignId: z.uuid().toLowerCase().nullish(),
    validFrom: day.nullish(),
    validUntil: day.nullish(),
    /** Shared codes only. null = unlimited. */
    usageLimit: z.coerce.number().int().min(1).max(10_000_000).nullish(),
    perCustomer: z.coerce.number().int().min(1).max(20).default(1),
  })
  .superRefine((v, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    if (v.discount.kind === "percent" && v.discount.value > 100) issue("discount", "100% at most");
    if (v.kind === "single_use" && !v.quantity) issue("quantity", "Say how many codes to make");
    if (v.kind === "single_use" && v.usageLimit) issue("usageLimit", "Only for shared codes");
    if (v.businessIds && v.businessIds.length === 0)
      issue("businessIds", "Choose at least one business");
    if (v.validFrom && v.validUntil && v.validUntil < v.validFrom)
      issue("validUntil", "Ends before it starts");
  });
export type CouponBody = z.infer<typeof CouponBody>;

export const ListCouponsQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(couponStatuses).optional(),
  /** `reward` lists coupons issued by rewards, which stay in Rewards for now. */
  kind: z.enum([...couponKinds, "reward"]).optional(),
});
export type ListCouponsQuery = z.infer<typeof ListCouponsQuery>;

export const ListCodesQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum([...couponCodeStatuses, "expired"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListCodesQuery = z.infer<typeof ListCodesQuery>;

export const IssueCodesBody = z.object({
  quantity: z.coerce.number().int().min(1, "At least 1").max(5000, "5,000 at a time at most"),
});
export type IssueCodesBody = z.infer<typeof IssueCodesBody>;

export const CouponStatusBody = z.object({ status: z.enum(couponStatuses) });
export type CouponStatusBody = z.infer<typeof CouponStatusBody>;

export const AnalyticsQuery = z.object({
  days: z.coerce.number().int().min(7).max(90).default(30),
});
export type AnalyticsQuery = z.infer<typeof AnalyticsQuery>;

/* ---------- Counter ---------- */

export const CouponCode = z.string().trim().toUpperCase().min(3).max(32);

export const CouponLookupQuery = z.object({ locationId: z.uuid().toLowerCase() });
export type CouponLookupQuery = z.infer<typeof CouponLookupQuery>;

export const RedeemCouponBody = z.object({
  code: CouponCode,
  locationId: z.uuid().toLowerCase(),
  /** Needed for shared codes, so the per-customer limit holds. */
  memberCode: z.string().trim().min(4).max(20).nullish(),
});
export type RedeemCouponBody = z.infer<typeof RedeemCouponBody>;
