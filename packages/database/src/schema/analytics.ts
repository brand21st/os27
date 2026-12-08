// Drizzle definitions for M6 (insforge/migrations/20261207082150_events-worker-analytics.sql).
// The SQL is the source of truth; the schema-drift test compares both.
import {
  bigint,
  date,
  foreignKey,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { campaigns } from "./campaigns.js";
import { domainEvents } from "./events.js";
import { organizations } from "./tenancy.js";

/** One row per (consumer, event) applied. Written only by the consumer functions. */
export const processedEvents = pgTable(
  "processed_events",
  {
    consumer: text("consumer").notNull(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => domainEvents.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id").notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.consumer, t.eventId] })],
);

/** Dead letters: consumer jobs out of retries, and outbox rows the relay gave up on. */
export const failedJobs = pgTable("failed_jobs", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  organizationId: uuid("organization_id"),
  consumer: text("consumer").notNull(),
  eventId: uuid("event_id"),
  outboxId: bigint("outbox_id", { mode: "number" }),
  topic: text("topic"),
  error: text("error").notNull(),
  attempts: integer("attempts").notNull().default(0),
  failedAt: timestamp("failed_at", { withTimezone: true }).notNull().defaultNow(),
  replayedAt: timestamp("replayed_at", { withTimezone: true }),
  replayedBy: uuid("replayed_by"),
});

/** Per campaign and local day. Recomputed from the source tables by the analytics consumer. */
export const campaignDailyStats = pgTable(
  "campaign_daily_stats",
  {
    organizationId: uuid("organization_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    day: date("day").notNull(),
    joined: integer("joined").notNull().default(0),
    engagements: integer("engagements").notNull().default(0),
    verified: integer("verified").notNull().default(0),
    uniqueVisitors: integer("unique_visitors").notNull().default(0),
    pointsAwarded: integer("points_awarded").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.campaignId, t.day] }),
    foreignKey({
      name: "campaign_daily_stats_campaign_fk",
      columns: [t.organizationId, t.campaignId],
      foreignColumns: [campaigns.organizationId, campaigns.id],
    }).onDelete("cascade"),
  ],
);

/** Per organization and local day. */
export const orgDailyStats = pgTable(
  "org_daily_stats",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    newCustomers: integer("new_customers").notNull().default(0),
    joined: integer("joined").notNull().default(0),
    engagements: integer("engagements").notNull().default(0),
    verified: integer("verified").notNull().default(0),
    pointsEarned: integer("points_earned").notNull().default(0),
    pointsSpent: integer("points_spent").notNull().default(0),
    rewardsClaimed: integer("rewards_claimed").notNull().default(0),
    rewardsRedeemed: integer("rewards_redeemed").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.day] })],
);

/** The unguessable part of each organization's live analytics channel. */
export const analyticsChannels = pgTable("analytics_channels", {
  organizationId: uuid("organization_id")
    .primaryKey()
    .references(() => organizations.id, { onDelete: "cascade" }),
  channelKey: text("channel_key").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
