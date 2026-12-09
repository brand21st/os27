// Drizzle definitions mirroring insforge/migrations (the SQL is the source of truth;
// keep these in sync — the schema-drift test compares both).
import { sql } from "drizzle-orm";
import {
  date,
  foreignKey,
  index,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export type OpeningHours = {
  day: "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
  opens: string | null;
  closes: string | null;
}[];

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

export const orgRoles = [
  "org_owner",
  "org_admin",
  "festival_admin",
  "sponsor",
  "contest_judge",
] as const;
export type OrgRole = (typeof orgRoles)[number];

export const businessRoles = ["business_owner", "business_staff"] as const;
export type BusinessRole = (typeof businessRoles)[number];

export const organizationTypes = ["business", "festival", "agency", "enterprise"] as const;
export type OrganizationType = (typeof organizationTypes)[number];

export const currencies = ["INR", "AED", "SGD", "GBP", "USD", "EUR"] as const;
export type Currency = (typeof currencies)[number];

export const organizations = pgTable(
  "organizations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    status: text("status", { enum: ["active", "suspended", "archived"] })
      .notNull()
      .default("active"),
    type: text("type", { enum: organizationTypes }).notNull().default("business"),
    contactEmail: text("contact_email"),
    website: text("website"),
    country: text("country").notNull().default("IN"),
    timezone: text("timezone").notNull().default("Asia/Kolkata"),
    currency: text("currency", { enum: currencies }).notNull().default("INR"),
    allowedEmailDomains: text("allowed_email_domains")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdBy: uuid("created_by"),
    updatedBy: uuid("updated_by"),
    ...timestamps,
  },
  (t) => [uniqueIndex("organizations_slug_key").on(t.slug)],
);

export const orgMembers = pgTable(
  "org_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    role: text("role", { enum: orgRoles }).notNull(),
    status: text("status", { enum: ["active", "suspended"] })
      .notNull()
      .default("active"),
    invitedBy: uuid("invited_by"),
    ...timestamps,
  },
  (t) => [
    unique("org_members_org_user_key").on(t.organizationId, t.userId),
    unique("org_members_org_id_key").on(t.organizationId, t.id),
    index("org_members_user_idx").on(t.userId),
  ],
);

export const rolePermissions = pgTable(
  "role_permissions",
  {
    role: text("role").notNull(),
    permission: text("permission").notNull(),
  },
  (t) => [primaryKey({ columns: [t.role, t.permission] })],
);

export const platformAdmins = pgTable("platform_admins", {
  userId: uuid("user_id").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const businesses = pgTable(
  "businesses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    category: text("category"),
    description: text("description"),
    status: text("status", { enum: ["pending", "active", "suspended", "archived"] })
      .notNull()
      .default("active"),
    contactPhone: text("contact_phone"),
    contactEmail: text("contact_email"),
    website: text("website"),
    logoUrl: text("logo_url"),
    openingHours: jsonb("opening_hours").$type<OpeningHours>(),
    ...timestamps,
  },
  (t) => [
    unique("businesses_org_slug_key").on(t.organizationId, t.slug),
    unique("businesses_org_id_key").on(t.organizationId, t.id),
  ],
);

export const businessMembers = pgTable(
  "business_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    businessId: uuid("business_id").notNull(),
    userId: uuid("user_id").notNull(),
    role: text("role", { enum: businessRoles }).notNull(),
    status: text("status", { enum: ["active", "suspended"] })
      .notNull()
      .default("active"),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: "business_members_business_fk",
      columns: [t.organizationId, t.businessId],
      foreignColumns: [businesses.organizationId, businesses.id],
    }).onDelete("cascade"),
    unique("business_members_business_user_key").on(t.businessId, t.userId),
    unique("business_members_org_id_key").on(t.organizationId, t.id),
    index("business_members_user_idx").on(t.userId),
    index("business_members_org_business_idx").on(t.organizationId, t.businessId),
  ],
);

export const locations = pgTable(
  "locations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    businessId: uuid("business_id").notNull(),
    name: text("name").notNull(),
    address: text("address"),
    latitude: numeric("latitude", { precision: 9, scale: 6 }),
    longitude: numeric("longitude", { precision: 9, scale: 6 }),
    timezone: text("timezone").notNull().default("Asia/Kolkata"),
    status: text("status", { enum: ["active", "inactive"] })
      .notNull()
      .default("active"),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: "locations_business_fk",
      columns: [t.organizationId, t.businessId],
      foreignColumns: [businesses.organizationId, businesses.id],
    }).onDelete("cascade"),
    unique("locations_org_id_key").on(t.organizationId, t.id),
    index("locations_org_business_idx").on(t.organizationId, t.businessId),
  ],
);

export const customers = pgTable(
  "customers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id"),
    displayName: text("display_name"),
    email: text("email"),
    phone: text("phone"),
    status: text("status", { enum: ["active", "blocked", "erased"] })
      .notNull()
      .default("active"),
    /** Shown at the counter to check in, e.g. "M-7KQ2HX". Generated by the database. */
    memberCode: text("member_code")
      .notNull()
      .default(sql`public.engage_new_member_code()`),
    ...timestamps,
  },
  (t) => [
    unique("customers_org_id_key").on(t.organizationId, t.id),
    uniqueIndex("customers_org_member_code_key").on(t.organizationId, t.memberCode),
    uniqueIndex("customers_org_user_key")
      .on(t.organizationId, t.userId)
      .where(sql`${t.userId} is not null`),
  ],
);

export const consentPurposes = [
  "terms",
  "marketing_email",
  "marketing_sms",
  "marketing_whatsapp",
  "analytics",
] as const;
export type ConsentPurpose = (typeof consentPurposes)[number];

export const consents = pgTable(
  "consents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    purpose: text("purpose", { enum: consentPurposes }).notNull(),
    status: text("status", { enum: ["granted", "withdrawn"] }).notNull(),
    source: text("source").notNull(),
    policyVersion: text("policy_version"),
    recordedBy: uuid("recorded_by"),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "consents_customer_fk",
      columns: [t.organizationId, t.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }).onDelete("cascade"),
    index("consents_customer_purpose_idx").on(
      t.organizationId,
      t.customerId,
      t.purpose,
      t.recordedAt.desc(),
    ),
  ],
);

/** Staff-recorded visits at the counter: one per customer, per location, per day. */
export const checkIns = pgTable(
  "check_ins",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    locationId: uuid("location_id").notNull(),
    /** The day in the location's time zone. */
    checkInDate: date("check_in_date").notNull(),
    recordedBy: uuid("recorded_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "check_ins_customer_fk",
      columns: [t.organizationId, t.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "check_ins_location_fk",
      columns: [t.organizationId, t.locationId],
      foreignColumns: [locations.organizationId, locations.id],
    }).onDelete("cascade"),
    unique("check_ins_once_a_day").on(t.organizationId, t.customerId, t.locationId, t.checkInDate),
    index("check_ins_org_location_idx").on(t.organizationId, t.locationId, t.createdAt.desc()),
    index("check_ins_org_customer_idx").on(t.organizationId, t.customerId, t.createdAt.desc()),
  ],
);

export const invitationRoles = [...orgRoles, ...businessRoles] as const;

/** Email invitations to an organization role (businessId null) or a business role. */
export const invitations = pgTable(
  "invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    businessId: uuid("business_id"),
    email: text("email").notNull(),
    role: text("role", { enum: invitationRoles }).notNull(),
    /** SHA-256 hex of the token. The token itself is never stored. */
    tokenHash: text("token_hash").notNull(),
    status: text("status", { enum: ["pending", "accepted", "revoked"] })
      .notNull()
      .default("pending"),
    invitedBy: uuid("invited_by"),
    acceptedBy: uuid("accepted_by"),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true })
      .notNull()
      .default(sql`now() + interval '7 days'`),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: "invitations_business_fk",
      columns: [t.organizationId, t.businessId],
      foreignColumns: [businesses.organizationId, businesses.id],
    }).onDelete("cascade"),
    unique("invitations_token_hash_key").on(t.tokenHash),
    unique("invitations_org_id_key").on(t.organizationId, t.id),
  ],
);
