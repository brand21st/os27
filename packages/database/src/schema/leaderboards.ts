// Drizzle definitions for leaderboards (insforge/migrations/20261221180000_leaderboards.sql).
// The SQL is the source of truth; the schema-drift test compares both.
import {
  date,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { organizations } from "./tenancy.js";

export const leaderboardStatuses = ["draft", "live", "closed"] as const;
export const leaderboardPeriods = ["all_time", "this_month", "this_week", "custom"] as const;
export const leaderboardVisibilities = ["public", "participants", "staff"] as const;
export const leaderboardDisplays = ["nickname", "anonymous"] as const;
/** Only loyalty boards exist so far; hunt and challenge boards come with those modules. */
export const leaderboardSources = ["loyalty"] as const;

export const leaderboards = pgTable(
  "leaderboards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    status: text("status", { enum: leaderboardStatuses }).notNull().default("draft"),
    source: text("source", { enum: leaderboardSources }).notNull().default("loyalty"),
    period: text("period", { enum: leaderboardPeriods }).notNull().default("this_month"),
    startsAt: date("starts_at"),
    endsAt: date("ends_at"),
    size: integer("size").notNull().default(10),
    visibility: text("visibility", { enum: leaderboardVisibilities })
      .notNull()
      .default("participants"),
    display: text("display", { enum: leaderboardDisplays }).notNull().default("nickname"),
    players: integer("players"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("leaderboards_org_id_key").on(t.organizationId, t.id)],
);

export const leaderboardPrizes = pgTable(
  "leaderboard_prizes",
  {
    organizationId: uuid("organization_id").notNull(),
    leaderboardId: uuid("leaderboard_id").notNull(),
    fromRank: integer("from_rank").notNull(),
    toRank: integer("to_rank").notNull(),
    rewardId: uuid("reward_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.leaderboardId, t.fromRank] })],
);

/** Standings frozen when a board closed. */
export const leaderboardResults = pgTable(
  "leaderboard_results",
  {
    organizationId: uuid("organization_id").notNull(),
    leaderboardId: uuid("leaderboard_id").notNull(),
    rank: integer("rank").notNull(),
    customerId: uuid("customer_id"),
    player: text("player").notNull(),
    score: integer("score").notNull(),
    detail: text("detail").notNull().default(""),
    prizeRewardId: uuid("prize_reward_id"),
  },
  (t) => [primaryKey({ columns: [t.leaderboardId, t.rank] })],
);
