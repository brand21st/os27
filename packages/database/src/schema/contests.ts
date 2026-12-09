// Drizzle definitions for contests (insforge/migrations/20261209020000_contests.sql).
// The SQL is the source of truth; the schema-drift test compares both.
//
// The API role creates and edits contests, judges and prizes (while a draft or scheduled) and
// reads entries, scores and winners. Entries, moderation, scores and results are written only
// by database functions.
import { date, integer, jsonb, numeric, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { rewardClaims } from "./rewards.js";
import { organizations } from "./tenancy.js";

export const contestKinds = ["photo", "creative"] as const;
export type ContestKind = (typeof contestKinds)[number];
/** Stored statuses. A live contest shows as scheduled or open depending on its dates. */
export const contestStatuses = ["draft", "live", "judging", "published"] as const;
export const contestModerations = ["pending", "approved", "rejected"] as const;

export interface ContestCriterionRow {
  id: string;
  name: string;
  description: string;
  weight: number;
}

export const contests = pgTable("contests", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  kind: text("kind", { enum: contestKinds }).notNull(),
  description: text("description").notNull().default(""),
  rules: text("rules").notNull().default(""),
  status: text("status", { enum: contestStatuses }).notNull().default("draft"),
  entryOpensAt: date("entry_opens_at").notNull(),
  entryClosesAt: date("entry_closes_at").notNull(),
  judgingEndsAt: date("judging_ends_at").notNull(),
  maxEntries: integer("max_entries").notNull().default(1),
  criteria: jsonb("criteria").$type<ContestCriterionRow[]>().notNull(),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  entriesClosedAt: timestamp("entries_closed_at", { withTimezone: true }),
  resultsPublishedAt: timestamp("results_published_at", { withTimezone: true }),
  createdBy: uuid("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const contestJudges = pgTable("contest_judges", {
  organizationId: uuid("organization_id").notNull(),
  contestId: uuid("contest_id").notNull(),
  userId: uuid("user_id").notNull(),
});

export const contestPrizes = pgTable("contest_prizes", {
  organizationId: uuid("organization_id").notNull(),
  contestId: uuid("contest_id").notNull(),
  rank: integer("rank").notNull(),
  rewardId: uuid("reward_id"),
  label: text("label").notNull().default(""),
});

export const contestEntries = pgTable("contest_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  contestId: uuid("contest_id").notNull(),
  customerId: uuid("customer_id").notNull(),
  title: text("title").notNull(),
  caption: text("caption").notNull().default(""),
  submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
  moderation: text("moderation", { enum: contestModerations }).notNull().default("pending"),
  rejectReason: text("reject_reason"),
  moderatedBy: uuid("moderated_by"),
  moderatedAt: timestamp("moderated_at", { withTimezone: true }),
});

export const contestScores = pgTable("contest_scores", {
  entryId: uuid("entry_id")
    .notNull()
    .references(() => contestEntries.id, { onDelete: "cascade" }),
  judgeId: uuid("judge_id").notNull(),
  organizationId: uuid("organization_id").notNull(),
  contestId: uuid("contest_id").notNull(),
  scores: jsonb("scores").$type<Record<string, number>>().notNull(),
  note: text("note").notNull().default(""),
  scoredAt: timestamp("scored_at", { withTimezone: true }).notNull().defaultNow(),
});

export const contestWinners = pgTable("contest_winners", {
  contestId: uuid("contest_id").notNull(),
  organizationId: uuid("organization_id").notNull(),
  rank: integer("rank").notNull(),
  entryId: uuid("entry_id").notNull(),
  customerId: uuid("customer_id").notNull(),
  total: numeric("total", { precision: 5, scale: 1 }).notNull(),
  rewardClaimId: uuid("reward_claim_id").references(() => rewardClaims.id, {
    onDelete: "set null",
  }),
  rewardNote: text("reward_note"),
});
