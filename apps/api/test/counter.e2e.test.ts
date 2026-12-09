import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// Core loop, part 3: the counter. Staff confirm or turn down visit requests (with a reason
// the customer sees), check customers in by member code once a day, and hand over rewards.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
const KID = "test-key";
const WEB = "https://app.engage.test";
const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string, displayName = name) {
  const email = `${name}@counter.test`;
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
      body: { name: "Riverside Fair", slug: "riverside-fair" },
    })
  ).json.id;
  await call("POST", "/organizations", {
    as: "rival",
    body: { name: "Rival Fair", slug: "rival-fair" },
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
  const teaShop = await place("Chai Point", "chai-point");
  tea = teaShop.location;
  books = (await place("Book Nook", "book-nook")).location;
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

  for (const who of ["asha", "ben"]) {
    const joined = await call("POST", `/campaigns/${campaignId}/join`, { as: who, body: {} });
    expect(joined.status, JSON.stringify(joined.json)).toBeLessThan(300);
  }
});

afterAll(async () => {
  await app?.close();
  await admin?.end();
});

describe("visit queue", () => {
  let ashaClaim: string;
  let benClaim: string;

  it("shows waiting requests at the locations the staff member works at", async () => {
    ashaClaim = await requestVisit("asha", teaQr);
    benClaim = await requestVisit("ben", teaQr);
    await requestVisit("asha", booksQr);

    const clerk = await call("GET", "/counter/visits", { as: "clerk", org });
    expect(clerk.status).toBe(200);
    expect(clerk.json.items).toHaveLength(2);
    expect(clerk.json.items.find((v: { id: string }) => v.id === ashaClaim)).toMatchObject({
      code: expect.stringMatching(/^\d{4}$/),
      customer: { label: "Asha M." },
      campaign: { id: campaignId, name: "Fair passport" },
      checkpoint: "Chai counter",
      location: { id: tea, name: "Chai Point stall" },
      status: "pending",
      decidedAt: null,
      reason: null,
    });

    const owner = await call("GET", "/counter/visits", { as: "owner", org });
    expect(owner.json.items).toHaveLength(3);
    const filtered = await call("GET", `/counter/visits?locationId=${books}`, {
      as: "owner",
      org,
    });
    expect(filtered.json.items).toHaveLength(1);
  });

  it("confirms one and turns down another with a reason the customer sees", async () => {
    const ok = await call("POST", `/visit-claims/${ashaClaim}/confirm`, { as: "clerk", org });
    expect(ok.status).toBe(200);
    const no = await call("POST", `/visit-claims/${benClaim}/reject`, {
      as: "clerk",
      org,
      body: { reason: "No receipt shown" },
    });
    expect(no.status).toBe(200);
    expect(no.json).toMatchObject({ status: "rejected", reason: "No receipt shown" });

    const queue = await call("GET", "/counter/visits", { as: "clerk", org });
    const byId = Object.fromEntries(queue.json.items.map((v: { id: string }) => [v.id, v]));
    expect(byId[ashaClaim]).toMatchObject({ status: "confirmed", decidedBy: "Kiran Clerk" });
    expect(byId[benClaim]).toMatchObject({ status: "rejected", reason: "No receipt shown" });
  });

  it("validates the reason", async () => {
    const claim = await requestVisit("ben", teaQr);
    const res = await call("POST", `/visit-claims/${claim}/reject`, {
      as: "clerk",
      org,
      body: { reason: "x" },
    });
    expect(res.status).toBe(400);
  });

  it("keeps other businesses' requests away from the clerk", async () => {
    const queue = await call("GET", `/counter/visits?locationId=${books}`, { as: "clerk", org });
    expect(queue.json.items).toEqual([]);
  });
});

describe("check-ins", () => {
  it("every customer has a member code", async () => {
    const asha = await customerId("asha");
    expect(asha.member_code).toMatch(/^M-[A-HJ-NP-Z2-9]{6}$/);
  });

  it("looks a customer up by member code, however it's typed", async () => {
    const asha = await customerId("asha");
    const typed = asha.member_code.replace("-", "").toLowerCase();
    const res = await call("GET", `/counter/members/${typed}?locationId=${tea}`, {
      as: "clerk",
      org,
    });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json).toMatchObject({
      id: asha.id,
      label: "Asha M.",
      memberCode: asha.member_code,
      tier: null,
      points: 25,
      verifiedVisits: 1,
      checkedInToday: false,
    });
  });

  it("says when a code matches nobody", async () => {
    const res = await call("GET", `/counter/members/M-ZZZZZZ?locationId=${tea}`, {
      as: "clerk",
      org,
    });
    expect(res.status).toBe(404);
    expect(res.json.error.code).toBe("MEMBER_NOT_FOUND");
  });

  it("checks a customer in once per location per day", async () => {
    const asha = await customerId("asha");
    const first = await call("POST", "/counter/check-ins", {
      as: "clerk",
      org,
      body: { code: asha.member_code, locationId: tea },
    });
    expect(first.status, JSON.stringify(first.json)).toBe(201);
    expect(first.json).toMatchObject({ label: "Asha M.", customer: { id: asha.id } });

    const again = await call("POST", "/counter/check-ins", {
      as: "clerk",
      org,
      body: { code: asha.member_code, locationId: tea },
    });
    expect(again.status).toBe(409);
    expect(again.json.error).toMatchObject({
      code: "ALREADY_CHECKED_IN",
      message: "Asha M. already checked in here today.",
    });

    const looked = await call("GET", `/counter/members/${asha.member_code}?locationId=${tea}`, {
      as: "clerk",
      org,
    });
    expect(looked.json.checkedInToday).toBe(true);
  });

  it("only at locations the staff member works at", async () => {
    const asha = await customerId("asha");
    const res = await call("POST", "/counter/check-ins", {
      as: "clerk",
      org,
      body: { code: asha.member_code, locationId: books },
    });
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe("LOCATION_NOT_ALLOWED");
    expect(
      (
        await call("GET", `/counter/members/${asha.member_code}?locationId=${books}`, {
          as: "clerk",
          org,
        })
      ).status,
    ).toBe(403);
  });

  it("refuses a blocked customer", async () => {
    const ben = await customerId("ben");
    await admin.query(`update public.customers set status = 'blocked' where id = $1`, [ben.id]);
    const res = await call("POST", "/counter/check-ins", {
      as: "clerk",
      org,
      body: { code: ben.member_code, locationId: tea },
    });
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe("CUSTOMER_BLOCKED");
    await admin.query(`update public.customers set status = 'active' where id = $1`, [ben.id]);
  });

  it("is audited", async () => {
    const log = await call("GET", "/audit-logs", { as: "owner", org });
    const entry = log.json.items.find((i: { action: string }) => i.action === "check_in.recorded");
    expect(entry).toMatchObject({ actor: { name: "Kiran Clerk" }, category: "customers" });
  });
});

describe("pickups", () => {
  let code: string;
  let rewardId: string;

  beforeAll(async () => {
    const asha = await customerId("asha");
    const { rows } = await admin.query<{ id: string }>(
      `insert into public.rewards (organization_id, name, type, status, fulfilment)
       values ($1, 'Free chai', 'physical_gift', 'active', 'pickup') returning id`,
      [org],
    );
    rewardId = rows[0]!.id;
    await admin.query(
      `insert into public.reward_locations (organization_id, reward_id, location_id)
       values ($1, $2, $3)`,
      [org, rewardId, tea],
    );
    code = "CHA234";
    await admin.query(
      `insert into public.reward_claims
         (organization_id, reward_id, customer_id, status, staff_code, expires_at)
       values ($1, $2, $3, 'claimed', $4, now() + interval '7 days')`,
      [org, rewardId, asha.id, code],
    );
  });

  it("looks a pickup code up, with where it can be collected", async () => {
    const res = await call(
      "GET",
      `/redemptions/lookup?code=${code.toLowerCase()}&locationId=${tea}`,
      {
        as: "clerk",
        org,
      },
    );
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json).toMatchObject({
      code,
      claim: {
        reward: { id: rewardId, name: "Free chai", type: "physical_gift" },
        customer: { label: "Asha M." },
        status: "claimed",
        redeemedAt: null,
      },
      redeemAt: [{ id: tea, name: "Chai Point stall" }],
      problem: null,
    });
  });

  it("says where to collect it when staff are at the wrong place", async () => {
    const res = await call("GET", `/redemptions/lookup?code=${code}&locationId=${books}`, {
      as: "owner",
      org,
    });
    expect(res.json.problem).toBe("Collect this at Chai Point stall.");
  });

  it("hands it over once, then explains why it can't be used again", async () => {
    const redeemed = await call("POST", "/redemptions", {
      as: "clerk",
      org,
      body: { staffCode: code, locationId: tea },
    });
    expect(redeemed.status, JSON.stringify(redeemed.json)).toBe(200);

    const after = await call("GET", `/redemptions/lookup?code=${code}&locationId=${tea}`, {
      as: "clerk",
      org,
    });
    expect(after.status).toBe(200);
    expect(after.json.claim).toMatchObject({
      status: "redeemed",
      location: { id: tea, name: "Chai Point stall" },
      verifiedBy: "Kiran Clerk",
      method: "staff_code",
    });
    expect(after.json.problem).toMatch(/^Already handed over at Chai Point stall on /);
  });

  it("404s for a code that doesn't exist", async () => {
    const res = await call("GET", "/redemptions/lookup?code=ZZZ999", { as: "clerk", org });
    expect(res.status).toBe(404);
  });
});

describe("counter activity", () => {
  it("lists what happened at the counter today, newest first", async () => {
    const res = await call("GET", `/counter/activity?locationId=${tea}`, { as: "clerk", org });
    expect(res.status).toBe(200);
    const kinds = res.json.items.map((i: { kind: string }) => i.kind);
    expect(kinds[0]).toBe("redeemed");
    expect(new Set(kinds)).toEqual(
      new Set(["redeemed", "check_in", "visit_confirmed", "visit_rejected"]),
    );
    expect(res.json.items[0]).toMatchObject({
      summary: "Handed over Free chai to Asha M.",
      by: "Kiran Clerk",
      location: { id: tea, name: "Chai Point stall" },
    });
    const times = res.json.items.map((i: { at: string }) => i.at);
    expect([...times].sort().reverse()).toEqual(times);
  });

  it("is limited to the staff member's locations, and to the organisation", async () => {
    const res = await call("GET", `/counter/activity?locationId=${books}`, { as: "clerk", org });
    expect(res.json.items).toEqual([]);
    expect((await call("GET", "/counter/activity", { as: "rival", org })).status).toBe(404);
  });
});
