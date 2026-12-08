// Drizzle definitions for API keys and webhooks (insforge/migrations/20261208200000_integrations.sql).
// The SQL is the source of truth; the schema-drift test compares both.
//
// The API role can't read api_keys.key_hash or webhook_endpoints.secret: always select and
// return explicit columns from these tables, never the whole row.
import { boolean, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { domainEvents } from "./events.js";
import { organizations } from "./tenancy.js";

export const apiScopes = [
  "campaigns:read",
  "campaigns:write",
  "customers:read",
  "qr:read",
  "rewards:read",
  "coupons:redeem",
  "analytics:read",
] as const;
export type ApiScope = (typeof apiScopes)[number];

/** Webhook events that have a source event today. */
export const webhookEvents = [
  "campaign.published",
  "customer.consent_changed",
  "checkpoint.verified",
  "reward.claimed",
  "reward.redeemed",
  "coupon.redeemed",
] as const;
export type WebhookEventName = (typeof webhookEvents)[number];

export const webhookDeliveryStatuses = ["pending", "succeeded", "failed", "not_sent"] as const;

export const apiKeys = pgTable("api_keys", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  prefix: text("prefix").notNull(),
  keyHash: text("key_hash").notNull(),
  scopes: text("scopes", { enum: apiScopes }).array().notNull(),
  createdBy: uuid("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  revokedBy: uuid("revoked_by"),
});

export const webhookEndpoints = pgTable("webhook_endpoints", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  description: text("description"),
  events: text("events", { enum: webhookEvents }).array().notNull(),
  status: text("status", { enum: ["active", "disabled"] })
    .notNull()
    .default("active"),
  autoDisabled: boolean("auto_disabled").notNull().default(false),
  secret: text("secret").notNull(),
  secretPrefix: text("secret_prefix").notNull(),
  secretRotatedAt: timestamp("secret_rotated_at", { withTimezone: true }),
  failureStreak: integer("failure_streak").notNull().default(0),
  createdBy: uuid("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const webhookDeliveries = pgTable("webhook_deliveries", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  endpointId: uuid("endpoint_id")
    .notNull()
    .references(() => webhookEndpoints.id, { onDelete: "cascade" }),
  event: text("event").notNull(),
  eventId: uuid("event_id").references(() => domainEvents.id, { onDelete: "set null" }),
  test: boolean("test").notNull().default(false),
  payload: text("payload").notNull(),
  status: text("status", { enum: webhookDeliveryStatuses }).notNull().default("pending"),
  attempt: integer("attempt").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  responseCode: integer("response_code"),
  durationMs: integer("duration_ms"),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
});
