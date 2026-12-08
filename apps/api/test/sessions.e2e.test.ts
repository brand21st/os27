import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// Sign-in sessions end to end: real Postgres (migrations + RLS), real guard, signed tokens.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
const KID = "sessions-key";
const users: Record<string, string> = {};

async function createUser(name: string) {
  const { rows } = await admin.query<{ id: string }>(
    `insert into auth.users (email, email_verified) values ($1, true) returning id`,
    [`${name}@sessions.test`],
  );
  users[name] = rows[0]!.id;
}

/** `issuedAt` in seconds since epoch; defaults to now. */
function tokenFor(name: string, issuedAt?: number) {
  const jwt = new SignJWT({ email: `${name}@sessions.test`, role: "authenticated" })
    .setProtectedHeader({ alg: "RS256", kid: KID })
    .setSubject(users[name]!)
    .setIssuedAt(issuedAt ?? Math.floor(Date.now() / 1000))
    .setExpirationTime("15m");
  return jwt.sign(signingKey);
}

async function call(
  method: "GET" | "POST" | "DELETE",
  url: string,
  o: { as: string; session?: string; token?: string; userAgent?: string },
) {
  const headers: Record<string, string> = {
    authorization: `Bearer ${o.token ?? (await tokenFor(o.as))}`,
  };
  if (o.session) headers["x-session-id"] = o.session;
  if (o.userAgent) headers["user-agent"] = o.userAgent;
  const res = await app.inject({ method, url: `/api/v1${url}`, headers });
  const json = res.body ? (res.json() as Record<string, any>) : {};
  return { status: res.statusCode, json };
}

async function start(as: string, userAgent = "Vitest Browser") {
  const res = await call("POST", "/sessions", { as, userAgent });
  expect(res.status).toBe(201);
  return res.json.id as string;
}

const seconds = (ms: number) => Math.floor(ms / 1000);

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  const pair = await generateKeyPair("RS256", { extractable: true });
  signingKey = pair.privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256", use: "sig" };
  for (const name of ["ana", "ben", "cat", "dan"]) await createUser(name);

  const env = loadEnv({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DATABASE_URL: inject("apiUrl"),
    INSFORGE_URL: "https://insforge.test",
    WEB_APP_URL: "https://app.engage.test",
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(env)] })
    .overrideProvider(TOKEN_KEYS)
    .useValue(createLocalJWKSet({ keys: [jwk] }))
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(env), {
    logger: false,
  });
  await configureApp(app, env);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app?.close();
  await admin?.end();
});

describe("sessions", () => {
  it("records a sign-in and lists it as the current session", async () => {
    const id = await start("ana", "Mozilla/5.0 (Macintosh) Chrome/140");
    const res = await call("GET", "/sessions", { as: "ana", session: id });
    expect(res.status).toBe(200);
    expect(res.json.items).toEqual([
      expect.objectContaining({
        id,
        current: true,
        userAgent: "Mozilla/5.0 (Macintosh) Chrome/140",
      }),
    ]);
  });

  it("only shows your own sessions", async () => {
    await start("ben");
    const res = await call("GET", "/sessions", { as: "ana" });
    expect(res.json.items.every((s: { id: string }) => typeof s.id === "string")).toBe(true);
    const { rows } = await admin.query<{ user_id: string }>(
      "select user_id from public.user_sessions where id = any($1::uuid[])",
      [res.json.items.map((s: { id: string }) => s.id)],
    );
    expect(new Set(rows.map((r) => r.user_id))).toEqual(new Set([users.ana]));
  });

  it("signs out: the session stops working at once", async () => {
    const id = await start("cat");
    expect((await call("GET", "/organizations", { as: "cat", session: id })).status).toBe(200);

    const out = await call("DELETE", "/sessions/current", { as: "cat", session: id });
    expect(out.status).toBe(204);

    const after = await call("GET", "/organizations", { as: "cat", session: id });
    expect(after.status).toBe(401);
    expect(after.json.error.code).toBe("SESSION_ENDED");
  });

  it("refuses an older token without a session header after a sign-out", async () => {
    const before = seconds(Date.now()) - 120;
    const id = await start("dan");
    await call("DELETE", "/sessions/current", { as: "dan", session: id });

    const old = await call("GET", "/organizations", {
      as: "dan",
      token: await tokenFor("dan", before),
    });
    expect(old.status).toBe(401);
    expect(old.json.error.code).toBe("SESSION_ENDED");

    // A token from a new sign-in still works and can start a new session.
    const fresh = await tokenFor("dan", seconds(Date.now()) + 1);
    expect((await call("GET", "/organizations", { as: "dan", token: fresh })).status).toBe(200);
    expect((await call("POST", "/sessions", { as: "dan", token: fresh })).status).toBe(201);
  });

  it("revokes another device", async () => {
    const laptop = await start("ben", "Laptop");
    const phone = await start("ben", "Phone");

    const res = await call("DELETE", `/sessions/${phone}`, { as: "ben", session: laptop });
    expect(res.status).toBe(204);

    expect((await call("GET", "/sessions", { as: "ben", session: phone })).status).toBe(401);
    const list = await call("GET", "/sessions", { as: "ben", session: laptop });
    expect(list.json.items.map((s: { id: string }) => s.id)).not.toContain(phone);
  });

  it("signs out every other device but keeps the current one", async () => {
    const here = await start("ana", "Here");
    const other1 = await start("ana", "Other 1");
    const other2 = await start("ana", "Other 2");

    const res = await call("POST", "/sessions/revoke-others", { as: "ana", session: here });
    expect(res.status).toBe(200);
    expect(res.json.revoked).toBeGreaterThanOrEqual(2);

    expect((await call("GET", "/organizations", { as: "ana", session: here })).status).toBe(200);
    for (const id of [other1, other2]) {
      expect((await call("GET", "/organizations", { as: "ana", session: id })).status).toBe(401);
    }
    const list = await call("GET", "/sessions", { as: "ana", session: here });
    expect(list.json.items.map((s: { id: string }) => s.id)).toEqual([here]);
  });

  it("needs a session header to sign out or revoke others", async () => {
    const fresh = await tokenFor("cat", seconds(Date.now()) + 1);
    const res = await call("POST", "/sessions/revoke-others", { as: "cat", token: fresh });
    expect(res.status).toBe(400);
    expect(res.json.error.code).toBe("SESSION_REQUIRED");
  });

  it("can't use or end someone else's session", async () => {
    const bens = await start("ben");
    const use = await call("GET", "/organizations", { as: "ana", session: bens });
    expect(use.status).toBe(401);

    const here = await start("ana");
    const end = await call("DELETE", `/sessions/${bens}`, { as: "ana", session: here });
    expect(end.status).toBe(404);
    expect((await call("GET", "/organizations", { as: "ben", session: bens })).status).toBe(200);
  });

  it("treats a malformed or unknown session id as ended", async () => {
    for (const session of ["not-a-uuid", "00000000-0000-4000-8000-000000000000"]) {
      const res = await call("GET", "/organizations", { as: "ana", session });
      expect(res.status).toBe(401);
      expect(res.json.error.code).toBe("SESSION_ENDED");
    }
  });

  it("ends sessions that have been idle for 30 days", async () => {
    const id = await start("ben");
    await admin.query(
      "update public.user_sessions set last_seen_at = now() - interval '31 days' where id = $1",
      [id],
    );
    expect((await call("GET", "/organizations", { as: "ben", session: id })).status).toBe(401);
  });

  it("keeps last_seen_at fresh without writing on every request", async () => {
    const id = await start("ben");
    await admin.query(
      "update public.user_sessions set last_seen_at = now() - interval '5 minutes' where id = $1",
      [id],
    );
    await call("GET", "/organizations", { as: "ben", session: id });
    const { rows } = await admin.query<{ fresh: boolean }>(
      "select last_seen_at > now() - interval '1 minute' as fresh from public.user_sessions where id = $1",
      [id],
    );
    expect(rows[0]!.fresh).toBe(true);
  });
});
