import { Inject, Injectable, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { type DatabaseHandle, userSessions, withTenant } from "@engage/database";
import { and, desc, eq, gt, isNotNull, isNull, max, ne } from "drizzle-orm";
import { DATABASE } from "../database/database.tokens.js";
import type { AuthUser } from "./auth.types.js";

export const SESSION_HEADER = "x-session-id";

/** A session unused for this long is over, even if nobody signed it out. */
export const SESSION_IDLE_DAYS = 30;
/** `last_seen_at` is only written when it's at least this old, to keep requests cheap. */
const TOUCH_AFTER_MS = 60_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SessionEndReason = "signed_out" | "revoked" | "revoked_others";

export interface SessionView {
  id: string;
  userAgent: string | null;
  ip: string | null;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

const ended = () =>
  new UnauthorizedException("This session has ended. Sign in again.", {
    errorCode: "SESSION_ENDED",
  });

const idleCutoff = () => new Date(Date.now() - SESSION_IDLE_DAYS * 24 * 60 * 60 * 1000);

/**
 * Engage OS's record of each sign-in (`user_sessions`). InsForge issues the tokens; this lets
 * the API end a session on logout, revoke other devices, and refuse an ended session at once
 * rather than when its 15-minute access token runs out.
 */
@Injectable()
export class SessionsService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  /**
   * Called by the auth guard for every user-token request. With `X-Session-Id` the session must
   * be the caller's and still live. Without it, the token must have been issued after the
   * caller's latest sign-out or revocation, so a token from an ended session can't be reused by
   * simply leaving the header off.
   */
  async check(user: AuthUser, header: string | undefined): Promise<string | undefined> {
    if (header === undefined) {
      if (user.issuedAt === undefined) return undefined;
      const [row] = await withTenant(this.database.db, { userId: user.id }, (tx) =>
        tx
          .select({ last: max(userSessions.endedAt) })
          .from(userSessions)
          .where(and(eq(userSessions.userId, user.id), isNotNull(userSessions.endedAt))),
      );
      const last = row?.last ? new Date(row.last).getTime() : 0;
      // `iat` has whole-second precision: refuse tokens from any second before the end.
      if (last > 0 && (user.issuedAt + 1) * 1000 <= last) throw ended();
      return undefined;
    }

    if (!UUID.test(header)) throw ended();
    const id = header.toLowerCase();
    return withTenant(this.database.db, { userId: user.id }, async (tx) => {
      const [session] = await tx
        .select({ endedAt: userSessions.endedAt, lastSeenAt: userSessions.lastSeenAt })
        .from(userSessions)
        .where(eq(userSessions.id, id));
      if (!session || session.endedAt) throw ended();
      const lastSeen = new Date(session.lastSeenAt).getTime();
      if (lastSeen < idleCutoff().getTime()) throw ended();
      if (Date.now() - lastSeen > TOUCH_AFTER_MS) {
        await tx
          .update(userSessions)
          .set({ lastSeenAt: new Date() })
          .where(and(eq(userSessions.id, id), isNull(userSessions.endedAt)));
      }
      return id;
    });
  }

  async start(user: AuthUser, details: { userAgent: string | null; ip: string | null }) {
    const [row] = await withTenant(this.database.db, { userId: user.id }, (tx) =>
      tx
        .insert(userSessions)
        .values({
          userId: user.id,
          userAgent: details.userAgent?.slice(0, 512) ?? null,
          ip: details.ip?.slice(0, 64) ?? null,
        })
        .returning(),
    );
    return toView(row!, row!.id);
  }

  /** Live sessions, most recently used first. */
  async list(user: AuthUser, currentId: string | undefined): Promise<SessionView[]> {
    const rows = await withTenant(this.database.db, { userId: user.id }, (tx) =>
      tx
        .select()
        .from(userSessions)
        .where(
          and(
            eq(userSessions.userId, user.id),
            isNull(userSessions.endedAt),
            gt(userSessions.lastSeenAt, idleCutoff()),
          ),
        )
        .orderBy(desc(userSessions.lastSeenAt)),
    );
    return rows.map((r) => toView(r, currentId));
  }

  async end(user: AuthUser, id: string, reason: SessionEndReason): Promise<void> {
    const rows = await withTenant(this.database.db, { userId: user.id }, (tx) =>
      tx
        .update(userSessions)
        .set({ endedAt: new Date(), endReason: reason })
        .where(and(eq(userSessions.id, id), isNull(userSessions.endedAt)))
        .returning({ id: userSessions.id }),
    );
    if (rows.length === 0) throw new NotFoundException("Session not found.");
  }

  /** Ends every live session except the caller's own. */
  async endOthers(user: AuthUser, currentId: string): Promise<number> {
    const rows = await withTenant(this.database.db, { userId: user.id }, (tx) =>
      tx
        .update(userSessions)
        .set({ endedAt: new Date(), endReason: "revoked_others" })
        .where(
          and(
            eq(userSessions.userId, user.id),
            isNull(userSessions.endedAt),
            ne(userSessions.id, currentId),
          ),
        )
        .returning({ id: userSessions.id }),
    );
    return rows.length;
  }
}

function toView(row: typeof userSessions.$inferSelect, currentId: string | undefined): SessionView {
  const iso = (d: Date | string) => (d instanceof Date ? d : new Date(d)).toISOString();
  return {
    id: row.id,
    userAgent: row.userAgent,
    ip: row.ip,
    createdAt: iso(row.createdAt),
    lastSeenAt: iso(row.lastSeenAt),
    current: row.id === currentId,
  };
}
