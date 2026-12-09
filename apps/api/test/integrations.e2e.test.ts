import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// Integrations: API keys act as their creator narrowed to their scopes, and are stored only
// as hashes. Webhook endpoints get signed deliveries fanned out from domain events, with
// secrets the API can't read back and automatic disabling after repeated failures.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
const KID = "test-key";
const WEB = "https://app.engage.test";
const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string, displayName = name) {
  const email = `${name}@integrations.test`;
  const { rows } = await admin.query<{ id: string }>(
    `insert into auth.users (email, email_verified, profile)
     values ($1, true, jsonb_build_object('name', $2::text)) returning id`,
    [email, displayName],
  );
  users[name] = { id: rows[0]!.id, email };
}

async function call(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  o: { as: string; org?: string; body?: unknown },
) {
  const user = users[o.as]!;
  const token = await new SignJWT({ email: user.email, role: "authenticated" })
    .setProtectedHeader({ alg: "RS256", kid: KID })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(signingKey);
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (o.org) headers["x-organization-id"] = o.org;
  const res = await app.inject({
    method,
    url: `/api/v1${url}`,
    headers,
    ...(o.body !== undefined && { payload: o.body as object }),
  });
  return { status: res.statusCode, json: (res.body ? res.json() : {}) as Record<string, any> };
}

let org: string;
let rivalOrg: string;
let qrId: string;

async function callKey(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  url: string,
  key: string,
  o: { org?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = { authorization: `Bearer ${key}` };
  if (o.org) headers["x-organization-id"] = o.org;
  const res = await app.inject({
    method,
    url: `/api/v1${url}`,
    headers,
    ...(o.body !== undefined && { payload: o.body as object }),
  });
  return {
    status: res.statusCode,
    headers: res.headers,
    json: (res.body ? res.json() : {}) as Record<string, any>,
  };
}

async function newKey(as: string, scopes: string[], name = "Test key") {
  const res = await call("POST", "/api-keys", {
    as,
    org,
    body: { name, scopes, expiresInDays: "90" },
  });
  expect(res.status, JSON.stringify(res.json)).toBe(201);
  return res.json as { key: Record<string, any>; secret: string };
}

const lboard = (name: string) => ({
  name,
  description: "",
  source: "loyalty",
  huntId: "",
  rankBy: "points",
  challengeIds: [],
  period: "all_time",
  startsAt: "",
  endsAt: "",
  size: 10,
  visibility: "staff",
  display: "nickname",
  prizes: [],
});

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  const pair = await generateKeyPair("RS256", { extractable: true });
  signingKey = pair.privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256", use: "sig" };
  await createUser("owner", "Olivia Owner");
  await createUser("ada", "Ada Admin");
  await createUser("fest", "Fern Festival");
  await createUser("staff", "Stan Staff");
  await createUser("rival");

  const env = loadEnv({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DATABASE_URL: inject("apiUrl"),
    INSFORGE_URL: "https://insforge.test",
    WEB_APP_URL: WEB,
    SHORT_LINK_BASE_URL: "https://go.engage.test/q",
    API_KEY_RATE_LIMIT_PER_MINUTE: "30",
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

  org = (
    await call("POST", "/organizations", {
      as: "owner",
      body: { name: "Lantern Fest", slug: "lantern-fest-int" },
    })
  ).json.id;
  rivalOrg = (
    await call("POST", "/organizations", {
      as: "rival",
      body: { name: "Rival Fest", slug: "rival-fest-int" },
    })
  ).json.id;
  await admin.query(
    `insert into public.org_members (organization_id, user_id, role)
     values ($1, $2, 'org_admin'), ($1, $3, 'festival_admin')`,
    [org, users.ada!.id, users.fest!.id],
  );
  const b = await call("POST", "/businesses", {
    as: "owner",
    org,
    body: { name: "Lamp Shop", slug: "lamp-shop-int" },
  });
  await admin.query(
    `insert into public.business_members (organization_id, business_id, user_id, role)
     values ($1, $2, $3, 'business_staff')`,
    [org, b.json.id, users.staff!.id],
  );
  const loc = await call("POST", "/locations", {
    as: "owner",
    org,
    body: { businessId: b.json.id, name: "Lamp stall", timezone: "Asia/Kolkata" },
  });
  const qr = await call("POST", "/qr-codes", {
    as: "owner",
    org,
    body: {
      type: "location",
      locationId: loc.json.id,
      label: "Stall poster",
      destination: { kind: "default" },
      style: { color: "#000000", ecc: "M" },
    },
  });
  expect(qr.status, JSON.stringify(qr.json)).toBe(201);
  qrId = qr.json.id;
});

afterAll(async () => {
  await app?.close();
  await admin?.end();
});

describe("API keys", () => {
  it("only owners and admins manage keys", async () => {
    for (const as of ["fest", "staff"]) {
      expect((await call("GET", "/api-keys", { as, org })).status).toBe(403);
      expect(
        (
          await call("POST", "/api-keys", {
            as,
            org,
            body: { name: "Nope", scopes: ["campaigns:read"], expiresInDays: "30" },
          })
        ).status,
      ).toBe(403);
    }
    expect((await call("GET", "/api-keys", { as: "rival", org })).status).toBe(404);
    expect((await call("GET", "/api-keys", { as: "ada", org })).status).toBe(200);
    expect((await call("GET", "/webhooks", { as: "fest", org })).status).toBe(403);
  });

  it("shows the secret once and stores only a hash", async () => {
    const { key, secret } = await newKey(
      "owner",
      ["campaigns:read", "campaigns:read"],
      "Reporting",
    );
    expect(secret).toMatch(/^eos_live_[A-Za-z0-9]{40}$/);
    expect(key).toMatchObject({
      name: "Reporting",
      prefix: secret.slice(0, 13),
      scopes: ["campaigns:read"],
      createdBy: "Olivia O.",
      lastUsedAt: null,
      revokedAt: null,
    });
    expect(Date.parse(key.expiresAt) - Date.now()).toBeGreaterThan(89 * 86_400_000);

    const list = await call("GET", "/api-keys", { as: "owner", org });
    expect(JSON.stringify(list.json)).not.toContain(secret);
    expect(list.json.items.map((k: any) => k.id)).toContain(key.id);

    const { rows } = await admin.query<{ key_hash: string }>(
      "select key_hash from public.api_keys where id = $1",
      [key.id],
    );
    expect(rows[0]!.key_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0]!.key_hash).not.toContain(secret);
    const priv = await admin.query<{ hash: boolean; secret: boolean }>(
      `select has_column_privilege('engage_app', 'public.api_keys', 'key_hash', 'SELECT') as hash,
              has_column_privilege('engage_app', 'public.webhook_endpoints', 'secret', 'SELECT')
                as secret`,
    );
    expect(priv.rows[0]).toEqual({ hash: false, secret: false });

    const bad = await call("POST", "/api-keys", {
      as: "owner",
      org,
      body: { name: "X", scopes: [], expiresInDays: "7" },
    });
    expect(bad.status).toBe(400);
  });

  it("acts as its creator, narrowed to its scopes", async () => {
    const { key, secret } = await newKey("owner", ["campaigns:read", "qr:read"]);

    const campaigns = await callKey("GET", "/campaigns", secret);
    expect(campaigns.status, JSON.stringify(campaigns.json)).toBe(200);
    expect((await callKey("GET", "/campaigns", secret, { org })).status).toBe(200);
    expect((await callKey("GET", `/qr-codes/${qrId}`, secret)).status).toBe(200);

    // Outside its scopes, management routes and routes outside an organisation.
    for (const [method, url] of [
      ["GET", "/customers"],
      ["GET", "/api-keys"],
      ["GET", "/webhooks"],
      ["GET", "/audit-logs"],
      ["GET", "/organizations"],
      ["POST", "/leaderboards"],
    ] as const) {
      const res = await callKey(method, url, secret, {
        body: method === "POST" ? lboard("No") : undefined,
      });
      expect(res.status, `${method} ${url}`).toBe(403);
      expect(res.json.error.code).toBe("API_KEY_NOT_ALLOWED");
    }
    // A key belongs to one organisation.
    expect((await callKey("GET", "/campaigns", secret, { org: rivalOrg })).status).toBe(404);
    // Unknown and malformed keys.
    const unknown = await callKey("GET", "/campaigns", `eos_live_${"x".repeat(40)}`);
    expect(unknown.status).toBe(401);
    expect(unknown.json.error.code).toBe("INVALID_API_KEY");
    expect((await callKey("GET", "/campaigns", "eos_live_short")).status).toBe(401);

    const used = await call("GET", "/api-keys", { as: "owner", org });
    expect(used.json.items.find((k: any) => k.id === key.id).lastUsedAt).not.toBeNull();
  });

  it("writes are audited with the key's prefix", async () => {
    const { key, secret } = await newKey("owner", ["campaigns:write"]);
    const res = await callKey("POST", "/leaderboards", secret, { body: lboard("Lantern board") });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    const { rows } = await admin.query<{ actor_user_id: string; metadata: any }>(
      `select actor_user_id, metadata from public.audit_logs
       where organization_id = $1 and action = 'leaderboard.created'`,
      [org],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.actor_user_id).toBe(users.owner!.id);
    expect(rows[0]!.metadata.apiKey).toBe(key.prefix);
  });

  it("stops working when revoked, expired or its creator leaves", async () => {
    const revoked = await newKey("owner", ["campaigns:read"]);
    const r1 = await call("POST", `/api-keys/${revoked.key.id}/revoke`, { as: "ada", org });
    expect(r1.status).toBe(200);
    expect(r1.json.revokedAt).not.toBeNull();
    const r2 = await call("POST", `/api-keys/${revoked.key.id}/revoke`, { as: "owner", org });
    expect(r2.json.revokedAt).toBe(r1.json.revokedAt);
    expect((await callKey("GET", "/campaigns", revoked.secret)).status).toBe(401);
    expect(
      (await call("POST", `/api-keys/${revoked.key.id}/revoke`, { as: "rival", org: rivalOrg }))
        .status,
    ).toBe(404);

    const expired = await newKey("owner", ["campaigns:read"]);
    await admin.query(
      "update public.api_keys set created_at = now() - interval '2 days', expires_at = now() - interval '1 second' where id = $1",
      [expired.key.id],
    );
    expect((await callKey("GET", "/campaigns", expired.secret)).status).toBe(401);

    const adas = await newKey("ada", ["campaigns:read", "customers:read"]);
    expect((await callKey("GET", "/customers", adas.secret)).status).toBe(200);
    // Losing a permission narrows the key too.
    await admin.query(
      "update public.org_members set role = 'sponsor' where organization_id = $1 and user_id = $2",
      [org, users.ada!.id],
    );
    expect((await callKey("GET", "/customers", adas.secret)).status).toBe(403);
    await admin.query(
      "update public.org_members set status = 'suspended' where organization_id = $1 and user_id = $2",
      [org, users.ada!.id],
    );
    expect((await callKey("GET", "/campaigns", adas.secret)).status).toBe(401);
    await admin.query(
      "update public.org_members set status = 'active', role = 'org_admin' where organization_id = $1 and user_id = $2",
      [org, users.ada!.id],
    );
  });

  it("rate limits each key", async () => {
    const { secret } = await newKey("owner", ["campaigns:read"]);
    let limited: Awaited<ReturnType<typeof callKey>> | null = null;
    for (let i = 0; i < 61 && !limited; i += 1) {
      const res = await callKey("GET", "/campaigns", secret);
      if (res.status === 429) limited = res;
      else expect(res.status).toBe(200);
    }
    expect(limited).not.toBeNull();
    expect(limited!.json.error.code).toBe("RATE_LIMITED");
    expect(Number(limited!.headers["retry-after"])).toBeGreaterThan(0);
  });
});

describe("webhooks", () => {
  let hook: string;

  it("accepts public https endpoints for events that exist", async () => {
    for (const url of [
      "http://example.com/hook",
      "https://localhost/hook",
      "https://10.0.0.5/hook",
      "https://192.168.1.2/hook",
      "https://user:pw@example.com/hook",
      "https://[::1]/hook",
      "https://intranet/hook",
    ]) {
      const res = await call("POST", "/webhooks", {
        as: "owner",
        org,
        body: { url, description: "", events: ["reward.claimed"] },
      });
      expect(res.status, url).toBe(400);
    }
    const unavailable = await call("POST", "/webhooks", {
      as: "owner",
      org,
      body: { url: "https://hooks.example.com/engage", events: ["campaign.ended"] },
    });
    expect(unavailable.status).toBe(422);
    expect(unavailable.json.error.code).toBe("EVENT_NOT_AVAILABLE");

    const res = await call("POST", "/webhooks", {
      as: "owner",
      org,
      body: {
        url: "https://hooks.example.com/engage",
        description: "CRM sync",
        events: ["checkpoint.verified", "reward.claimed"],
      },
    });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    expect(res.json.secret).toMatch(/^whsec_[A-Za-z0-9]{32}$/);
    expect(res.json.endpoint).toMatchObject({
      url: "https://hooks.example.com/engage",
      description: "CRM sync",
      events: ["checkpoint.verified", "reward.claimed"],
      status: "active",
      autoDisabled: false,
      secretPrefix: res.json.secret.slice(0, 10),
      secretRotatedAt: null,
      lastDelivery: null,
      failureStreak: 0,
    });
    hook = res.json.endpoint.id;
    const got = await call("GET", `/webhooks/${hook}`, { as: "ada", org });
    expect(JSON.stringify(got.json)).not.toContain(res.json.secret);
    expect((await call("GET", `/webhooks/${hook}`, { as: "rival", org: rivalOrg })).status).toBe(
      404,
    );
  });

  it("edits, pauses, rotates and tests an endpoint", async () => {
    const edit = await call("PATCH", `/webhooks/${hook}`, {
      as: "owner",
      org,
      body: {
        url: "https://hooks.example.com/engage/v2",
        description: "",
        events: ["checkpoint.verified", "reward.claimed", "coupon.redeemed"],
      },
    });
    expect(edit.status, JSON.stringify(edit.json)).toBe(200);
    expect(edit.json).toMatchObject({
      url: "https://hooks.example.com/engage/v2",
      description: null,
    });

    const paused = await call("PATCH", `/webhooks/${hook}`, {
      as: "owner",
      org,
      body: { status: "disabled" },
    });
    expect(paused.json.status).toBe("disabled");
    const blocked = await call("POST", `/webhooks/${hook}/test`, {
      as: "owner",
      org,
      body: { event: "reward.claimed" },
    });
    expect(blocked.status).toBe(409);
    expect(blocked.json.error.code).toBe("WEBHOOK_DISABLED");

    await admin.query("update public.webhook_endpoints set failure_streak = 7 where id = $1", [
      hook,
    ]);
    const on = await call("PATCH", `/webhooks/${hook}`, {
      as: "owner",
      org,
      body: { status: "active" },
    });
    expect(on.json).toMatchObject({ status: "active", failureStreak: 0 });

    const before = (await call("GET", `/webhooks/${hook}`, { as: "owner", org })).json;
    const rotated = await call("POST", `/webhooks/${hook}/rotate-secret`, { as: "owner", org });
    expect(rotated.status).toBe(200);
    expect(rotated.json.endpoint.secretPrefix).toBe(rotated.json.secret.slice(0, 10));
    expect(rotated.json.endpoint.secretRotatedAt).not.toBeNull();
    expect(rotated.json.secret.slice(0, 10)).not.toBe(before.secretPrefix);

    const test = await call("POST", `/webhooks/${hook}/test`, {
      as: "owner",
      org,
      body: { event: "coupon.redeemed" },
    });
    expect(test.status, JSON.stringify(test.json)).toBe(202);
    expect(test.json).toMatchObject({
      endpointId: hook,
      event: "coupon.redeemed",
      status: "pending",
      attempt: 0,
      responseCode: null,
    });
    expect(JSON.parse(test.json.payload)).toMatchObject({
      id: test.json.id,
      type: "coupon.redeemed",
      organizationId: org,
      test: true,
      data: {},
    });
    const unavailable = await call("POST", `/webhooks/${hook}/test`, {
      as: "owner",
      org,
      body: { event: "customer.created" },
    });
    expect(unavailable.status).toBe(422);
    const deliveries = await call("GET", `/webhooks/${hook}/deliveries`, { as: "owner", org });
    expect(deliveries.json.items.map((d: any) => d.id)).toEqual([test.json.id]);

    const audit = await call("GET", "/audit-logs?category=integrations", { as: "owner", org });
    expect(audit.status, JSON.stringify(audit.json)).toBe(200);
    const summaries = audit.json.items.map((e: any) => e.summary);
    expect(summaries).toContain(
      "Rotated the signing secret for https://hooks.example.com/engage/v2",
    );
    expect(summaries).toContain("Created the API key Reporting");
  });

  it("fans domain events out to subscribed endpoints without personal data", async () => {
    const other = await call("POST", "/webhooks", {
      as: "owner",
      org,
      body: { url: "https://other.example.com/hook", events: ["campaign.published"] },
    });
    expect(other.status).toBe(201);

    await admin.query(
      `select public.engage_emit_event($1::uuid, 'visit.verified', 'visit', gen_random_uuid(),
         gen_random_uuid(), gen_random_uuid(), null,
         jsonb_build_object('checkpointId', gen_random_uuid(), 'method', 'qr', 'points', 10,
                            'verifiedBy', $2::uuid, 'visitDate', '2026-12-08'))`,
      [org, users.staff!.id],
    );
    const { rows: ev } = await admin.query<{ id: string }>(
      `select id from public.domain_events where organization_id = $1 and type = 'visit.verified'
       order by recorded_at desc limit 1`,
      [org],
    );
    const eventId = ev[0]!.id;
    const first = await admin.query("select public.engage_consume_webhooks($1) as applied", [
      eventId,
    ]);
    expect(first.rows[0].applied).toBe(true);
    const again = await admin.query("select public.engage_consume_webhooks($1) as applied", [
      eventId,
    ]);
    expect(again.rows[0].applied).toBe(false);

    const { rows } = await admin.query<{ endpoint_id: string; event: string; payload: string }>(
      "select endpoint_id, event, payload from public.webhook_deliveries where event_id = $1",
      [eventId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.endpoint_id).toBe(hook);
    expect(rows[0]!.event).toBe("checkpoint.verified");
    const body = JSON.parse(rows[0]!.payload);
    expect(body).toMatchObject({
      id: eventId,
      type: "checkpoint.verified",
      organizationId: org,
      data: { method: "qr", points: 10, visitDate: "2026-12-08" },
    });
    expect(body.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(rows[0]!.payload).not.toContain(users.staff!.id);
    expect(rows[0]!.payload).not.toContain("verifiedBy");
  });

  it("disables an endpoint after 20 failures in a row", async () => {
    await admin.query("update public.webhook_endpoints set failure_streak = 19 where id = $1", [
      hook,
    ]);
    const { rows } = await admin.query<{ id: string; attempt: number; secret: string }>(
      "select * from public.engage_webhook_claim(100, 30) where endpoint_id = $1",
      [hook],
    );
    expect(rows.length).toBe(2); // the test delivery and the fanned-out visit
    expect(rows[0]!.secret).toMatch(/^whsec_/);
    const outcome = await admin.query(
      "select public.engage_webhook_record($1, $2, false, 500, 120, 'HTTP 500', 6) as s",
      [rows[0]!.id, rows[0]!.attempt],
    );
    expect(outcome.rows[0].s).toBe("failed");
    const stale = await admin.query(
      "select public.engage_webhook_record($1, $2, true, 200, 10, null, 6) as s",
      [rows[0]!.id, rows[0]!.attempt],
    );
    expect(stale.rows[0].s).toBe("stale");

    const endpoint = (await call("GET", `/webhooks/${hook}`, { as: "owner", org })).json;
    expect(endpoint).toMatchObject({
      status: "disabled",
      autoDisabled: true,
      failureStreak: 20,
      lastDelivery: { status: expect.any(String) },
    });
    const statuses = (
      await call("GET", `/webhooks/${hook}/deliveries`, { as: "owner", org })
    ).json.items
      .map((d: any) => d.status)
      .sort();
    expect(statuses).toEqual(["failed", "not_sent"]);
  });

  it("deletes an endpoint with its history", async () => {
    const del = await call("DELETE", `/webhooks/${hook}`, { as: "ada", org });
    expect(del.status).toBe(200);
    expect(del.json.id).toBe(hook);
    expect((await call("GET", `/webhooks/${hook}`, { as: "owner", org })).status).toBe(404);
    const { rows } = await admin.query(
      "select 1 from public.webhook_deliveries where endpoint_id = $1",
      [hook],
    );
    expect(rows).toHaveLength(0);
  });
});

describe("limits", () => {
  it("allows 10 active keys and 5 endpoints per organisation", async () => {
    const { rows } = await admin.query<{ n: number }>(
      `select count(*)::int as n from public.api_keys
       where organization_id = $1 and revoked_at is null and expires_at > now()`,
      [org],
    );
    const made: string[] = [];
    for (let i = rows[0]!.n; i < 10; i += 1) made.push((await newKey("owner", ["qr:read"])).key.id);
    const over = await call("POST", "/api-keys", {
      as: "owner",
      org,
      body: { name: "One too many", scopes: ["qr:read"], expiresInDays: "30" },
    });
    expect(over.status).toBe(409);
    expect(over.json.error.code).toBe("API_KEY_LIMIT");
    await call("POST", `/api-keys/${made[0]}/revoke`, { as: "owner", org });
    await newKey("owner", ["qr:read"], "Replacement");

    const existing = (await call("GET", "/webhooks", { as: "owner", org })).json.items.length;
    for (let i = existing; i < 5; i += 1) {
      const res = await call("POST", "/webhooks", {
        as: "owner",
        org,
        body: { url: `https://hooks${i}.example.com/in`, events: ["reward.redeemed"] },
      });
      expect(res.status).toBe(201);
    }
    const sixth = await call("POST", "/webhooks", {
      as: "owner",
      org,
      body: { url: "https://six.example.com/in", events: ["reward.redeemed"] },
    });
    expect(sixth.status).toBe(409);
    expect(sixth.json.error.code).toBe("WEBHOOK_LIMIT");
  });
});
