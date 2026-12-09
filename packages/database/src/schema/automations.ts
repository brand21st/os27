// Drizzle definitions for automations (insforge/migrations/20261222040000_automations.sql).
// The SQL is the source of truth; the schema-drift test compares both.
//
// The API role creates and edits workflows and switches them on and off. Runs, their step log
// and customer tags are written only by the database engine (triggers and engage_automation_tick).
import { bigint, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./tenancy.js";

export const automationTriggerKinds = [
  "joined_campaign",
  "visit_verified",
  "reward_claimed",
  "purchase_completed",
  "became_inactive",
] as const;
export const automationStatuses = ["draft", "active", "paused"] as const;
export const automationRunStatuses = [
  "running",
  "waiting",
  "completed",
  "stopped",
  "failed",
] as const;
export const automationStepOutcomes = ["done", "skipped", "failed", "waiting", "stopped"] as const;

export const automationWorkflows = pgTable("automation_workflows", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  status: text("status", { enum: automationStatuses }).notNull().default("draft"),
  trigger: jsonb("trigger").$type<Record<string, unknown>>().notNull(),
  steps: jsonb("steps").$type<unknown[]>().notNull().default([]),
  version: integer("version").notNull().default(1),
  activatedAt: timestamp("activated_at", { withTimezone: true }),
  createdBy: uuid("created_by"),
  updatedBy: uuid("updated_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const automationRuns = pgTable("automation_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  workflowId: uuid("workflow_id").notNull(),
  workflowVersion: integer("workflow_version").notNull(),
  customerId: uuid("customer_id").notNull(),
  triggerKey: text("trigger_key").notNull(),
  triggerLabel: text("trigger_label").notNull(),
  steps: jsonb("steps").$type<unknown[]>().notNull(),
  pending: jsonb("pending").$type<unknown[]>().notNull(),
  status: text("status", { enum: automationRunStatuses }).notNull().default("running"),
  resumeAt: timestamp("resume_at", { withTimezone: true }),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

export const automationRunSteps = pgTable("automation_run_steps", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  runId: uuid("run_id").notNull(),
  organizationId: uuid("organization_id").notNull(),
  stepId: text("step_id").notNull(),
  outcome: text("outcome", { enum: automationStepOutcomes }).notNull(),
  detail: text("detail").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
});

export const automationCustomerTags = pgTable("automation_customer_tags", {
  organizationId: uuid("organization_id").notNull(),
  customerId: uuid("customer_id").notNull(),
  kind: text("kind", { enum: ["tag", "segment"] }).notNull(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
