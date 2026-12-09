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
  /** Where it came from: the scheduled analysis, or a question someone asked the assistant. */
  origin: z.enum(["analysis", "assistant"]).optional(),
  createdAt: z.string().optional(),
  /** Who approved or dismissed it, and when. Null while pending. */
  decision: z.object({ by: z.string(), at: z.string() }).nullable().optional(),
  /** Analytics section that holds the supporting figures. */
  section: z.string().optional(),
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

/** H is used by visual (studio) designs only; the create form offers M and Q. */
export const QrEcc = z.enum(["M", "Q", "H"]);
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

/** Visual studio settings for a code. Mirrors `QrDesign` in apps/api/src/qr/qr.schemas.ts. */
export const QrDesign = z.object({
  v: z.literal(1),
  format: z.enum(["card", "stamp"]),
  /** Dark and light modules. */
  dark: z.string(),
  light: z.string(),
  /** Card behind the code. */
  background: z.string(),
  image: z.object({
    zoom: z.number(),
    /** Offset of the picture, -1…1 of the free space. */
    x: z.number(),
    y: z.number(),
    brightness: z.number(),
    contrast: z.number(),
    saturation: z.number(),
    opacity: z.number(),
  }),
  subject: z.object({
    shape: z.enum(["ellipse", "rect", "off"]),
    /** Centre offset from the middle, -0.5…0.5 of the code. */
    x: z.number(),
    y: z.number(),
    w: z.number(),
    h: z.number(),
    soft: z.number(),
    /** Dot strength on the subject and on the background, 0…1. */
    onSubject: z.number(),
    onBackground: z.number(),
  }),
  /** 0…1. Bigger, stronger dots: easier to scan, less picture. */
  protection: z.number(),
});
export type QrDesign = z.infer<typeof QrDesign>;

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
  /** Visual studio design, or null for a plain code. */
  design: QrDesign.nullable(),
  hasDesignImage: z.boolean(),
  stats: z.object({
    /** Last 30 days. Scans count every scan; unique visitors are distinct people. */
    scans30d: z.number().int().nullable(),
    uniqueVisitors30d: z.number().int().nullable(),
    /** Location and checkpoint codes only; null for other types or until M6. */
    verifiedVisits30d: z.number().int().nullable(),
  }),
});
export type QrCodeSummary = z.infer<typeof QrCodeSummary>;

/** GET /qr-codes/:id also returns the design picture and the code's old short links. */
export const QrCodeDetail = QrCodeSummary.extend({
  designImage: z.string().nullable(),
  /** Earlier short links that still open this code. */
  previousShortUrls: z.array(z.string()),
});
export type QrCodeDetail = z.infer<typeof QrCodeDetail>;

/** Custom short link: 3–32 letters, digits or hyphens (stored upper case). */
export const QR_CUSTOM_CODE = /^[A-Z0-9][A-Z0-9-]{2,31}$/;

export const QrRenameInput = z.object({
  label: z.string().trim().min(1, "Give the code a name").max(80, "Keep it under 80 characters"),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(QR_CUSTOM_CODE, "3–32 letters, numbers or hyphens, starting with a letter or number"),
});
export type QrRenameInput = z.infer<typeof QrRenameInput>;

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

/* ---------------- AI hunt planner ----------------
 * POST /hunts/ai-plan. The organiser describes the hunt; the API asks the AI for a complete
 * plan (route through the given locations, clues, verification, rules, reward and prize
 * ideas). Nothing is saved: the plan fills the builder form for review.
 * Interim: the client sends the candidate locations until the API reads them from the
 * tenant's network itself (needs auth + tenancy, M2/M3). The API only accepts location ids
 * from this list.
 */

export const HuntAiLocation = z.object({
  id: z.string().min(1).max(100),
  name: z.string().max(120),
  businessId: z.string().min(1).max(100),
  businessName: z.string().max(120),
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
});
export type HuntAiLocation = z.infer<typeof HuntAiLocation>;

export const HuntAiPlanRequest = z.object({
  brief: z
    .string()
    .trim()
    .min(10, "Describe the hunt in a sentence or two")
    .max(2000, "Keep it under 2,000 characters"),
  audience: z.string().trim().max(120),
  durationMinutes: z
    .number()
    .int()
    .min(15)
    .max(24 * 60)
    .nullable(),
  prizeBudget: z.string().trim().max(60),
  locations: z.array(HuntAiLocation).min(1, "Add active locations first").max(100),
});
export type HuntAiPlanRequest = z.infer<typeof HuntAiPlanRequest>;

export const HuntAiCheckpoint = z.object({
  kind: z.enum(["physical", "digital"]),
  name: z.string(),
  clue: z.string(),
  points: z.number().int(),
  /** "" for digital checkpoints */
  locationId: z.string(),
  verification: z.union([PhysicalVerification, DigitalVerification]),
  question: z.string(),
  answer: z.string(),
  /** why this stop is on the route; shown to the organiser only */
  why: z.string(),
});
export type HuntAiCheckpoint = z.infer<typeof HuntAiCheckpoint>;

export const HuntAiPrize = z.object({
  name: z.string(),
  /** "Grand prize", "Every finisher", "Checkpoint 2" ... */
  forWhom: z.string(),
  estimatedCost: z.string(),
});
export type HuntAiPrize = z.infer<typeof HuntAiPrize>;

export const HuntAiPlan = z.object({
  name: z.string(),
  description: z.string(),
  summary: z.string(),
  estimatedMinutes: z.number().int(),
  checkpoints: z.array(HuntAiCheckpoint),
  rules: z.object({
    order: z.enum(["any", "sequential"]),
    requireAll: z.boolean(),
    required: z.number().int(),
    completionBonus: z.number().int(),
  }),
  reward: z.object({
    enabled: z.boolean(),
    description: z.string(),
    minCheckpoints: z.number().int(),
    limited: z.boolean(),
    quantity: z.number().int(),
  }),
  leaderboard: HuntLeaderboard,
  prizes: z.array(HuntAiPrize),
  organiserTips: z.array(z.string()),
});
export type HuntAiPlan = z.infer<typeof HuntAiPlan>;

/* ---------------- Rewards, claims and the points ledger (M5) ----------------
 * Proposed. Claims, redemptions, inventory changes and points are written only by the API,
 * each in one Postgres transaction (ledger append + guarded inventory UPDATE + domain event).
 * The dashboard edits reward configuration and reads results.
 */

export const RewardType = z.enum([
  "physical_gift",
  "discount_coupon",
  "digital",
  "points",
  "sponsor",
  "loyalty_benefit",
]);
export type RewardType = z.infer<typeof RewardType>;

export const RewardStatus = z.enum(["draft", "active", "paused", "archived"]);
export type RewardStatus = z.infer<typeof RewardStatus>;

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

export const LOYALTY_TIERS = ["bronze", "silver", "gold"] as const;

export interface EligibilityRule {
  type: EligibilityCondition;
  /** Minimum count or balance for numeric conditions. */
  min: number | null;
  /** Look-back window in days for visit and purchase counts; null means all time. */
  days: number | null;
  /** Campaign id, hunt id or loyalty tier, depending on the condition. */
  refId: string | null;
  refName: string | null;
}

export interface RewardInventory {
  /** null = unlimited. */
  total: number | null;
  /** null when unlimited. */
  available: number | null;
  /** Held while a claim is being confirmed. Released automatically if not confirmed. */
  reserved: number;
  /** Claimed and waiting to be redeemed. */
  claimed: number;
  redeemed: number;
}

export interface Reward {
  id: string;
  name: string;
  description: string;
  type: RewardType;
  status: RewardStatus;
  /** Points a customer spends to claim it. 0 = free once eligible. */
  pointsCost: number;
  discount: { kind: "percent" | "amount"; value: number; minSpend: number | null } | null;
  /** For "points" rewards: the points granted. */
  pointsAmount: number | null;
  sponsor: string | null;
  fulfilment: "pickup" | "digital" | "automatic";
  redeemAt: { id: string; name: string }[];
  perCustomerLimit: number;
  claimValidDays: number;
  validFrom: string | null;
  validUntil: string | null;
  eligibility: { match: "all" | "any"; rules: EligibilityRule[] };
  inventory: RewardInventory;
  updatedAt: string;
}

export const ClaimStatus = z.enum(["reserved", "claimed", "redeemed", "expired", "cancelled"]);
export type ClaimStatus = z.infer<typeof ClaimStatus>;

export interface RewardClaim {
  id: string;
  reward: { id: string; name: string; type: RewardType };
  /** Display label only (first name + initial, or a nickname). Never a phone or email. */
  customer: { id: string; label: string };
  status: ClaimStatus;
  pointsSpent: number;
  claimedAt: string;
  expiresAt: string | null;
  redeemedAt: string | null;
  location: { id: string; name: string } | null;
  verifiedBy: string | null;
  method: "token_scan" | "staff_code" | "automatic" | null;
  cancelledReason: string | null;
}

export const LedgerReason = z.enum([
  "checkpoint_verified",
  "campaign_rule",
  "reward_claim",
  "claim_refund",
  "points_reward",
  "adjustment",
  "expiry",
  "loyalty_rule",
  "tier_bonus",
  "challenge",
  "automation",
]);
export type LedgerReason = z.infer<typeof LedgerReason>;

export interface LedgerEntry {
  id: string;
  customer: { id: string; label: string };
  delta: number;
  balanceAfter: number;
  reason: LedgerReason;
  source: string;
  createdAt: string;
}

export interface Paged<T> {
  items: T[];
  total: number;
}

const optInt = (min: number, msg: string) => z.coerce.number({ error: msg }).int(msg).min(min, msg);

export const EligibilityRuleInput = z
  .object({
    type: EligibilityCondition,
    min: z.coerce.number().int().min(0).optional(),
    days: z.coerce.number().int().min(0).optional(),
    refId: z.string(),
  })
  .superRefine((r, ctx) => {
    const numeric = !["campaign_joined", "hunt_completed", "loyalty_tier"].includes(r.type);
    if (numeric && (!r.min || r.min < 1))
      ctx.addIssue({ code: "custom", path: ["min"], message: "Enter 1 or more" });
    if (!numeric && !r.refId)
      ctx.addIssue({ code: "custom", path: ["refId"], message: "Choose one" });
  });

export const RewardInput = z
  .object({
    name: z.string().trim().min(2, "Give the reward a name").max(80),
    description: z.string().trim().max(300),
    type: RewardType,
    pointsCost: optInt(0, "0 or more"),
    discountKind: z.enum(["percent", "amount"]),
    discountValue: z.coerce.number().min(0),
    minSpend: z.coerce.number().min(0),
    pointsAmount: z.coerce.number().int().min(0),
    sponsor: z.string().trim().max(80),
    fulfilment: z.enum(["pickup", "digital", "automatic"]),
    redeemAt: z.array(z.string()),
    unlimited: z.boolean(),
    total: z.coerce.number().int().min(0),
    perCustomerLimit: optInt(1, "At least 1"),
    claimValidDays: optInt(1, "At least 1 day"),
    validFrom: z.string(),
    validUntil: z.string(),
    match: z.enum(["all", "any"]),
    rules: z.array(EligibilityRuleInput).max(8, "Up to 8 conditions"),
  })
  .superRefine((r, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    if (r.type === "discount_coupon") {
      if (r.discountValue <= 0) issue("discountValue", "Enter the discount");
      if (r.discountKind === "percent" && r.discountValue > 100)
        issue("discountValue", "100% at most");
    }
    if (r.type === "points" && r.pointsAmount < 1) issue("pointsAmount", "Enter the points");
    if (r.type === "sponsor" && !r.sponsor) issue("sponsor", "Name the sponsor");
    if (r.fulfilment === "pickup" && r.redeemAt.length === 0)
      issue("redeemAt", "Choose at least one location");
    if (!r.unlimited && r.total < 1) issue("total", "Enter at least 1");
    if (r.validFrom && r.validUntil && r.validUntil < r.validFrom)
      issue("validUntil", "Ends before it starts");
  });
export type RewardInput = z.input<typeof RewardInput>;
export type RewardInputParsed = z.output<typeof RewardInput>;

export const InventoryAdjustInput = z.object({
  change: z.coerce
    .number({ error: "Enter a number" })
    .int("Whole numbers only")
    .refine((n) => n !== 0, "Enter a change other than 0"),
  reason: z.string().trim().min(3, "Say why, for the audit log").max(200),
});
export type InventoryAdjustInput = z.input<typeof InventoryAdjustInput>;

/* ---------------- Loyalty programme (M5) ----------------
 * Proposed. Tier changes and points are computed by the API from the immutable ledger;
 * the dashboard edits programme settings only.
 */

export type LoyaltyTierId = (typeof LOYALTY_TIERS)[number];

export interface LoyaltyTier {
  id: LoyaltyTierId;
  name: string;
  /** Points earned (not spent) needed to reach the tier. Bronze is always 0. */
  threshold: number;
  /** Earning multiplier, e.g. 1.25 = 25% more points on every earning rule. */
  multiplier: number;
  benefits: string[];
  /** Members in the tier right now. null until analytics (M6) in live mode. */
  members: number | null;
}

export const EarningEvent = z.enum([
  "verified_visit",
  "verified_purchase",
  "campaign_joined",
  "checkpoint_verified",
]);
export type EarningEvent = z.infer<typeof EarningEvent>;

export interface EarningRule {
  event: EarningEvent;
  enabled: boolean;
  /** Fixed points, or points per ₹100 spent for purchases. */
  points: number;
  /** Max points from this rule per customer per day. null = no cap. */
  dailyCap: number | null;
}

export interface LoyaltyProgram {
  name: string;
  qualifyBy: "lifetime" | "rolling_12m";
  expiry: { enabled: boolean; months: number };
  tiers: LoyaltyTier[];
  rules: EarningRule[];
  /** Live mode: the earning rules the server pays out today. Others can't be switched on. */
  availableEvents?: EarningEvent[];
  stats: {
    members: number | null;
    pointsIssued30d: number | null;
    pointsSpent30d: number | null;
    /** Points sitting in wallets, which customers can still spend. */
    outstanding: number | null;
  };
  updatedAt: string;
}

const int0 = (msg: string) => z.coerce.number({ error: msg }).int(msg).min(0, msg);

export const LoyaltyInput = z
  .object({
    name: z.string().trim().min(2, "Name the programme").max(60),
    qualifyBy: z.enum(["lifetime", "rolling_12m"]),
    expiryEnabled: z.boolean(),
    expiryMonths: z.coerce.number().int().min(3, "3 months or more").max(60, "60 months at most"),
    tiers: z
      .array(
        z.object({
          id: z.enum(LOYALTY_TIERS),
          name: z.string().trim().min(2, "Name the tier").max(30),
          threshold: int0("0 or more"),
          multiplier: z.coerce
            .number({ error: "Enter a number" })
            .min(1, "At least 1×")
            .max(5, "5× at most"),
          benefits: z.array(z.object({ text: z.string().trim().max(120) })).max(8),
        }),
      )
      .length(3),
    rules: z.array(
      z.object({
        event: EarningEvent,
        enabled: z.boolean(),
        points: z.coerce.number().int().min(1, "At least 1").max(10_000),
        capped: z.boolean(),
        dailyCap: z.coerce.number().int().min(1, "At least 1"),
      }),
    ),
  })
  .superRefine((v, ctx) => {
    v.tiers.forEach((t, i) => {
      if (i === 0 && t.threshold !== 0)
        ctx.addIssue({
          code: "custom",
          path: ["tiers", 0, "threshold"],
          message: "The first tier starts at 0",
        });
      if (i > 0 && t.threshold <= v.tiers[i - 1].threshold)
        ctx.addIssue({
          code: "custom",
          path: ["tiers", i, "threshold"],
          message: `Must be more than ${v.tiers[i - 1].name}`,
        });
      if (i > 0 && t.multiplier < v.tiers[i - 1].multiplier)
        ctx.addIssue({
          code: "custom",
          path: ["tiers", i, "multiplier"],
          message: `Can’t be lower than ${v.tiers[i - 1].name}`,
        });
    });
  });
export type LoyaltyInput = z.input<typeof LoyaltyInput>;
export type LoyaltyInputParsed = z.output<typeof LoyaltyInput>;

/* ---------------- Coupons (M5) ----------------
 * Served. Codes are generated and validated by the API; a code is redeemed by inserting a
 * unique redemption row in the same transaction, so a single-use code can't be used twice.
 * Staff accept codes on the Counter page (POST /counter/coupon-redemptions).
 */

export const CouponKind = z.enum(["single_use", "shared"]);
export type CouponKind = z.infer<typeof CouponKind>;
export const CouponStatus = z.enum(["active", "paused", "ended"]);
export type CouponStatus = z.infer<typeof CouponStatus>;

export interface CouponSummary {
  id: string;
  name: string;
  kind: CouponKind;
  /** Shared code, or the prefix of single-use codes. */
  code: string;
  source: { kind: "manual" } | { kind: "reward"; id: string; name: string };
  discount: { kind: "percent" | "amount"; value: number; minSpend: number | null };
  businesses: { id: string; name: string }[] | "all";
  campaign: { id: string; name: string } | null;
  status: CouponStatus;
  validFrom: string | null;
  validUntil: string | null;
  /** Shared codes only. null = unlimited. */
  usageLimit: number | null;
  perCustomer: number;
  stats: { issued: number; redeemed: number; expired: number };
  createdAt: string;
}

export interface CouponCode {
  code: string;
  status: "issued" | "redeemed" | "expired" | "void";
  customer: { id: string; label: string } | null;
  issuedAt: string;
  redeemedAt: string | null;
  location: { id: string; name: string } | null;
  verifiedBy: string | null;
}

export interface CouponAnalytics {
  series: { date: string; redeemed: number }[];
  byLocation: { id: string; name: string; redeemed: number }[];
}

export const CouponInput = z
  .object({
    name: z.string().trim().min(2, "Name the coupon").max(80),
    kind: CouponKind,
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9-]{3,20}$/, "3–20 letters, numbers or dashes"),
    quantity: z.coerce.number().int().min(1, "At least 1").max(5000, "5,000 per batch at most"),
    discountKind: z.enum(["percent", "amount"]),
    discountValue: z.coerce.number().min(0),
    minSpend: z.coerce.number().min(0),
    scope: z.enum(["all", "some"]),
    businessIds: z.array(z.string()),
    campaignId: z.string(),
    validFrom: z.string(),
    validUntil: z.string(),
    limited: z.boolean(),
    usageLimit: z.coerce.number().int().min(1, "At least 1"),
    perCustomer: z.coerce.number().int().min(1, "At least 1").max(20),
  })
  .superRefine((v, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    if (v.discountValue <= 0) issue("discountValue", "Enter the discount");
    if (v.discountKind === "percent" && v.discountValue > 100)
      issue("discountValue", "100% at most");
    if (v.scope === "some" && v.businessIds.length === 0)
      issue("businessIds", "Choose at least one business");
    if (v.validFrom && v.validUntil && v.validUntil < v.validFrom)
      issue("validUntil", "Ends before it starts");
  });
export type CouponInput = z.input<typeof CouponInput>;
export type CouponInputParsed = z.output<typeof CouponInput>;

/* ---------- Campaign detail (M4, proposed) ---------- */
/*
 * GET /campaigns/:id returns the summary plus the current config and its version history.
 * Saving a change (PUT /campaigns/:id/config) never edits a version in place: the API writes
 * version N+1 in one transaction, and actions already recorded keep the version they ran under.
 */

export interface CampaignVersion {
  version: number;
  savedAt: string;
  /** Display name of the team member, resolved by the API. */
  savedBy: string;
  /** Top-level config sections that differ from the previous version. Empty for version 1. */
  changed: string[];
}

export interface CampaignDetail extends CampaignSummary {
  /** null when the campaign was created before configs were versioned. */
  config: CampaignConfig | null;
  versions: CampaignVersion[];
}

export interface CampaignAnalytics {
  /** One row per day the campaign has run, oldest first. Empty before it starts. */
  daily: { date: string; joined: number; engagements: number; verified: number }[];
  byLocation: { id: string; name: string; verifiedVisits: number }[];
}

/** Things in other modules that point at this campaign. */
export interface CampaignLinks {
  hunts: { id: string; name: string; status: string }[];
  qrCodes: { id: string; name: string; type: string; scans: number | null; status: string }[];
  rewards: { id: string; name: string; status: string; via: "config" | "eligibility" }[];
  coupons: { id: string; name: string; code: string; status: string }[];
}

/* ---------- Customers (M3, proposed) ---------- */
/*
 * The dashboard never receives raw contact details. `label` is first name + initial, and
 * contact fields arrive already masked. Full details need a separate, audited endpoint
 * restricted to the customers.pii permission, which the dashboard does not call.
 */

export const ConsentChannel = z.enum(["email", "sms", "whatsapp"]);
export type ConsentChannel = z.infer<typeof ConsentChannel>;

export const CustomerActivity = z.enum(["new", "active", "lapsed"]);
export type CustomerActivity = z.infer<typeof CustomerActivity>;

export interface CustomerSummary {
  id: string;
  label: string;
  firstSeenAt: string;
  lastActiveAt: string;
  /** new = first seen in the last 7 days; lapsed = nothing in the last 21 days. */
  activity: CustomerActivity;
  /** null when the customer has never earned or spent points. Tier fields stay null until the
   * organisation runs a loyalty programme. */
  loyalty: {
    tierId: LoyaltyTierId | null;
    tierName: string | null;
    balance: number;
    earned: number;
  } | null;
  counts: { verifiedActions: number; rewardsClaimed: number; couponsRedeemed: number };
  /** Current marketing consent per channel. */
  consent: Record<ConsentChannel, boolean>;
}

export interface ConsentEvent {
  id: string;
  channel: ConsentChannel;
  granted: boolean;
  at: string;
  /** Where it happened: a campaign sign-up, an unsubscribe link, or a staff member. */
  source: string;
}

export interface CustomerDetail extends CustomerSummary {
  contact: { phone: string | null; email: string | null };
  consentHistory: ConsentEvent[];
  /** Points to the next tier, or null at the top tier / without a programme. */
  nextTier: { name: string; pointsNeeded: number } | null;
}

export type TimelineKind =
  | "points_earned"
  | "points_spent"
  | "points_adjusted"
  | "reward_claimed"
  | "reward_redeemed"
  | "reward_cancelled"
  | "coupon_redeemed"
  | "consent";

export interface TimelineItem {
  id: string;
  at: string;
  kind: TimelineKind;
  title: string;
  detail: string | null;
  points: number | null;
  href: string | null;
}

export const PointsAdjustmentInput = z.object({
  direction: z.enum(["add", "remove"]),
  points: z.coerce
    .number({ error: "Enter a number" })
    .int("Whole points only")
    .min(1, "At least 1 point")
    .max(10_000, "10,000 points at most per adjustment"),
  reason: z.string().trim().min(8, "Say why, in a few words").max(150, "150 characters at most"),
});
export type PointsAdjustmentInput = z.input<typeof PointsAdjustmentInput>;
export type PointsAdjustmentParsed = z.output<typeof PointsAdjustmentInput>;

/* ---------- Location and business activity (read-only roll-ups) ---------- */

/** Who was seen at a place, from reward pickups and coupon uses there. */
export interface PlaceCustomers {
  total: number;
  /** Most frequent first, at most 5. */
  top: { id: string; label: string; visits: number; lastSeenAt: string }[];
}

export interface LocationActivity {
  qrCodes: { id: string; name: string; type: string; scans: number | null; status: string }[];
  checkpoints: {
    id: string;
    name: string;
    points: number;
    reached: number | null;
    hunt: { id: string; name: string; status: string };
  }[];
  /** Rewards customers can pick up here. */
  rewards: { id: string; name: string; status: string }[];
  /** Latest 10; `total` counts all of them. */
  pickups: {
    total: number;
    items: {
      id: string;
      reward: { id: string; name: string };
      customer: { id: string; label: string };
      redeemedAt: string;
      verifiedBy: string | null;
    }[];
  };
  couponUses: {
    total: number;
    items: {
      coupon: { id: string; name: string };
      code: string;
      /** null when a single-use code was taken without a member code. */
      customer: { id: string; label: string } | null;
      redeemedAt: string;
    }[];
  };
  customers: PlaceCustomers;
}

export interface BusinessActivity {
  /** Rewards redeemable at one or more of this business's locations. */
  rewards: { id: string; name: string; status: string; locations: number }[];
  /** Coupons valid here, either network-wide or naming this business. */
  coupons: {
    id: string;
    name: string;
    code: string;
    status: string;
    scope: "all" | "business";
  }[];
  customers: PlaceCustomers;
}

/* ---------- Team (M3, proposed) ---------- */
/*
 * Mirrors org_members, business_members and role_permissions. A person can hold one org role,
 * one role per business, or both. Roles map to permissions in the database; the dashboard
 * only displays that mapping. Every change is checked again by the API.
 */

export const OrgRole = z.enum([
  "org_owner",
  "org_admin",
  "festival_admin",
  "sponsor",
  "contest_judge",
]);
export type OrgRole = z.infer<typeof OrgRole>;
export const BusinessRole = z.enum(["business_owner", "business_staff"]);
export type BusinessRole = z.infer<typeof BusinessRole>;
export type TeamRole = OrgRole | BusinessRole;

export const MemberStatus = z.enum(["active", "suspended"]);
export type MemberStatus = z.infer<typeof MemberStatus>;

export interface TeamMember {
  id: string;
  name: string;
  /** Work email of the member. Members are staff, not customers. */
  email: string;
  orgRole: OrgRole | null;
  businesses: { id: string; name: string; role: BusinessRole }[];
  status: MemberStatus;
  joinedAt: string;
  lastActiveAt: string | null;
  invitedBy: string | null;
  /** True for the signed-in user. */
  isYou: boolean;
}

export interface TeamInvite {
  id: string;
  email: string;
  orgRole: OrgRole | null;
  business: { id: string; name: string; role: BusinessRole } | null;
  invitedBy: string;
  sentAt: string;
  expiresAt: string;
}

/** What a member has done that others can check: pickups and coupon uses they confirmed. */
export interface MemberActivity {
  confirmed: {
    total: number;
    items: {
      key: string;
      kind: "pickup" | "coupon";
      what: { id: string; name: string };
      customer: { id: string; label: string };
      location: { id: string; name: string } | null;
      at: string;
    }[];
  };
}

export const InviteInput = z
  .object({
    email: z.string().trim().toLowerCase().email("Enter a valid email address"),
    scope: z.enum(["org", "business"]),
    orgRole: OrgRole.optional(),
    businessId: z.string().optional(),
    businessRole: BusinessRole.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.scope === "org" && !v.orgRole)
      ctx.addIssue({ code: "custom", path: ["orgRole"], message: "Choose a role" });
    if (v.scope === "business") {
      if (!v.businessId)
        ctx.addIssue({ code: "custom", path: ["businessId"], message: "Choose a business" });
      if (!v.businessRole)
        ctx.addIssue({ code: "custom", path: ["businessRole"], message: "Choose a role" });
    }
  });
export type InviteInput = z.input<typeof InviteInput>;
export type InviteParsed = z.output<typeof InviteInput>;

/* ---------- Organisation settings and audit log (M3, proposed) ---------- */
/*
 * organizations holds name, slug and status today. Contact, regional defaults and the invite
 * domain rule are proposed columns; the API validates them again and writes an audit entry.
 */

/** A bare domain such as "example.com". */
const DOMAIN = /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

export const CURRENCIES = ["INR", "AED", "SGD", "GBP", "USD", "EUR"] as const;
export const COUNTRIES = [
  { code: "IN", name: "India" },
  { code: "AE", name: "United Arab Emirates" },
  { code: "SG", name: "Singapore" },
  { code: "GB", name: "United Kingdom" },
  { code: "US", name: "United States" },
] as const;

export interface OrganizationSettings {
  id: string;
  name: string;
  slug: string;
  type: "business" | "festival" | "agency" | "enterprise";
  status: "active" | "suspended" | "archived";
  contactEmail: string | null;
  website: string | null;
  country: string;
  timezone: string;
  currency: (typeof CURRENCIES)[number];
  security: {
    /** Invites only go to these domains. Empty = any domain. */
    allowedEmailDomains: string[];
  };
  createdAt: string;
  updatedAt: string;
  updatedBy: string | null;
}

export const OrganizationProfileInput = z.object({
  name: z.string().trim().min(1, "Enter a name").max(200, "200 characters at most"),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(slugPattern, "Lowercase letters, numbers and hyphens; can’t start or end with a hyphen"),
  contactEmail: z.union([z.literal(""), z.string().trim().email("Enter a valid email")]),
  website: z.union([
    z.literal(""),
    z.string().trim().url("Enter a full address, starting with https://"),
  ]),
  country: z.string().min(2),
  timezone: z.string().min(1),
  currency: z.enum(CURRENCIES),
});
export type OrganizationProfileInput = z.input<typeof OrganizationProfileInput>;
export type OrganizationProfileParsed = z.output<typeof OrganizationProfileInput>;

export const SecuritySettingsInput = z.object({
  allowedEmailDomains: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .regex(DOMAIN, "Enter a domain like example.com, without @ or https://"),
    )
    .max(10, "10 domains at most"),
});
export type SecuritySettingsInput = z.input<typeof SecuritySettingsInput>;

export const AuditCategory = z.enum([
  "team",
  "settings",
  "billing",
  "customers",
  "campaigns",
  "network",
  "rewards",
  "integrations",
  "festival",
  "contests",
  "challenges",
  "leaderboards",
  "gamification",
  "sponsors",
  "intelligence",
  "automations",
  "experiments",
]);
export type AuditCategory = z.infer<typeof AuditCategory>;

/** One row of audit_logs, with names resolved by the API. Append-only. */
export interface AuditEntry {
  id: string;
  at: string;
  /** null for system actions (scheduled jobs, expiries). */
  actor: { id: string; name: string } | null;
  action: string;
  category: AuditCategory;
  /** Plain-language description, rendered by the API from action + metadata. */
  summary: string;
  target: { type: string; id: string; name: string } | null;
  ip: string | null;
  requestId: string | null;
}

/* ---------- Billing (M6) ---------- */
/*
 * Razorpay subscriptions through InsForge's managed payments integration. The API owns the
 * subscription; Razorpay webhooks (verified by InsForge) keep it current. Card details never
 * reach Engage OS: Razorpay Checkout collects them in the browser, and invoices open on
 * Razorpay's own page.
 */

export const PlanId = z.enum(["starter", "growth", "scale"]);
export type PlanId = z.infer<typeof PlanId>;
export const BillingInterval = z.enum(["month", "year"]);
export type BillingInterval = z.infer<typeof BillingInterval>;

export type UsageMetric = "locations" | "team" | "campaigns" | "qrCodes" | "customers";

export interface Plan {
  id: PlanId;
  name: string;
  summary: string;
  /** Per interval in whole currency units, exactly as Razorpay charges it. null = not on sale. */
  price: Record<BillingInterval, number | null>;
  currency: string;
  /** null = unlimited. */
  limits: Record<UsageMetric, number | null>;
  features: string[];
}

export interface Invoice {
  id: string;
  number: string;
  issuedAt: string;
  periodStart: string | null;
  periodEnd: string | null;
  description: string;
  subtotal: number;
  tax: number;
  total: number;
  currency: string;
  status: "paid" | "open" | "void";
  /** Razorpay's page for the invoice. */
  url: string | null;
}

export interface BillingDetails {
  legalName: string;
  email: string;
  /** GSTIN in India; VAT or tax number elsewhere. */
  taxId: string | null;
  address: string;
}

/**
 * none: never subscribed. activating: Checkout done, waiting for the first charge.
 * past_due: Razorpay couldn't charge and is retrying. cancelled: ended.
 */
export type SubscriptionStatus =
  "none" | "activating" | "active" | "past_due" | "paused" | "cancelled";

export interface BillingOverview {
  /** false until Razorpay is connected and a plan is on sale; nothing can be bought. */
  ready: boolean;
  setupNote: string | null;
  environment: "test" | "live" | null;
  plan: PlanId | null;
  interval: BillingInterval | null;
  status: SubscriptionStatus;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  /** Ends with the current period. Razorpay can't undo this; keeping going starts a new one. */
  cancelAtPeriodEnd: boolean;
  /** A switch that starts when the current period ends. */
  scheduledChange: { plan: PlanId; interval: BillingInterval; at: string } | null;
  /** From the last charge, e.g. "Visa •••• 4242" or "UPI". */
  paymentMethod: { label: string } | null;
  details: BillingDetails | null;
  usage: Record<UsageMetric, number>;
  invoices: Invoice[];
}

/** Passed to Razorpay Checkout.js. Holds only the public key id. */
export interface RazorpayCheckoutOptions {
  key: string;
  subscription_id: string;
  name?: string | null;
  description?: string | null;
  prefill: { name?: string | null; email?: string | null; contact?: string | null };
  callback_url?: string | null;
}

export interface BillingChangeResult {
  billing: BillingOverview;
  /** Set when the customer has to authorise a subscription in Razorpay Checkout. */
  checkout: RazorpayCheckoutOptions | null;
}

/** GSTIN: 2-digit state code, PAN, entity number, Z, checksum. */
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export const BillingDetailsInput = z.object({
  legalName: z.string().trim().min(2, "Enter the registered business name").max(200),
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  taxId: z.union([
    z.literal(""),
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(GSTIN, "Enter a 15-character GSTIN, like 32ABCDE1234F1Z5"),
  ]),
  address: z.string().trim().min(10, "Enter the full billing address").max(400),
});
export type BillingDetailsInput = z.input<typeof BillingDetailsInput>;
export type BillingDetailsParsed = z.output<typeof BillingDetailsInput>;

/* ---------- API keys and webhooks ---------- */
/*
 * Keys are shown once at creation. The API stores only a hash plus the public prefix, so a lost
 * key is replaced, never recovered. A key acts as the person who created it, limited to its
 * scopes. Webhook bodies are signed with HMAC-SHA256 over `${timestamp}.${body}`; receivers
 * reject signatures older than five minutes.
 */

export const ApiScope = z.enum([
  "campaigns:read",
  "campaigns:write",
  "customers:read",
  "qr:read",
  "rewards:read",
  "coupons:redeem",
  "analytics:read",
]);
export type ApiScope = z.infer<typeof ApiScope>;

export interface ApiKey {
  id: string;
  name: string;
  /** Public part, safe to show: identifies the key in logs. */
  prefix: string;
  scopes: ApiScope[];
  createdAt: string;
  createdBy: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
}

/** Returned once by POST /api-keys. The secret is never readable again. */
export interface CreatedApiKey {
  key: ApiKey;
  secret: string;
}

export const ApiKeyInput = z.object({
  name: z.string().trim().min(2, "Give the key a name you’ll recognise").max(60),
  scopes: z.array(ApiScope).min(1, "Choose at least one permission"),
  expiresInDays: z.enum(["30", "90", "365", "never"]),
});
export type ApiKeyInput = z.infer<typeof ApiKeyInput>;

export const WebhookEvent = z.enum([
  "campaign.published",
  "campaign.ended",
  "customer.created",
  "customer.consent_changed",
  "checkpoint.verified",
  "reward.claimed",
  "reward.redeemed",
  "coupon.redeemed",
]);
export type WebhookEvent = z.infer<typeof WebhookEvent>;

/** Events nothing sends yet. The live API refuses them (`EVENT_NOT_AVAILABLE`). */
export const UNSENT_WEBHOOK_EVENTS: ReadonlySet<WebhookEvent> = new Set([
  "campaign.ended",
  "customer.created",
]);

/** `pending` while the worker is sending or waiting to retry. */
export type DeliveryStatus = "pending" | "succeeded" | "failed" | "not_sent";

export interface WebhookDelivery {
  id: string;
  endpointId: string;
  event: WebhookEvent;
  at: string;
  status: DeliveryStatus;
  /** null when no response came back (timeout, DNS) or nothing was sent. */
  responseCode: number | null;
  durationMs: number | null;
  attempt: number;
  /** The JSON body as sent (or as it would be sent, for demo test events). */
  payload: string;
  error: string | null;
}

export interface WebhookEndpoint {
  id: string;
  url: string;
  description: string | null;
  events: WebhookEvent[];
  status: "active" | "disabled";
  /** Disabled by the system after repeated failures, rather than by a person. */
  autoDisabled: boolean;
  secretPrefix: string;
  createdAt: string;
  secretRotatedAt: string | null;
  lastDelivery: Pick<WebhookDelivery, "at" | "status" | "responseCode"> | null;
  /** Consecutive failures; the API disables the endpoint at 20. */
  failureStreak: number;
}

const PRIVATE_HOST =
  /^(localhost|.*\.local|.*\.internal|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|\[)/i;

export const WebhookInput = z.object({
  url: z
    .string()
    .trim()
    .url("Enter a full URL, like https://example.com/hooks/engage")
    .refine((u) => u.startsWith("https://"), "Use an https:// URL")
    .refine((u) => {
      try {
        return !PRIVATE_HOST.test(new URL(u).hostname);
      } catch {
        return false;
      }
    }, "Use a public address. Local and private network addresses can’t receive webhooks"),
  description: z.string().trim().max(120),
  events: z.array(WebhookEvent).min(1, "Choose at least one event"),
});
export type WebhookInput = z.input<typeof WebhookInput>;
export type WebhookParsed = z.output<typeof WebhookInput>;

/* ---------- Festival workspace (M7, proposed) ---------- */
/*
 * Generic: a festival is an organisation of type "festival" with an edition (dates, town). The
 * API aggregates its businesses, hunts, rewards and QR codes; nothing here is specific to one
 * festival. `scope` is "all" for festival-level numbers or a business id for one merchant.
 */

export interface FestivalProfile {
  id: string;
  name: string;
  town: string | null;
  startsAt: string;
  endsAt: string;
}

export type FestivalMetricKey =
  | "participants"
  | "businesses"
  | "checkpoints"
  | "qrScans"
  | "verifiedVisits"
  | "completedChallenges"
  | "huntCompletions"
  | "pointsDistributed"
  | "rewardsRedeemed"
  | "sponsorEngagement";

export interface FestivalMetric {
  key: FestivalMetricKey;
  /** null = not available for this scope, or not tracked yet; `note` says which. */
  value: number | null;
  period: "30d" | "edition" | "now";
  note: string | null;
}

export interface FestivalMerchant {
  businessId: string;
  name: string;
  status: BusinessStatus;
  locations: number;
  checkpoints: number;
  qrScans30d: number | null;
  verifiedVisits30d: number | null;
  rewardsRedeemed: number;
  sponsorClaims: number;
}

export interface SponsorEngagement {
  sponsor: string;
  rewards: { id: string; name: string }[];
  claims: number;
  redeemed: number;
}

export interface FestivalActivity {
  id: string;
  at: string;
  kind: "checkpoint" | "claimed" | "redeemed";
  customerLabel: string;
  detail: string;
  businessId: string | null;
}

export interface FestivalOverview {
  profile: FestivalProfile;
  scope: string;
  metrics: FestivalMetric[];
  merchants: FestivalMerchant[];
  sponsors: SponsorEngagement[];
  activity: FestivalActivity[];
  openFraudSignals: number;
}

export interface FestivalPin {
  locationId: string;
  name: string;
  businessId: string;
  businessName: string;
  address: string | null;
  latitude: number;
  longitude: number;
  verifiedVisits30d: number | null;
  qrScans30d: number | null;
  checkpoints: {
    id: string;
    name: string;
    hunt: { id: string; name: string; status: HuntStatus };
    points: number;
    reached: number | null;
  }[];
}

export interface FestivalMap {
  pins: FestivalPin[];
  /** Locations without coordinates, so they can't be placed. */
  unplaced: { locationId: string; name: string; businessName: string }[];
}

export interface GiftStock {
  reward: { id: string; name: string; type: RewardType };
  sponsor: string | null;
  total: number | null;
  available: number | null;
  /** Claimed and waiting to be picked up. */
  waiting: number;
  handedOver: number;
  expired: number;
  /** Waiting and expired gifts aren't tied to a venue until they're handed over. */
  byLocation: { id: string; name: string; handedOver: number }[];
}

export type FraudKind =
  "impossible_travel" | "shared_device" | "rapid_claims" | "off_hours_redemption" | "fast_answer";

export interface FraudSignal {
  id: string;
  kind: FraudKind;
  severity: "high" | "medium" | "low";
  detectedAt: string;
  customer: { id: string; label: string } | null;
  business: { id: string; name: string } | null;
  summary: string;
  evidence: string[];
  status: "open" | "confirmed" | "dismissed";
  review: { by: string; at: string; note: string } | null;
}

export const FraudReviewInput = z.object({
  decision: z.enum(["confirmed", "dismissed"]),
  note: z
    .string()
    .trim()
    .min(5, "Say briefly why, so others can follow the decision")
    .max(300, "Keep it under 300 characters"),
});
export type FraudReviewInput = z.infer<typeof FraudReviewInput>;

/* ---------- Contests (M6) ---------- */

export type ContestStatus = "draft" | "scheduled" | "open" | "judging" | "published";
export type ContestKind = "photo" | "creative";

export interface ContestCriterion {
  id: string;
  name: string;
  description: string;
  /** Share of the total score, in percent. Weights add up to 100. */
  weight: number;
}

export interface ContestPrize {
  rank: number;
  reward: { id: string; name: string } | null;
  /** What winners see when no reward is linked, e.g. "Certificate". */
  label: string;
}

export interface ContestJudge {
  id: string;
  name: string;
  isYou: boolean;
  /** Approved entries this judge has scored. */
  scored: number;
}

export interface Contest {
  id: string;
  name: string;
  kind: ContestKind;
  description: string;
  rules: string;
  status: ContestStatus;
  /** Dates are YYYY-MM-DD in the organisation's time zone. */
  entryOpensAt: string;
  entryClosesAt: string;
  judgingEndsAt: string;
  maxEntriesPerPerson: number;
  criteria: ContestCriterion[];
  judges: ContestJudge[];
  prizes: ContestPrize[];
  stats: { entries: number; pending: number; approved: number; rejected: number };
  /** Approved entries every judge has scored. */
  fullyScored: number;
  resultsPublishedAt: string | null;
  updatedAt: string;
}

export type EntryModeration = "pending" | "approved" | "rejected";

export interface ContestScore {
  judge: { id: string; name: string };
  /** criterionId -> 0..10 */
  scores: Record<string, number>;
  note: string;
  at: string;
}

export interface ContestEntry {
  id: string;
  contestId: string;
  /** Hidden from judges by the API; organisers see it. */
  customer: { id: string; label: string } | null;
  title: string;
  caption: string;
  /** Signed storage URL for photo entries; null until uploads ship. */
  photoUrl: string | null;
  submittedAt: string;
  moderation: EntryModeration;
  rejectReason: string | null;
  scores: ContestScore[];
  /** Weighted average of all judges' scores, out of 100. Null until someone scores it. */
  total: number | null;
  rank: number | null;
}

export const ContestCriterionInput = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(2, "Name the criterion").max(40, "Keep it under 40 characters"),
  description: z.string().trim().max(160, "Keep it under 160 characters"),
  weight: intField(5, 100, "Weight"),
});

export const ContestInput = z
  .object({
    name: z.string().trim().min(3, "Use at least 3 characters").max(80),
    kind: z.enum(["photo", "creative"]),
    description: z.string().trim().max(500, "Keep it under 500 characters"),
    rules: z.string().trim().max(2000, "Keep it under 2,000 characters"),
    entryOpensAt: z.string().min(1, "Choose when entries open"),
    entryClosesAt: z.string().min(1, "Choose when entries close"),
    judgingEndsAt: z.string().min(1, "Choose when judging ends"),
    maxEntriesPerPerson: intField(1, 10, "Entries per person"),
    criteria: z
      .array(ContestCriterionInput)
      .min(1, "Add at least one criterion")
      .max(6, "Up to 6 criteria"),
    judgeIds: z.array(z.string()).min(1, "Choose at least one judge").max(10, "Up to 10 judges"),
    prizes: z
      .array(z.object({ rewardId: z.string(), label: z.string().trim().max(60) }))
      .min(1, "Add at least one prize")
      .max(10, "Up to 10 prizes"),
  })
  .superRefine((c, ctx) => {
    if (c.entryOpensAt && c.entryClosesAt && c.entryClosesAt <= c.entryOpensAt)
      ctx.addIssue({
        code: "custom",
        path: ["entryClosesAt"],
        message: "Entries must close after they open",
      });
    if (c.entryClosesAt && c.judgingEndsAt && c.judgingEndsAt < c.entryClosesAt)
      ctx.addIssue({
        code: "custom",
        path: ["judgingEndsAt"],
        message: "Judging can’t end before entries close",
      });
    const sum = c.criteria.reduce((a, x) => a + (Number(x.weight) || 0), 0);
    if (c.criteria.length && sum !== 100)
      ctx.addIssue({
        code: "custom",
        path: ["criteria"],
        message: `Weights add up to ${sum}%. Make them add up to 100%.`,
      });
    c.prizes.forEach((p, i) => {
      if (!p.rewardId && !p.label)
        ctx.addIssue({
          code: "custom",
          path: ["prizes", i, "label"],
          message: "Link a reward or describe the prize",
        });
    });
  });
export type ContestInput = z.input<typeof ContestInput>;
export type ContestInputParsed = z.output<typeof ContestInput>;

export const ModerationInput = z
  .object({
    decision: z.enum(["approved", "rejected"]),
    reason: z.string().trim().max(200, "Keep it under 200 characters"),
  })
  .superRefine((m, ctx) => {
    if (m.decision === "rejected" && m.reason.length < 5)
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "Tell the entrant why, in a few words",
      });
  });
export type ModerationInput = z.infer<typeof ModerationInput>;

export const ScoreInput = z.object({
  scores: z.record(z.string(), z.coerce.number().int().min(0).max(10)),
  note: z.string().trim().max(300, "Keep it under 300 characters"),
});
export type ScoreInput = z.input<typeof ScoreInput>;
export type ScoreInputParsed = z.output<typeof ScoreInput>;

/* ---------- Challenges ---------- */
/*
 * Players never receive quiz answers or secret codes: the API checks them. A completion awards
 * the points and issues the reward in the same transaction, once per person per repeat period.
 * Live challenges show as "scheduled" before their start date and "ended" after their end date.
 */

export type ChallengeStatus = "draft" | "scheduled" | "active" | "paused" | "ended";
export type ChallengeKind = "quiz" | "visits" | "secret_code";
export type ChallengeRepeat = "once" | "daily" | "weekly";

export interface QuizQuestion {
  id: string;
  prompt: string;
  options: string[];
  /** Index into options. Returned to organisers only; players never receive it. */
  correct: number;
}

export type ChallengeGoal =
  | { kind: "quiz"; questions: QuizQuestion[]; passMark: number }
  | { kind: "visits"; visits: number; distinctBusinesses: boolean; withinDays: number | null }
  | { kind: "secret_code"; code: string; hint: string };

export interface Challenge {
  id: string;
  name: string;
  description: string;
  status: ChallengeStatus;
  /** YYYY-MM-DD; null = no limit. */
  startsAt: string | null;
  endsAt: string | null;
  goal: ChallengeGoal;
  points: number;
  reward: { id: string; name: string } | null;
  repeat: ChallengeRepeat;
  /** Empty = every participating business. Visits only count at these. */
  businesses: { id: string; name: string }[];
  stats: {
    started: number | null;
    completions: number | null;
    pointsAwarded: number | null;
  };
  updatedAt: string;
}

export interface ChallengeResults {
  /** quiz: share of attempts that got each question right, in question order */
  questions: { id: string; prompt: string; correctRate: number; attempts: number }[] | null;
  /** visits: how many people reached each step, from 1 visit to the goal */
  progress: { step: number; people: number }[] | null;
  /** secret_code: wrong guesses, to spot a code being shared or brute-forced */
  wrongGuesses: number | null;
  recent: { id: string; customer: { id: string; label: string }; at: string; detail: string }[];
}

/** Checked in ChallengeInput only when the challenge is a quiz. */
export const QuizQuestionInput = z.object({
  id: z.string().optional(),
  prompt: z.string().trim().max(200, "Keep it under 200 characters"),
  options: z
    .array(z.object({ text: z.string().trim().max(80, "Keep answers under 80 characters") }))
    .min(2)
    .max(5),
  correct: z.coerce.number().int().min(0),
});

export const ChallengeInput = z
  .object({
    name: z.string().trim().min(3, "Use at least 3 characters").max(80),
    description: z.string().trim().max(300, "Keep it under 300 characters"),
    kind: z.enum(["quiz", "visits", "secret_code"]),
    startsAt: z.string(),
    endsAt: z.string(),
    points: intField(0, 10_000, "Points"),
    rewardId: z.string(),
    repeat: z.enum(["once", "daily", "weekly"]),
    businessIds: z.array(z.string()),
    questions: z.array(QuizQuestionInput).max(10, "Up to 10 questions"),
    passMark: intField(1, 10, "Pass mark"),
    visits: intField(1, 20, "Visits"),
    distinctBusinesses: z.boolean(),
    withinDays: z.string(),
    code: z.string().trim().max(24, "Keep the code under 24 characters"),
    hint: z.string().trim().max(160, "Keep the hint under 160 characters"),
  })
  .superRefine((c, ctx) => {
    const add = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    if (c.startsAt && c.endsAt && c.endsAt < c.startsAt)
      add(["endsAt"], "End date must be after the start");
    if (c.points === 0 && !c.rewardId) add(["points"], "Give points, a reward, or both");
    if (c.kind === "quiz") {
      c.questions.forEach((q, i) => {
        if (q.prompt.length < 5) add(["questions", i, "prompt"], "Write the question");
        const seen = new Set<string>();
        q.options.forEach((o, k) => {
          const key = o.text.toLowerCase();
          if (!key) add(["questions", i, "options", k, "text"], "Fill in the answer");
          else if (seen.has(key))
            add(["questions", i, "options", k, "text"], "Same as another answer");
          seen.add(key);
        });
        if (q.correct >= q.options.length)
          add(["questions", i, "correct"], "Choose the right answer");
      });
      if (c.questions.length === 0) add(["questions"], "Add at least one question");
      else if (c.passMark > c.questions.length)
        add(["passMark"], `There are only ${c.questions.length} questions`);
    }
    if (c.kind === "visits") {
      if (c.withinDays && !/^\d+$/.test(c.withinDays)) add(["withinDays"], "Use a number of days");
      else if (c.withinDays && (Number(c.withinDays) < 1 || Number(c.withinDays) > 365))
        add(["withinDays"], "Between 1 and 365 days");
      if (c.distinctBusinesses && c.businessIds.length > 0 && c.visits > c.businessIds.length)
        add(["visits"], `Only ${c.businessIds.length} businesses are included`);
    }
    if (c.kind === "secret_code") {
      if (c.code.length < 4) add(["code"], "Use at least 4 characters");
      else if (!/^[A-Za-z0-9-]+$/.test(c.code)) add(["code"], "Letters, numbers and dashes only");
      if (c.repeat !== "once") add(["repeat"], "A secret code can only be used once per person");
    }
  });
export type ChallengeInput = z.input<typeof ChallengeInput>;
export type ChallengeInputParsed = z.output<typeof ChallengeInput>;

/* ---------- Leaderboards ---------- */

export type LeaderboardStatus = "draft" | "live" | "closed";
export type LeaderboardSourceKind = "hunt" | "challenges" | "loyalty";
export type LeaderboardPeriod = "all_time" | "this_month" | "this_week" | "custom";
export type LeaderboardRankBy = "points" | "checkpoints" | "fastest";

export type LeaderboardSource =
  /** Ranks the players of one treasure hunt; it follows the hunt's own dates. */
  | { kind: "hunt"; hunt: { id: string; name: string }; rankBy: LeaderboardRankBy }
  /** Counts challenge completions. Empty list = every challenge. */
  | { kind: "challenges"; challenges: { id: string; name: string }[] }
  /** Loyalty points earned (not the spendable balance) in the period. */
  | { kind: "loyalty" };

export interface LeaderboardPrize {
  fromRank: number;
  toRank: number;
  reward: { id: string; name: string };
}

export interface Leaderboard {
  id: string;
  name: string;
  description: string;
  status: LeaderboardStatus;
  source: LeaderboardSource;
  /** Ignored for hunt boards. Custom uses startsAt/endsAt (YYYY-MM-DD). */
  period: LeaderboardPeriod;
  startsAt: string | null;
  endsAt: string | null;
  /** How many places are shown. */
  size: number;
  /** public = anyone with the link; participants = signed-in players; staff = this dashboard only */
  visibility: "public" | "participants" | "staff";
  display: "nickname" | "anonymous";
  prizes: LeaderboardPrize[];
  stats: { players: number | null };
  closedAt: string | null;
  updatedAt: string;
}

export interface LeaderboardStanding {
  rank: number;
  /** What players see: a nickname, or "Player 1234" when the board is anonymous. */
  player: string;
  /** Only returned to staff who can read customers. */
  customer: { id: string; label: string } | null;
  score: number;
  /** e.g. "6 of 6 checkpoints · finished 3 Dec" */
  detail: string;
  prize: { id: string; name: string } | null;
}

export interface LeaderboardStandings {
  /** Frozen when the board closed; otherwise when the server last ranked it. */
  asOf: string;
  scoreLabel: string;
  rows: LeaderboardStanding[];
}

const LeaderboardPrizeInput = z.object({
  fromRank: intField(1, 100, "From rank"),
  toRank: intField(1, 100, "To rank"),
  rewardId: z.string().min(1, "Choose a reward"),
});

export const LeaderboardInput = z
  .object({
    name: z.string().trim().min(3, "Use at least 3 characters").max(80),
    description: z.string().trim().max(300, "Keep it under 300 characters"),
    source: z.enum(["hunt", "challenges", "loyalty"]),
    huntId: z.string(),
    rankBy: z.enum(["points", "checkpoints", "fastest"]),
    challengeIds: z.array(z.string()),
    period: z.enum(["all_time", "this_month", "this_week", "custom"]),
    startsAt: z.string(),
    endsAt: z.string(),
    size: z.coerce
      .number()
      .int()
      .refine((n) => [10, 25, 50].includes(n), "Choose 10, 25 or 50"),
    visibility: z.enum(["public", "participants", "staff"]),
    display: z.enum(["nickname", "anonymous"]),
    prizes: z.array(LeaderboardPrizeInput).max(5, "Up to 5 prize bands"),
  })
  .superRefine((b, ctx) => {
    const add = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    if (b.source === "hunt" && !b.huntId) add(["huntId"], "Choose a hunt");
    if (b.source !== "hunt" && b.period === "custom") {
      if (!b.startsAt) add(["startsAt"], "Choose a start date");
      if (!b.endsAt) add(["endsAt"], "Choose an end date");
      if (b.startsAt && b.endsAt && b.endsAt < b.startsAt)
        add(["endsAt"], "End date must be after the start");
    }
    const taken = new Set<number>();
    b.prizes.forEach((p, i) => {
      if (p.toRank < p.fromRank) add(["prizes", i, "toRank"], "Must be at least the from rank");
      else if (p.toRank > b.size) add(["prizes", i, "toRank"], `The board shows ${b.size} places`);
      else
        for (let r = p.fromRank; r <= p.toRank; r++) {
          if (taken.has(r)) {
            add(["prizes", i, "fromRank"], `Rank ${r} already has a prize`);
            break;
          }
          taken.add(r);
        }
    });
  });
export type LeaderboardInput = z.input<typeof LeaderboardInput>;
export type LeaderboardInputParsed = z.output<typeof LeaderboardInput>;

/* ---------- Gamification: levels and achievements ---------- */

/** Activities that earn XP. XP only ever goes up; it is separate from spendable loyalty points. */
export const XP_SOURCES = [
  "verified_visit",
  "checkpoint",
  "hunt_completed",
  "challenge_completed",
  "contest_entry",
] as const;
export type XpSource = (typeof XP_SOURCES)[number];
/** Not recorded by the API yet (treasure hunts): their XP stays 0 in live mode. */
export const UNAVAILABLE_XP_SOURCES: readonly XpSource[] = ["checkpoint", "hunt_completed"];

export interface GameLevel {
  id: string;
  name: string;
  /** XP needed to reach this level; the first level starts at 0. */
  xp: number;
  /** Optional reward unlocked once, on reaching the level. */
  perk: { id: string; name: string } | null;
}

export interface GameSettings {
  levels: GameLevel[];
  xp: Record<XpSource, number>;
  /** Most XP one person can earn in a day; null = no cap. */
  dailyCap: number | null;
  /** null until the levels are first saved; nobody earns XP before that. */
  updatedAt: string | null;
}

export interface GameOverview {
  /** People with any XP. */
  players: number;
  levels: { id: string; name: string; xp: number; players: number }[];
  achievementsEarned: number;
  /** null while the module doesn't record play yet (live mode). */
  hunts: { active: number; total: number } | null;
  checkpoints: { physical: number; digital: number } | null;
  challenges: { live: number; total: number };
  leaderboards: { live: number; total: number };
  contests: { open: number; total: number } | null;
}

export const ACHIEVEMENT_ICONS = [
  "trophy",
  "star",
  "map",
  "footprints",
  "flame",
  "coffee",
  "compass",
  "crown",
] as const;
export type AchievementIcon = (typeof ACHIEVEMENT_ICONS)[number];

export const ACHIEVEMENT_CRITERIA = [
  "visits",
  "distinct_businesses",
  "checkpoints",
  "hunts_completed",
  "challenges_completed",
  "streak_days",
] as const;
export type AchievementCriterion = (typeof ACHIEVEMENT_CRITERIA)[number];
/** Not counted by the API until treasure hunts ship. */
export const UNAVAILABLE_CRITERIA: readonly AchievementCriterion[] = [
  "checkpoints",
  "hunts_completed",
];

export interface Achievement {
  id: string;
  name: string;
  description: string;
  icon: AchievementIcon;
  criterion: AchievementCriterion;
  threshold: number;
  /** Bonus XP when earned. */
  xp: number;
  /** Secret badges are hidden from players until earned. */
  secret: boolean;
  /** Retired badges stay on profiles but can't be earned any more. */
  status: "active" | "retired";
  earned: number | null;
  updatedAt: string;
}

export const GameSettingsInput = z
  .object({
    levels: z
      .array(
        z.object({
          id: z.string().optional(),
          name: z.string().trim().min(2, "Name the level").max(30),
          xp: intField(0, 1_000_000, "XP"),
          perkId: z.string(),
        }),
      )
      .min(2, "Have at least 2 levels")
      .max(10, "Up to 10 levels"),
    xp: z.object(
      Object.fromEntries(XP_SOURCES.map((s) => [s, intField(0, 1000, "XP")])) as Record<
        XpSource,
        ReturnType<typeof intField>
      >,
    ),
    dailyCap: z.string(),
  })
  .superRefine((v, ctx) => {
    const add = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    if (v.levels[0] && v.levels[0].xp !== 0)
      add(["levels", 0, "xp"], "The first level starts at 0");
    v.levels.forEach((l, i) => {
      if (i > 0 && l.xp <= v.levels[i - 1].xp)
        add(["levels", i, "xp"], "Needs more XP than the level above");
    });
    const names = new Set<string>();
    v.levels.forEach((l, i) => {
      const k = l.name.toLowerCase();
      if (names.has(k)) add(["levels", i, "name"], "Two levels have this name");
      names.add(k);
    });
    if (v.dailyCap && !/^\d+$/.test(v.dailyCap)) add(["dailyCap"], "Use a whole number");
    else if (v.dailyCap && (Number(v.dailyCap) < 10 || Number(v.dailyCap) > 100_000))
      add(["dailyCap"], "Between 10 and 100,000");
    if (Object.values(v.xp).every((x) => x === 0))
      add(["xp"], "At least one activity must earn XP");
  });
export type GameSettingsInput = z.input<typeof GameSettingsInput>;
export type GameSettingsInputParsed = z.output<typeof GameSettingsInput>;

export const AchievementInput = z.object({
  name: z.string().trim().min(3, "Use at least 3 characters").max(40),
  description: z.string().trim().min(5, "Say how to earn it").max(140),
  icon: z.enum(ACHIEVEMENT_ICONS),
  criterion: z.enum(ACHIEVEMENT_CRITERIA),
  threshold: intField(1, 1000, "Target"),
  xp: intField(0, 5000, "Bonus XP"),
  secret: z.boolean(),
});
export type AchievementInput = z.input<typeof AchievementInput>;
export type AchievementInputParsed = z.output<typeof AchievementInput>;

/* ---------- Sponsors ---------- */

export const PLACEMENT_KINDS = [
  "app_logo",
  "reward_card",
  "push_message",
  "hunt_checkpoint",
  "qr_poster",
  "big_screen",
  "venue_banner",
] as const;
export type PlacementKind = (typeof PLACEMENT_KINDS)[number];

export type SponsorStatus = "prospect" | "active" | "ended";

export interface SponsorPackage {
  id: string;
  name: string;
  /** Rupees. */
  price: number;
  benefits: string[];
  placements: PlacementKind[];
  /** null = no limit */
  slots: number | null;
  sold: number;
  updatedAt: string;
}

export interface SponsorPlacement {
  id: string;
  kind: PlacementKind;
  label: string;
  /** null when it can't be measured (print, banners) or hasn't run yet. */
  impressions: number | null;
}

export interface SponsorContribution {
  id: string;
  campaign: { id: string; name: string };
  kind: "cash" | "in_kind";
  /** Rupees; for in-kind, the agreed value. */
  amount: number;
  note: string;
}

export interface Sponsor {
  id: string;
  name: string;
  website: string;
  contact: { name: string; email: string; phone: string };
  status: SponsorStatus;
  package: { id: string; name: string } | null;
  /** Rupees; null until agreed. */
  contractValue: number | null;
  startsAt: string | null;
  endsAt: string | null;
  placements: SponsorPlacement[];
  contributions: SponsorContribution[];
  /** Rewards whose sponsor field matches this sponsor's name. */
  rewards: { id: string; name: string }[];
  notes: string;
  updatedAt: string;
}

export type ReportValueKind = "measured" | "estimated" | "unavailable" | "suppressed";

export interface SponsorReportMetric {
  key: string;
  label: string;
  value: number | null;
  kind: ReportValueKind;
  note: string;
}

/** Aggregate figures only. Counts under the privacy threshold are suppressed. */
export interface SponsorReport {
  sponsor: { id: string; name: string };
  period: { from: string | null; to: string };
  generatedAt: string;
  privacyThreshold: number;
  metrics: SponsorReportMetric[];
  placements: {
    label: string;
    kind: PlacementKind;
    impressions: number | null;
    measurable: boolean;
  }[];
  rewards: {
    id: string;
    name: string;
    claims: number | null;
    redeemed: number | null;
    suppressed: boolean;
  }[];
  campaigns: { id: string; name: string; contributed: number }[];
}

const rupees = (label: string) =>
  z.coerce
    .number({ message: `${label} must be a number` })
    .int(`${label} must be in whole rupees`)
    .min(0, `${label} can’t be negative`)
    .max(100_000_000, `${label} is too large`);

export const SponsorPackageInput = z.object({
  name: z.string().trim().min(2, "Name the package").max(40),
  price: rupees("Price"),
  slots: z.string().refine((v) => !v || (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 100), {
    message: "Between 1 and 100, or empty for no limit",
  }),
  benefits: z.string().trim().max(600, "Keep it under 600 characters"),
  placements: z.array(z.enum(PLACEMENT_KINDS)).min(1, "Include at least one placement"),
});
export type SponsorPackageInput = z.input<typeof SponsorPackageInput>;
export type SponsorPackageInputParsed = z.output<typeof SponsorPackageInput>;

export const SponsorInput = z
  .object({
    name: z.string().trim().min(2, "Name the sponsor").max(80),
    website: z
      .string()
      .trim()
      .max(200)
      .refine((v) => !v || /^https:\/\/[^\s]+\.[^\s]+$/.test(v), "Use a full https:// address"),
    contactName: z.string().trim().max(80),
    contactEmail: z
      .string()
      .trim()
      .max(120)
      .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "That email doesn’t look right"),
    contactPhone: z
      .string()
      .trim()
      .max(20)
      .refine((v) => !v || /^\+?[\d\s-]{7,20}$/.test(v), "That number doesn’t look right"),
    status: z.enum(["prospect", "active", "ended"]),
    packageId: z.string(),
    contractValue: z.string().refine((v) => !v || /^\d+$/.test(v), "Use whole rupees"),
    startsAt: z.string(),
    endsAt: z.string(),
    placements: z
      .array(
        z.object({
          id: z.string().optional(),
          kind: z.enum(PLACEMENT_KINDS),
          label: z.string().trim().min(2, "Say where it appears").max(80),
        }),
      )
      .max(20, "Up to 20 placements"),
    contributions: z
      .array(
        z.object({
          id: z.string().optional(),
          campaignId: z.string().min(1, "Choose a campaign"),
          kind: z.enum(["cash", "in_kind"]),
          amount: rupees("Amount"),
          note: z.string().trim().max(120),
        }),
      )
      .max(20, "Up to 20 contributions"),
    notes: z.string().trim().max(500, "Keep notes under 500 characters"),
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
    s.contributions.forEach((c, i) => {
      if (c.amount === 0) add(["contributions", i, "amount"], "Enter the amount or value");
    });
  });
export type SponsorInput = z.input<typeof SponsorInput>;
export type SponsorInputParsed = z.output<typeof SponsorInput>;

/* ---------- Analytics (M6, proposed) ---------- */
/*
 * Every figure carries its availability. The API applies the caller's permissions and the
 * privacy threshold before aggregating; the dashboard never receives customer-level rows here.
 */

export const ANALYTICS_SECTIONS = [
  { id: "engagement", label: "Engagement" },
  { id: "acquisition", label: "Acquisition" },
  { id: "campaigns", label: "Campaigns" },
  { id: "qr", label: "QR codes" },
  { id: "locations", label: "Locations" },
  { id: "retention", label: "Retention" },
  { id: "funnels", label: "Funnels" },
  { id: "journeys", label: "Journeys" },
  { id: "rewards", label: "Rewards" },
  { id: "sponsors", label: "Sponsors" },
] as const;
export type AnalyticsSection = (typeof ANALYTICS_SECTIONS)[number]["id"];

export const ANALYTICS_SEGMENTS = [
  { value: "all", label: "All customers" },
  { value: "new", label: "New (first seen in period)" },
  { value: "returning", label: "Returning" },
  { value: "members", label: "Loyalty members" },
  { value: "lapsed", label: "Lapsed" },
] as const;
export type AnalyticsSegment = (typeof ANALYTICS_SEGMENTS)[number]["value"];

export const ANALYTICS_CHANNELS = [
  { value: "all", label: "All channels" },
  { value: "qr", label: "QR scan" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "web", label: "Web link" },
  { value: "referral", label: "Referral" },
  { value: "staff", label: "Added by staff" },
] as const;
export type AnalyticsChannel = (typeof ANALYTICS_CHANNELS)[number]["value"];

export type AnalyticsFilterKey =
  "range" | "campaign" | "business" | "location" | "segment" | "channel";

export interface AnalyticsFilters {
  range: DateRange;
  campaignId: string;
  businessId: string;
  locationId: string;
  segment: AnalyticsSegment;
  channel: AnalyticsChannel;
}

export interface AnalyticsFilterOptions {
  campaigns: { id: string; name: string }[];
  locations: { id: string; name: string; businessId: string }[];
}

/** A single figure. `value` is null when unavailable or withheld. */
export interface AnalyticsStat {
  key: string;
  label: string;
  value: number | null;
  unit: "count" | "percent" | "minutes" | "inr";
  availability: Availability;
  /** Same figure for the previous period of equal length, when comparable. */
  previous?: number | null;
  /** How it is measured or why it is missing. */
  note?: string;
}

export interface AnalyticsPeriod {
  from: string;
  to: string;
}

export interface EngagementAnalytics {
  period: AnalyticsPeriod;
  stats: AnalyticsStat[];
  daily: { date: string; scans: number; joins: number; visits: number; claims: number }[];
  /** 7 rows (Mon–Sun) × hours 8–21, verified actions. */
  heatmap: { day: number; hour: number; count: number }[];
}

export interface AcquisitionAnalytics {
  period: AnalyticsPeriod;
  stats: AnalyticsStat[];
  daily: { date: string; newCustomers: number }[];
  byChannel: {
    channel: Exclude<AnalyticsChannel, "all">;
    customers: number;
    availability: Availability;
  }[];
  byCampaign: { id: string; name: string; customers: number }[];
}

export interface CampaignAnalyticsRow {
  id: string;
  name: string;
  status: CampaignStatus;
  participants: number;
  engagements: number;
  verified: number;
  /** verified ÷ participants, percent. */
  conversion: number | null;
  /** Budget per verified action in INR; null without a budget. */
  costPerVerified: number | null;
}
export interface CampaignsAnalytics {
  period: AnalyticsPeriod;
  rows: CampaignAnalyticsRow[];
}

export interface QrAnalyticsRow {
  id: string;
  label: string;
  type: QrType;
  scans: number;
  uniqueVisitors: number;
  /** null when the code type can't verify a visit. */
  verified: number | null;
  location: string | null;
}
export interface QrSectionAnalytics {
  period: AnalyticsPeriod;
  stats: AnalyticsStat[];
  rows: QrAnalyticsRow[];
}

export interface LocationAnalyticsRow {
  id: string;
  name: string;
  businessName: string;
  scans: number | null;
  verified: number | null;
  redemptions: number;
  /** Share of this location's visitors who came back within the period, percent. */
  repeatRate: number | null;
}
export interface LocationsAnalytics {
  period: AnalyticsPeriod;
  rows: LocationAnalyticsRow[];
}

export interface RetentionAnalytics {
  stats: AnalyticsStat[];
  /** Weekly cohorts by first verified action; `retained[i]` is percent active in week i. */
  cohorts: { week: string; size: number; retained: (number | null)[] }[];
  returningDaily: { date: string; returningPct: number }[];
}

export interface FunnelAnalytics {
  period: AnalyticsPeriod;
  steps: { stage: string; count: number; availability: Availability; note?: string }[];
}

export interface JourneyAnalytics {
  period: AnalyticsPeriod;
  stats: AnalyticsStat[];
  /** Most common first-three-step paths. */
  paths: { steps: string[]; customers: number }[];
  /** Days between first and second verified action. */
  timeToReturn: { bucket: string; customers: number }[];
}

export interface RewardAnalytics {
  period: AnalyticsPeriod;
  stats: AnalyticsStat[];
  daily: { date: string; claimed: number; redeemed: number }[];
  byStatus: { status: ClaimStatus; count: number }[];
  top: { id: string; name: string; claimed: number; redeemed: number; sponsor: string | null }[];
}

export interface SponsorAnalytics {
  rows: {
    id: string;
    name: string;
    status: SponsorStatus;
    impressions: SponsorReportMetric;
    participants: SponsorReportMetric;
    claims: SponsorReportMetric;
    redeemed: SponsorReportMetric;
    contributed: number;
  }[];
  privacyThreshold: number;
}

export interface AnalyticsData {
  engagement: EngagementAnalytics;
  acquisition: AcquisitionAnalytics;
  campaigns: CampaignsAnalytics;
  qr: QrSectionAnalytics;
  locations: LocationsAnalytics;
  retention: RetentionAnalytics;
  funnels: FunnelAnalytics;
  journeys: JourneyAnalytics;
  rewards: RewardAnalytics;
  sponsors: SponsorAnalytics;
}

/* ---------- AI Intelligence (M6) ---------- */
/*
 * Answers and recommendations are built server-side from aggregates the caller is allowed to
 * see (analytics.read). They never include customer-level details. Nothing the assistant
 * suggests runs until someone with campaigns.manage approves it and publishes a campaign.
 * Live answers cover the whole organisation for the last 30 days.
 */

export interface MetricReference {
  label: string;
  value: string;
  availability: Availability;
  /** Dashboard page that shows the figure. */
  href: string;
}

export interface AssistantAnswer {
  id: string;
  question: string;
  askedAt: string;
  /** e.g. "Last 30 days · All merchants" */
  scope: string;
  paragraphs: string[];
  references: MetricReference[];
  /** A suggested campaign. It only becomes a recommendation if someone sends it for approval. */
  proposal: {
    kind: Recommendation["kind"];
    title: string;
    objective: string;
    suggestedAction: string;
    priority: Recommendation["priority"];
  } | null;
  /** Set once the proposal was sent for approval, or when the same one is already open. */
  recommendationId: string | null;
  /** true when the proposal matched a recommendation that was already open. */
  alreadyOpen?: boolean;
  /** true when the question couldn't be answered from the data available. */
  unanswered: boolean;
  /**
   * Live only. "ai" when a model worded the answer from the cited figures; "rules" when the
   * fixed wording was used (AI not set up, unavailable, or it cited a figure it wasn't given).
   */
  wording?: "ai" | "rules";
}

export interface PerformanceSummary {
  period: { from: string; to: string };
  scope: string;
  headline: string;
  highlights: { text: string; tone: "good" | "bad" | "neutral"; ref: MetricReference }[];
  behaviour: { title: string; detail: string; ref: MetricReference }[];
  campaignTips: {
    campaign: { id: string; name: string };
    finding: string;
    suggestion: string;
    ref: MetricReference;
  }[];
}

export interface GrowthPlanGoal {
  id: string;
  horizon: "30" | "60" | "90";
  objective: string;
  metric: string;
  baseline: string;
  /** Suggested target; not a forecast. */
  target: string;
  recommendationIds: string[];
}

/* ---------- Automations (Later, proposed) ---------- */
/*
 * A workflow is a trigger followed by a tree of steps. Branch steps split into a "yes" and a
 * "no" path; every path ends on its own (or at an explicit End step). The API executes runs
 * server-side, checks consent before every message, and records each step's outcome.
 */

export const TRIGGER_KINDS = [
  "joined_campaign",
  "visit_verified",
  "reward_claimed",
  "purchase_completed",
  "became_inactive",
] as const;
export type TriggerKind = (typeof TRIGGER_KINDS)[number];

export type WorkflowTrigger =
  | { kind: "joined_campaign"; campaignId: string | null }
  | { kind: "visit_verified"; locationId: string | null }
  | { kind: "reward_claimed"; rewardId: string | null }
  | { kind: "purchase_completed"; minAmount: number | null }
  | { kind: "became_inactive"; days: number };

export const CONDITION_FIELDS = [
  "points_balance",
  "verified_visits",
  "loyalty_tier",
  "has_tag",
  "whatsapp_consent",
  "days_since_last_visit",
] as const;
export type ConditionField = (typeof CONDITION_FIELDS)[number];

export interface ConditionRule {
  field: ConditionField;
  /** gte/lte for numbers; is/is_not for tier, tag and consent. */
  op: "gte" | "lte" | "is" | "is_not";
  value: string;
}

export const ACTION_KINDS = [
  "award_points",
  "assign_tag",
  "generate_coupon",
  "send_whatsapp",
  "add_to_segment",
  "trigger_campaign",
] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

export type WorkflowAction =
  | { kind: "award_points"; points: number; reason: string }
  | { kind: "assign_tag"; tag: string }
  | { kind: "generate_coupon"; couponId: string | null }
  | { kind: "send_whatsapp"; templateId: string | null }
  | { kind: "add_to_segment"; segment: string }
  | { kind: "trigger_campaign"; campaignId: string | null };

export type WorkflowStep =
  | { id: string; type: "condition"; rule: ConditionRule }
  | { id: string; type: "wait"; amount: number; unit: "minutes" | "hours" | "days" }
  | { id: string; type: "action"; action: WorkflowAction }
  | { id: string; type: "branch"; rule: ConditionRule; yes: WorkflowStep[]; no: WorkflowStep[] }
  | { id: string; type: "end" };
export type StepType = WorkflowStep["type"];

export type WorkflowStatus = "draft" | "active" | "paused";

export interface WorkflowSummary {
  id: string;
  name: string;
  description: string;
  status: WorkflowStatus;
  trigger: WorkflowTrigger;
  steps: WorkflowStep[];
  version: number;
  updatedAt: string;
  updatedBy: string;
  stats: { runs30d: number; completed30d: number; failed30d: number; waiting: number };
  lastRunAt: string | null;
}

export interface WhatsAppTemplate {
  id: string;
  name: string;
  /** Only approved templates can be sent. */
  status: "approved" | "pending" | "rejected";
  preview: string;
}

export type StepOutcome = "done" | "skipped" | "failed" | "waiting" | "stopped";

export interface WorkflowRun {
  id: string;
  /** Masked label only (first name + initial). */
  customer: string;
  startedAt: string;
  finishedAt: string | null;
  status: "completed" | "waiting" | "stopped" | "failed";
  trigger: string;
  steps: { stepId: string; label: string; outcome: StepOutcome; detail: string; at: string }[];
}

/** One step's result in a test run. Nothing is sent and nothing is saved. */
export interface TestStepResult {
  stepId: string;
  label: string;
  outcome: StepOutcome;
  detail: string;
}

export interface TestProfile {
  pointsBalance: number;
  verifiedVisits: number;
  tier: string;
  tags: string;
  whatsappConsent: boolean;
  daysSinceLastVisit: number;
}

export const WorkflowMeta = z.object({
  name: z.string().trim().min(1, "Give the workflow a name").max(80, "Keep it under 80 characters"),
  description: z.string().trim().max(240, "Keep it under 240 characters"),
});
export type WorkflowMeta = z.infer<typeof WorkflowMeta>;

/* ---------- A/B experiments (Later, proposed) ---------- */
/*
 * Two variants, one primary metric (a conversion rate), a fixed plan. The API assigns each
 * customer to a variant once (sticky, by hashed customer id), counts exposures and conversions,
 * and computes results. A winner is only reported once the planned sample is reached and the
 * 95% interval for the difference excludes zero.
 */

export const ExperimentKind = z.enum(["campaign", "offer", "message"]);
export type ExperimentKind = z.infer<typeof ExperimentKind>;

export const ExperimentMetric = z.enum([
  "join_rate",
  "verified_visit_rate",
  "claim_rate",
  "redemption_rate",
]);
export type ExperimentMetric = z.infer<typeof ExperimentMetric>;

export type ExperimentStatus = "draft" | "running" | "stopped" | "completed";

export const ExperimentSegment = z.enum(["all", "new", "active", "lapsed"]);
export type ExperimentSegment = z.infer<typeof ExperimentSegment>;

export const VariantInput = z.object({
  name: z.string().trim().min(1, "Name this variant").max(60, "Keep it under 60 characters"),
  /** Campaign id (campaign), reward id (offer); null for message experiments. */
  refId: z.string().nullable(),
  /** Message experiments: the headline and text shown on the campaign page. */
  headline: z.string().trim().max(80, "Keep it under 80 characters"),
  body: z.string().trim().max(280, "Keep it under 280 characters"),
});
export type VariantInput = z.infer<typeof VariantInput>;

export const ExperimentInput = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Give the experiment a name")
      .max(80, "Keep it under 80 characters"),
    kind: ExperimentKind,
    objective: z
      .string()
      .trim()
      .min(10, "Say what you want to learn, in a sentence")
      .max(400, "Keep it under 400 characters"),
    /** The campaign customers are in when they see the variants (message/offer experiments). */
    campaignId: z.string().nullable(),
    audience: z.object({ segment: ExperimentSegment, locationId: z.string().nullable() }),
    a: VariantInput,
    b: VariantInput,
    /** Percent of the audience that sees A; the rest sees B. */
    splitA: z.coerce.number().int().min(10, "At least 10%").max(90, "At most 90%"),
    metric: ExperimentMetric,
    /** Current rate of the metric, in percent, used to size the test. */
    baselineRate: z.coerce
      .number()
      .min(0.5, "Between 0.5% and 95%")
      .max(95, "Between 0.5% and 95%"),
    /** Smallest change worth detecting, in percentage points. */
    minDetectable: z.coerce.number().min(0.5, "At least 0.5 points").max(50, "At most 50 points"),
    durationDays: z.coerce
      .number()
      .int()
      .min(7, "Run it for at least 7 days")
      .max(90, "At most 90 days"),
  })
  .superRefine((v, ctx) => {
    const needsRef = v.kind !== "message";
    for (const key of ["a", "b"] as const) {
      if (needsRef && !v[key].refId)
        ctx.addIssue({
          code: "custom",
          path: [key, "refId"],
          message: v.kind === "campaign" ? "Choose a campaign" : "Choose a reward",
        });
      if (!needsRef && !v[key].headline)
        ctx.addIssue({ code: "custom", path: [key, "headline"], message: "Write a headline" });
    }
    if (needsRef && v.a.refId && v.a.refId === v.b.refId)
      ctx.addIssue({
        code: "custom",
        path: ["b", "refId"],
        message: "Pick something different from A",
      });
    if (!needsRef && v.a.headline && v.a.headline === v.b.headline && v.a.body === v.b.body)
      ctx.addIssue({ code: "custom", path: ["b", "headline"], message: "B has to differ from A" });
    if (v.kind !== "campaign" && !v.campaignId)
      ctx.addIssue({
        code: "custom",
        path: ["campaignId"],
        message: "Choose the campaign it runs in",
      });
  });
export type ExperimentInput = z.input<typeof ExperimentInput>;
export type ExperimentInputParsed = z.output<typeof ExperimentInput>;

export interface VariantResult {
  exposed: number;
  converted: number;
}

export interface Experiment extends Omit<ExperimentInputParsed, "a" | "b"> {
  id: string;
  status: ExperimentStatus;
  a: VariantInput;
  b: VariantInput;
  /** Customers needed per variant, from baseline, minimum change, 95% confidence, 80% power. */
  plannedPerVariant: number;
  startedAt: string | null;
  endsAt: string | null;
  stoppedAt: string | null;
  stopReason: string | null;
  updatedAt: string;
  updatedBy: string;
  results: { a: VariantResult; b: VariantResult } | null;
  /** Cumulative conversion rates by day, for the chart. */
  daily: { date: string; a: number | null; b: number | null }[];
}

/* ---------- Counter: merchant staff (M5, proposed) ---------- */
/*
 * What staff do at the counter. Every action is a server-side transaction: confirming a visit
 * writes the verification and any points; redeeming marks the claim used once, atomically, so
 * the same code can't be accepted twice at two counters.
 */

export interface VisitRequest {
  id: string;
  /** Six digits on the customer's phone, so staff can match the right person. */
  code: string;
  customer: { id: string; label: string };
  campaign: { id: string; name: string };
  checkpoint: string | null;
  location: { id: string; name: string };
  requestedAt: string;
  status: "pending" | "confirmed" | "rejected";
  decidedAt: string | null;
  decidedBy: string | null;
  reason: string | null;
}

export interface CounterCustomer {
  id: string;
  label: string;
  memberCode: string;
  tier: string | null;
  points: number | null;
  verifiedVisits: number;
  lastActiveAt: string;
  /** Already checked in at this location today (one check-in per location per day). */
  checkedInToday: boolean;
}

/** A coupon code typed at the counter (GET /counter/coupons/:code?locationId). */
export interface CouponLookup {
  code: string;
  coupon: {
    id: string;
    name: string;
    kind: CouponKind;
    discount: CouponSummary["discount"];
    validUntil: string | null;
    perCustomer: number;
  };
  /** Shared codes with a total limit: uses left. */
  usesLeft: number | null;
  /** Shared codes need the customer's member code, so the per-customer limit holds. */
  needsMember: boolean;
  /** Why it can't be accepted here, or null. */
  problem: string | null;
}

export interface PickupLookup {
  code: string;
  claim: RewardClaim;
  /** Locations where it can be handed over; empty means anywhere in the organisation. */
  redeemAt: { id: string; name: string }[];
  /** Why it can't be redeemed here, or null when it can. */
  problem: string | null;
}

export interface CounterEvent {
  id: string;
  at: string;
  kind: "visit_confirmed" | "visit_rejected" | "check_in" | "redeemed" | "coupon_redeemed";
  summary: string;
  by: string;
  location: { id: string; name: string };
}
