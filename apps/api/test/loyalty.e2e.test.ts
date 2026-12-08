import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// Loyalty programme: settings, tiers worked out from the ledger, earning rules with daily caps,
// tier bonuses, tiers on the customer and counter screens, and point expiry.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
const KID = "test-key";
const WEB = "https://app.engage.test";
const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string, displayName = name) {
  const email = `${name}@loyalty.test`;
  const { rows } = await admin.query<{ id: string }>(
    `insert into auth.users (email, email_verified, profile)
     values ($1, true, jsonb_build_object('name', $2::text)) returning id`,
    [email, displayName],
  );
  users[name] = { id: rows[0]!.id, email };
}

async function call(
  method: "GET" | "POST" | "PUT",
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

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

let org: string;
let tea: string; // location of the business the clerk works at
let books: string; // location of another business
let campaignId: string;
let teaQr: string;
let booksQr: string;

async function requestVisit(customer: string, qr: string) {
  const res = await call("POST", "/visit-claims", { as: customer, body: { qrCode: qr } });
  expect(res.status, JSON.stringify(res.json)).toBe(201);
  return res.json.id as string;
}

async function customerId(name: string) {
  const { rows } = await admin.query<{ id: string; member_code: string }>(
    `select id, member_code from public.customers where organization_id = $1 and user_id = $2`,
    [org, users[name]!.id],
  );
  return rows[0]!;
}

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  const pair = await generateKeyPair("RS256", { extractable: true });
  signingKey = pair.privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256", use: "sig" };
  await createUser("owner", "Olivia Owner");
  await createUser("clerk", "Kiran Clerk");
  await createUser("asha", "Asha Menon");
  await createUser("ben", "Ben Thomas");
  await createUser("rival");

  const env = loadEnv({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DATABASE_URL: inject("apiUrl"),
    INSFORGE_URL: "https://insforge.test",
    WEB_APP_URL: WEB,
    SHORT_LINK_BASE_URL: "https://go.engage.test/q",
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
      body: { name: "Harbour Fair", slug: "harbour-fair" },
    })
  ).json.id;
  await call("POST", "/organizations", {
    as: "rival",
    body: { name: "Rival Loyalty", slug: "rival-loyalty" },
  });
  const place = async (name: string, slug: string) => {
    const b = await call("POST", "/businesses", { as: "owner", org, body: { name, slug } });
    const l = await call("POST", "/locations", {
      as: "owner",
      org,
      body: { businessId: b.json.id, name: `${name} stall`, timezone: "Asia/Kolkata" },
    });
    return { business: b.json.id as string, location: l.json.id as string };
  };
  const teaShop = await place("Chai Point", "chai-point-l");
  tea = teaShop.location;
  books = (await place("Book Nook", "book-nook-l")).location;
  await admin.query(
    `insert into public.business_members (organization_id, business_id, user_id, role)
     values ($1, $2, $3, 'business_staff')`,
    [org, teaShop.business, users.clerk!.id],
  );

  const campaign = await call("POST", "/campaigns", {
    as: "owner",
    org,
    body: {
      config: {
        schemaVersion: 1,
        objective: "footfall",
        type: "digital_passport",
        name: "Fair passport",
        audience: { scope: "everyone", requireMarketingConsent: false },
        rules: {
          startsAt: day(0),
          endsAt: day(7),
          maxParticipationsPerCustomer: 1,
          verification: "merchant_confirm",
        },
        locationIds: [tea, books],
        rewards: { pointsPerAction: 25, rewardIds: [] },
        branding: { headline: "Visit every stall", accentColor: "#4c1d95" },
      },
      publish: true,
    },
  });
  expect(campaign.status, JSON.stringify(campaign.json)).toBe(201);
  campaignId = campaign.json.id;
  const qr = async (locationId: string, checkpointName: string) =>
    (
      await call("POST", "/qr-codes", {
        as: "owner",
        org,
        body: {
          type: "checkpoint",
          label: checkpointName,
          campaignId,
          locationId,
          checkpointName,
          destination: { kind: "default" },
          style: { color: "#000000", ecc: "M" },
        },
      })
    ).json.code as string;
  teaQr = await qr(tea, "Chai counter");
  booksQr = await qr(books, "Book counter");
});

afterAll(async () => {
  await app?.close();
  await admin?.end();
});

const program = (over: Record<string, unknown> = {}) => ({
  name: "Harbour Passport",
  qualifyBy: "lifetime",
  expiry: { enabled: false, months: 12 },
  tiers: [
    { id: "bronze", name: "Bronze", threshold: 0, multiplier: 1, benefits: ["Welcome drink"] },
    { id: "silver", name: "Silver", threshold: 40, multiplier: 1.5, benefits: [] },
    { id: "gold", name: "Gold", threshold: 1000, multiplier: 2, benefits: [" ", "Free entry"] },
  ],
  rules: [
    { event: "verified_visit", enabled: true, points: 10, dailyCap: 15 },
    { event: "verified_purchase", enabled: false, points: 5, dailyCap: null },
    { event: "campaign_joined", enabled: true, points: 5, dailyCap: null },
  ],
  ...over,
});

async function ledger(name: string) {
  const c = await customerId(name);
  if (!c) return [];
  const { rows } = await admin.query<{ reason: string; delta: number; source: string }>(
    `select reason, delta, source from public.point_ledger
      where organization_id = $1 and customer_id = $2 order by created_at, id`,
    [org, c.id],
  );
  return rows;
}

describe("programme settings", () => {
  it("has no programme until one is saved", async () => {
    const res = await call("GET", "/loyalty/program", { as: "owner", org });
    expect(res.status).toBe(200);
    expect(res.json).toBeNull();
  });

  it("only lets reward managers change it, and hides it from other organisations", async () => {
    const put = await call("PUT", "/loyalty/program", { as: "clerk", org, body: program() });
    expect(put.status).toBe(403);
    expect((await call("GET", "/loyalty/program", { as: "rival", org })).status).toBe(404);
  });

  it("refuses rules the server can't pay out and tiers out of order", async () => {
    const purchases = await call("PUT", "/loyalty/program", {
      as: "owner",
      org,
      body: program({
        rules: [{ event: "verified_purchase", enabled: true, points: 5, dailyCap: null }],
      }),
    });
    expect(purchases.status).toBe(422);
    expect(purchases.json.error.code).toBe("RULE_NOT_AVAILABLE");

    const tiers = program().tiers;
    const order = await call("PUT", "/loyalty/program", {
      as: "owner",
      org,
      body: program({ tiers: [tiers[0], { ...tiers[1], threshold: 0 }, tiers[2]] }),
    });
    expect(order.status).toBe(400);
  });

  it("saves the programme and writes an audit entry", async () => {
    const res = await call("PUT", "/loyalty/program", { as: "owner", org, body: program() });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json).toMatchObject({
      name: "Harbour Passport",
      qualifyBy: "lifetime",
      expiry: { enabled: false, months: 12 },
      availableEvents: ["verified_visit", "campaign_joined"],
      stats: { members: 0, pointsIssued30d: 0, pointsSpent30d: 0, outstanding: 0 },
    });
    expect(res.json.tiers.map((t: { members: number }) => t.members)).toEqual([0, 0, 0]);
    expect(res.json.tiers[2].benefits).toEqual(["Free entry"]);
    expect(res.json.rules.map((r: { event: string }) => r.event)).toEqual([
      "verified_visit",
      "verified_purchase",
      "campaign_joined",
    ]);

    const audit = await call("GET", "/audit-logs?category=rewards", { as: "owner", org });
    expect(audit.json.items[0]).toMatchObject({
      action: "loyalty.created",
      summary: "Set up the loyalty programme Harbour Passport",
    });
  });
});

describe("earning", () => {
  it("pays the join rule once per campaign", async () => {
    const joined = await call("POST", `/campaigns/${campaignId}/join`, { as: "asha", body: {} });
    expect(joined.status, JSON.stringify(joined.json)).toBeLessThan(300);
    await call("POST", `/campaigns/${campaignId}/join`, { as: "asha", body: {} });
    expect(await ledger("asha")).toEqual([
      { reason: "loyalty_rule", delta: 5, source: expect.any(String) },
    ]);
  });

  it("pays the visit rule within its daily cap, and the tier bonus once a tier is reached", async () => {
    const first = await requestVisit("asha", teaQr);
    const ok1 = await call("POST", `/visit-claims/${first}/confirm`, { as: "clerk", org });
    expect(ok1.status, JSON.stringify(ok1.json)).toBe(200);
    const afterFirst = await ledger("asha");
    const checkpoint = afterFirst.find((l) => l.reason === "checkpoint_verified")!.delta;
    expect(checkpoint).toBe(25);
    expect(afterFirst.filter((l) => l.reason === "loyalty_rule").map((l) => l.delta)).toEqual([
      5, 10,
    ]);
    // Still Bronze (1x) when the visit was paid, so no bonus yet.
    expect(afterFirst.some((l) => l.reason === "tier_bonus")).toBe(false);

    const second = await requestVisit("asha", booksQr);
    const ok2 = await call("POST", `/visit-claims/${second}/confirm`, { as: "owner", org });
    expect(ok2.status, JSON.stringify(ok2.json)).toBe(200);
    const all = await ledger("asha");
    // The cap is 15 a day: 10, then 5.
    expect(all.filter((l) => l.reason === "loyalty_rule").map((l) => l.delta)).toEqual([5, 10, 5]);
    // Now Silver (5 + 25 + 10 = 40): 50% on top of the checkpoint points and the rule's 5.
    const bonus = all.filter((l) => l.reason === "tier_bonus");
    expect(bonus).toHaveLength(1);
    expect(bonus[0]!.delta).toBe(Math.floor((25 + 5) * 0.5));
  });

  it("pays nothing for a rule that is switched off", async () => {
    await call("PUT", "/loyalty/program", {
      as: "owner",
      org,
      body: program({
        rules: [{ event: "campaign_joined", enabled: false, points: 5, dailyCap: null }],
      }),
    });
    const joined = await call("POST", `/campaigns/${campaignId}/join`, { as: "ben", body: {} });
    expect(joined.status, JSON.stringify(joined.json)).toBeLessThan(300);
    expect(await ledger("ben")).toEqual([]);
    await call("PUT", "/loyalty/program", { as: "owner", org, body: program() });
  });
});

describe("tiers on staff screens", () => {
  it("shows the tier in the customer list, filter, detail and timeline", async () => {
    const asha = await customerId("asha");
    const silver = await call("GET", "/customers?tier=silver", { as: "owner", org });
    expect(silver.status, JSON.stringify(silver.json)).toBe(200);
    expect(silver.json.items.map((c: { id: string }) => c.id)).toEqual([asha!.id]);
    expect(silver.json.items[0].loyalty).toMatchObject({ tierId: "silver", tierName: "Silver" });
    expect((await call("GET", "/customers?tier=gold", { as: "owner", org })).json.items).toEqual(
      [],
    );

    const detail = await call("GET", `/customers/${asha!.id}`, { as: "owner", org });
    const earned = (await ledger("asha")).reduce((n, l) => n + l.delta, 0);
    expect(detail.json.nextTier).toEqual({ name: "Gold", pointsNeeded: 1000 - earned });

    const timeline = await call("GET", `/customers/${asha!.id}/timeline`, { as: "owner", org });
    expect(timeline.status, JSON.stringify(timeline.json)).toBe(200);
    const text = JSON.stringify(timeline.json);
    expect(text).toContain("Loyalty points");
    expect(text).toContain("Silver tier bonus");
  });

  it("shows the tier at the counter", async () => {
    const asha = await customerId("asha");
    const res = await call("GET", `/counter/members/${asha!.member_code}?locationId=${tea}`, {
      as: "clerk",
      org,
    });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json.tier).toBe("Silver");
  });

  it("counts members per tier and the points totals", async () => {
    const res = await call("GET", "/loyalty/program", { as: "owner", org });
    const members = Object.fromEntries(
      res.json.tiers.map((t: { id: string; members: number }) => [t.id, t.members]),
    );
    expect(members).toEqual({ bronze: 0, silver: 1, gold: 0 });
    const earned = (await ledger("asha")).reduce((n, l) => n + l.delta, 0);
    expect(res.json.stats).toMatchObject({
      members: 1,
      pointsIssued30d: earned,
      pointsSpent30d: 0,
      outstanding: earned,
    });
  });

  it("moves customers at once when a threshold changes", async () => {
    const tiers = program().tiers;
    await call("PUT", "/loyalty/program", {
      as: "owner",
      org,
      body: program({ tiers: [tiers[0], tiers[1], { ...tiers[2], threshold: 41 }] }),
    });
    const asha = await customerId("asha");
    const detail = await call("GET", `/customers/${asha!.id}`, { as: "owner", org });
    expect(detail.json.loyalty.tierName).toBe("Gold");
    expect(detail.json.nextTier).toBeNull();
    const audit = await call("GET", "/audit-logs?category=rewards", { as: "owner", org });
    expect(audit.json.items[0]).toMatchObject({ action: "loyalty.updated" });
    await call("PUT", "/loyalty/program", { as: "owner", org, body: program() });
  });
});

describe("expiry", () => {
  it("empties wallets with no activity for the programme's period, once", async () => {
    const asha = await customerId("asha");
    const expire = async () =>
      Number((await admin.query("select public.engage_expire_points() as n")).rows[0].n);
    await admin.query(
      `update public.point_ledger set created_at = now() - interval '5 months'
        where organization_id = $1 and customer_id = $2`,
      [org, asha!.id],
    );
    // Expiry off: nothing expires, however old.
    expect(await expire()).toBe(0);

    await call("PUT", "/loyalty/program", {
      as: "owner",
      org,
      body: program({ expiry: { enabled: true, months: 4 } }),
    });
    expect(await expire()).toBe(1);
    expect(await expire()).toBe(0);
    const rows = await ledger("asha");
    expect(rows[rows.length - 1]).toMatchObject({ reason: "expiry" });
    expect(rows.reduce((n, l) => n + l.delta, 0)).toBe(0);
    // Expiry doesn't lower the tier: earned points still count.
    const detail = await call("GET", `/customers/${asha!.id}`, { as: "owner", org });
    expect(detail.json.loyalty).toMatchObject({ balance: 0, tierName: "Silver" });
  });
});
