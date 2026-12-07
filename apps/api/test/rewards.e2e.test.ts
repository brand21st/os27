import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// M5 end to end: rewards catalogue, points from visits, claiming, staff redemption, cancelling
// and the ledger, through HTTP against real Postgres with the InsForge migrations and RLS.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
const KID = "test-key";
const WEB = "https://app.engage.test";
const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string, displayName = name) {
  const email = `${name}@m5.test`;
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

interface CallOptions {
  as?: string;
  org?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

async function call(method: "GET" | "POST" | "PUT" | "PATCH", url: string, o: CallOptions = {}) {
  const headers: Record<string, string> = { ...o.headers };
  if (o.as) headers.authorization = `Bearer ${await tokenFor(o.as)}`;
  if (o.org) headers["x-organization-id"] = o.org;
  const res = await app.inject({
    method,
    url: `/api/v1${url}`,
    headers,
    ...(o.body !== undefined && { payload: o.body as object }),
  });
  const json = res.body ? (res.json() as Record<string, any>) : {};
  return { status: res.statusCode, json, headers: res.headers };
}

const today = () => new Date().toISOString().slice(0, 10);
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

function campaignConfig(name: string, rewardIds: string[]) {
  return {
    schemaVersion: 1,
    objective: "footfall",
    type: "treasure_hunt",
    name,
    audience: { scope: "everyone", requireMarketingConsent: false },
    rules: {
      startsAt: today(),
      endsAt: inDays(7),
      maxParticipationsPerCustomer: 1,
      verification: "rotating_qr",
    },
    locationIds: [location],
    rewards: { pointsPerAction: 20, rewardIds },
    branding: { headline: "Find every stall", accentColor: "#4c1d95" },
  };
}

let org: string;
let otherOrg: string;
let location: string;

function reward(overrides: Record<string, unknown> = {}) {
  return {
    name: "Festival tote bag",
    description: "Collect at the stall",
    type: "physical_gift",
    pointsCost: 15,
    discount: null,
    pointsAmount: null,
    sponsor: null,
    fulfilment: "pickup",
    redeemAt: [location],
    total: 10,
    perCustomerLimit: 1,
    claimValidDays: 30,
    validFrom: null,
    validUntil: null,
    eligibility: {
      match: "all",
      rules: [{ type: "verified_visits", min: 1, days: null, refId: null }],
    },
    ...overrides,
  };
}

const anyRules = { match: "all", rules: [] };

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  const pair = await generateKeyPair("RS256", { extractable: true });
  signingKey = pair.privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256", use: "sig" };

  await createUser("organizer");
  await createUser("rival");
  await createUser("shopkeeper", "Sam Keeper");
  await createUser("sponsor");
  await createUser("priya", "Priya Sharma");
  await createUser("ravi", "Ravi Kumar");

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
      as: "organizer",
      body: { name: "Rewards Fest", slug: "rewards-fest" },
    })
  ).json.id;
  otherOrg = (
    await call("POST", "/organizations", { as: "rival", body: { name: "Rival", slug: "rival-m5" } })
  ).json.id;
  const business = await call("POST", "/businesses", {
    as: "organizer",
    org,
    body: { name: "Tote Stall", slug: "tote-stall" },
  });
  const loc = await call("POST", "/locations", {
    as: "organizer",
    org,
    body: { businessId: business.json.id, name: "Tote Stall, Market Lane", timezone: "UTC" },
  });
  location = loc.json.id;
  await admin.query(
    `insert into public.business_members (organization_id, business_id, user_id, role)
     values ($1, $2, $3, 'business_owner')`,
    [org, business.json.id, users.shopkeeper!.id],
  );
  await admin.query(
    `insert into public.org_members (organization_id, user_id, role) values ($1, $2, 'sponsor')`,
    [org, users.sponsor!.id],
  );
});

afterAll(async () => {
  await app?.close();
  await admin?.end();
});

async function activeReward(overrides: Record<string, unknown>) {
  const created = await call("POST", "/rewards", { as: "organizer", org, body: reward(overrides) });
  await call("POST", `/rewards/${created.json.id}/status`, {
    as: "organizer",
    org,
    body: { status: "active" },
  });
  return created.json.id as string;
}

describe("rewards end to end", () => {
  let rewardId: string;
  let campaignId: string;
  let claimToken: string;
  let staffCode: string;

  it("creates a reward as a draft and validates the form", async () => {
    const res = await call("POST", "/rewards", {
      as: "organizer",
      org,
      body: reward(),
      headers: { "idempotency-key": "create-tote-0001" },
    });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({
      name: "Festival tote bag",
      status: "draft",
      pointsCost: 15,
      redeemAt: [{ id: location, name: "Tote Stall, Market Lane" }],
      inventory: { total: 10, available: 10, reserved: 0, claimed: 0, redeemed: 0 },
      eligibility: {
        match: "all",
        rules: [{ type: "verified_visits", min: 1, days: null, refId: null, refName: null }],
      },
    });
    rewardId = res.json.id;

    const bad = await call("POST", "/rewards", {
      as: "organizer",
      org,
      body: reward({ name: "x", type: "discount_coupon", discount: null }),
    });
    expect(bad.status).toBe(400);
    const paths = bad.json.error.details.issues.map((i: { path: string }) => i.path);
    expect(paths).toEqual(expect.arrayContaining(["name", "discount"]));

    const unsupported = await call("POST", "/rewards", {
      as: "organizer",
      org,
      body: reward({
        eligibility: { match: "all", rules: [{ type: "loyalty_tier", refId: "gold" }] },
      }),
    });
    expect(unsupported.status).toBe(422);
    expect(unsupported.json.error.code).toBe("CONDITION_NOT_AVAILABLE");

    const foreign = await call("POST", "/rewards", {
      as: "organizer",
      org,
      body: reward({ redeemAt: ["00000000-0000-4000-8000-000000000000"] }),
    });
    expect(foreign.json.error.code).toBe("UNKNOWN_LOCATION");
  });

  it("limits the catalogue to reward managers", async () => {
    expect((await call("GET", "/rewards", { as: "sponsor", org })).status).toBe(403);
    const rival = await call("GET", `/rewards/${rewardId}`, { as: "rival", org: otherOrg });
    expect(rival.status).toBe(404);
    const list = await call("GET", "/rewards?status=draft&q=tote", { as: "organizer", org });
    expect(list.json.items.map((r: { id: string }) => r.id)).toEqual([rewardId]);
  });

  it("activates the reward and offers it in a published campaign", async () => {
    const active = await call("POST", `/rewards/${rewardId}/status`, {
      as: "organizer",
      org,
      body: { status: "active" },
    });
    expect(active.json.status).toBe("active");

    const unknown = await call("POST", "/campaigns", {
      as: "organizer",
      org,
      body: { config: campaignConfig("Bad rewards", ["nope"]), publish: true },
    });
    expect(unknown.status).toBe(422);
    expect(unknown.json.error.code).toBe("UNKNOWN_REWARD");

    const created = await call("POST", "/campaigns", {
      as: "organizer",
      org,
      body: { config: campaignConfig("Tote hunt", [rewardId]), publish: true },
    });
    expect(created.status).toBe(201);
    campaignId = created.json.id;

    const pub = await call("GET", `/public/campaigns/${campaignId}/rewards`);
    expect(pub.status).toBe(200);
    expect(pub.json.items).toHaveLength(1);
    expect(pub.json.items[0]).toMatchObject({
      id: rewardId,
      pointsCost: 15,
      available: 10,
      me: null,
    });

    const options = await call("GET", "/rewards/eligibility-options", { as: "organizer", org });
    expect(options.json.campaigns).toEqual(
      expect.arrayContaining([{ id: campaignId, name: "Tote hunt" }]),
    );
  });

  it("earns points from a verified visit and claims the reward", async () => {
    await call("POST", `/campaigns/${campaignId}/join`, { as: "priya", body: {} });
    const notYet = await call("POST", `/rewards/${rewardId}/claim`, { as: "priya" });
    expect(notYet.status).toBe(409);
    expect(notYet.json.error.code).toBe("NOT_ELIGIBLE");

    const checkpoints = await call("GET", `/campaigns/${campaignId}/checkpoints`, {
      as: "organizer",
      org,
    });
    const checkpointId = checkpoints.json.items[0].id;
    const token = await call("POST", `/checkpoints/${checkpointId}/tokens`, {
      as: "shopkeeper",
      org,
      body: {},
    });
    const visit = await call("POST", "/visits/verify", {
      as: "priya",
      body: { token: token.json.token },
    });
    expect(visit.json.points).toBe(20);

    const wallets = await call("GET", "/me/wallets", { as: "priya" });
    expect(wallets.json.items).toEqual([
      { organizationId: org, organizationName: "Rewards Fest", balance: 20, lifetimeEarned: 20 },
    ]);
    const mine = await call("GET", `/me/campaigns/${campaignId}/rewards`, { as: "priya" });
    expect(mine.json.items[0].me).toMatchObject({ eligible: true, claimed: 0, balance: 20 });

    const claim = await call("POST", `/rewards/${rewardId}/claim`, { as: "priya" });
    expect(claim.status).toBe(201);
    expect(claim.json).toMatchObject({
      claim: { rewardId, status: "claimed", pointsSpent: 15, organizationId: org },
      balance: 5,
    });
    expect(claim.json.staffCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(claim.json.redeemUrl).toBe(`${WEB}/r/${claim.json.redemptionToken}`);
    claimToken = claim.json.redemptionToken;
    staffCode = claim.json.staffCode;

    const twice = await call("POST", `/rewards/${rewardId}/claim`, { as: "priya" });
    expect(twice.json.error.code).toBe("CLAIM_LIMIT");

    const claims = await call("GET", "/me/reward-claims", { as: "priya" });
    expect(claims.json.items[0]).toMatchObject({ status: "claimed", staffCode });

    const ledger = await call("GET", `/me/wallets/${org}/ledger`, { as: "priya" });
    expect(ledger.json.items.map((e: { delta: number }) => e.delta)).toEqual([-15, 20]);
  });

  it("refuses a claim without enough points", async () => {
    const prize = await activeReward({ name: "Big prize", pointsCost: 500, eligibility: anyRules });
    await call("POST", `/campaigns/${campaignId}/join`, { as: "ravi", body: {} });
    const res = await call("POST", `/rewards/${prize}/claim`, { as: "ravi" });
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe("INSUFFICIENT_POINTS");
  });

  it("lets staff look up and redeem the claim exactly once", async () => {
    const lookup = await call("GET", `/redemptions/lookup?code=${staffCode.toLowerCase()}`, {
      as: "shopkeeper",
      org,
    });
    expect(lookup.status).toBe(200);
    expect(lookup.json).toMatchObject({
      customerLabel: "Priya S.",
      status: "claimed",
      reward: { id: rewardId, name: "Festival tote bag" },
      redeemAtLocationIds: [location],
    });

    const noPlace = await call("POST", "/redemptions", {
      as: "shopkeeper",
      org,
      body: { token: claimToken },
    });
    expect(noPlace.status).toBe(403);
    expect(noPlace.json.error.code).toBe("LOCATION_NOT_ALLOWED");

    const done = await call("POST", "/redemptions", {
      as: "shopkeeper",
      org,
      body: { token: claimToken, locationId: location },
    });
    expect(done.status).toBe(200);
    expect(done.json).toMatchObject({ status: "redeemed", method: "token_scan" });

    const again = await call("POST", "/redemptions", {
      as: "shopkeeper",
      org,
      body: { token: claimToken, locationId: location },
    });
    expect(again.status).toBe(409);
    expect(again.json.error.code).toBe("ALREADY_REDEEMED");

    const rival = await call("POST", "/redemptions", {
      as: "rival",
      org: otherOrg,
      body: { token: claimToken },
    });
    expect(rival.status).toBe(404);
  });

  it("reports claims, redemptions and the ledger to the dashboard", async () => {
    const claims = await call("GET", `/rewards/claims?rewardId=${rewardId}`, {
      as: "organizer",
      org,
    });
    expect(claims.json.total).toBe(1);
    expect(claims.json.items[0]).toMatchObject({
      customer: { label: "Priya S." },
      status: "redeemed",
      pointsSpent: 15,
      location: { id: location },
      verifiedBy: "Sam K.",
      method: "token_scan",
    });
    const here = await call("GET", `/rewards/redemptions?locationId=${location}`, {
      as: "organizer",
      org,
    });
    expect(here.json.total).toBe(1);
    const online = await call("GET", "/rewards/redemptions?locationId=online", {
      as: "organizer",
      org,
    });
    expect(online.json).toEqual({ items: [], total: 0 });

    const ledger = await call("GET", "/points/ledger?q=priya", { as: "organizer", org });
    expect(
      ledger.json.items.map((e: { delta: number; reason: string }) => [e.delta, e.reason]),
    ).toEqual([
      [-15, "reward_claim"],
      [20, "checkpoint_verified"],
    ]);
    const detail = await call("GET", `/rewards/${rewardId}`, { as: "organizer", org });
    expect(detail.json.inventory).toMatchObject({
      total: 10,
      available: 9,
      claimed: 0,
      redeemed: 1,
    });
  });

  it("adjusts points and cancels a claim with a refund", async () => {
    const ravi = await admin.query<{ id: string }>(
      "select id from public.customers where user_id = $1",
      [users.ravi!.id],
    );
    const adjusted = await call("POST", "/points/adjustments", {
      as: "organizer",
      org,
      body: { customerId: ravi.rows[0]!.id, delta: 30, note: "Helped at the gate" },
    });
    expect(adjusted.status).toBe(201);
    expect(adjusted.json.balance).toBe(30);

    const sticker = await activeReward({ name: "Sticker", pointsCost: 25, eligibility: anyRules });
    const claim = await call("POST", `/rewards/${sticker}/claim`, { as: "ravi" });
    expect(claim.json.balance).toBe(5);

    const staffTry = await call("POST", `/rewards/claims/${claim.json.claim.id}/cancel`, {
      as: "shopkeeper",
      org,
      body: { reason: "Not collected" },
    });
    expect(staffTry.status).toBe(403);
    const cancelled = await call("POST", `/rewards/claims/${claim.json.claim.id}/cancel`, {
      as: "organizer",
      org,
      body: { reason: "Not collected" },
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.json).toMatchObject({ status: "cancelled", cancelledReason: "Not collected" });
    const wallets = await call("GET", "/me/wallets", { as: "ravi" });
    expect(wallets.json.items[0].balance).toBe(30);
  });

  it("guards stock changes", async () => {
    const tooMany = await call("POST", `/rewards/${rewardId}/inventory`, {
      as: "organizer",
      org,
      body: { change: -10, reason: "Damaged" },
    });
    expect(tooMany.status).toBe(409);
    expect(tooMany.json.error.code).toBe("INVENTORY_BELOW_CLAIMED");
    const added = await call("POST", `/rewards/${rewardId}/inventory`, {
      as: "organizer",
      org,
      body: { change: 5, reason: "New delivery" },
    });
    expect(added.json.inventory).toMatchObject({ total: 15, available: 14 });
    const lower = await call("PATCH", `/rewards/${rewardId}`, {
      as: "organizer",
      org,
      body: reward({ total: 0 }),
    });
    expect(lower.json.error.code).toBe("INVENTORY_BELOW_CLAIMED");
  });
});
