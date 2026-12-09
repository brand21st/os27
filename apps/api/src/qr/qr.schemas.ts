import { qrColors, qrEccLevels, qrTypes } from "@engage/database";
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

const hex = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Use a #rrggbb colour")
  .toLowerCase();
const unit = z.number().min(0).max(1);

/** Visual studio settings. Mirrors `QrDesign` in apps/web/lib/dashboard/contracts.ts. */
export const QrDesign = z.object({
  v: z.literal(1),
  format: z.enum(["card", "stamp"]),
  dark: hex,
  light: hex,
  background: hex,
  image: z.object({
    zoom: z.number().min(1).max(4),
    x: z.number().min(-1).max(1),
    y: z.number().min(-1).max(1),
    brightness: z.number().min(0).max(2),
    contrast: z.number().min(0).max(2),
    saturation: z.number().min(0).max(2),
    opacity: unit,
  }),
  subject: z.object({
    shape: z.enum(["ellipse", "rect", "off"]),
    x: z.number().min(-0.5).max(0.5),
    y: z.number().min(-0.5).max(0.5),
    w: z.number().min(0.05).max(1),
    h: z.number().min(0.05).max(1),
    soft: unit,
    onSubject: unit,
    onBackground: unit,
  }),
  protection: unit,
});
export type QrDesign = z.infer<typeof QrDesign>;

/** Downscaled picture for a design, as a data URL (kept well under the 1 MB body limit). */
export const QrDesignImage = z
  .string()
  .max(700_000, "The picture is too large. Use a smaller image.")
  .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, "Upload a PNG, JPG or WebP");

/** Custom short link: 3–32 letters, digits or hyphens. Stored upper case. */
export const CUSTOM_CODE = /^[A-Z0-9][A-Z0-9-]{2,31}$/;

export const UpdateQrBody = z
  .object({
    label: z.string().trim().min(1, "Give the code a name").max(80).optional(),
    status: z.enum(["active", "disabled"]).optional(),
    destination: QrDestination.optional(),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(CUSTOM_CODE, "3–32 letters, numbers or hyphens, starting with a letter or number")
      .optional(),
    ecc: z.enum(qrEccLevels).optional(),
    design: QrDesign.nullable().optional(),
    designImage: QrDesignImage.nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: "Change the label, short link, status, destination or design",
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
/** Anything a short link may be: a random code or a custom one. */
export const SHORT_CODE = CUSTOM_CODE;
