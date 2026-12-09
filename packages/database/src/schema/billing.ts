// Drizzle definitions for billing (insforge/migrations/20261222050000_billing.sql).
// The SQL is the source of truth; the schema-drift test compares both.
//
// Razorpay itself is reached through InsForge's managed payments integration. These tables
// are Engage OS's read model: the API writes details and the subscription row it starts at
// checkout; InsForge's verified webhooks keep subscriptions and invoices current.
import {
  bigint,
  boolean,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { organizations } from "./tenancy.js";

export const billingPlanCodes = ["starter", "growth", "scale"] as const;
export const billingIntervals = ["month", "year"] as const;
export const billingEnvironments = ["test", "live"] as const;
export const billingSubscriptionStatuses = [
  "created",
  "authenticated",
  "active",
  "pending",
  "halted",
  "paused",
  "cancelled",
  "completed",
  "expired",
] as const;
export const billingInvoiceStatuses = ["paid", "open", "void"] as const;

export const billingPlans = pgTable("billing_plans", {
  code: text("code", { enum: billingPlanCodes }).primaryKey(),
  name: text("name").notNull(),
  summary: text("summary").notNull().default(""),
  features: text("features").array().notNull().default([]),
  limits: jsonb("limits").$type<Record<string, number | null>>().notNull().default({}),
  sortOrder: integer("sort_order").notNull().default(0),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const billingPlanPrices = pgTable(
  "billing_plan_prices",
  {
    planCode: text("plan_code", { enum: billingPlanCodes })
      .notNull()
      .references(() => billingPlans.code, { onDelete: "cascade" }),
    environment: text("environment", { enum: billingEnvironments }).notNull(),
    interval: text("interval", { enum: billingIntervals }).notNull(),
    razorpayPlanId: text("razorpay_plan_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.planCode, t.environment, t.interval] })],
);

export const billingDetails = pgTable("billing_details", {
  organizationId: uuid("organization_id")
    .primaryKey()
    .references(() => organizations.id, { onDelete: "cascade" }),
  legalName: text("legal_name").notNull(),
  email: text("email").notNull(),
  taxId: text("tax_id"),
  address: text("address").notNull(),
  updatedBy: uuid("updated_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const billingSubscriptions = pgTable("billing_subscriptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  environment: text("environment", { enum: billingEnvironments }).notNull(),
  subscriptionId: text("subscription_id").notNull(),
  razorpayPlanId: text("razorpay_plan_id").notNull(),
  planCode: text("plan_code", { enum: billingPlanCodes }),
  interval: text("interval", { enum: billingIntervals }),
  status: text("status", { enum: billingSubscriptionStatuses }).notNull(),
  startAt: timestamp("start_at", { withTimezone: true }),
  currentStart: timestamp("current_start", { withTimezone: true }),
  currentEnd: timestamp("current_end", { withTimezone: true }),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
  replacesSubscriptionId: text("replaces_subscription_id"),
  paymentMethod: text("payment_method"),
  lastEventAt: timestamp("last_event_at", { withTimezone: true }),
  createdBy: uuid("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const billingInvoices = pgTable("billing_invoices", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  environment: text("environment", { enum: billingEnvironments }).notNull(),
  invoiceId: text("invoice_id").notNull(),
  subscriptionId: text("subscription_id"),
  number: text("number").notNull(),
  status: text("status", { enum: billingInvoiceStatuses }).notNull(),
  description: text("description").notNull().default(""),
  issuedAt: timestamp("issued_at", { withTimezone: true }).notNull(),
  periodStart: timestamp("period_start", { withTimezone: true }),
  periodEnd: timestamp("period_end", { withTimezone: true }),
  subtotal: bigint("subtotal", { mode: "number" }).notNull().default(0),
  tax: bigint("tax", { mode: "number" }).notNull().default(0),
  total: bigint("total", { mode: "number" }).notNull().default(0),
  currency: text("currency").notNull().default("INR"),
  url: text("url"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
