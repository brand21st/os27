import { qrColors, qrTypes } from "@engage/database";
import { z } from "zod";

// Request shapes match the payloads in apps/web/lib/dashboard/qr-queries.ts.

const httpsUrl = z
  .url({ protocol: /^https$/, error: "Enter a full https:// link" })
  .max(2000, "Keep the link under 2000 characters");

export const QrDestination = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("default") }),
  z.object({ kind: z.literal("custom"), url: httpsUrl }),
]);
export type QrDestination = z.infer<typeof QrDestination>;

const Style = z.object({
  color: z.enum(qrColors, { error: "Pick one of the high-contrast colours" }),
  ecc: z.enum(["M", "Q"]),
});

const optionalId = z
  .union([z.uuid().toLowerCase(), z.literal("")])
  .nullish()
  .transform((v) => (v ? v : null));

export const CreateQrBody = z
  .object({
    type: z.enum(qrTypes),
    label: z.string().trim().min(1, "Give the code a name").max(80, "Keep it under 80 characters"),
    campaignId: optionalId,
    businessId: optionalId,
    locationId: optionalId,
    checkpointName: z
      .string()
      .trim()
      .max(60)
      .nullish()
      .transform((v) => (v ? v : null)),
    couponCode: z
      .string()
      .trim()
      .toUpperCase()
      .nullish()
      .transform((v) => (v ? v : null)),
    destination: QrDestination,
    style: Style,
  })
  .superRefine((v, ctx) => {
    const need = (field: "campaignId" | "businessId" | "locationId", message: string) => {
      if (!v[field]) ctx.addIssue({ code: "custom", path: [field], message });
    };
    if (v.type === "campaign" || v.type === "checkpoint" || v.type === "coupon")
      need("campaignId", "Choose a campaign");
    if (v.type === "business") need("businessId", "Choose a business");
    if (v.type === "location" || v.type === "checkpoint") need("locationId", "Choose a location");
    if (v.type === "checkpoint" && !v.checkpointName)
      ctx.addIssue({ code: "custom", path: ["checkpointName"], message: "Name the checkpoint" });
    if (v.type === "coupon" && !/^[A-Z0-9-]{3,24}$/.test(v.couponCode ?? ""))
      ctx.addIssue({
        code: "custom",
        path: ["couponCode"],
        message: "3–24 letters, numbers or hyphens",
      });
    if (v.type === "checkpoint" && v.destination.kind === "custom")
      ctx.addIssue({
        code: "custom",
        path: ["destination", "url"],
        message: "Checkpoint codes must open the verification page",
      });
  });
export type CreateQrBody = z.infer<typeof CreateQrBody>;

export const BulkQrBody = z
  .object({
    type: z.enum(["location", "checkpoint"]),
    campaignId: optionalId,
    locationIds: z
      .array(z.uuid().toLowerCase())
      .min(1, "Choose at least one location")
      .max(200)
      .transform((ids) => [...new Set(ids)]),
    perLocation: z.number().int().min(1).max(10),
    color: Style.shape.color,
    ecc: Style.shape.ecc,
  })
  .superRefine((v, ctx) => {
    if (v.type === "checkpoint" && !v.campaignId)
      ctx.addIssue({ code: "custom", path: ["campaignId"], message: "Choose a campaign" });
    if (v.locationIds.length * (v.type === "checkpoint" ? v.perLocation : 1) > 200)
      ctx.addIssue({
        code: "custom",
        path: ["perLocation"],
        message: "That would create more than 200 codes. Split it into smaller batches.",
      });
  });
export type BulkQrBody = z.infer<typeof BulkQrBody>;

export const UpdateQrBody = z
  .object({
    label: z.string().trim().min(1).max(80).optional(),
    status: z.enum(["active", "disabled"]).optional(),
    destination: QrDestination.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: "Change the label, status or destination",
  });
export type UpdateQrBody = z.infer<typeof UpdateQrBody>;

export const ListQrQuery = z.object({
  q: z.string().trim().max(100).optional(),
  type: z.enum(qrTypes).optional(),
  status: z.enum(["active", "disabled"]).optional(),
  locationId: z.uuid().toLowerCase().optional(),
  campaignId: z.uuid().toLowerCase().optional(),
});
export type ListQrQuery = z.infer<typeof ListQrQuery>;

export const QrAnalyticsQuery = z.object({
  range: z.enum(["7d", "30d", "90d"]).default("30d"),
});
export type QrAnalyticsQuery = z.infer<typeof QrAnalyticsQuery>;

/** Short code alphabet (as in the dashboard): no 0/O or 1/I, so codes survive being retyped. */
export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const SHORT_CODE = /^[A-HJ-NP-Z2-9]{6,10}$/;
