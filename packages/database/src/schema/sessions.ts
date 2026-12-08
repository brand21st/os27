// Drizzle definition mirroring insforge/migrations/20261220120000_user-sessions.sql.
import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** One row per device sign-in. Only the signed-in user can read or end their own rows. */
export const userSessions = pgTable("user_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  userAgent: text("user_agent"),
  ip: text("ip"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  endReason: text("end_reason").$type<"signed_out" | "revoked" | "revoked_others">(),
});
