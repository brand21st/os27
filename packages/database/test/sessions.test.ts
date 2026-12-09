import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase, type DatabaseHandle, userSessions, withTenant } from "../src/index.js";

// Row-level security for user_sessions: people only ever see and end their own sign-ins.

let admin: pg.Pool;
let api: DatabaseHandle;
let alice: string;
let bob: string;

const RLS_VIOLATION = "42501";

async function createUser(email: string): Promise<string> {
  const { rows } = await admin.query<{ id: string }>(
    "insert into auth.users (email) values ($1) returning id",
    [email],
  );
  return rows[0]!.id;
}

async function pgErrorCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    const e = error as { code?: string; cause?: { code?: string } };
    return e.cause?.code ?? e.code;
  }
  return undefined;
}

const startSession = (userId: string) =>
  withTenant(api.db, { userId }, async (tx) => {
    const [row] = await tx
      .insert(userSessions)
      .values({ userId, userAgent: "vitest" })
      .returning({ id: userSessions.id });
    return row!.id;
  });

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 1 });
  api = createDatabase({ url: inject("apiUrl"), max: 1 });
  alice = await createUser("alice@sessions.test");
  bob = await createUser("bob@sessions.test");
});

afterAll(async () => {
  await api?.close();
  await admin?.end();
});

describe("user_sessions", () => {
  it("lets a user start and list only their own sessions", async () => {
    const mine = await startSession(alice);
    await startSession(bob);
    const seen = await withTenant(api.db, { userId: alice }, (tx) =>
      tx.select({ id: userSessions.id, userId: userSessions.userId }).from(userSessions),
    );
    expect(seen.map((s) => s.userId)).toEqual([alice]);
    expect(seen.map((s) => s.id)).toContain(mine);
  });

  it("refuses starting a session for someone else", async () => {
    const code = await pgErrorCode(
      withTenant(api.db, { userId: alice }, (tx) =>
        tx.insert(userSessions).values({ userId: bob }),
      ),
    );
    expect(code).toBe(RLS_VIOLATION);
  });

  it("refuses inserting a session that is already ended", async () => {
    const code = await pgErrorCode(
      withTenant(api.db, { userId: alice }, (tx) =>
        tx
          .insert(userSessions)
          .values({ userId: alice, endedAt: new Date(), endReason: "signed_out" }),
      ),
    );
    expect(code).toBe(RLS_VIOLATION);
  });

  it("can't end another user's session", async () => {
    const bobs = await startSession(bob);
    const ended = await withTenant(api.db, { userId: alice }, (tx) =>
      tx
        .update(userSessions)
        .set({ endedAt: new Date(), endReason: "revoked" })
        .where(eq(userSessions.id, bobs))
        .returning({ id: userSessions.id }),
    );
    expect(ended).toEqual([]);
  });

  it("ends a session once and never reopens it", async () => {
    const id = await startSession(alice);
    await withTenant(api.db, { userId: alice }, (tx) =>
      tx
        .update(userSessions)
        .set({ endedAt: new Date(), endReason: "signed_out" })
        .where(eq(userSessions.id, id)),
    );
    const reopened = await withTenant(api.db, { userId: alice }, (tx) =>
      tx
        .update(userSessions)
        .set({ endedAt: null, endReason: null })
        .where(eq(userSessions.id, id))
        .returning({ id: userSessions.id }),
    );
    expect(reopened).toEqual([]);
  });

  it("doesn't let the API role change who owns a session", async () => {
    const id = await startSession(alice);
    const code = await pgErrorCode(
      withTenant(api.db, { userId: alice }, (tx) =>
        tx.execute(sql`update public.user_sessions set user_id = ${bob} where id = ${id}`),
      ),
    );
    expect(code).toBe(RLS_VIOLATION);
  });

  it("returns nothing without a signed-in user", async () => {
    expect(await api.db.select().from(userSessions)).toEqual([]);
  });
});
