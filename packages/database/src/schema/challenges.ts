// Drizzle definitions for challenges (insforge/migrations/20261208220000_challenges.sql).
// The SQL is the source of truth; the schema-drift test compares both.
//
// Players never read these tables: they go through engage_my_challenges and the attempt
// functions, which leave out quiz answers and secret codes.
import {
  boolean,
  date,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { rewardClaims } from "./rewards.js";
import { organizations } from "./tenancy.js";

export const challengeKinds = ["quiz", "visits", "secret_code"] as const;
export type ChallengeKind = (typeof challengeKinds)[number];

/** Stored status. "scheduled" and "active" are both `live`, split by the start date. */
export const challengeStatuses = ["draft", "live", "paused", "ended"] as const;
export type ChallengeStoredStatus = (typeof challengeStatuses)[number];

export const challengeRepeats = ["once", "daily", "weekly"] as const;

export type StoredChallengeGoal =
  | {
      kind: "quiz";
      questions: { id: string; prompt: string; options: string[]; correct: number }[];
      passMark: number;
    }
  | { kind: "visits"; visits: number; distinctBusinesses: boolean; withinDays: number | null }
  | { kind: "secret_code"; hint: string };

export const challenges = pgTable("challenges", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  kind: text("kind", { enum: challengeKinds }).notNull(),
  status: text("status", { enum: challengeStatuses }).notNull().default("draft"),
  startsAt: date("starts_at"),
  endsAt: date("ends_at"),
  points: integer("points").notNull().default(0),
  rewardId: uuid("reward_id"),
  repeat: text("repeat", { enum: challengeRepeats }).notNull().default("once"),
  goal: jsonb("goal").$type<StoredChallengeGoal>().notNull(),
  code: text("code"),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  createdBy: uuid("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const challengeBusinesses = pgTable(
  "challenge_businesses",
  {
    organizationId: uuid("organization_id").notNull(),
    challengeId: uuid("challenge_id").notNull(),
    businessId: uuid("business_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.challengeId, t.businessId] })],
);

export const challengeAttempts = pgTable("challenge_attempts", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  challengeId: uuid("challenge_id").notNull(),
  customerId: uuid("customer_id").notNull(),
  periodKey: text("period_key").notNull(),
  passed: boolean("passed").notNull(),
  correct: integer("correct"),
  results: boolean("results").array(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const challengeCompletions = pgTable("challenge_completions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  challengeId: uuid("challenge_id").notNull(),
  customerId: uuid("customer_id").notNull(),
  periodKey: text("period_key").notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }).notNull().defaultNow(),
  pointsAwarded: integer("points_awarded").notNull().default(0),
  rewardClaimId: uuid("reward_claim_id").references(() => rewardClaims.id, {
    onDelete: "set null",
  }),
  rewardNote: text("reward_note", { enum: ["unavailable", "out_of_stock", "limit_reached"] }),
  detail: text("detail").notNull(),
});
