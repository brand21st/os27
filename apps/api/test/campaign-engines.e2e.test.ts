import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// Campaign engines end to end: loyalty, coupon, scan & win and spin & win campaigns are
// created, published and played through HTTP against real Postgres with the InsForge
// migrations and RLS.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
const KID = "test-key";
const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string, displayName = name) {
  const email = `${name}@engines.test`;
  const { rows } = await admin.query<{ id: string }>(
    `insert into auth.users (email, email_verified, profile)
     values ($1, true, jsonb_build_object('name', $2::text)) returning id`,
    [email, displayName],
  );
  users[name] = { id: rows[0]!.id, email };
}

function tokenFor(name: string) {
  const user = users[name]!;
  return new SignJWT({ email: user.email, role: "authenticated" })
    .setProtectedHeader({ alg: "RS256", kid: KID })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(signingKey);
}

async function call(
  method: "GET" | "POST" | "PUT" | "PATCH",
  url: string,
  o: { as?: string; org?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = {};
  if (o.as) headers.authorization = `Bearer ${await tokenFor(o.as)}`;
  if (o.org) headers["x-organization-id"] = o.org;
  const res = await app.inject({
    method,
    url: `/api/v1${url}`,
    headers,
    ...(o.body !== undefined && { payload: o.body as object }),
  });
  const json = res.body ? (res.json() as Record<string, any>) : {};
  return { status: res.statusCode, json };
}

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

function config(type: string, name: string, over: { max?: number; points?: number } = {}) {
  return {
    schemaVersion: 1,
    objective: "repeat",
    type,
    name,
    audience: { scope: "everyone", requireMarketingConsent: false },
    rules: {
      startsAt: day(0),
      endsAt: day(7),
      maxParticipationsPerCustomer: over.max ?? 3,
      verification: "rotating_qr",
    },
    locationIds: [location],
    rewards: { pointsPerAction: over.points ?? 10, rewardIds: [] },
    branding: { headline: "Come back soon", accentColor: "#4c1d95" },
  };
}

function reward(name: string, total: number | null) {
  return {
    name,
    description: "Collect at the counter",
    type: "physical_gift",
    pointsCost: 0,
    discount: null,
    pointsAmount: null,
    sponsor: null,
    fulfilment: "pickup",
    redeemAt: [location],
    total,
    perCustomerLimit: 1,
    claimValidDays: 30,
    validFrom: null,
    validUntil: null,
    eligibility: { match: "all", rules: [] },
  };
}

let org: string;
let business: string;
let location: string;

async function activeReward(name: string, total: number | null) {
  const created = await call("POST", "/rewards", { as: "owner", org, body: reward(name, total) });
  expect(created.status, JSON.stringify(created.json)).toBe(201);
  await call("POST", `/rewards/${created.json.id}/status`, {
    as: "owner",
    org,
    body: { status: "active" },
  });
  return created.json.id as string;
}

async function createCampaign(type: string, name: string, over = {}) {
  const res = await call("POST", "/campaigns", {
    as: "owner",
    org,
    body: { config: config(type, name, over) },
  });
  expect(res.status, JSON.stringify(res.json)).toBe(201);
  return res.json.id as string;
}

const publish = (id: string) => call("POST", `/campaigns/${id}/publish`, { as: "owner", org });

/** Staff shows a rotating code; the customer scans it. */
async function verifyVisit(campaignId: string, as: string) {
  const cps = await call("GET", `/campaigns/${campaignId}/checkpoints`, { as: "owner", org });
  const token = await call("POST", `/checkpoints/${cps.json.items[0].id}/tokens`, {
    as: "owner",
    org,
    body: { ttlSeconds: 60 },
  });
  return call("POST", "/visits/verify", { as, body: { token: token.json.token } });
}

/** Moves the customer's visits in a campaign to yesterday, so today's limit resets. */
const backdateVisits = (campaignId: string) =>
  admin.query(
    `update public.visits set visit_date = visit_date - 1, verified_at = verified_at - interval '1 day'
     where campaign_id = $1`,
    [campaignId],
  );

const join = (campaignId: string, as: string) =>
  call("POST", `/campaigns/${campaignId}/join`, { as, body: {} });

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  const pair = await generateKeyPair("RS256", { extractable: true });
  signingKey = pair.privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256", use: "sig" };

  for (const name of ["owner", "asha", "ben", "chen", "dev"]) await createUser(name);

  const env = loadEnv({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DATABASE_URL: inject("apiUrl"),
    INSFORGE_URL: "https://insforge.test",
    WEB_APP_URL: "https://app.engage.test",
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
      body: { name: "Engine Bazaar", slug: "engine-bazaar" },
    })
  ).json.id;
  business = (
    await call("POST", "/businesses", {
      as: "owner",
      org,
      body: { name: "Corner Cafe", slug: "corner-cafe" },
    })
  ).json.id;
  location = (
    await call("POST", "/locations", {
      as: "owner",
      org,
      body: { businessId: business, name: "Corner Cafe, High St", timezone: "UTC" },
    })
  ).json.id;
});

afterAll(async () => {
  await app?.close();
  await admin?.end();
});

describe("loyalty campaigns", () => {
  let campaignId: string;

  it("publishes and pays points on every verified visit, a day apart, up to the limit", async () => {
    campaignId = await createCampaign("loyalty", "Cafe regulars", { max: 2, points: 15 });
    const pub = await publish(campaignId);
    expect(pub.status, JSON.stringify(pub.json)).toBe(200);
    expect(pub.json.status).toBe("active");

    expect((await join(campaignId, "asha")).status).toBe(200);
    const first = await verifyVisit(campaignId, "asha");
    expect(first.status, JSON.stringify(first.json)).toBe(200);
    expect(first.json.points).toBe(15);

    const sameDay = await verifyVisit(campaignId, "asha");
    expect(sameDay.json.error.code).toBe("ALREADY_VERIFIED_TODAY");

    await backdateVisits(campaignId);
    expect((await verifyVisit(campaignId, "asha")).status).toBe(200);

    await backdateVisits(campaignId);
    const third = await verifyVisit(campaignId, "asha");
    expect(third.status).toBe(409);
    expect(third.json.error.code).toBe("VISIT_LIMIT");

    const wallets = await call("GET", "/me/wallets", { as: "asha" });
    expect(wallets.json.items[0]).toMatchObject({ organizationId: org, balance: 30 });
  });
});

describe("coupon campaigns", () => {
  let campaignId: string;
  let single: string;

  it("won't go live without a linked coupon that has codes left", async () => {
    campaignId = await createCampaign("coupon", "Weekend coupons");
    const res = await publish(campaignId);
    expect(res.status).toBe(422);
    expect(res.json.error.code).toBe("COUPON_REQUIRED");
  });

  it("hands each participant one single-use code and the shared code, once", async () => {
    const coupon = (over: Record<string, unknown>) =>
      call("POST", "/coupons", {
        as: "owner",
        org,
        body: {
          name: "₹40 off",
          kind: "single_use",
          code: "WKND",
          quantity: 2,
          discount: { kind: "amount", value: 40, minSpend: null },
          businessIds: null,
          campaignId,
          validFrom: null,
          validUntil: day(30),
          usageLimit: null,
          perCustomer: 1,
          ...over,
        },
      });
    const s = await coupon({});
    expect(s.status, JSON.stringify(s.json)).toBe(201);
    single = s.json.id;
    const shared = await coupon({
      name: "10% off",
      kind: "shared",
      code: "TENOFF",
      quantity: null,
      discount: { kind: "percent", value: 10, minSpend: null },
    });
    expect(shared.status, JSON.stringify(shared.json)).toBe(201);
    expect((await publish(campaignId)).status).toBe(200);

    const notJoined = await call("POST", `/me/campaigns/${campaignId}/coupons`, { as: "ben" });
    expect(notJoined.json.error.code).toBe("NOT_JOINED");

    await join(campaignId, "ben");
    const mine = await call("POST", `/me/campaigns/${campaignId}/coupons`, { as: "ben" });
    expect(mine.status, JSON.stringify(mine.json)).toBe(200);
    expect(mine.json.items).toHaveLength(2);
    const [benSingle, benShared] = mine.json.items;
    expect(benSingle).toMatchObject({
      couponId: single,
      kind: "single_use",
      redeemed: false,
      soldOut: false,
      discount: { kind: "amount", value: 40, minSpend: null },
    });
    expect(benSingle.code).toMatch(/^WKND-/);
    expect(benShared).toMatchObject({ kind: "shared", code: "TENOFF" });

    const again = await call("POST", `/me/campaigns/${campaignId}/coupons`, { as: "ben" });
    expect(again.json.items[0].code).toBe(benSingle.code);

    await join(campaignId, "chen");
    const chen = await call("POST", `/me/campaigns/${campaignId}/coupons`, { as: "chen" });
    expect(chen.json.items[0].code).toMatch(/^WKND-/);
    expect(chen.json.items[0].code).not.toBe(benSingle.code);

    // Two codes, two people: the third gets none.
    await join(campaignId, "dev");
    const dev = await call("POST", `/me/campaigns/${campaignId}/coupons`, { as: "dev" });
    expect(dev.json.items[0]).toMatchObject({ couponId: single, code: null, soldOut: true });
    expect(dev.json.items[1]).toMatchObject({ code: "TENOFF", soldOut: false });

    // The handed-out code works at the counter and then shows as used.
    const redeem = await call("POST", "/counter/coupon-redemptions", {
      as: "owner",
      org,
      body: { code: benSingle.code, locationId: location },
    });
    expect(redeem.status, JSON.stringify(redeem.json)).toBeLessThan(300);
    const after = await call("POST", `/me/campaigns/${campaignId}/coupons`, { as: "ben" });
    expect(after.json.items[0]).toMatchObject({ code: benSingle.code, redeemed: true });
  });

  it("is only for coupon campaigns", async () => {
    const loyalty = await call("GET", "/campaigns?q=Cafe%20regulars", { as: "owner", org });
    const res = await call("POST", `/me/campaigns/${loyalty.json.items[0].id}/coupons`, {
      as: "asha",
    });
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe("WRONG_CAMPAIGN_TYPE");
  });
});

describe.each(["scan_and_win", "spin_and_win"])("%s campaigns", (type) => {
  let campaignId: string;
  let tote: string;
  let mug: string;
  const player = type === "scan_and_win" ? "asha" : "ben";

  it("needs prizes before going live, and checks the prize table", async () => {
    campaignId = await createCampaign(type, `Lucky ${type}`, { max: 5, points: 0 });
    const res = await publish(campaignId);
    expect(res.status).toBe(422);
    expect(res.json.error.code).toBe("PRIZES_REQUIRED");

    tote = await activeReward(`Tote ${type}`, null);
    mug = await activeReward(`Mug ${type}`, 1);

    const tooMuch = await call("PUT", `/campaigns/${campaignId}/prizes`, {
      as: "owner",
      org,
      body: {
        prizes: [
          { rewardId: tote, label: "Tote", chancePercent: 60 },
          { rewardId: mug, label: "Mug", chancePercent: 50 },
        ],
      },
    });
    expect(tooMuch.status).toBe(400);

    const unknown = await call("PUT", `/campaigns/${campaignId}/prizes`, {
      as: "owner",
      org,
      body: { prizes: [{ rewardId: crypto.randomUUID(), label: "Ghost", chancePercent: 5 }] },
    });
    expect(unknown.json.error.code).toBe("UNKNOWN_REWARD");
  });

  it("draws on the server, one play per verified visit, and respects stock", async () => {
    // A certain win while the mug lasts (quantity 1), then nothing.
    const set = await call("PUT", `/campaigns/${campaignId}/prizes`, {
      as: "owner",
      org,
      body: { prizes: [{ rewardId: mug, label: "Mug", chancePercent: 100, quantity: 1 }] },
    });
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    expect(set.json.items).toEqual([
      expect.objectContaining({ label: "Mug", chancePercent: 100, quantity: 1, remaining: 1 }),
    ]);
    expect((await publish(campaignId)).status).toBe(200);
    await join(campaignId, player);

    const none = await call("POST", `/me/campaigns/${campaignId}/plays`, { as: player });
    expect(none.status).toBe(409);
    expect(none.json.error.code).toBe("NO_PLAYS_LEFT");

    expect((await verifyVisit(campaignId, player)).status).toBe(200);
    const state = await call("GET", `/me/campaigns/${campaignId}/instant-win`, { as: player });
    expect(state.json).toMatchObject({ playsLeft: 1, prizes: [{ label: "Mug" }], plays: [] });

    const win = await call("POST", `/me/campaigns/${campaignId}/plays`, { as: player });
    expect(win.status, JSON.stringify(win.json)).toBe(200);
    expect(win.json).toMatchObject({
      won: true,
      prize: { label: "Mug" },
      claim: { status: "claimed", reward: { id: mug } },
      playsLeft: 0,
    });
    expect(win.json.claim.staffCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);

    // The prize is a real reward claim, at no points cost.
    const claims = await call("GET", "/me/reward-claims", { as: player });
    expect(JSON.stringify(claims.json)).toContain(win.json.claim.id);

    await backdateVisits(campaignId);
    expect((await verifyVisit(campaignId, player)).status).toBe(200);
    const lose = await call("POST", `/me/campaigns/${campaignId}/plays`, { as: player });
    expect(lose.json).toMatchObject({ won: false, prize: null, claim: null, playsLeft: 0 });

    const prizes = await call("GET", `/campaigns/${campaignId}/prizes`, { as: "owner", org });
    expect(prizes.json.items[0]).toMatchObject({ awarded: 1, remaining: 0 });
    const history = await call("GET", `/me/campaigns/${campaignId}/instant-win`, { as: player });
    expect(history.json.plays.map((p: { won: boolean }) => p.won)).toEqual([false, true]);
  });

  it("keeps awarded counts when the table is edited, and copies prizes on duplicate", async () => {
    const current = await call("GET", `/campaigns/${campaignId}/prizes`, { as: "owner", org });
    const mugId = current.json.items[0].id;
    const low = await call("PUT", `/campaigns/${campaignId}/prizes`, {
      as: "owner",
      org,
      body: {
        prizes: [{ id: mugId, rewardId: mug, label: "Mug", chancePercent: 10, quantity: 0 }],
      },
    });
    expect(low.status).toBe(400);

    const edit = await call("PUT", `/campaigns/${campaignId}/prizes`, {
      as: "owner",
      org,
      body: {
        prizes: [
          { rewardId: tote, label: "Tote", chancePercent: 12.5 },
          { id: mugId, rewardId: mug, label: "Big mug", chancePercent: 2, quantity: 3 },
        ],
      },
    });
    expect(edit.status, JSON.stringify(edit.json)).toBe(200);
    expect(edit.json.items).toEqual([
      expect.objectContaining({ label: "Tote", chancePercent: 12.5, quantity: null }),
      expect.objectContaining({ id: mugId, label: "Big mug", awarded: 1, remaining: 2 }),
    ]);

    const copy = await call("POST", `/campaigns/${campaignId}/duplicate`, { as: "owner", org });
    const copied = await call("GET", `/campaigns/${copy.json.id}/prizes`, { as: "owner", org });
    expect(copied.json.items.map((p: { label: string; awarded: number }) => p)).toEqual([
      expect.objectContaining({ label: "Tote", awarded: 0 }),
      expect.objectContaining({ label: "Big mug", awarded: 0 }),
    ]);
  });
});

describe("prizes on other campaign types", () => {
  it("are refused", async () => {
    const id = await createCampaign("loyalty", "No prizes here");
    const res = await call("PUT", `/campaigns/${id}/prizes`, {
      as: "owner",
      org,
      body: { prizes: [] },
    });
    expect(res.status).toBe(422);
    expect(res.json.error.code).toBe("WRONG_CAMPAIGN_TYPE");
  });
});
