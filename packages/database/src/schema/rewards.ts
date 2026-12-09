// Drizzle definitions for M5 (insforge/migrations/20261207075556_points-and-rewards.sql).
// The SQL is the source of truth; the schema-drift test compares both.
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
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
import { customers, locations, organizations } from "./tenancy.js";

export const rewardTypes = [
  "physical_gift",
  "discount_coupon",
  "digital",
  "points",
  "sponsor",
  "loyalty_benefit",
] as const;
export type RewardType = (typeof rewardTypes)[number];

export const rewardStatuses = ["draft", "active", "paused", "archived"] as const;
export type RewardStatus = (typeof rewardStatuses)[number];

export const rewardFulfilments = ["pickup", "digital", "automatic"] as const;
export type RewardFulfilment = (typeof rewardFulfilments)[number];

export const claimStatuses = ["reserved", "claimed", "redeemed", "expired", "cancelled"] as const;
export type ClaimStatus = (typeof claimStatuses)[number];

export const ledgerReasons = [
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
] as const;
export type LedgerReason = (typeof ledgerReasons)[number];

/** Conditions the rule engine (engage_evaluate_eligibility) can evaluate today. */
export const supportedEligibilityConditions = [
  "points_balance",
  "verified_visits",
  "unique_businesses",
  "campaign_joined",
] as const;

export interface RewardEligibility {
  match: "all" | "any";
  rules: { type: string; min?: number | null; days?: number | null; refId?: string | null }[];
}

/** One wallet per customer and organization. Changed only by engage_post_points. */
export const pointWallets = pgTable(
  "point_wallets",
  {
    organizationId: uuid("organization_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    balance: integer("balance").notNull().default(0),
    lifetimeEarned: integer("lifetime_earned").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.customerId] }),
    foreignKey({
      name: "point_wallets_customer_fk",
      columns: [t.organizationId, t.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }).onDelete("cascade"),
  ],
);

/** Append-only points history. The API role can only read it. */
export const pointLedger = pgTable(
  "point_ledger",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    organizationId: uuid("organization_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    delta: integer("delta").notNull(),
    balanceAfter: integer("balance_after").notNull(),
    reason: text("reason", { enum: ledgerReasons }).notNull(),
    source: text("source").notNull(),
    sourceId: uuid("source_id"),
    campaignId: uuid("campaign_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "point_ledger_customer_fk",
      columns: [t.organizationId, t.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }).onDelete("cascade"),
    unique("point_ledger_idempotency_key").on(t.organizationId, t.idempotencyKey),
    index("point_ledger_org_time_idx").on(t.organizationId, t.createdAt.desc()),
  ],
);

export const rewards = pgTable(
  "rewards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    type: text("type", { enum: rewardTypes }).notNull(),
    status: text("status", { enum: rewardStatuses }).notNull().default("draft"),
    pointsCost: integer("points_cost").notNull().default(0),
    discountKind: text("discount_kind", { enum: ["percent", "amount"] }),
    discountValue: numeric("discount_value", { precision: 12, scale: 2 }),
    minSpend: numeric("min_spend", { precision: 12, scale: 2 }),
    pointsAmount: integer("points_amount"),
    sponsorName: text("sponsor_name"),
    fulfilment: text("fulfilment", { enum: rewardFulfilments }).notNull().default("pickup"),
    perCustomerLimit: integer("per_customer_limit").notNull().default(1),
    claimValidDays: integer("claim_valid_days").notNull().default(30),
    validFrom: date("valid_from"),
    validUntil: date("valid_until"),
    eligibility: jsonb("eligibility")
      .$type<RewardEligibility>()
      .notNull()
      .default({ match: "all", rules: [] }),
    /** null = unlimited. */
    inventoryTotal: integer("inventory_total"),
    /** Claimed or redeemed units. Maintained by the claim functions only. */
    inventoryUsed: integer("inventory_used").notNull().default(0),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("rewards_org_id_key").on(t.organizationId, t.id),
    index("rewards_org_updated_idx").on(t.organizationId, t.updatedAt.desc()),
  ],
);

/** Pickup locations. No rows = any location in the organization. */
export const rewardLocations = pgTable(
  "reward_locations",
  {
    organizationId: uuid("organization_id").notNull(),
    rewardId: uuid("reward_id").notNull(),
    locationId: uuid("location_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.rewardId, t.locationId] }),
    foreignKey({
      name: "reward_locations_reward_fk",
      columns: [t.organizationId, t.rewardId],
      foreignColumns: [rewards.organizationId, rewards.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "reward_locations_location_fk",
      columns: [t.organizationId, t.locationId],
      foreignColumns: [locations.organizationId, locations.id],
    }).onDelete("cascade"),
  ],
);

/** A customer's claim on a reward; redeemed once with its token or staff code. */
export const rewardClaims = pgTable(
  "reward_claims",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    rewardId: uuid("reward_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    status: text("status", { enum: claimStatuses }).notNull().default("claimed"),
    pointsSpent: integer("points_spent").notNull().default(0),
    tokenHash: text("token_hash"),
    staffCode: text("staff_code").notNull(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    redeemedAt: timestamp("redeemed_at", { withTimezone: true }),
    redeemedLocationId: uuid("redeemed_location_id"),
    redeemedBy: uuid("redeemed_by"),
    method: text("method", { enum: ["token_scan", "staff_code", "automatic"] }),
    cancelledReason: text("cancelled_reason"),
    cancelledBy: uuid("cancelled_by"),
  },
  (t) => [
    foreignKey({
      name: "reward_claims_reward_fk",
      columns: [t.organizationId, t.rewardId],
      foreignColumns: [rewards.organizationId, rewards.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "reward_claims_customer_fk",
      columns: [t.organizationId, t.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }).onDelete("cascade"),
    unique("reward_claims_org_id_key").on(t.organizationId, t.id),
    uniqueIndex("reward_claims_token_key")
      .on(t.tokenHash)
      .where(sql`${t.tokenHash} is not null`),
    uniqueIndex("reward_claims_open_code_key")
      .on(t.organizationId, t.staffCode)
      .where(sql`${t.status} = 'claimed'`),
    index("reward_claims_reward_idx").on(t.organizationId, t.rewardId, t.claimedAt.desc()),
  ],
);

/* ---------- Loyalty programme (insforge/migrations/20261221120000_loyalty.sql) ---------- */

export const loyaltyTierIds = ["bronze", "silver", "gold"] as const;
export const loyaltyEvents = [
  "verified_visit",
  "verified_purchase",
  "campaign_joined",
  "checkpoint_verified",
] as const;

export interface LoyaltyTierConfig {
  id: (typeof loyaltyTierIds)[number];
  name: string;
  threshold: number;
  multiplier: number;
  benefits: string[];
}

export interface LoyaltyRuleConfig {
  event: (typeof loyaltyEvents)[number];
  enabled: boolean;
  points: number;
  dailyCap: number | null;
}

/**
 * One programme per organization. Tiers are worked out from the ledger, never stored per
 * customer; earning rules and tier bonuses are posted by database triggers.
 */
export const loyaltyPrograms = pgTable("loyalty_programs", {
  organizationId: uuid("organization_id")
    .primaryKey()
    .references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  qualifyBy: text("qualify_by", { enum: ["lifetime", "rolling_12m"] })
    .notNull()
    .default("lifetime"),
  expiryEnabled: boolean("expiry_enabled").notNull().default(false),
  expiryMonths: integer("expiry_months").notNull().default(12),
  tiers: jsonb("tiers").$type<LoyaltyTierConfig[]>().notNull(),
  rules: jsonb("rules")
    .$type<LoyaltyRuleConfig[]>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid("updated_by"),
});
