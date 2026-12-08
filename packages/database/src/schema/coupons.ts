// Drizzle definitions for coupons (insforge/migrations/20261208140000_coupons.sql).
// The SQL is the source of truth; the schema-drift test compares both.
import {
  boolean,
  date,
  foreignKey,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { organizations } from "./tenancy.js";

export const couponKinds = ["single_use", "shared"] as const;
export type CouponKind = (typeof couponKinds)[number];

export const couponStatuses = ["active", "paused", "ended"] as const;
export type CouponStatus = (typeof couponStatuses)[number];

export const couponCodeStatuses = ["issued", "redeemed", "void"] as const;

/** A shared code, or a batch of single-use codes made from `code` as a prefix. */
export const coupons = pgTable(
  "coupons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind", { enum: couponKinds }).notNull(),
    code: text("code").notNull(),
    discountKind: text("discount_kind", { enum: ["percent", "amount"] }).notNull(),
    discountValue: numeric("discount_value", { precision: 12, scale: 2 }).notNull(),
    minSpend: numeric("min_spend", { precision: 12, scale: 2 }),
    allBusinesses: boolean("all_businesses").notNull().default(true),
    campaignId: uuid("campaign_id"),
    status: text("status", { enum: couponStatuses }).notNull().default("active"),
    validFrom: date("valid_from"),
    validUntil: date("valid_until"),
    usageLimit: integer("usage_limit"),
    perCustomer: integer("per_customer").notNull().default(1),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (t) => [unique("coupons_org_id_key").on(t.organizationId, t.id)],
);

/** Businesses a coupon is limited to, when `all_businesses` is false. */
export const couponBusinesses = pgTable(
  "coupon_businesses",
  {
    organizationId: uuid("organization_id").notNull(),
    couponId: uuid("coupon_id").notNull(),
    businessId: uuid("business_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.couponId, t.businessId] }),
    foreignKey({
      name: "coupon_businesses_coupon_fk",
      columns: [t.organizationId, t.couponId],
      foreignColumns: [coupons.organizationId, coupons.id],
    }).onDelete("cascade"),
  ],
);

/** Single-use codes. Created by engage_issue_coupon_codes. */
export const couponCodes = pgTable("coupon_codes", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  couponId: uuid("coupon_id").notNull(),
  code: text("code").notNull(),
  status: text("status", { enum: couponCodeStatuses }).notNull().default("issued"),
  issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Every use of a coupon. Written only by engage_redeem_coupon. */
export const couponRedemptions = pgTable("coupon_redemptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  couponId: uuid("coupon_id").notNull(),
  codeId: uuid("code_id"),
  code: text("code").notNull(),
  customerId: uuid("customer_id"),
  locationId: uuid("location_id").notNull(),
  redeemedBy: uuid("redeemed_by"),
  redeemedAt: timestamp("redeemed_at", { withTimezone: true }).notNull().defaultNow(),
});
