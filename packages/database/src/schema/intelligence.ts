// Drizzle definitions for AI Intelligence (insforge/migrations/20261222060000_intelligence.sql).
// The SQL is the source of truth; the schema-drift test compares both.
import { boolean, date, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./tenancy.js";

export const recommendationKinds = [
  "repeat_visits",
  "loyalty_campaign",
  "reengage_inactive",
  "campaign_conversion",
  "reward_distribution",
  "top_locations",
] as const;
export type RecommendationKind = (typeof recommendationKinds)[number];
export const recommendationPriorities = ["high", "medium", "low"] as const;
export const recommendationOrigins = ["analysis", "assistant"] as const;
export const recommendationApprovals = ["pending", "approved", "dismissed"] as const;

export interface EvidenceItem {
  label: string;
  value: string;
}

export const intelligenceRecommendations = pgTable("intelligence_recommendations", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: recommendationKinds }).notNull(),
  title: text("title").notNull(),
  evidence: jsonb("evidence").$type<EvidenceItem[]>().notNull().default([]),
  objective: text("objective").notNull(),
  suggestedAction: text("suggested_action").notNull(),
  priority: text("priority", { enum: recommendationPriorities }).notNull(),
  section: text("section"),
  origin: text("origin", { enum: recommendationOrigins }).notNull(),
  approval: text("approval", { enum: recommendationApprovals }).notNull().default("pending"),
  analysisFrom: date("analysis_from").notNull(),
  analysisTo: date("analysis_to").notNull(),
  createdBy: uuid("created_by"),
  decidedBy: uuid("decided_by"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const intelligenceAnswers = pgTable("intelligence_answers", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  askedBy: uuid("asked_by"),
  question: text("question").notNull(),
  scope: text("scope").notNull(),
  topic: text("topic").notNull(),
  paragraphs: jsonb("paragraphs").$type<string[]>().notNull(),
  refs: jsonb("refs").$type<unknown[]>().notNull().default([]),
  proposal: jsonb("proposal").$type<Record<string, unknown> | null>(),
  recommendationId: uuid("recommendation_id"),
  alreadyOpen: boolean("already_open").notNull().default(false),
  unanswered: boolean("unanswered").notNull().default(false),
  wording: text("wording", { enum: ["ai", "rules"] })
    .notNull()
    .default("rules"),
  askedAt: timestamp("asked_at", { withTimezone: true }).notNull().defaultNow(),
});

export const intelligenceAnalyses = pgTable("intelligence_analyses", {
  organizationId: uuid("organization_id")
    .primaryKey()
    .references(() => organizations.id, { onDelete: "cascade" }),
  analysedAt: timestamp("analysed_at", { withTimezone: true }).notNull().defaultNow(),
});
