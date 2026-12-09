// Drizzle definitions for A/B experiments (insforge/migrations/20261209030000_experiments.sql).
// The SQL is the source of truth; the schema-drift test compares both.
//
// The API role creates and edits drafts, starts and stops experiments, and reads assignments.
// Assignments are written only by engage_experiment_exposures; results come from
// engage_experiment_results.
import { integer, jsonb, numeric, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./tenancy.js";

export const experimentKinds = ["campaign", "offer", "message"] as const;
export const experimentMetrics = [
  "join_rate",
  "verified_visit_rate",
  "claim_rate",
  "redemption_rate",
] as const;
export const experimentSegments = ["all", "new", "active", "lapsed"] as const;
/** Stored statuses. A running experiment past its end date is shown as completed. */
export const experimentStatuses = ["draft", "running", "stopped"] as const;

export interface ExperimentVariantRow {
  name: string;
  refId: string | null;
  headline: string;
  body: string;
}

export const experiments = pgTable("experiments", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  kind: text("kind", { enum: experimentKinds }).notNull(),
  objective: text("objective").notNull(),
  campaignId: uuid("campaign_id"),
  segment: text("segment", { enum: experimentSegments }).notNull().default("all"),
  locationId: uuid("location_id"),
  variantA: jsonb("variant_a").$type<ExperimentVariantRow>().notNull(),
  variantB: jsonb("variant_b").$type<ExperimentVariantRow>().notNull(),
  splitA: integer("split_a").notNull().default(50),
  metric: text("metric", { enum: experimentMetrics }).notNull(),
  baselineRate: numeric("baseline_rate", { precision: 5, scale: 2 }).notNull(),
  minDetectable: numeric("min_detectable", { precision: 5, scale: 2 }).notNull(),
  durationDays: integer("duration_days").notNull(),
  plannedPerVariant: integer("planned_per_variant").notNull(),
  status: text("status", { enum: experimentStatuses }).notNull().default("draft"),
  startedAt: timestamp("started_at", { withTimezone: true }),
  endsAt: timestamp("ends_at", { withTimezone: true }),
  stoppedAt: timestamp("stopped_at", { withTimezone: true }),
  stopReason: text("stop_reason"),
  createdBy: uuid("created_by"),
  updatedBy: uuid("updated_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const experimentAssignments = pgTable("experiment_assignments", {
  experimentId: uuid("experiment_id").notNull(),
  organizationId: uuid("organization_id").notNull(),
  customerId: uuid("customer_id").notNull(),
  variant: text("variant", { enum: ["a", "b"] }).notNull(),
  exposedAt: timestamp("exposed_at", { withTimezone: true }).notNull().defaultNow(),
});
