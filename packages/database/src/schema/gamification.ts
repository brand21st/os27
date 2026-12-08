// Drizzle definitions for gamification (insforge/migrations/20261209000000_gamification.sql).
// The SQL is the source of truth; the schema-drift test compares both.
//
// The API role reads settings, levels and achievements, and writes achievements. Levels and XP
// rules are saved through engage_save_game_settings; XP, level unlocks and awards are written
// only by database functions.
import {
  boolean,
  date,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { rewardClaims } from "./rewards.js";
import { organizations } from "./tenancy.js";

/** Activities that earn XP. Hunts and contests aren't recorded yet, so their rates stay 0. */
export const xpSources = [
  "verified_visit",
  "checkpoint",
  "hunt_completed",
  "challenge_completed",
  "contest_entry",
] as const;
export type XpSource = (typeof xpSources)[number];
export const unavailableXpSources = ["checkpoint", "hunt_completed", "contest_entry"] as const;

export const achievementIcons = [
  "trophy",
  "star",
  "map",
  "footprints",
  "flame",
  "coffee",
  "compass",
  "crown",
] as const;
export const achievementCriteria = [
  "visits",
  "distinct_businesses",
  "checkpoints",
  "hunts_completed",
  "challenges_completed",
  "streak_days",
] as const;
export const unavailableCriteria = ["checkpoints", "hunts_completed"] as const;
export const achievementStatuses = ["active", "retired"] as const;

export const gameSettings = pgTable("game_settings", {
  organizationId: uuid("organization_id")
    .primaryKey()
    .references(() => organizations.id, { onDelete: "cascade" }),
  xpRules: jsonb("xp_rules").$type<Record<XpSource, number>>().notNull(),
  dailyCap: integer("daily_cap"),
  updatedBy: uuid("updated_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const gameLevels = pgTable("game_levels", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  position: smallint("position").notNull(),
  name: text("name").notNull(),
  xp: integer("xp").notNull(),
  perkRewardId: uuid("perk_reward_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const gamePlayers = pgTable(
  "game_players",
  {
    organizationId: uuid("organization_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    xp: integer("xp").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.customerId] })],
);

export const xpLedger = pgTable("xp_ledger", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  customerId: uuid("customer_id").notNull(),
  source: text("source", { enum: [...xpSources, "achievement"] }).notNull(),
  xp: integer("xp").notNull(),
  requested: integer("requested").notNull(),
  refKey: text("ref_key").notNull(),
  earnedOn: date("earned_on").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const gameLevelUnlocks = pgTable("game_level_unlocks", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  customerId: uuid("customer_id").notNull(),
  levelId: uuid("level_id").references(() => gameLevels.id, { onDelete: "set null" }),
  levelName: text("level_name").notNull(),
  rewardClaimId: uuid("reward_claim_id").references(() => rewardClaims.id, {
    onDelete: "set null",
  }),
  rewardNote: text("reward_note"),
  unlockedAt: timestamp("unlocked_at", { withTimezone: true }).notNull().defaultNow(),
});

export const achievements = pgTable("achievements", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description").notNull(),
  icon: text("icon", { enum: achievementIcons }).notNull(),
  criterion: text("criterion", { enum: achievementCriteria }).notNull(),
  threshold: integer("threshold").notNull(),
  xp: integer("xp").notNull().default(0),
  secret: boolean("secret").notNull().default(false),
  status: text("status", { enum: achievementStatuses }).notNull().default("active"),
  createdBy: uuid("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  retiredAt: timestamp("retired_at", { withTimezone: true }),
});

export const achievementAwards = pgTable("achievement_awards", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  achievementId: uuid("achievement_id").notNull(),
  customerId: uuid("customer_id").notNull(),
  xpAwarded: integer("xp_awarded").notNull().default(0),
  earnedAt: timestamp("earned_at", { withTimezone: true }).notNull().defaultNow(),
});
