// Drizzle definitions for M4 (insforge/migrations/20261207072827_campaigns-and-visits.sql).
// The SQL is the source of truth; the schema-drift test compares both.
import { sql } from "drizzle-orm";
import {
  bigint,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { customers, locations, organizations, businesses } from "./tenancy.js";

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

export const campaignTypes = [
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
] as const;
export type CampaignType = (typeof campaignTypes)[number];

export const campaignLifecycles = ["draft", "published", "paused", "archived"] as const;
export type CampaignLifecycle = (typeof campaignLifecycles)[number];

export const verificationMethods = ["merchant_confirm", "rotating_qr", "purchase_receipt"] as const;
export type VerificationMethod = (typeof verificationMethods)[number];

export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    type: text("type", { enum: campaignTypes }).notNull(),
    lifecycle: text("lifecycle", { enum: campaignLifecycles }).notNull().default("draft"),
    currentVersion: integer("current_version").notNull().default(1),
    publishedVersion: integer("published_version"),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    budgetAmount: numeric("budget_amount", { precision: 14, scale: 2 }),
    budgetCurrency: text("budget_currency"),
    createdBy: uuid("created_by"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    unique("campaigns_org_id_key").on(t.organizationId, t.id),
    index("campaigns_org_updated_idx").on(t.organizationId, t.updatedAt.desc()),
  ],
);

/** Immutable configuration snapshots. `config` is the dashboard's CampaignConfig. */
export const campaignVersions = pgTable(
  "campaign_versions",
  {
    organizationId: uuid("organization_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    version: integer("version").notNull(),
    config: jsonb("config").$type<Record<string, unknown>>().notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.campaignId, t.version] }),
    foreignKey({
      name: "campaign_versions_campaign_fk",
      columns: [t.organizationId, t.campaignId],
      foreignColumns: [campaigns.organizationId, campaigns.id],
    }).onDelete("cascade"),
  ],
);

export const campaignLocations = pgTable(
  "campaign_locations",
  {
    organizationId: uuid("organization_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    locationId: uuid("location_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.campaignId, t.locationId] }),
    foreignKey({
      name: "campaign_locations_campaign_fk",
      columns: [t.organizationId, t.campaignId],
      foreignColumns: [campaigns.organizationId, campaigns.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "campaign_locations_location_fk",
      columns: [t.organizationId, t.locationId],
      foreignColumns: [locations.organizationId, locations.id],
    }).onDelete("cascade"),
  ],
);

export const checkpoints = pgTable(
  "checkpoints",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    locationId: uuid("location_id").notNull(),
    name: text("name").notNull(),
    points: integer("points").notNull().default(0),
    status: text("status", { enum: ["active", "inactive"] })
      .notNull()
      .default("active"),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: "checkpoints_campaign_fk",
      columns: [t.organizationId, t.campaignId],
      foreignColumns: [campaigns.organizationId, campaigns.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "checkpoints_location_fk",
      columns: [t.organizationId, t.locationId],
      foreignColumns: [locations.organizationId, locations.id],
    }).onDelete("cascade"),
    unique("checkpoints_org_id_key").on(t.organizationId, t.id),
    index("checkpoints_campaign_idx").on(t.organizationId, t.campaignId),
  ],
);

export const qrTypes = ["campaign", "business", "location", "checkpoint", "coupon"] as const;
export type QrType = (typeof qrTypes)[number];
export const qrColors = ["#000000", "#1e1b4b", "#4c1d95", "#14532d", "#7f1d1d"] as const;
export const qrEccLevels = ["M", "Q", "H"] as const;

export const qrCodes = pgTable(
  "qr_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    type: text("type", { enum: qrTypes }).notNull(),
    label: text("label").notNull(),
    status: text("status", { enum: ["active", "disabled"] })
      .notNull()
      .default("active"),
    campaignId: uuid("campaign_id"),
    businessId: uuid("business_id"),
    locationId: uuid("location_id"),
    checkpointId: uuid("checkpoint_id"),
    couponCode: text("coupon_code"),
    customUrl: text("custom_url"),
    color: text("color", { enum: qrColors }).notNull().default("#000000"),
    ecc: text("ecc", { enum: qrEccLevels }).notNull().default("M"),
    /** Visual studio settings (see apps/api/src/qr/qr.schemas.ts QrDesign). No image. */
    design: jsonb("design").$type<Record<string, unknown>>(),
    /** Downscaled studio picture as a data URL. Read only on the detail endpoint. */
    designImage: text("design_image"),
    createdBy: uuid("created_by"),
    ...timestamps,
  },
  (t) => [
    unique("qr_codes_code_key").on(t.code),
    unique("qr_codes_org_id_key").on(t.organizationId, t.id),
    foreignKey({
      name: "qr_codes_campaign_fk",
      columns: [t.organizationId, t.campaignId],
      foreignColumns: [campaigns.organizationId, campaigns.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "qr_codes_business_fk",
      columns: [t.organizationId, t.businessId],
      foreignColumns: [businesses.organizationId, businesses.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "qr_codes_location_fk",
      columns: [t.organizationId, t.locationId],
      foreignColumns: [locations.organizationId, locations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "qr_codes_checkpoint_fk",
      columns: [t.organizationId, t.checkpointId],
      foreignColumns: [checkpoints.organizationId, checkpoints.id],
    }).onDelete("cascade"),
    index("qr_codes_org_created_idx").on(t.organizationId, t.createdAt.desc()),
  ],
);

/** Old short links of a code, kept so printed copies keep working after a rename. */
export const qrCodeAliases = pgTable(
  "qr_code_aliases",
  {
    code: text("code").primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    qrCodeId: uuid("qr_code_id").notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "qr_code_aliases_qr_fk",
      columns: [t.organizationId, t.qrCodeId],
      foreignColumns: [qrCodes.organizationId, qrCodes.id],
    }).onDelete("cascade"),
    index("qr_code_aliases_qr_idx").on(t.organizationId, t.qrCodeId),
  ],
);

/** Written only by engage_resolve_qr. */
export const qrScans = pgTable(
  "qr_scans",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    organizationId: uuid("organization_id").notNull(),
    qrCodeId: uuid("qr_code_id").notNull(),
    visitorHash: text("visitor_hash").notNull(),
    scannedAt: timestamp("scanned_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "qr_scans_code_fk",
      columns: [t.organizationId, t.qrCodeId],
      foreignColumns: [qrCodes.organizationId, qrCodes.id],
    }).onDelete("cascade"),
    index("qr_scans_code_time_idx").on(t.qrCodeId, t.scannedAt),
  ],
);

/** Written only by engage_join_campaign. */
export const participations = pgTable(
  "participations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    configVersion: integer("config_version").notNull(),
    status: text("status", { enum: ["active", "completed", "withdrawn"] })
      .notNull()
      .default("active"),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "participations_campaign_fk",
      columns: [t.organizationId, t.campaignId],
      foreignColumns: [campaigns.organizationId, campaigns.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "participations_customer_fk",
      columns: [t.organizationId, t.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }).onDelete("cascade"),
    unique("participations_campaign_customer_key").on(t.campaignId, t.customerId),
    unique("participations_org_id_key").on(t.organizationId, t.id),
  ],
);

/** Single-use rotating-QR tokens. No grants: only the definer functions touch it. */
export const visitTokens = pgTable(
  "visit_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    checkpointId: uuid("checkpoint_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    issuedBy: uuid("issued_by").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "visit_tokens_checkpoint_fk",
      columns: [t.organizationId, t.checkpointId],
      foreignColumns: [checkpoints.organizationId, checkpoints.id],
    }).onDelete("cascade"),
    unique("visit_tokens_hash_key").on(t.tokenHash),
  ],
);

/** Merchant-confirm requests. No grants: only the definer functions touch it. */
export const visitClaims = pgTable(
  "visit_claims",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    checkpointId: uuid("checkpoint_id").notNull(),
    participationId: uuid("participation_id").notNull(),
    shortCode: text("short_code").notNull(),
    status: text("status", { enum: ["pending", "confirmed", "rejected", "expired"] })
      .notNull()
      .default("pending"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    decidedBy: uuid("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    /** Why staff turned the request down, shown to the customer. */
    decisionReason: text("decision_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "visit_claims_checkpoint_fk",
      columns: [t.organizationId, t.checkpointId],
      foreignColumns: [checkpoints.organizationId, checkpoints.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "visit_claims_participation_fk",
      columns: [t.organizationId, t.participationId],
      foreignColumns: [participations.organizationId, participations.id],
    }).onDelete("cascade"),
    unique("visit_claims_org_id_key").on(t.organizationId, t.id),
    uniqueIndex("visit_claims_one_pending_key")
      .on(t.participationId, t.checkpointId)
      .where(sql`${t.status} = 'pending'`),
  ],
);

/** Verified visits. Append-only; written only by engage_record_visit. */
export const visits = pgTable(
  "visits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    checkpointId: uuid("checkpoint_id").notNull(),
    locationId: uuid("location_id").notNull(),
    participationId: uuid("participation_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    method: text("method", { enum: ["rotating_qr", "merchant_confirm"] }).notNull(),
    visitTokenId: uuid("visit_token_id"),
    visitClaimId: uuid("visit_claim_id"),
    verifiedBy: uuid("verified_by"),
    configVersion: integer("config_version").notNull(),
    points: integer("points").notNull(),
    /** Local date at the location (its timezone); one visit per checkpoint per day. */
    visitDate: date("visit_date").notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("visits_token_key").on(t.visitTokenId),
    unique("visits_claim_key").on(t.visitClaimId),
    unique("visits_once_per_day_key").on(t.participationId, t.checkpointId, t.visitDate),
    unique("visits_org_id_key").on(t.organizationId, t.id),
  ],
);
