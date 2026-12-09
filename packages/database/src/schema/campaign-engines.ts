// Drizzle definitions for campaign engines (insforge/migrations/20261222080000_campaign-engines.sql).
// The SQL is the source of truth; the schema-drift test compares both.
import { integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const campaignPrizeStatuses = ["active", "removed"] as const;
export type CampaignPrizeStatus = (typeof campaignPrizeStatuses)[number];

/** Prizes on a scan & win or spin & win campaign. Chance per play in basis points. */
export const campaignPrizes = pgTable("campaign_prizes", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  campaignId: uuid("campaign_id").notNull(),
  rewardId: uuid("reward_id").notNull(),
  label: text("label").notNull(),
  oddsBp: integer("odds_bp").notNull(),
  quantity: integer("quantity"),
  awarded: integer("awarded").notNull().default(0),
  position: integer("position").notNull().default(0),
  status: text("status", { enum: campaignPrizeStatuses }).notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One draw per verified visit. Written only by engage_play_instant_win. */
export const instantWinPlays = pgTable("instant_win_plays", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  campaignId: uuid("campaign_id").notNull(),
  participationId: uuid("participation_id").notNull(),
  customerId: uuid("customer_id").notNull(),
  visitId: uuid("visit_id").notNull(),
  prizeId: uuid("prize_id"),
  rewardClaimId: uuid("reward_claim_id"),
  playedAt: timestamp("played_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Coupon codes handed to coupon-campaign participants. Written only by engage_campaign_coupons. */
export const campaignCouponGrants = pgTable("campaign_coupon_grants", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  campaignId: uuid("campaign_id").notNull(),
  couponId: uuid("coupon_id").notNull(),
  participationId: uuid("participation_id").notNull(),
  customerId: uuid("customer_id").notNull(),
  codeId: uuid("code_id"),
  code: text("code").notNull(),
  grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
});
