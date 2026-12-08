import { contributionKinds, placementKinds, sponsorStatuses } from "@engage/database";
import { z } from "zod";

// Mirrors the dashboard's sponsor forms (`SponsorInput` and `SponsorPackageInput` in
// apps/web/lib/dashboard/contracts.ts), which send optional numbers and dates as strings.
// The database checks the same rules again.

const rupees = (label: string, min = 0) =>
  z.coerce
    .number({ message: `${label} must be a number` })
    .int(`${label} must be in whole rupees`)
    .min(min, min ? `Enter the ${label.toLowerCase()}` : `${label} can't be negative`)
    .max(100_000_000, `${label} is too large`);

/** "" or null → null; otherwise the parsed value. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? null : v),
    schema.nullable(),
  ) as unknown as z.ZodType<z.output<T> | null, unknown>;

const day = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-01-15")
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), "Use a date like 2027-01-15");

export const SponsorPackageBody = z.object({
  name: z.string().trim().min(2, "Name the package").max(40),
  price: rupees("Price"),
  slots: optional(z.coerce.number().int().min(1, "At least 1").max(100, "100 at most")),
  /** One benefit per line. */
  benefits: z
    .string()
    .max(600, "Keep it under 600 characters")
    .default("")
    .transform((v) =>
      v
        .split("\n")
        .map((b) => b.trim())
        .filter(Boolean),
    )
    .refine((v) => v.length <= 20, "Up to 20 benefits"),
  placements: z
    .array(z.enum(placementKinds))
    .min(1, "Include at least one placement")
    .max(placementKinds.length)
    .transform((v) => [...new Set(v)]),
});
export type SponsorPackageBody = z.infer<typeof SponsorPackageBody>;

export const SponsorBody = z
  .object({
    name: z.string().trim().min(2, "Name the sponsor").max(80),
    website: z
      .string()
      .trim()
      .max(200)
      .refine((v) => !v || /^https:\/\/[^\s]+\.[^\s]+$/.test(v), "Use a full https:// address")
      .default(""),
    contactName: z.string().trim().max(80).default(""),
    contactEmail: z
      .string()
      .trim()
      .max(120)
      .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "That email doesn't look right")
      .default(""),
    contactPhone: z
      .string()
      .trim()
      .max(20)
      .refine((v) => !v || /^\+?[\d -]{7,20}$/.test(v), "That number doesn't look right")
      .default(""),
    status: z.enum(sponsorStatuses),
    packageId: optional(z.uuid("Unknown package").toLowerCase()),
    contractValue: optional(rupees("Contract value")),
    startsAt: optional(day),
    endsAt: optional(day),
    placements: z
      .array(
        z.object({
          id: z.string().optional(),
          kind: z.enum(placementKinds),
          label: z.string().trim().min(2, "Say where it appears").max(80),
        }),
      )
      .max(20, "Up to 20 placements")
      .default([]),
    contributions: z
      .array(
        z.object({
          id: z.string().optional(),
          campaignId: z.uuid("Choose a campaign").toLowerCase(),
          kind: z.enum(contributionKinds),
          amount: rupees("Amount", 1),
          note: z.string().trim().max(120).default(""),
        }),
      )
      .max(20, "Up to 20 contributions")
      .default([]),
    notes: z.string().trim().max(500, "Keep notes under 500 characters").default(""),
  })
  .superRefine((s, ctx) => {
    const add = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    if (s.startsAt && s.endsAt && s.endsAt < s.startsAt)
      add(["endsAt"], "End date must be after the start");
    if (s.status === "active") {
      if (!s.startsAt) add(["startsAt"], "An active sponsor needs a start date");
      if (!s.contactName) add(["contactName"], "Add a contact for an active sponsor");
    }
  });
export type SponsorBody = z.infer<typeof SponsorBody>;
