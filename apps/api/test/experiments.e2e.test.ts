import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// A/B experiments: organisers plan and start them, players are assigned stickily when the
// player app asks which variant to show, and results count real conversions after exposure.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
const KID = "test-key";
const WEB = "https://app.engage.test";
const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string, displayName = name) {
  const email = `${name}@exp.test`;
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

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

let org: string;
let rivalOrg: string;
let tea: string;
let books: string;
let campaignId: string;

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  const pair = await generateKeyPair("RS256", { extractable: true });
  signingKey = pair.privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256", use: "sig" };
  await createUser("owner", "Olivia Owner");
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
      body: { name: "Lantern Experiments", slug: "lantern-experiments" },
    })
  ).json.id;
  rivalOrg = (
    await call("POST", "/organizations", {
      as: "rival",
      body: { name: "Rival Experiments", slug: "rival-experiments" },
    })
  ).json.id;
  const place = async (name: string, slug: string) => {
    const b = await call("POST", "/businesses", { as: "owner", org, body: { name, slug } });
    const l = await call("POST", "/locations", {
      as: "owner",
      org,
      body: { businessId: b.json.id, name: `${name} stall`, timezone: "Asia/Kolkata" },
    });
    return { business: b.json.id as string, location: l.json.id as string };
  };
  const teaShop = await place("Chai Point", "chai-point-ex");
  tea = teaShop.location;
  const bookShop = await place("Book Nook", "book-nook-ex");
  books = bookShop.location;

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

  for (const who of ["asha", "ben"]) {
    const joined = await call("POST", `/campaigns/${campaignId}/join`, { as: who, body: {} });
    expect(joined.status, JSON.stringify(joined.json)).toBeLessThan(300);
  }
});

afterAll(async () => {
  await app?.close();
  await admin?.end();
});

const draft = (o: Record<string, unknown> = {}) => ({
  name: "Passport headline",
  kind: "message",
  objective: "Learn which headline gets more people to join the passport",
  campaignId,
  audience: { segment: "all", locationId: null },
  a: { name: "Plain", refId: null, headline: "Collect stamps", body: "" },
  b: { name: "Playful", refId: null, headline: "Stamp your way round", body: "" },
  splitA: 50,
  metric: "verified_visit_rate",
  baselineRate: 20,
  minDetectable: 5,
  durationDays: 14,
  ...o,
});

describe("experiments", () => {
  let id: string;

  it("organisers create drafts with a planned sample; refs must be theirs", async () => {
    const bad = await call("POST", "/experiments", {
      as: "owner",
      org,
      body: draft({ campaignId: "00000000-0000-4000-8000-000000000000" }),
    });
    expect(bad.status).toBe(422);
    expect(bad.json.error.code).toBe("UNKNOWN_CAMPAIGN");
    const same = await call("POST", "/experiments", {
      as: "owner",
      org,
      body: draft({ b: draft().a }),
    });
    expect(same.status).toBe(400);
    const made = await call("POST", "/experiments", { as: "owner", org, body: draft() });
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    id = made.json.id;
    expect(made.json).toMatchObject({
      status: "draft",
      plannedPerVariant: 1094,
      updatedBy: "Olivia Owner",
      results: null,
      daily: [],
    });
    const dup = await call("POST", "/experiments", {
      as: "owner",
      org,
      body: draft({ name: "passport HEADLINE" }),
    });
    expect(dup.status).toBe(409);
    expect(dup.json.error.code).toBe("EXPERIMENT_NAME_TAKEN");

    const edited = await call("PUT", `/experiments/${id}`, {
      as: "owner",
      org,
      body: draft({ splitA: 40 }),
    });
    expect(edited.json.splitA).toBe(40);
    const options = await call("GET", "/experiments/options", { as: "owner", org });
    expect(options.json.campaigns).toEqual([
      expect.objectContaining({ id: campaignId, status: "active" }),
    ]);
    const other = await call("GET", `/experiments/${id}`, { as: "rival", org: rivalOrg });
    expect(other.status).toBe(404);
  });

  it("starts, assigns players stickily and locks the plan", async () => {
    const started = await call("POST", `/experiments/${id}/start`, { as: "owner", org });
    expect(started.status, JSON.stringify(started.json)).toBe(200);
    expect(started.json.status).toBe("running");
    expect(started.json.endsAt).toBeTruthy();
    const locked = await call("PUT", `/experiments/${id}`, { as: "owner", org, body: draft() });
    expect(locked.status).toBe(409);
    expect(locked.json.error.code).toBe("EXPERIMENT_LOCKED");

    const first = await call("POST", `/me/organizations/${org}/experiments/exposures`, {
      as: "asha",
      body: { campaignId },
    });
    expect(first.status, JSON.stringify(first.json)).toBe(200);
    expect(first.json.items).toHaveLength(1);
    const v = first.json.items[0];
    expect(["a", "b"]).toContain(v.variant);
    expect(v.headline).toBe(v.variant === "a" ? "Collect stamps" : "Stamp your way round");
    const again = await call("POST", `/me/organizations/${org}/experiments/exposures`, {
      as: "asha",
      body: { campaignId },
    });
    expect(again.json.items[0].variant).toBe(v.variant);
    await call("POST", `/me/organizations/${org}/experiments/exposures`, {
      as: "ben",
      body: { campaignId },
    });
    const outsider = await call("POST", `/me/organizations/${org}/experiments/exposures`, {
      as: "rival",
      body: { campaignId },
    });
    expect(outsider.status).toBe(403);

    const read = await call("GET", `/experiments/${id}`, { as: "owner", org });
    expect(read.json.results.a.exposed + read.json.results.b.exposed).toBe(2);
    expect(read.json.daily).toHaveLength(1);
  });

  it("stops early with a reason, recorded in the audit log", async () => {
    const noReason = await call("POST", `/experiments/${id}/stop`, {
      as: "owner",
      org,
      body: { reason: "" },
    });
    expect(noReason.status).toBe(400);
    const stopped = await call("POST", `/experiments/${id}/stop`, {
      as: "owner",
      org,
      body: { reason: "Campaign copy changed" },
    });
    expect(stopped.json).toMatchObject({ status: "stopped", stopReason: "Campaign copy changed" });
    const twice = await call("POST", `/experiments/${id}/stop`, {
      as: "owner",
      org,
      body: { reason: "Again" },
    });
    expect(twice.status).toBe(409);
    const none = await call("POST", `/me/organizations/${org}/experiments/exposures`, {
      as: "asha",
      body: { campaignId },
    });
    expect(none.json.items).toEqual([]);

    const audit = await call("GET", "/audit-logs?category=experiments", { as: "owner", org });
    const summaries = audit.json.items.map((i: { summary: string }) => i.summary);
    expect(summaries).toEqual(
      expect.arrayContaining([
        "Created the draft experiment “Passport headline”",
        "Started the experiment “Passport headline”",
        "Stopped the experiment “Passport headline” early: Campaign copy changed",
      ]),
    );
  });

  it("an offer experiment can't start until its rewards are active", async () => {
    const reward = async (name: string) =>
      (
        await call("POST", "/rewards", {
          as: "owner",
          org,
          body: {
            name,
            description: "Collect at the info desk",
            type: "physical_gift",
            pointsCost: 0,
            discount: null,
            pointsAmount: null,
            sponsor: null,
            fulfilment: "pickup",
            redeemAt: [tea],
            total: 10,
            perCustomerLimit: 1,
            claimValidDays: 30,
            validFrom: null,
            validUntil: null,
            eligibility: { match: "all", rules: [] },
          },
        })
      ).json.id as string;
    const r1 = await reward("Tote bag");
    const r2 = await reward("Mug");
    const offer = await call("POST", "/experiments", {
      as: "owner",
      org,
      body: draft({
        name: "Tote or mug",
        kind: "offer",
        metric: "claim_rate",
        a: { name: "Tote", refId: r1, headline: "", body: "" },
        b: { name: "Mug", refId: r2, headline: "", body: "" },
      }),
    });
    expect(offer.status, JSON.stringify(offer.json)).toBe(201);
    const start = await call("POST", `/experiments/${offer.json.id}/start`, { as: "owner", org });
    expect(start.status).toBe(409);
    expect(start.json.error.code).toBe("EXPERIMENT_NOT_READY");
  });
});
