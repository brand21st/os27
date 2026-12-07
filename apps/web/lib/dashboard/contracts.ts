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

/* ---------- Businesses and locations (M3) ---------- */
/*
 * Column names and enums mirror insforge/migrations/*_platform-foundation.sql.
 * Fields marked "proposed" are in the product spec but not yet in that migration; they need a
 * follow-up migration before the API can return them, so the UI treats them as optional.
 */

export const BusinessStatus = z.enum(["pending", "active", "suspended", "archived"]);
export type BusinessStatus = z.infer<typeof BusinessStatus>;

export const BUSINESS_CATEGORIES = [
  "Café & restaurant",
  "Retail",
  "Fashion",
  "Grocery",
  "Health & beauty",
  "Services",
  "Entertainment",
  "Other",
] as const;

export const OpeningHours = z.array(
  z.object({
    day: z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]),
    opens: z.string().nullable(),
    closes: z.string().nullable(),
  }),
);

export const BusinessSummary = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  category: z.string().nullable(),
  description: z.string().nullable(),
  status: BusinessStatus,
  createdAt: z.string(),
  /** proposed */
  logoUrl: z.string().nullable().optional(),
  /** proposed */
  contact: z
    .object({
      phone: z.string().nullable(),
      email: z.string().nullable(),
      website: z.string().nullable(),
    })
    .nullable()
    .optional(),
  /** proposed */
  openingHours: OpeningHours.nullable().optional(),
  stats: z.object({
    locations: z.number().int(),
    activeCampaigns: z.number().int(),
    /** Last 30 days; null until analytics (M6) is live. */
    verifiedVisits30d: z.number().int().nullable(),
  }),
});
export type BusinessSummary = z.infer<typeof BusinessSummary>;

export const LocationStatus = z.enum(["active", "inactive"]);
export type LocationStatus = z.infer<typeof LocationStatus>;

export const LocationSummary = z.object({
  id: z.string(),
  businessId: z.string(),
  businessName: z.string(),
  name: z.string(),
  address: z.string().nullable(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  timezone: z.string(),
  status: LocationStatus,
  stats: z.object({
    checkpoints: z.number().int(),
    staff: z.number().int(),
    verifiedVisits30d: z.number().int().nullable(),
    qrScans30d: z.number().int().nullable(),
  }),
  campaigns: z.array(
    z.object({ id: z.string(), name: z.string(), verifiedVisits: z.number().int() }),
  ),
});
export type LocationSummary = z.infer<typeof LocationSummary>;

const slugPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export const BusinessInput = z.object({
  name: z.string().trim().min(1, "Enter the business name").max(200),
  slug: z.string().trim().regex(slugPattern, "Use lowercase letters, numbers and hyphens (max 63)"),
  category: z.string().min(1, "Choose a category"),
  description: z.string().trim().max(500, "Keep it under 500 characters"),
  contact: z.object({
    phone: z
      .string()
      .trim()
      .regex(/^$|^\+?[0-9 ()-]{7,20}$/, "Enter a valid phone number"),
    email: z.union([z.literal(""), z.string().trim().email("Enter a valid email")]),
    website: z.union([z.literal(""), z.string().trim().url("Include https://")]),
  }),
});
export type BusinessInput = z.infer<typeof BusinessInput>;

const coord = (min: number, max: number, label: string) =>
  z
    .string()
    .trim()
    .refine((v) => v === "" || (!Number.isNaN(Number(v)) && Number(v) >= min && Number(v) <= max), {
      message: `${label} must be between ${min} and ${max}`,
    });

export const LocationInput = z
  .object({
    businessId: z.string().min(1, "Choose a business"),
    name: z.string().trim().min(1, "Enter a location name").max(200),
    address: z.string().trim().max(300),
    latitude: coord(-90, 90, "Latitude"),
    longitude: coord(-180, 180, "Longitude"),
    timezone: z.string().min(1),
  })
  .refine((v) => (v.latitude === "") === (v.longitude === ""), {
    message: "Enter both latitude and longitude, or neither",
    path: ["longitude"],
  });
export type LocationInput = z.infer<typeof LocationInput>;

export function slugify(name: string) {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/, "");
}

/* ---------------- Smart QR codes (M4) ----------------
 * Proposed: no qr_codes table exists yet. A QR code always encodes a short link
 * (`shortUrl`) owned by Engage OS; the destination behind it can change without reprinting.
 */

export const QrType = z.enum(["campaign", "business", "location", "checkpoint", "coupon"]);
export type QrType = z.infer<typeof QrType>;

export const QrStatus = z.enum(["active", "disabled"]);
export type QrStatus = z.infer<typeof QrStatus>;

export const QrEcc = z.enum(["M", "Q"]);
export type QrEcc = z.infer<typeof QrEcc>;

/** Dark, high-contrast colours only, so every printed code stays scannable. */
export const QR_COLORS = [
  { value: "#000000", label: "Black" },
  { value: "#1e1b4b", label: "Ink" },
  { value: "#4c1d95", label: "Violet" },
  { value: "#14532d", label: "Forest" },
  { value: "#7f1d1d", label: "Maroon" },
] as const;

const ref = z.object({ id: z.string(), name: z.string() });

export const QrCodeSummary = z.object({
  id: z.string(),
  /** Short code in the link, e.g. "K7P2QX". */
  code: z.string(),
  shortUrl: z.string(),
  type: QrType,
  label: z.string(),
  status: QrStatus,
  createdAt: z.string(),
  campaign: ref.nullable(),
  business: ref.nullable(),
  location: ref.nullable(),
  /** checkpoint codes only */
  checkpointName: z.string().nullable(),
  /** coupon codes only */
  couponCode: z.string().nullable(),
  destination: z.object({
    kind: z.enum(["default", "custom"]),
    /** Absolute URL the short link redirects to. */
    url: z.string(),
  }),
  style: z.object({ color: z.string(), ecc: QrEcc }),
  stats: z.object({
    /** Last 30 days. Scans count every scan; unique visitors are distinct people. */
    scans30d: z.number().int().nullable(),
    uniqueVisitors30d: z.number().int().nullable(),
    /** Location and checkpoint codes only; null for other types or until M6. */
    verifiedVisits30d: z.number().int().nullable(),
  }),
});
export type QrCodeSummary = z.infer<typeof QrCodeSummary>;

export const QrAnalytics = z.object({
  range: z.enum(["7d", "30d", "90d"]),
  totals: z.object({
    scans: z.number().int(),
    uniqueVisitors: z.number().int(),
    verifiedVisits: z.number().int().nullable(),
  }),
  series: z.array(
    z.object({
      date: z.string(),
      scans: z.number().int(),
      uniqueVisitors: z.number().int(),
      verifiedVisits: z.number().int().nullable(),
    }),
  ),
});
export type QrAnalytics = z.infer<typeof QrAnalytics>;

/** Which types can verify a visit (staff confirm or rotating code at a physical place). */
export const QR_VERIFIES_VISITS: Record<QrType, boolean> = {
  campaign: false,
  business: false,
  location: true,
  checkpoint: true,
  coupon: false,
};

const httpsUrl = z
  .string()
  .trim()
  .refine((v) => {
    try {
      return new URL(v).protocol === "https:";
    } catch {
      return false;
    }
  }, "Enter a full https:// link");

export const QrDestinationInput = z
  .object({
    kind: z.enum(["default", "custom"]),
    customUrl: z.string().trim(),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "custom" && !httpsUrl.safeParse(v.customUrl).success) {
      ctx.addIssue({ code: "custom", path: ["customUrl"], message: "Enter a full https:// link" });
    }
  });
export type QrDestinationInput = z.infer<typeof QrDestinationInput>;

export const QrInput = z
  .object({
    type: QrType,
    label: z.string().trim().min(1, "Give the code a name").max(80, "Keep it under 80 characters"),
    campaignId: z.string(),
    businessId: z.string(),
    locationId: z.string(),
    checkpointName: z.string().trim().max(60),
    couponCode: z.string().trim().toUpperCase(),
    destination: z.object({ kind: z.enum(["default", "custom"]), customUrl: z.string().trim() }),
    color: z.string(),
    ecc: QrEcc,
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
    if (v.type === "coupon" && !/^[A-Z0-9-]{3,24}$/.test(v.couponCode))
      ctx.addIssue({
        code: "custom",
        path: ["couponCode"],
        message: "3–24 letters, numbers or hyphens",
      });
    if (v.type === "checkpoint" && v.destination.kind === "custom")
      ctx.addIssue({
        code: "custom",
        path: ["destination", "customUrl"],
        message: "Checkpoint codes must open the verification page",
      });
    if (v.destination.kind === "custom" && !httpsUrl.safeParse(v.destination.customUrl).success)
      ctx.addIssue({
        code: "custom",
        path: ["destination", "customUrl"],
        message: "Enter a full https:// link",
      });
  });
export type QrInput = z.infer<typeof QrInput>;

export const QrBulkInput = z
  .object({
    type: z.enum(["location", "checkpoint"]),
    campaignId: z.string(),
    locationIds: z.array(z.string()).min(1, "Choose at least one location"),
    perLocation: z.number().int().min(1).max(10),
    color: z.string(),
    ecc: QrEcc,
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
export type QrBulkInput = z.infer<typeof QrBulkInput>;

/* ---------------- Treasure hunts (M4) ----------------
 * Proposed. A hunt is the game configuration behind a treasure-hunt campaign. Points,
 * verifications and reward claims are written only by the API in atomic transactions;
 * the dashboard edits configuration and reads results.
 */

export const HuntStatus = z.enum(["draft", "scheduled", "active", "paused", "completed"]);
export type HuntStatus = z.infer<typeof HuntStatus>;

export const PhysicalVerification = z.enum(["merchant_confirm", "rotating_qr", "purchase_receipt"]);
export type PhysicalVerification = z.infer<typeof PhysicalVerification>;
export const DigitalVerification = z.enum(["quiz", "secret_code"]);
export type DigitalVerification = z.infer<typeof DigitalVerification>;

export const HuntCheckpoint = z.object({
  id: z.string(),
  kind: z.enum(["physical", "digital"]),
  name: z.string(),
  clue: z.string(),
  points: z.number().int(),
  location: z
    .object({
      id: z.string(),
      name: z.string(),
      businessId: z.string(),
      latitude: z.number().nullable(),
      longitude: z.number().nullable(),
    })
    .nullable(),
  verification: z.union([PhysicalVerification, DigitalVerification]),
  /** digital quiz only; answers are returned to organisers, never to players */
  question: z.string().nullable(),
  answer: z.string().nullable(),
  /** players who verified this checkpoint; null until analytics (M6) */
  reached: z.number().int().nullable(),
});
export type HuntCheckpoint = z.infer<typeof HuntCheckpoint>;

export const HuntRules = z.object({
  order: z.enum(["any", "sequential"]),
  /** checkpoints needed to finish; null = all of them */
  required: z.number().int().nullable(),
  completionBonus: z.number().int(),
});

export const HuntReward = z.object({
  enabled: z.boolean(),
  description: z.string(),
  minCheckpoints: z.number().int(),
  /** null = unlimited */
  quantity: z.number().int().nullable(),
});

export const HuntLeaderboard = z.object({
  enabled: z.boolean(),
  rankBy: z.enum(["points", "checkpoints", "fastest"]),
  visibility: z.enum(["public", "participants"]),
  display: z.enum(["nickname", "anonymous"]),
});

export const TreasureHunt = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  status: HuntStatus,
  startsAt: z.string().nullable(),
  endsAt: z.string().nullable(),
  campaign: z.object({ id: z.string(), name: z.string() }).nullable(),
  businesses: z.array(z.object({ id: z.string(), name: z.string() })),
  checkpoints: z.array(HuntCheckpoint),
  rules: HuntRules,
  reward: HuntReward,
  leaderboard: HuntLeaderboard,
  stats: z.object({
    participants: z.number().int().nullable(),
    completions: z.number().int().nullable(),
    verifiedVisits: z.number().int().nullable(),
  }),
  updatedAt: z.string(),
});
export type TreasureHunt = z.infer<typeof TreasureHunt>;

export const LeaderboardEntry = z.object({
  rank: z.number().int(),
  /** nickname the player chose, or "Player 1234" when the hunt shows anonymous names */
  player: z.string(),
  points: z.number().int(),
  checkpoints: z.number().int(),
  finishedAt: z.string().nullable(),
});
export type LeaderboardEntry = z.infer<typeof LeaderboardEntry>;

const intField = (min: number, max: number, label: string) =>
  z.coerce
    .number({ message: `${label} must be a number` })
    .int(`${label} must be a whole number`)
    .min(min, `${label} must be at least ${min}`)
    .max(max, `${label} must be at most ${max}`);

export const HuntCheckpointInput = z
  .object({
    id: z.string().optional(),
    kind: z.enum(["physical", "digital"]),
    name: z.string().trim().min(1, "Name the checkpoint").max(60),
    clue: z.string().trim().max(200, "Keep the clue under 200 characters"),
    points: intField(0, 10_000, "Points"),
    locationId: z.string(),
    verification: z.union([PhysicalVerification, DigitalVerification]),
    question: z.string().trim().max(200),
    answer: z.string().trim().max(60),
  })
  .superRefine((c, ctx) => {
    if (c.kind === "physical") {
      if (!c.locationId)
        ctx.addIssue({ code: "custom", path: ["locationId"], message: "Choose a location" });
      if (!PhysicalVerification.safeParse(c.verification).success)
        ctx.addIssue({
          code: "custom",
          path: ["verification"],
          message: "Choose how it’s verified",
        });
    } else {
      if (!DigitalVerification.safeParse(c.verification).success)
        ctx.addIssue({
          code: "custom",
          path: ["verification"],
          message: "Choose how it’s verified",
        });
      if (c.verification === "quiz" && !c.question)
        ctx.addIssue({ code: "custom", path: ["question"], message: "Write the question" });
      if (!c.answer)
        ctx.addIssue({
          code: "custom",
          path: ["answer"],
          message: c.verification === "quiz" ? "Add the answer" : "Set the secret code",
        });
    }
  });
export type HuntCheckpointInput = z.input<typeof HuntCheckpointInput>;

export const HuntInput = z
  .object({
    name: z.string().trim().min(3, "Use at least 3 characters").max(80),
    description: z.string().trim().max(500, "Keep it under 500 characters"),
    startsAt: z.string(),
    endsAt: z.string(),
    businessIds: z.array(z.string()).min(1, "Choose at least one participating business"),
    checkpoints: z.array(HuntCheckpointInput).max(50, "A hunt can have up to 50 checkpoints"),
    rules: z.object({
      order: z.enum(["any", "sequential"]),
      requireAll: z.boolean(),
      required: intField(1, 50, "Checkpoints needed"),
      completionBonus: intField(0, 10_000, "Completion bonus"),
    }),
    reward: z.object({
      enabled: z.boolean(),
      description: z.string().trim().max(120),
      minCheckpoints: intField(1, 50, "Checkpoints needed"),
      limited: z.boolean(),
      quantity: intField(1, 1_000_000, "Quantity"),
    }),
    leaderboard: HuntLeaderboard,
  })
  .superRefine((h, ctx) => {
    if (h.startsAt && h.endsAt && h.endsAt < h.startsAt)
      ctx.addIssue({
        code: "custom",
        path: ["endsAt"],
        message: "End date must be after the start",
      });
    if (!h.rules.requireAll && h.rules.required > h.checkpoints.length)
      ctx.addIssue({
        code: "custom",
        path: ["rules", "required"],
        message: `There are only ${h.checkpoints.length} checkpoints`,
      });
    if (h.reward.enabled && !h.reward.description)
      ctx.addIssue({
        code: "custom",
        path: ["reward", "description"],
        message: "Describe the reward",
      });
    if (h.reward.enabled && h.reward.minCheckpoints > Math.max(h.checkpoints.length, 1))
      ctx.addIssue({
        code: "custom",
        path: ["reward", "minCheckpoints"],
        message: `There are only ${h.checkpoints.length} checkpoints`,
      });
  });
export type HuntInput = z.input<typeof HuntInput>;
export type HuntInputParsed = z.output<typeof HuntInput>;

/** Extra checks before a hunt can go live. Drafts may be incomplete. */
export function huntPublishIssues(h: {
  checkpoints: { kind: string }[];
  startsAt?: string | null;
  endsAt?: string | null;
}): string[] {
  const issues: string[] = [];
  if (h.checkpoints.length < 2) issues.push("Add at least two checkpoints.");
  if (!h.startsAt || !h.endsAt) issues.push("Set a start and end date.");
  if (h.checkpoints.every((c) => c.kind === "digital"))
    issues.push("Add at least one physical checkpoint, so the hunt brings people to a place.");
  return issues;
}
