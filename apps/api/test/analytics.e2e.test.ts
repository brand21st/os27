import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// M6 end to end: campaign analytics, the organization overview, the sponsor report with small
// counts suppressed, the live channel, and platform-admin replay of failed jobs.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
const KID = "test-key";
const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string) {
  const email = `${name}@m6.test`;
  const { rows } = await admin.query<{ id: string }>(
    `insert into auth.users (email, email_verified, profile)
     values ($1, true, jsonb_build_object('name', $2::text)) returning id`,
    [email, name],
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

async function call(method: "GET" | "POST", url: string, o: { as?: string; org?: string } = {}) {
  const headers: Record<string, string> = {};
  if (o.as) headers.authorization = `Bearer ${await tokenFor(o.as)}`;
  if (o.org) headers["x-organization-id"] = o.org;
  const res = await app.inject({ method, url: `/api/v1${url}`, headers });
  const json = res.body ? (res.json() as Record<string, any>) : {};
  return { status: res.statusCode, json };
}

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

let org: string;
let otherOrg: string;
let location: string;
let campaignId: string;

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  const pair = await generateKeyPair("RS256", { extractable: true });
  signingKey = pair.privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256", use: "sig" };
  for (const name of ["organizer", "rival", "sponsor", "shopkeeper", "operator"]) {
    await createUser(name);
  }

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

  const post = async (url: string, as: string, body: unknown, o?: string) => {
    const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(as)}` };
    if (o) headers["x-organization-id"] = o;
    const res = await app.inject({
      method: "POST",
      url: `/api/v1${url}`,
      headers,
      payload: body as object,
    });
    return res.json() as Record<string, any>;
  };
  org = (await post("/organizations", "organizer", { name: "Stats Fest", slug: "stats-fest" })).id;
  otherOrg = (await post("/organizations", "rival", { name: "Rival", slug: "rival-m6" })).id;
  const business = await post(
    "/businesses",
    "organizer",
    { name: "Chai Stall", slug: "chai" },
    org,
  );
  location = (
    await post(
      "/locations",
      "organizer",
      { businessId: business.id, name: "Chai Stall, Gate 2", timezone: "UTC" },
      org,
    )
  ).id;
  const campaign = await post(
    "/campaigns",
    "organizer",
    {
      config: {
        schemaVersion: 1,
        objective: "footfall",
        type: "treasure_hunt",
        name: "Gate hunt",
        audience: { scope: "everyone", requireMarketingConsent: false },
        rules: {
          startsAt: day(0),
          endsAt: day(7),
          maxParticipationsPerCustomer: 1,
          verification: "rotating_qr",
        },
        locationIds: [location],
        rewards: { pointsPerAction: 10, rewardIds: [] },
        branding: { headline: "Find every gate", accentColor: "#4c1d95" },
      },
    },
    org,
  );
  campaignId = campaign.id;

  // Started two days ago (UTC location), with aggregates as the worker would write them.
  await admin.query(
    "update public.campaigns set starts_at = now() - interval '2 days', ends_at = now() + interval '5 days' where id = $1",
    [campaignId],
  );
  await admin.query(
    `insert into public.campaign_daily_stats
       (organization_id, campaign_id, day, joined, engagements, verified, unique_visitors, points_awarded)
     values ($1, $2, $3::date, 4, 6, 1, 1, 10), ($1, $2, $4::date, 7, 9, 3, 3, 30)`,
    [org, campaignId, day(-2), day(0)],
  );
  await admin.query(
    `insert into public.org_daily_stats
       (organization_id, day, new_customers, joined, engagements, verified, points_earned,
        points_spent, rewards_claimed, rewards_redeemed)
     values ($1, $2::date, 4, 4, 6, 1, 10, 0, 0, 0), ($1, $3::date, 6, 7, 9, 3, 30, 15, 2, 1)`,
    [org, day(-2), day(0)],
  );

  await admin.query(
    `insert into public.org_members (organization_id, user_id, role) values ($1, $2, 'sponsor')`,
    [org, users.sponsor!.id],
  );
  await admin.query(
    `insert into public.business_members (organization_id, business_id, user_id, role)
     values ($1, $2, $3, 'business_staff')`,
    [org, business.id, users.shopkeeper!.id],
  );
  await admin.query("insert into public.platform_admins (user_id) values ($1)", [
    users.operator!.id,
  ]);
});

afterAll(async () => {
  await app?.close();
  await admin?.end();
});

describe("campaign analytics", () => {
  it("returns one zero-filled row per campaign day and visits by location", async () => {
    const res = await call("GET", `/campaigns/${campaignId}/analytics`, { as: "organizer", org });
    expect(res.status).toBe(200);
    expect(res.json.daily).toEqual([
      { date: day(-2), joined: 4, engagements: 6, verified: 1 },
      { date: day(-1), joined: 0, engagements: 0, verified: 0 },
      { date: day(0), joined: 7, engagements: 9, verified: 3 },
    ]);
    expect(res.json.byLocation).toEqual([
      { id: location, name: "Chai Stall, Gate 2", verifiedVisits: 0 },
    ]);
  });

  it("is empty before the campaign starts", async () => {
    await admin.query(
      "update public.campaigns set starts_at = now() + interval '1 day' where id = $1",
      [campaignId],
    );
    const res = await call("GET", `/campaigns/${campaignId}/analytics`, { as: "organizer", org });
    expect(res.json.daily).toEqual([]);
    await admin.query(
      "update public.campaigns set starts_at = now() - interval '2 days' where id = $1",
      [campaignId],
    );
  });

  it("needs analytics.read and the campaign's organization", async () => {
    expect(
      (await call("GET", `/campaigns/${campaignId}/analytics`, { as: "sponsor", org })).status,
    ).toBe(403);
    const rival = await call("GET", `/campaigns/${campaignId}/analytics`, {
      as: "rival",
      org: otherOrg,
    });
    expect(rival.status).toBe(404);
  });
});

describe("organization overview", () => {
  it("sums the range and lists top campaigns", async () => {
    const res = await call("GET", "/analytics/overview?range=7d", { as: "organizer", org });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ range: "7d", from: day(-6), to: day(0), timezone: "UTC" });
    expect(res.json.daily).toHaveLength(7);
    expect(res.json.totals).toEqual({
      newCustomers: 10,
      joined: 11,
      engagements: 15,
      verified: 4,
      pointsEarned: 40,
      pointsSpent: 15,
      rewardsClaimed: 2,
      rewardsRedeemed: 1,
    });
    expect(res.json.campaigns).toEqual([
      { id: campaignId, name: "Gate hunt", joined: 11, engagements: 15, verified: 4 },
    ]);
  });

  it("validates the range and the permission", async () => {
    expect(
      (await call("GET", "/analytics/overview?range=1y", { as: "organizer", org })).status,
    ).toBe(400);
    expect((await call("GET", "/analytics/overview", { as: "sponsor", org })).status).toBe(403);
  });
});

describe("dashboard overview", () => {
  it("returns the OverviewResponse contract with the previous period", async () => {
    const res = await call("GET", "/dashboard/overview?range=7d&businessId=all", {
      as: "organizer",
      org,
    });
    expect(res.status).toBe(200);
    expect(res.json.period).toEqual({ from: day(-6), to: day(0) });
    const byKey = Object.fromEntries(
      res.json.metrics.map((m: { key: string }) => [m.key, m]),
    ) as Record<string, any>;
    expect(byKey.customers).toMatchObject({
      value: 10,
      previousValue: 0,
      availability: "measured",
    });
    expect(byKey.customers.trend).toHaveLength(7);
    expect(byKey.verified_visits.value).toBe(4);
    expect(byKey.conversion_rate).toMatchObject({
      value: 36.4,
      previousValue: null,
      unit: "percent",
    });
    expect(byKey.returning_customers.availability).toBe("unavailable");
    expect(byKey.active_campaigns.value).toBe(0);
    expect(res.json.growth).toHaveLength(7);
    expect(res.json.funnel.map((f: { count: number }) => f.count)).toEqual([11, 4, 2, 1]);
    expect(res.json.activity).toEqual([]);
  });

  it("needs analytics.read", async () => {
    expect((await call("GET", "/dashboard/overview", { as: "sponsor", org })).status).toBe(403);
  });
});

describe("sponsor report", () => {
  it("reports aggregates with counts under 5 suppressed", async () => {
    const res = await call("GET", "/analytics/sponsor-report?range=7d", { as: "sponsor", org });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      minimumCount: 5,
      totals: { joined: 11, engagements: 15, verified: null, rewardsRedeemed: null },
      campaigns: [{ id: campaignId, name: "Gate hunt", joined: 11, verified: null }],
    });
    expect(res.json).not.toHaveProperty("daily");
  });

  it("is open to analytics readers but not to business staff", async () => {
    expect((await call("GET", "/analytics/sponsor-report", { as: "organizer", org })).status).toBe(
      200,
    );
    const staff = await call("GET", "/analytics/sponsor-report", { as: "shopkeeper", org });
    expect(staff.status).toBe(403);
  });
});

describe("live channel", () => {
  it("gives analytics readers the organization's channel", async () => {
    const res = await call("GET", "/analytics/live", { as: "organizer", org });
    expect(res.status).toBe(200);
    expect(res.json.event).toBe("stats_updated");
    expect(res.json.channel).toMatch(new RegExp(`^analytics:${org}:[0-9a-f]{64}$`));
    const again = await call("GET", "/analytics/live", { as: "organizer", org });
    expect(again.json.channel).toBe(res.json.channel);
    expect((await call("GET", "/analytics/live", { as: "sponsor", org })).status).toBe(403);
  });
});

describe("failed jobs", () => {
  let jobId: string;

  beforeAll(async () => {
    await admin.query(
      `select public.engage_emit_event($1::uuid, 'reward.claimed', 'reward_claim', gen_random_uuid(),
                                       null, null, null, '{}'::jsonb)`,
      [org],
    );
    const { rows } = await admin.query<{ id: string }>(
      `insert into public.failed_jobs (organization_id, consumer, event_id, outbox_id, topic, error, attempts)
       select o.organization_id, 'analytics', o.event_id, o.id, o.topic, 'boom', 5
       from public.outbox o where o.organization_id = $1 order by o.id desc limit 1
       returning id::text`,
      [org],
    );
    jobId = rows[0]!.id;
  });

  it("is for platform admins only", async () => {
    const res = await call("GET", "/admin/failed-jobs", { as: "organizer" });
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe("FORBIDDEN");
  });

  it("lists open jobs and replays one once", async () => {
    const list = await call("GET", "/admin/failed-jobs", { as: "operator" });
    expect(list.status).toBe(200);
    expect(list.json.items).toEqual([
      expect.objectContaining({
        id: jobId,
        consumer: "analytics",
        error: "boom",
        replayedAt: null,
      }),
    ]);

    const replay = await call("POST", `/admin/failed-jobs/${jobId}/replay`, { as: "operator" });
    expect(replay.status).toBe(200);
    expect(replay.json).toMatchObject({ id: jobId, replayedBy: users.operator!.id });
    expect(replay.json.replayedAt).not.toBeNull();

    const twice = await call("POST", `/admin/failed-jobs/${jobId}/replay`, { as: "operator" });
    expect(twice.status).toBe(409);
    expect(twice.json.error.code).toBe("ALREADY_REPLAYED");

    expect((await call("GET", "/admin/failed-jobs", { as: "operator" })).json.items).toEqual([]);
    const all = await call("GET", "/admin/failed-jobs?includeReplayed=true", { as: "operator" });
    expect(all.json.items).toHaveLength(1);
  });

  it("returns 404 for unknown or malformed ids", async () => {
    expect(
      (await call("POST", "/admin/failed-jobs/999999/replay", { as: "operator" })).status,
    ).toBe(404);
    expect((await call("POST", "/admin/failed-jobs/abc/replay", { as: "operator" })).status).toBe(
      404,
    );
  });
});
