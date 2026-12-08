import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// Core loop, part 2: the customer list, profile, timeline and staff-recorded opt-outs.
// Contact details are masked; consent can only be withdrawn on a customer's behalf.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
const KID = "test-key";
const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string, displayName = name) {
  const email = `${name}@customers.test`;
  const { rows } = await admin.query<{ id: string }>(
    `insert into auth.users (email, email_verified, profile)
     values ($1, true, jsonb_build_object('name', $2::text)) returning id`,
    [email, displayName],
  );
  users[name] = { id: rows[0]!.id, email };
}

async function call(
  method: "GET" | "POST",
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
let otherOrg: string;
const c: Record<string, string> = {};

async function customer(
  key: string,
  values: { name?: string; email?: string; phone?: string; ageDays?: number; status?: string },
) {
  const { rows } = await admin.query<{ id: string }>(
    `insert into public.customers (organization_id, display_name, email, phone, status, created_at)
     values ($1, $2, $3, $4, $5, now() - make_interval(days => $6)) returning id`,
    [
      org,
      values.name ?? null,
      values.email ?? null,
      values.phone ?? null,
      values.status ?? "active",
      values.ageDays ?? 0,
    ],
  );
  c[key] = rows[0]!.id;
}

async function consent(key: string, purpose: string, status = "granted", source = "campaign_join") {
  await admin.query(
    `insert into public.consents (organization_id, customer_id, purpose, status, source, recorded_at)
     values ($1, $2, $3, $4, $5, now() - interval '1 hour')`,
    [org, c[key], purpose, status, source],
  );
}

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  const pair = await generateKeyPair("RS256", { extractable: true });
  signingKey = pair.privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256", use: "sig" };
  await createUser("owner", "Olivia Owner");
  await createUser("staff");
  await createUser("judge");
  await createUser("rival");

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

  org = (
    await call("POST", "/organizations", {
      as: "owner",
      body: { name: "Lantern Street", slug: "lantern-street" },
    })
  ).json.id;
  otherOrg = (
    await call("POST", "/organizations", {
      as: "rival",
      body: { name: "Rival Street", slug: "rival-street" },
    })
  ).json.id;
  const shop = (
    await call("POST", "/businesses", {
      as: "owner",
      org,
      body: { name: "Lantern Tea", slug: "lantern-tea", category: "Food", contact: {} },
    })
  ).json.id;
  for (const [who, body] of [
    ["staff", { role: "business_staff", businessId: shop }],
    ["judge", { role: "contest_judge" }],
  ] as const) {
    const invite = await call("POST", "/invitations", {
      as: "owner",
      org,
      body: { email: users[who]!.email, ...body },
    });
    await call("POST", "/invitations/accept", {
      as: who,
      body: { token: invite.json.acceptUrl.split("/").pop() },
    });
  }

  // Meera: new this week, reachable by email. Arjun: joined a month ago, nothing since.
  // Ravi: joined a month ago, earned points today. Nameless: new. Gone: erased.
  await customer("meera", {
    name: "Meera Krishnan",
    email: "Meera.K@mail.test",
    phone: "+91 98470 12345",
    ageDays: 2,
  });
  await customer("arjun", { name: "Arjun", ageDays: 40 });
  await customer("ravi", { name: "Ravi Varma", ageDays: 30 });
  await customer("nameless", {});
  await customer("gone", { name: "Erased Person", status: "erased" });
  await consent("meera", "terms");
  await consent("meera", "marketing_email");
  await consent("ravi", "marketing_sms");
  await consent("ravi", "marketing_sms", "withdrawn", "unsubscribe_link");

  const adjust = await call("POST", "/points/adjustments", {
    as: "owner",
    org,
    body: { customerId: c.ravi, delta: 120, note: "Welcome bonus at the counter" },
  });
  expect(adjust.status, JSON.stringify(adjust.json)).toBeLessThan(300);
});

afterAll(async () => {
  await app?.close();
  await admin?.end();
});

const ids = (res: { json: Record<string, any> }) =>
  res.json.items.map((i: { id: string }) => i.id) as string[];

describe("customer list", () => {
  it("lists customers with labels, activity, points and consent; never contact details", async () => {
    const res = await call("GET", "/customers", { as: "owner", org });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      page: 1,
      pageSize: 25,
      total: 4,
      totals: { customers: 4, members: 1, newThisWeek: 2, reachable: 1 },
    });
    const byId = Object.fromEntries(res.json.items.map((i: { id: string }) => [i.id, i]));
    expect(byId[c.meera!]).toMatchObject({
      label: "Meera K.",
      activity: "new",
      loyalty: null,
      consent: { email: true, sms: false, whatsapp: false },
      counts: { verifiedActions: 0, rewardsClaimed: 0, couponsRedeemed: 0 },
    });
    expect(byId[c.arjun!]).toMatchObject({ label: "Arjun", activity: "lapsed" });
    expect(byId[c.ravi!]).toMatchObject({
      label: "Ravi V.",
      activity: "active",
      loyalty: { tierId: null, tierName: null, balance: 120, earned: 120 },
      consent: { sms: false },
    });
    expect(byId[c.nameless!].label).toBe("Guest");
    expect(JSON.stringify(res.json)).not.toMatch(/mail\.test|98470|Erased/);
  });

  it("sorts by recent activity, joining date and points", async () => {
    const recent = await call("GET", "/customers?sort=recent", { as: "owner", org });
    expect(ids(recent).at(-1)).toBe(c.arjun);
    const joined = await call("GET", "/customers?sort=joined", { as: "owner", org });
    expect(ids(joined).slice(-2)).toEqual([c.ravi, c.arjun]);
    const balance = await call("GET", "/customers?sort=balance", { as: "owner", org });
    expect(ids(balance)[0]).toBe(c.ravi);
  });

  it.each([
    ["activity=new", ["meera", "nameless"]],
    ["activity=active", ["ravi"]],
    ["activity=lapsed", ["arjun"]],
    ["consent=reachable", ["meera"]],
    ["consent=unreachable", ["arjun", "ravi", "nameless"]],
    ["tier=none", ["meera", "arjun", "nameless"]],
    ["tier=gold", []],
    ["q=krish", ["meera"]],
    ["q=MEERA.K%40mail.test", ["meera"]],
    ["q=98470%2012345", ["meera"]],
    ["q=100%25", []],
  ])("filters %s", async (query, expected) => {
    const res = await call("GET", `/customers?${query}`, { as: "owner", org });
    expect(res.status).toBe(200);
    expect(new Set(ids(res))).toEqual(new Set(expected.map((k) => c[k])));
    expect(res.json.total).toBe(expected.length);
  });

  it("finds a customer by id", async () => {
    const res = await call("GET", `/customers?q=${c.ravi}`, { as: "owner", org });
    expect(ids(res)).toEqual([c.ravi]);
  });

  it("pages", async () => {
    const page2 = await call("GET", "/customers?sort=joined&pageSize=3&page=2", {
      as: "owner",
      org,
    });
    expect(page2.json).toMatchObject({ page: 2, pageSize: 3, total: 4 });
    expect(ids(page2)).toEqual([c.arjun]);
    const past = await call("GET", "/customers?pageSize=3&page=9", { as: "owner", org });
    expect(past.json).toMatchObject({ items: [], total: 4 });
  });

  it("is only for people who may read customers", async () => {
    expect((await call("GET", "/customers", { as: "staff", org })).status).toBe(403);
    expect((await call("GET", "/customers", { as: "judge", org })).status).toBe(403);
    expect((await call("GET", "/customers", { as: "rival", org })).status).toBe(404);
  });
});

describe("customer profile", () => {
  it("masks contact details and shows the consent history", async () => {
    const res = await call("GET", `/customers/${c.meera}`, { as: "owner", org });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      id: c.meera,
      label: "Meera K.",
      contact: { email: "M•••@mail.test", phone: "•••• •• 2345" },
      nextTier: null,
    });
    expect(res.json.consentHistory).toEqual([
      expect.objectContaining({ channel: "email", granted: true, source: "Campaign sign-up" }),
    ]);
  });

  it("404s for an erased customer or one in another organisation", async () => {
    expect((await call("GET", `/customers/${c.gone}`, { as: "owner", org })).status).toBe(404);
    expect(
      (await call("GET", `/customers/${c.meera}`, { as: "rival", org: otherOrg })).status,
    ).toBe(404);
  });

  it("shows a timeline of points and consent, newest first", async () => {
    const res = await call("GET", `/customers/${c.ravi}/timeline`, { as: "owner", org });
    expect(res.status).toBe(200);
    expect(res.json.items.map((i: { kind: string }) => i.kind)).toEqual([
      "points_adjusted",
      "consent",
      "consent",
    ]);
    expect(res.json.items[0]).toMatchObject({ title: "Points adjusted by staff", points: 120 });
    expect(
      res.json.items
        .slice(1)
        .map((i: { title: string }) => i.title)
        .sort(),
    ).toEqual(["Opted in to SMS", "Opted out of SMS"]);
  });
});

describe("withdrawing consent", () => {
  it("records an opt-out on the customer's behalf, once", async () => {
    const res = await call("POST", `/customers/${c.meera}/consent/withdraw`, {
      as: "owner",
      org,
      body: { channel: "email", note: "Asked at the counter" },
    });
    expect(res.status).toBe(200);
    expect(res.json.consent.email).toBe(false);
    expect(res.json.consentHistory[0]).toMatchObject({
      channel: "email",
      granted: false,
      source: "Recorded by Olivia Owner",
    });

    const again = await call("POST", `/customers/${c.meera}/consent/withdraw`, {
      as: "owner",
      org,
      body: { channel: "email", note: "Asked at the counter" },
    });
    expect(again.json.consentHistory).toHaveLength(2);
  });

  it("is audited under customers, with the note", async () => {
    const log = await call("GET", "/audit-logs?category=customers", { as: "owner", org });
    const entry = log.json.items.find((i: { action: string }) => i.action === "consent.withdrawn");
    expect(entry).toMatchObject({
      category: "customers",
      target: { type: "customer", id: c.meera, name: "Meera K." },
      actor: { name: "Olivia Owner" },
    });
  });

  it("validates the channel and asks for a note", async () => {
    for (const body of [
      { channel: "pigeon", note: "Asked at the counter" },
      { channel: "sms", note: "" },
    ]) {
      expect(
        (await call("POST", `/customers/${c.ravi}/consent/withdraw`, { as: "owner", org, body }))
          .status,
      ).toBe(400);
    }
  });

  it("needs customers.manage", async () => {
    const res = await call("POST", `/customers/${c.ravi}/consent/withdraw`, {
      as: "staff",
      org,
      body: { channel: "sms", note: "Asked at the counter" },
    });
    expect(res.status).toBe(403);
  });
});
