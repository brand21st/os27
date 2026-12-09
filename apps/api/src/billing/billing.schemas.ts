import { z } from "zod";

// Mirrors the billing inputs in apps/web/lib/dashboard/contracts.ts. The database checks the
// GSTIN format and lengths again.

export const PlanId = z.enum(["starter", "growth", "scale"]);
export type PlanId = z.output<typeof PlanId>;
export const BillingInterval = z.enum(["month", "year"]);
export type BillingInterval = z.output<typeof BillingInterval>;

export const ChangePlanBody = z.strictObject({ plan: PlanId, interval: BillingInterval });
export type ChangePlanBody = z.output<typeof ChangePlanBody>;

/** What Razorpay Checkout hands back after the customer authorises the subscription. */
export const VerifyCheckoutBody = z.strictObject({
  subscriptionId: z.string().trim().regex(/^sub_[A-Za-z0-9]{6,40}$/, "Unknown subscription"),
  paymentId: z.string().trim().regex(/^pay_[A-Za-z0-9]{6,40}$/, "Unknown payment"),
  signature: z.string().trim().regex(/^[0-9a-f]{64}$/i, "Invalid signature"),
});
export type VerifyCheckoutBody = z.output<typeof VerifyCheckoutBody>;

/** GSTIN: 2-digit state code, PAN, entity number, Z, checksum. */
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export const BillingDetailsBody = z.strictObject({
  legalName: z.string().trim().min(2, "Enter the registered business name").max(200),
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email")).pipe(z.string().max(320)),
  taxId: z
    .union([z.literal(""), z.null(), z.string().trim().toUpperCase().regex(GSTIN, "Enter a 15-character GSTIN")])
    .optional()
    .transform((v) => v || null),
  address: z.string().trim().min(10, "Enter the full billing address").max(400),
});
export type BillingDetailsBody = z.output<typeof BillingDetailsBody>;
