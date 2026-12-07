import { z } from "zod";

/**
 * Proposed /api/v1 response contracts used by the dashboard.
 * They move to `packages/validation` once the matching NestJS modules exist (M4–M6),
 * so the API and the dashboard validate against the same schemas.
 */

export const DATE_RANGES = [
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
] as const;
export type DateRange = (typeof DATE_RANGES)[number]["value"];

/** measured = counted from events; estimated = modelled; unavailable = not tracked yet. */
export const Availability = z.enum(["measured", "estimated", "unavailable"]);
export type Availability = z.infer<typeof Availability>;

export const MetricKey = z.enum([
  "customers",
  "engagements",
  "qr_scans",
  "verified_visits",
  "active_campaigns",
  "conversion_rate",
  "returning_customers",
  "reward_redemptions",
]);
export type MetricKey = z.infer<typeof MetricKey>;

export const Metric = z.object({
  key: MetricKey,
  value: z.number().nullable(),
  /** Same metric for the previous period of equal length; null when not comparable. */
  previousValue: z.number().nullable(),
  unit: z.enum(["count", "percent"]),
  availability: Availability,
  /** One point per day in the period, oldest first. */
  trend: z.array(z.number()),
});
export type Metric = z.infer<typeof Metric>;

export const CampaignStatus = z.enum([
  "draft",
  "scheduled",
  "active",
  "paused",
  "completed",
  "archived",
]);
export type CampaignStatus = z.infer<typeof CampaignStatus>;

export const CampaignType = z.enum([
  "treasure_hunt",
  "scan_and_win",
  "digital_passport",
  "spin_and_win",
  "loyalty",
  "referral",
  "photo_challenge",
  "creative_contest",
  "quiz",
  "feedback",
  "coupon",
]);
export type CampaignType = z.infer<typeof CampaignType>;

export const CampaignSummary = z.object({
  id: z.string(),
  name: z.string(),
  type: CampaignType,
  status: CampaignStatus,
  participants: z.number(),
  engagements: z.number(),
  verifiedConversions: z.number(),
  budget: z.object({ amount: z.number(), currency: z.string() }).nullable(),
  startsAt: z.string().nullable(),
  endsAt: z.string().nullable(),
  configVersion: z.number().int(),
  updatedAt: z.string(),
});
export type CampaignSummary = z.infer<typeof CampaignSummary>;

export const OverviewResponse = z.object({
  period: z.object({ from: z.string(), to: z.string() }),
  metrics: z.array(Metric),
  growth: z.array(z.object({ date: z.string(), customers: z.number(), engagements: z.number() })),
  activeCampaigns: z.array(CampaignSummary),
  funnel: z.array(z.object({ stage: z.string(), count: z.number() })),
  activity: z.array(
    z.object({
      id: z.string(),
      at: z.string(),
      kind: z.enum(["joined", "scan", "visit_verified", "reward_claimed", "reward_redeemed"]),
      /** Already masked by the API (e.g. "Priya S."). The dashboard never receives raw PII here. */
      customerLabel: z.string(),
      detail: z.string(),
    }),
  ),
});
export type OverviewResponse = z.infer<typeof OverviewResponse>;

export const Recommendation = z.object({
  id: z.string(),
  kind: z.enum([
    "repeat_visits",
    "loyalty_campaign",
    "reengage_inactive",
    "campaign_conversion",
    "reward_distribution",
    "top_locations",
  ]),
  title: z.string(),
  evidence: z.array(z.object({ label: z.string(), value: z.string() })),
  objective: z.string(),
  suggestedAction: z.string(),
  analysisPeriod: z.object({ from: z.string(), to: z.string() }),
  priority: z.enum(["high", "medium", "low"]),
  approval: z.enum(["pending", "approved", "dismissed"]),
  /** true when the item is illustrative rather than derived from this organisation's data. */
  isExample: z.boolean(),
});
export type Recommendation = z.infer<typeof Recommendation>;

export const Paginated = <T extends z.ZodType>(item: T) =>
  z.object({
    items: z.array(item),
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
  });
export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

/* ---------- Campaign configuration (wizard output, versioned) ---------- */

export const CAMPAIGN_OBJECTIVES = [
  { value: "acquire", label: "Acquire new customers", hint: "Bring first-time visitors in." },
  { value: "repeat", label: "Drive repeat visits", hint: "Turn visitors into regulars." },
  { value: "footfall", label: "Increase store footfall", hint: "Move people between locations." },
  { value: "social", label: "Grow social audience", hint: "Follows, reviews and shares." },
  { value: "feedback", label: "Collect feedback", hint: "Hear from customers after a visit." },
  { value: "sales", label: "Lift sales", hint: "Coupons and offers that convert." },
] as const;

export const CampaignConfig = z.object({
  schemaVersion: z.literal(1),
  objective: z.enum(["acquire", "repeat", "footfall", "social", "feedback", "sales"]),
  type: CampaignType,
  name: z.string().trim().min(3, "Use at least 3 characters").max(80),
  audience: z.object({
    scope: z.enum(["everyone", "new", "returning", "segment"]),
    segmentId: z.string().optional(),
    requireMarketingConsent: z.boolean(),
  }),
  rules: z
    .object({
      startsAt: z.string().min(1, "Choose a start date"),
      endsAt: z.string().min(1, "Choose an end date"),
      maxParticipationsPerCustomer: z.coerce.number().int().min(1).max(100),
      verification: z.enum(["merchant_confirm", "rotating_qr", "purchase_receipt"]),
    })
    .refine((r) => r.endsAt >= r.startsAt, {
      message: "End date must be on or after the start date",
      path: ["endsAt"],
    }),
  locationIds: z.array(z.string()).min(1, "Add at least one location"),
  rewards: z.object({
    pointsPerAction: z.coerce.number().int().min(0).max(10_000),
    rewardIds: z.array(z.string()),
  }),
  branding: z.object({
    headline: z.string().trim().min(3, "Add a short headline").max(60),
    accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a hex colour like #7B61FF"),
  }),
});
export type CampaignConfig = z.infer<typeof CampaignConfig>;
export type CampaignConfigInput = z.input<typeof CampaignConfig>;
