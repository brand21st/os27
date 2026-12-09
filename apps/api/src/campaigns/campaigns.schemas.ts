import { campaignTypes } from "@engage/database";
import { z } from "zod";

// Mirrors `CampaignConfig` in apps/web/lib/dashboard/contracts.ts (the wizard output). The API
// re-validates it: the dashboard's copy is for form feedback only.

const day = /^\d{4}-\d{2}-\d{2}$/;
/** `YYYY-MM-DD` (a whole day in the campaign's local time) or a full ISO timestamp. */
const dateOrInstant = z
  .string()
  .trim()
  .refine(
    (v) =>
      day.test(v)
        ? !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
        : !Number.isNaN(Date.parse(v)) && /T/.test(v),
    {
      message: "Use a date like 2027-01-15",
    },
  );

export const CampaignType = z.enum(campaignTypes);
export const Verification = z.enum(["merchant_confirm", "rotating_qr", "purchase_receipt"]);

export const CampaignConfig = z.object({
  schemaVersion: z.literal(1),
  objective: z.enum(["acquire", "repeat", "footfall", "social", "feedback", "sales"]),
  type: CampaignType,
  name: z.string().trim().min(3, "Use at least 3 characters").max(80),
  audience: z.object({
    scope: z.enum(["everyone", "new", "returning", "segment"]),
    segmentId: z.string().max(100).optional(),
    requireMarketingConsent: z.boolean(),
  }),
  rules: z
    .object({
      startsAt: dateOrInstant,
      endsAt: dateOrInstant,
      maxParticipationsPerCustomer: z.coerce.number().int().min(1).max(100),
      verification: Verification,
    })
    .refine((r) => r.endsAt >= r.startsAt, {
      message: "End date must be on or after the start date",
      path: ["endsAt"],
    }),
  locationIds: z
    .array(z.uuid("Unknown location").toLowerCase())
    .min(1, "Add at least one location")
    .max(500)
    .transform((ids) => [...new Set(ids)]),
  rewards: z.object({
    pointsPerAction: z.coerce.number().int().min(0).max(10_000),
    rewardIds: z.array(z.string().max(100)).max(50),
  }),
  branding: z.object({
    headline: z.string().trim().min(3, "Add a short headline").max(60),
    accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a hex colour like #7B61FF"),
  }),
});
export type CampaignConfig = z.infer<typeof CampaignConfig>;

export const CreateCampaignBody = z.object({
  config: CampaignConfig,
  publish: z.boolean().default(false),
});
export type CreateCampaignBody = z.infer<typeof CreateCampaignBody>;

export const UpdateConfigBody = z.object({ config: CampaignConfig });
export type UpdateConfigBody = z.infer<typeof UpdateConfigBody>;

export const CampaignStatus = z.enum([
  "draft",
  "scheduled",
  "active",
  "paused",
  "completed",
  "archived",
]);
export type CampaignStatus = z.infer<typeof CampaignStatus>;

export const ListCampaignsQuery = z.object({
  status: CampaignStatus.optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListCampaignsQuery = z.infer<typeof ListCampaignsQuery>;

export const CampaignAction = z.enum(["publish", "pause", "resume", "archive", "duplicate"]);
export type CampaignAction = z.infer<typeof CampaignAction>;

/* ---------- Checkpoints and verification ---------- */

export const CreateCheckpointBody = z.object({
  locationId: z.uuid().toLowerCase(),
  name: z.string().trim().min(1, "Name the checkpoint").max(60),
  points: z.number().int().min(0).max(10_000).optional(),
});
export type CreateCheckpointBody = z.infer<typeof CreateCheckpointBody>;

export const UpdateCheckpointBody = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    points: z.number().int().min(0).max(10_000).optional(),
    status: z.enum(["active", "inactive"]).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: "Change the name, points or status",
  });
export type UpdateCheckpointBody = z.infer<typeof UpdateCheckpointBody>;

export const IssueTokenBody = z.object({
  ttlSeconds: z.number().int().min(30).max(300).default(60),
});
export type IssueTokenBody = z.infer<typeof IssueTokenBody>;

export const ClaimAction = z.enum(["confirm", "reject"]);

/** A reason is kept only when rejecting; the customer sees it. */
export const DecideClaimBody = z
  .object({ reason: z.string().trim().min(3, "Say why, in a few words").max(200).nullish() })
  .nullish();
export type DecideClaimBody = z.infer<typeof DecideClaimBody>;

/* ---------- Customer ---------- */

export const JoinCampaignBody = z.object({
  consents: z
    .array(z.enum(["marketing_email", "marketing_sms", "marketing_whatsapp", "analytics"]))
    .max(4)
    .default([]),
  /** Invite code from a friend's referral link (phase 13 flows). Credited on a first join. */
  ref: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{12}$/)
    .optional(),
});
export type JoinCampaignBody = z.infer<typeof JoinCampaignBody>;

export const VerifyVisitBody = z.object({ token: z.string().trim().min(32).max(128) });
export type VerifyVisitBody = z.infer<typeof VerifyVisitBody>;

export const CreateClaimBody = z.object({
  qrCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-HJ-NP-Z2-9]{6,10}$/, "That isn't a checkpoint code"),
});
export type CreateClaimBody = z.infer<typeof CreateClaimBody>;

export const SearchCheckpointsQuery = z.object({
  locationId: z.uuid().toLowerCase().optional(),
  campaignId: z.uuid().toLowerCase().optional(),
});
export type SearchCheckpointsQuery = z.infer<typeof SearchCheckpointsQuery>;

/* ---------- Campaign engines ---------- */

/** Campaign types whose verified visits earn instant-win plays. */
export const INSTANT_WIN_TYPES = new Set<string>(["scan_and_win", "spin_and_win"]);

const Prize = z.object({
  /** Keep an existing prize (its awarded count stays); omit to add one. */
  id: z.uuid().toLowerCase().optional(),
  rewardId: z.uuid("Choose a reward").toLowerCase(),
  label: z.string().trim().min(1, "Name the prize").max(40),
  /** Chance per play, in percent with up to two decimals (0.01–100). */
  chancePercent: z.coerce
    .number()
    .min(0.01, "At least 0.01%")
    .max(100, "100% at most")
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, "Two decimals at most"),
  /** How many the campaign gives away. null = only the reward's own stock. */
  quantity: z.coerce.number().int().min(1).max(1_000_000).nullish(),
});

export const SetPrizesBody = z
  .object({ prizes: z.array(Prize).max(12, "12 prizes at most") })
  .superRefine((v, ctx) => {
    const total = v.prizes.reduce((sum, p) => sum + Math.round(p.chancePercent * 100), 0);
    if (total > 10_000)
      ctx.addIssue({
        code: "custom",
        path: ["prizes"],
        message: "Chances add up to more than 100%",
      });
    const ids = v.prizes.map((p) => p.id).filter(Boolean);
    if (new Set(ids).size !== ids.length)
      ctx.addIssue({ code: "custom", path: ["prizes"], message: "A prize is listed twice" });
  });
export type SetPrizesBody = z.infer<typeof SetPrizesBody>;
