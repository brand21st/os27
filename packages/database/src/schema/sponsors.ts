// Drizzle definitions for sponsors (insforge/migrations/20261208160000_sponsors.sql).
// The SQL is the source of truth; the schema-drift test compares both.
import {
  date,
  foreignKey,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { campaigns } from "./campaigns.js";
import { organizations } from "./tenancy.js";

export const placementKinds = [
  "app_logo",
  "reward_card",
  "push_message",
  "hunt_checkpoint",
  "qr_poster",
  "big_screen",
  "venue_banner",
] as const;
export type PlacementKind = (typeof placementKinds)[number];

export const sponsorStatuses = ["prospect", "active", "ended"] as const;
export type SponsorStatus = (typeof sponsorStatuses)[number];

export const contributionKinds = ["cash", "in_kind"] as const;

/** What the organisation sells: a price, benefits, placements and an optional slot cap. */
export const sponsorPackages = pgTable(
  "sponsor_packages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    price: integer("price").notNull(),
    benefits: text("benefits").array().notNull().default([]),
    placements: text("placements", { enum: placementKinds }).array().notNull(),
    slots: integer("slots"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("sponsor_packages_org_id_key").on(t.organizationId, t.id)],
);

export const sponsors = pgTable(
  "sponsors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    website: text("website").notNull().default(""),
    contactName: text("contact_name").notNull().default(""),
    contactEmail: text("contact_email").notNull().default(""),
    contactPhone: text("contact_phone").notNull().default(""),
    status: text("status", { enum: sponsorStatuses }).notNull().default("prospect"),
    packageId: uuid("package_id"),
    contractValue: integer("contract_value"),
    startsAt: date("starts_at"),
    endsAt: date("ends_at"),
    notes: text("notes").notNull().default(""),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("sponsors_org_id_key").on(t.organizationId, t.id),
    foreignKey({
      name: "sponsors_package_fk",
      columns: [t.organizationId, t.packageId],
      foreignColumns: [sponsorPackages.organizationId, sponsorPackages.id],
    }).onDelete("restrict"),
  ],
);

/** Where a sponsor's brand appears. */
export const sponsorPlacements = pgTable(
  "sponsor_placements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    sponsorId: uuid("sponsor_id").notNull(),
    kind: text("kind", { enum: placementKinds }).notNull(),
    label: text("label").notNull(),
    position: integer("position").notNull().default(0),
  },
  (t) => [
    foreignKey({
      name: "sponsor_placements_sponsor_fk",
      columns: [t.organizationId, t.sponsorId],
      foreignColumns: [sponsors.organizationId, sponsors.id],
    }).onDelete("cascade"),
  ],
);

/** Cash or in-kind support a sponsor gave to a campaign. */
export const sponsorContributions = pgTable(
  "sponsor_contributions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    sponsorId: uuid("sponsor_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    kind: text("kind", { enum: contributionKinds }).notNull(),
    amount: integer("amount").notNull(),
    note: text("note").notNull().default(""),
    position: integer("position").notNull().default(0),
  },
  (t) => [
    foreignKey({
      name: "sponsor_contributions_sponsor_fk",
      columns: [t.organizationId, t.sponsorId],
      foreignColumns: [sponsors.organizationId, sponsors.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "sponsor_contributions_campaign_fk",
      columns: [t.organizationId, t.campaignId],
      foreignColumns: [campaigns.organizationId, campaigns.id],
    }).onDelete("cascade"),
  ],
);
