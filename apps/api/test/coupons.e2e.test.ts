import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// Coupons: shared and single-use codes, created by managers and accepted at the counter.
// Each use is recorded once, limits hold under concurrency, and uses show up in stats,
// customer history and the counter's activity.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
const KID = "test-key";
const WEB = "https://app.engage.test";
const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string, displayName = name) {
  const email = `${name}@coupons.test`;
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
let teaBiz: string;
let booksBiz: string;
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
      body: { name: "Lantern Fair", slug: "lantern-fair" },
    })
  ).json.id;
  await call("POST", "/organizations", {
    as: "rival",
    body: { name: "Rival Coupons", slug: "rival-coupons" },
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
  const teaShop = await place("Chai Point", "chai-point-c");
  teaBiz = teaShop.business;
  tea = teaShop.location;
  const bookShop = await place("Book Nook", "book-nook-c");
  books = bookShop.location;
  booksBiz = bookShop.business;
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

const coupon = (over: Record<string, unknown> = {}) => ({
  name: "₹50 off chai",
  kind: "single_use",
  code: "CHAI",
  quantity: 5,
  discount: { kind: "amount", value: 50, minSpend: 200 },
  businessIds: [teaBiz],
  campaignId,
  validFrom: null,
  validUntil: day(30),
  usageLimit: null,
  perCustomer: 1,
  ...over,
});

const memberCode = async (name: string) => (await customerId(name)).member_code;

async function codesOf(id: string, query = "") {
  const res = await call("GET", `/coupons/${id}/codes${query}`, { as: "owner", org });
  expect(res.status, JSON.stringify(res.json)).toBe(200);
  return res.json as { items: { code: string; status: string }[]; total: number };
}

const redeem = (
  as: string,
  body: { code: string; locationId: string; memberCode?: string | null },
) => call("POST", "/counter/coupon-redemptions", { as, org, body });

let single: string; // single-use coupon id
let shared: string; // shared coupon id
let chaiCodes: string[];

describe("managing coupons", () => {
  it("only lets reward managers create coupons, and hides them from other organisations", async () => {
    expect((await call("POST", "/coupons", { as: "clerk", org, body: coupon() })).status).toBe(403);
    expect((await call("GET", "/coupons", { as: "rival", org })).status).toBe(404);
  });

  it("checks the form", async () => {
    const percent = await call("POST", "/coupons", {
      as: "owner",
      org,
      body: coupon({ discount: { kind: "percent", value: 120, minSpend: null } }),
    });
    expect(percent.status).toBe(400);
    const noQuantity = await call("POST", "/coupons", {
      as: "owner",
      org,
      body: coupon({ quantity: null }),
    });
    expect(noQuantity.status).toBe(400);
    const otherOrgBusiness = await call("POST", "/coupons", {
      as: "owner",
      org,
      body: coupon({ businessIds: ["00000000-0000-4000-8000-000000000000"] }),
    });
    expect(otherOrgBusiness.status).toBe(422);
    expect(otherOrgBusiness.json.error.code).toBe("UNKNOWN_BUSINESS");
  });

  it("creates single-use codes from a prefix", async () => {
    const res = await call("POST", "/coupons", { as: "owner", org, body: coupon() });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    single = res.json.id;
    expect(res.json).toMatchObject({
      name: "₹50 off chai",
      kind: "single_use",
      code: "CHAI",
      source: { kind: "manual" },
      discount: { kind: "amount", value: 50, minSpend: 200 },
      businesses: [{ id: teaBiz, name: "Chai Point" }],
      campaign: { id: campaignId, name: "Fair passport" },
      status: "active",
      validUntil: day(30),
      usageLimit: null,
      perCustomer: 1,
      stats: { issued: 5, redeemed: 0, expired: 0 },
    });
    const codes = await codesOf(single);
    expect(codes.total).toBe(5);
    chaiCodes = codes.items.map((c) => c.code);
    for (const c of chaiCodes) expect(c).toMatch(/^CHAI-[A-HJ-NP-Z2-9]{6}$/);
    expect(new Set(chaiCodes).size).toBe(5);

    const audit = await call("GET", "/audit-logs?category=rewards", { as: "owner", org });
    expect(audit.json.items[0]).toMatchObject({
      action: "coupon.created",
      summary: "Created the coupon ₹50 off chai",
    });
  });

  it("refuses a code that's already in use", async () => {
    const res = await call("POST", "/coupons", {
      as: "owner",
      org,
      body: coupon({ code: "chai" }),
    });
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe("CODE_TAKEN");
  });

  it("adds more codes", async () => {
    const res = await call("POST", `/coupons/${single}/codes`, {
      as: "owner",
      org,
      body: { quantity: 3 },
    });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    expect(res.json.stats.issued).toBe(8);
    chaiCodes = (await codesOf(single)).items.map((c) => c.code);
  });

  it("creates a shared code", async () => {
    const res = await call("POST", "/coupons", {
      as: "owner",
      org,
      body: coupon({
        name: "Fair week 10%",
        kind: "shared",
        code: "FAIR10",
        quantity: null,
        discount: { kind: "percent", value: 10, minSpend: null },
        businessIds: null,
        campaignId: null,
        validUntil: null,
        usageLimit: 2,
        perCustomer: 1,
      }),
    });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    shared = res.json.id;
    expect(res.json).toMatchObject({
      kind: "shared",
      businesses: "all",
      campaign: null,
      usageLimit: 2,
      stats: { issued: 0, redeemed: 0, expired: 0 },
    });
    const more = await call("POST", `/coupons/${shared}/codes`, {
      as: "owner",
      org,
      body: { quantity: 3 },
    });
    expect(more.status).toBe(409);
    expect(more.json.error.code).toBe("COUPON_NOT_SINGLE_USE");
  });

  it("lists and filters coupons", async () => {
    const all = await call("GET", "/coupons", { as: "owner", org });
    expect(all.json.items.map((c: { code: string }) => c.code)).toEqual(["FAIR10", "CHAI"]);
    const q = await call("GET", "/coupons?q=fair&kind=shared", { as: "owner", org });
    expect(q.json.items.map((c: { id: string }) => c.id)).toEqual([shared]);
    const fromRewards = await call("GET", "/coupons?kind=reward", { as: "owner", org });
    expect(fromRewards.json.items).toEqual([]);
  });
});

describe("the counter", () => {
  it("looks a code up and says where it can't be used", async () => {
    const here = await call("GET", `/counter/coupons/${chaiCodes[0]}?locationId=${tea}`, {
      as: "clerk",
      org,
    });
    expect(here.status, JSON.stringify(here.json)).toBe(200);
    expect(here.json).toMatchObject({
      code: chaiCodes[0],
      coupon: {
        id: single,
        name: "₹50 off chai",
        kind: "single_use",
        discount: { kind: "amount", value: 50, minSpend: 200 },
      },
      needsMember: false,
      usesLeft: null,
      problem: null,
    });
    const lower = await call(
      "GET",
      `/counter/coupons/${chaiCodes[0]!.toLowerCase()}?locationId=${tea}`,
      { as: "clerk", org },
    );
    expect(lower.json.coupon.id).toBe(single);

    const elsewhere = await call("GET", `/counter/coupons/${chaiCodes[0]}?locationId=${books}`, {
      as: "owner",
      org,
    });
    expect(elsewhere.json.problem).toBe("This coupon isn't valid at this business.");

    // The clerk only works at the tea stall.
    const notTheirs = await call("GET", `/counter/coupons/${chaiCodes[0]}?locationId=${books}`, {
      as: "clerk",
      org,
    });
    expect(notTheirs.status).toBe(403);
    const unknown = await call("GET", `/counter/coupons/NOPE-123?locationId=${tea}`, {
      as: "clerk",
      org,
    });
    expect(unknown.status).toBe(404);
    expect(unknown.json.error.code).toBe("COUPON_NOT_FOUND");
  });

  it("accepts a single-use code once", async () => {
    const first = await redeem("clerk", {
      code: chaiCodes[0]!,
      locationId: tea,
      memberCode: await memberCode("asha"),
    });
    expect(first.status, JSON.stringify(first.json)).toBe(201);
    expect(first.json).toMatchObject({ coupon: { id: single, name: "₹50 off chai" } });

    const again = await redeem("clerk", { code: chaiCodes[0]!, locationId: tea });
    expect(again.status).toBe(409);
    expect(again.json.error.code).toBe("ALREADY_REDEEMED");

    const wrongPlace = await redeem("owner", { code: chaiCodes[1]!, locationId: books });
    expect(wrongPlace.status).toBe(403);
    expect(wrongPlace.json.error.code).toBe("LOCATION_NOT_ALLOWED");
  });

  it("lets only one of two simultaneous uses of a code through", async () => {
    const results = await Promise.all([
      redeem("clerk", { code: chaiCodes[1]!, locationId: tea }),
      redeem("owner", { code: chaiCodes[1]!, locationId: tea }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it("needs the member code for a shared code, and holds the per-customer and total limits", async () => {
    const anonymous = await redeem("clerk", { code: "FAIR10", locationId: tea });
    expect(anonymous.status).toBe(422);
    expect(anonymous.json.error.code).toBe("MEMBER_REQUIRED");

    const lookup = await call("GET", `/counter/coupons/FAIR10?locationId=${tea}`, {
      as: "clerk",
      org,
    });
    expect(lookup.json).toMatchObject({ needsMember: true, usesLeft: 2, problem: null });

    const asha = await memberCode("asha");
    expect(
      (await redeem("clerk", { code: "fair10", locationId: tea, memberCode: asha })).status,
    ).toBe(201);
    const twice = await redeem("owner", { code: "FAIR10", locationId: books, memberCode: asha });
    expect(twice.status).toBe(409);
    expect(twice.json.error.code).toBe("COUPON_CUSTOMER_LIMIT");

    const ben = await memberCode("ben");
    expect(
      (await redeem("owner", { code: "FAIR10", locationId: books, memberCode: ben })).status,
    ).toBe(201);
    const usedUp = await call("GET", `/counter/coupons/FAIR10?locationId=${tea}`, {
      as: "clerk",
      org,
    });
    expect(usedUp.json).toMatchObject({ usesLeft: 0, problem: "This coupon has been used up." });
  });

  it("lists coupon uses in the counter's activity", async () => {
    const res = await call("GET", `/counter/activity?locationId=${tea}`, { as: "clerk", org });
    const coupons = res.json.items.filter((e: { kind: string }) => e.kind === "coupon_redeemed");
    expect(coupons.map((e: { summary: string }) => e.summary)).toEqual(
      expect.arrayContaining([
        "Accepted ₹50 off chai from Asha M.",
        "Accepted Fair week 10% from Asha M.",
      ]),
    );
  });
});

describe("pausing, ending and expiry", () => {
  it("can't be used while paused, and ending voids unused codes for good", async () => {
    const paused = await call("POST", `/coupons/${single}/status`, {
      as: "owner",
      org,
      body: { status: "paused" },
    });
    expect(paused.status).toBe(200);
    const blocked = await redeem("clerk", { code: chaiCodes[2]!, locationId: tea });
    expect(blocked.status).toBe(409);
    expect(blocked.json.error.code).toBe("COUPON_PAUSED");

    await call("POST", `/coupons/${single}/status`, {
      as: "owner",
      org,
      body: { status: "active" },
    });
    expect((await redeem("clerk", { code: chaiCodes[2]!, locationId: tea })).status).toBe(201);

    const ended = await call("POST", `/coupons/${single}/status`, {
      as: "owner",
      org,
      body: { status: "ended" },
    });
    expect(ended.json).toMatchObject({
      status: "ended",
      stats: { issued: 8, redeemed: 3, expired: 5 },
    });
    expect((await codesOf(single, "?status=void")).total).toBe(5);
    const restart = await call("POST", `/coupons/${single}/status`, {
      as: "owner",
      org,
      body: { status: "active" },
    });
    expect(restart.status).toBe(409);
    const dead = await redeem("clerk", { code: chaiCodes[3]!, locationId: tea });
    expect(dead.json.error.code).toBe("COUPON_ENDED");

    // The prefix is free again once its coupon has ended.
    const reuse = await call("POST", "/coupons", {
      as: "owner",
      org,
      body: coupon({ name: "Chai again", quantity: 1, validUntil: null }),
    });
    expect(reuse.status, JSON.stringify(reuse.json)).toBe(201);

    const audit = await call("GET", "/audit-logs?category=rewards", { as: "owner", org });
    expect(audit.json.items.map((i: { summary: string }) => i.summary)).toEqual(
      expect.arrayContaining(["Ended the coupon ₹50 off chai", "Paused the coupon ₹50 off chai"]),
    );
  });

  it("refuses codes outside their dates and shows lapsed codes as expired", async () => {
    const res = await call("POST", "/coupons", {
      as: "owner",
      org,
      body: coupon({ name: "Old deal", code: "OLD", quantity: 2, businessIds: null }),
    });
    const id = res.json.id as string;
    const code = (await codesOf(id)).items[0]!.code;
    await admin.query(
      `update public.coupons set valid_from = current_date - 10, valid_until = current_date - 2
        where id = $1`,
      [id],
    );
    const expired = await redeem("clerk", { code, locationId: tea });
    expect(expired.status).toBe(410);
    expect(expired.json.error.code).toBe("COUPON_EXPIRED");
    const view = await call("GET", `/coupons/${id}`, { as: "owner", org });
    expect(view.json.stats).toEqual({ issued: 2, redeemed: 0, expired: 2 });
    expect((await codesOf(id, "?status=expired")).total).toBe(2);

    await admin.query(
      `update public.coupons set valid_from = current_date + 5, valid_until = null where id = $1`,
      [id],
    );
    const early = await redeem("clerk", { code, locationId: tea });
    expect(early.json.error.code).toBe("COUPON_NOT_STARTED");
  });
});

describe("reporting", () => {
  it("lists who used each code, where and with whom", async () => {
    const used = await codesOf(single, "?status=redeemed");
    expect(used.total).toBe(3);
    const ashas = used.items.find((c) => c.code === chaiCodes[0]);
    expect(ashas).toMatchObject({
      status: "redeemed",
      customer: { label: "Asha M." },
      location: { id: tea, name: "Chai Point stall" },
      verifiedBy: "Kiran C.",
    });
    const byName = await codesOf(single, "?q=asha");
    expect(byName.items.map((c) => c.code)).toEqual([chaiCodes[0]]);

    const uses = await codesOf(shared);
    expect(uses.total).toBe(2);
    expect(uses.items.every((c) => c.code === "FAIR10" && c.status === "redeemed")).toBe(true);
  });

  it("exports every code as CSV", async () => {
    const res = await call("GET", `/coupons/${single}/codes/export`, { as: "owner", org });
    const lines = (res.json.csv as string).split("\n");
    expect(lines[0]).toBe("code,status,customer,issued_at,redeemed_at,location");
    expect(lines).toHaveLength(9);
    expect(lines.find((l) => l.startsWith(chaiCodes[0]!))).toContain(",redeemed,Asha M.,");
  });

  it("counts uses per day and per location", async () => {
    const res = await call("GET", `/coupons/${shared}/analytics?days=7`, { as: "owner", org });
    expect(res.status).toBe(200);
    expect(res.json.series).toHaveLength(7);
    expect(res.json.series.reduce((n: number, d: { redeemed: number }) => n + d.redeemed, 0)).toBe(
      2,
    );
    expect(res.json.byLocation).toEqual(
      expect.arrayContaining([
        { id: tea, name: "Chai Point stall", redeemed: 1 },
        { id: books, name: "Book Nook stall", redeemed: 1 },
      ]),
    );
  });

  it("shows coupon uses on the customer and links coupons to their campaign", async () => {
    const asha = await customerId("asha");
    const detail = await call("GET", `/customers/${asha.id}`, { as: "owner", org });
    expect(detail.json.counts.couponsRedeemed).toBe(2);
    const timeline = await call("GET", `/customers/${asha.id}/timeline`, { as: "owner", org });
    const titles = timeline.json.items.map((i: { title: string }) => i.title);
    expect(titles).toEqual(expect.arrayContaining(["Used ₹50 off chai", "Used Fair week 10%"]));

    const links = await call("GET", `/campaigns/${campaignId}/links`, { as: "owner", org });
    expect(links.json.coupons.map((c: { name: string }) => c.name)).toEqual(
      expect.arrayContaining(["₹50 off chai", "Chai again"]),
    );
  });

  it("keeps coupon QR codes off until the customer coupon page exists", async () => {
    const res = await call("POST", "/qr-codes", {
      as: "owner",
      org,
      body: {
        type: "coupon",
        label: "Fair 10% poster",
        campaignId,
        couponCode: "FAIR10",
        destination: { kind: "default" },
        style: { color: "#000000", ecc: "M" },
      },
    });
    expect(res.status).toBe(422);
    expect(res.json.error.code).toBe("FEATURE_NOT_AVAILABLE");
  });
});

describe("location and business activity", () => {
  it("rolls up QR codes, coupon uses and customers at a location", async () => {
    const res = await call("GET", `/locations/${tea}/activity`, { as: "owner", org });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    const a = res.json;
    expect(a.qrCodes.map((q: { name: string }) => q.name)).toContain("Chai counter");
    expect(a.checkpoints).toEqual([]);
    expect(a.couponUses.total).toBeGreaterThan(0);
    expect(a.couponUses.items.length).toBeLessThanOrEqual(10);
    expect(a.couponUses.items.map((u: { coupon: { name: string } }) => u.coupon.name)).toContain(
      "₹50 off chai",
    );
    const asha = await customerId("asha");
    const seen = a.customers.top.find((c: { id: string }) => c.id === asha.id);
    expect(seen).toBeTruthy();
    expect(seen.label).not.toBe("Asha Menon"); // masked
    expect(seen.visits).toBeGreaterThan(0);
    expect(a.customers.total).toBeGreaterThanOrEqual(a.customers.top.length);

    // The other stall has its own QR code and none of the chai uses.
    const other = await call("GET", `/locations/${books}/activity`, { as: "owner", org });
    expect(other.json.qrCodes.map((q: { name: string }) => q.name)).toEqual(["Book counter"]);
    expect(
      other.json.couponUses.items.every(
        (u: { coupon: { name: string } }) => u.coupon.name !== "₹50 off chai",
      ),
    ).toBe(true);
  });

  it("lists the coupons valid at a business", async () => {
    const chai = await call("GET", `/businesses/${teaBiz}/activity`, { as: "owner", org });
    expect(chai.status, JSON.stringify(chai.json)).toBe(200);
    const scopes = Object.fromEntries(
      chai.json.coupons.map((c: { name: string; scope: string }) => [c.name, c.scope]),
    );
    expect(scopes["₹50 off chai"]).toBe("business");
    expect(scopes["Fair week 10%"]).toBe("all");
    expect(chai.json.customers.total).toBeGreaterThan(0);

    const nook = await call("GET", `/businesses/${booksBiz}/activity`, { as: "owner", org });
    const names = nook.json.coupons.map((c: { name: string }) => c.name);
    expect(names).toContain("Fair week 10%");
    expect(names).not.toContain("₹50 off chai");
  });

  it("shows business staff only their own places", async () => {
    const own = await call("GET", `/locations/${tea}/activity`, { as: "clerk", org });
    expect(own.status, JSON.stringify(own.json)).toBe(200);
    // Staff can't read coupons, so the coupon list holds only what row-level security allows.
    expect(own.json.qrCodes.length).toBeGreaterThan(0);
    expect((await call("GET", `/locations/${books}/activity`, { as: "clerk", org })).status).toBe(
      404,
    );
    expect(
      (await call("GET", `/businesses/${booksBiz}/activity`, { as: "clerk", org })).status,
    ).toBe(404);
    expect((await call("GET", `/locations/${tea}/activity`, { as: "rival", org })).status).toBe(
      404,
    );
  });
});
