import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// Leaderboards: loyalty boards rank points earned in a period. Live boards lock what they
// rank; closing freezes standings and prize winners. Campaign readers see boards, only
// staff who can read customers see who each player is.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
const KID = "test-key";
const WEB = "https://app.engage.test";
const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string, displayName = name) {
  const email = `${name}@leaderboards.test`;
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
let tote: string; // reward used as a prize
let mug: string;
const cust: Record<string, string> = {};

async function earn(who: string, delta: number, reason: string, at = "now()") {
  await admin.query(
    `insert into public.point_ledger
       (organization_id, customer_id, delta, balance_after, reason, source, idempotency_key, created_at)
     values ($1, $2, $3, 1000, $4, 'test', gen_random_uuid()::text, ${at})`,
    [org, cust[who], delta, reason],
  );
}

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  const pair = await generateKeyPair("RS256", { extractable: true });
  signingKey = pair.privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256", use: "sig" };
  await createUser("owner", "Olivia Owner");
  await createUser("sponsorUser", "Sam Sponsor");
  await createUser("staff", "Stan Staff");
  await createUser("rival");
  await createUser("asha", "Asha Menon");
  await createUser("ben", "Ben Thomas");
  await createUser("chen", "Chen Li");
  await createUser("dev", "Dev Rao");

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
      body: { name: "Kite Fair", slug: "kite-fair" },
    })
  ).json.id;
  rivalOrg = (
    await call("POST", "/organizations", {
      as: "rival",
      body: { name: "Rival Fair", slug: "rival-fair-lb" },
    })
  ).json.id;
  const b = await call("POST", "/businesses", {
    as: "owner",
    org,
    body: { name: "Kite Shop", slug: "kite-shop-lb" },
  });
  const loc = await call("POST", "/locations", {
    as: "owner",
    org,
    body: { businessId: b.json.id, name: "Kite stall", timezone: "Asia/Kolkata" },
  });
  await admin.query(
    `insert into public.org_members (organization_id, user_id, role) values ($1, $2, 'sponsor')`,
    [org, users.sponsorUser!.id],
  );
  await admin.query(
    `insert into public.business_members (organization_id, business_id, user_id, role)
     values ($1, $2, $3, 'business_staff')`,
    [org, b.json.id, users.staff!.id],
  );
  const campaign = await call("POST", "/campaigns", {
    as: "owner",
    org,
    body: {
      config: {
        schemaVersion: 1,
        objective: "footfall",
        type: "digital_passport",
        name: "Kite passport",
        audience: { scope: "everyone", requireMarketingConsent: false },
        rules: {
          startsAt: day(0),
          endsAt: day(7),
          maxParticipationsPerCustomer: 1,
          verification: "merchant_confirm",
        },
        locationIds: [loc.json.id],
        rewards: { pointsPerAction: 10, rewardIds: [] },
        branding: { headline: "Fly with us", accentColor: "#1d4ed8" },
      },
      publish: true,
    },
  });
  expect(campaign.status, JSON.stringify(campaign.json)).toBe(201);
  for (const who of ["asha", "ben", "chen", "dev"]) {
    const joined = await call("POST", `/campaigns/${campaign.json.id}/join`, {
      as: who,
      body: {},
    });
    expect(joined.status, JSON.stringify(joined.json)).toBeLessThan(300);
    const { rows } = await admin.query<{ id: string }>(
      `select id from public.customers where organization_id = $1 and user_id = $2`,
      [org, users[who]!.id],
    );
    cust[who] = rows[0]!.id;
  }
  const reward = async (name: string) =>
    (
      await admin.query<{ id: string }>(
        `insert into public.rewards (organization_id, name, type, status, fulfilment)
         values ($1, $2, 'physical_gift', 'active', 'pickup') returning id`,
        [org, name],
      )
    ).rows[0]!.id;
  tote = await reward("Kite tote");
  mug = await reward("Kite mug");

  // This month: Asha 120 (first to 120), Ben 120 (later), Chen 40, Dev 500 but blocked.
  await earn("asha", 100, "checkpoint_verified", "now() - interval '2 hours'");
  await earn("asha", 20, "loyalty_rule", "now() - interval '90 minutes'");
  await earn("ben", 120, "campaign_rule", "now() - interval '1 hour'");
  await earn("chen", 40, "points_reward");
  await earn("dev", 500, "checkpoint_verified");
  await admin.query(`update public.customers set status = 'blocked' where id = $1`, [cust.dev]);
  // Not earned points: adjustments, spending, expiry. Last month's earnings don't count.
  await earn("chen", 900, "adjustment");
  await earn("chen", -30, "reward_claim");
  await earn("ben", -10, "expiry");
  await earn(
    "chen",
    700,
    "checkpoint_verified",
    "date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata' - interval '1 day'",
  );
});

afterAll(async () => {
  await app?.close();
  await admin?.end();
});

const board = (over: Record<string, unknown> = {}) => ({
  name: "Top kite flyers",
  description: "Most points this month",
  source: "loyalty",
  huntId: "",
  rankBy: "points",
  challengeIds: [],
  period: "this_month",
  startsAt: "",
  endsAt: "",
  size: 10,
  visibility: "participants",
  display: "nickname",
  prizes: [{ fromRank: 1, toRank: 1, rewardId: tote }],
  ...over,
});

let monthly: string;

describe("managing leaderboards", () => {
  it("lets campaign managers create boards, and campaign readers see them", async () => {
    expect(
      (await call("POST", "/leaderboards", { as: "sponsorUser", org, body: board() })).status,
    ).toBe(403);
    expect((await call("GET", "/leaderboards", { as: "staff", org })).status).toBe(403);

    const res = await call("POST", "/leaderboards", { as: "owner", org, body: board() });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    monthly = res.json.id;
    expect(res.json).toMatchObject({
      name: "Top kite flyers",
      status: "draft",
      source: { kind: "loyalty" },
      period: "this_month",
      startsAt: null,
      size: 10,
      prizes: [{ fromRank: 1, toRank: 1, reward: { id: tote, name: "Kite tote" } }],
      stats: { players: null },
      closedAt: null,
    });
    const list = await call("GET", "/leaderboards", { as: "sponsorUser", org });
    expect(list.status).toBe(200);
    expect(list.json.items.map((b: { id: string }) => b.id)).toContain(monthly);
  });

  it("checks the form and refuses sources that aren't live yet", async () => {
    const hunt = await call("POST", "/leaderboards", {
      as: "owner",
      org,
      body: board({ source: "hunt", huntId: "x" }),
    });
    expect(hunt.status).toBe(422);
    expect(hunt.json.error.code).toBe("SOURCE_NOT_AVAILABLE");
    const overlap = await call("POST", "/leaderboards", {
      as: "owner",
      org,
      body: board({
        prizes: [
          { fromRank: 1, toRank: 3, rewardId: tote },
          { fromRank: 3, toRank: 5, rewardId: mug },
        ],
      }),
    });
    expect(overlap.status).toBe(400);
    const custom = await call("POST", "/leaderboards", {
      as: "owner",
      org,
      body: board({ period: "custom", startsAt: day(3), endsAt: day(1) }),
    });
    expect(custom.status).toBe(400);
    const unknown = await call("POST", "/leaderboards", {
      as: "owner",
      org,
      body: board({ prizes: [{ fromRank: 1, toRank: 1, rewardId: crypto.randomUUID() }] }),
    });
    expect(unknown.status).toBe(422);
    expect(unknown.json.error.code).toBe("UNKNOWN_REWARD");
  });
});

describe("standings", () => {
  it("ranks points earned this month, with ties going to whoever got there first", async () => {
    const pub = await call("POST", `/leaderboards/${monthly}/publish`, { as: "owner", org });
    expect(pub.status, JSON.stringify(pub.json)).toBe(200);
    expect(pub.json.status).toBe("live");
    expect(pub.json.stats.players).toBe(3);

    const res = await call("GET", `/leaderboards/${monthly}/standings`, { as: "owner", org });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json.scoreLabel).toBe("Points earned");
    expect(
      res.json.rows.map((r: { rank: number; player: string; score: number }) => [
        r.rank,
        r.player,
        r.score,
      ]),
    ).toEqual([
      [1, "Asha M.", 120],
      [2, "Ben T.", 120],
      [3, "Chen L.", 40],
    ]);
    expect(res.json.rows[0].customer).toEqual({ id: cust.asha, label: "Asha M." });
    expect(res.json.rows[0].prize).toEqual({ id: tote, name: "Kite tote" });
    expect(res.json.rows[1].prize).toBeNull();

    // Sponsors see the same places but not who the customers are.
    const sponsor = await call("GET", `/leaderboards/${monthly}/standings`, {
      as: "sponsorUser",
      org,
    });
    expect(sponsor.status).toBe(200);
    expect(sponsor.json.rows.every((r: { customer: unknown }) => r.customer === null)).toBe(true);
  });

  it("counts all time, custom dates and anonymous names", async () => {
    const all = await call("POST", "/leaderboards", {
      as: "owner",
      org,
      body: board({
        name: "All-time flyers",
        period: "all_time",
        display: "anonymous",
        prizes: [],
      }),
    });
    const s = await call("GET", `/leaderboards/${all.json.id}/standings`, { as: "owner", org });
    expect(s.json.rows[0]).toMatchObject({ score: 740 }); // Chen, with last month's points
    for (const r of s.json.rows) expect(r.player).toMatch(/^Player \d{4}$/);
    const again = await call("GET", `/leaderboards/${all.json.id}/standings`, { as: "owner", org });
    expect(again.json.rows.map((r: { player: string }) => r.player)).toEqual(
      s.json.rows.map((r: { player: string }) => r.player),
    );

    const future = await call("POST", "/leaderboards", {
      as: "owner",
      org,
      body: board({
        name: "Next week",
        period: "custom",
        startsAt: day(5),
        endsAt: day(12),
        prizes: [],
      }),
    });
    expect(future.status, JSON.stringify(future.json)).toBe(201);
    expect(future.json).toMatchObject({ startsAt: day(5), endsAt: day(12) });
    const none = await call("GET", `/leaderboards/${future.json.id}/standings`, {
      as: "owner",
      org,
    });
    expect(none.json.rows).toEqual([]);
  });

  it("locks what a live board ranks, but not its name or prizes", async () => {
    const locked = await call("PATCH", `/leaderboards/${monthly}`, {
      as: "owner",
      org,
      body: board({ period: "this_week" }),
    });
    expect(locked.status).toBe(409);
    expect(locked.json.error.code).toBe("LEADERBOARD_LOCKED");
    const renamed = await call("PATCH", `/leaderboards/${monthly}`, {
      as: "owner",
      org,
      body: board({
        name: "Kite champions",
        prizes: [
          { fromRank: 1, toRank: 1, rewardId: tote },
          { fromRank: 2, toRank: 3, rewardId: mug },
        ],
      }),
    });
    expect(renamed.status, JSON.stringify(renamed.json)).toBe(200);
    expect(renamed.json.name).toBe("Kite champions");
    expect(renamed.json.prizes).toHaveLength(2);
  });
});

describe("closing", () => {
  it("freezes the standings and prize winners", async () => {
    const closed = await call("POST", `/leaderboards/${monthly}/close`, { as: "owner", org });
    expect(closed.status, JSON.stringify(closed.json)).toBe(200);
    expect(closed.json).toMatchObject({ status: "closed", stats: { players: 3 } });
    expect(closed.json.closedAt).toBeTruthy();

    await earn("chen", 1000, "checkpoint_verified");
    const s = await call("GET", `/leaderboards/${monthly}/standings`, { as: "owner", org });
    expect(s.json.asOf).toBe(closed.json.closedAt);
    expect(s.json.rows.map((r: { player: string }) => r.player)).toEqual([
      "Asha M.",
      "Ben T.",
      "Chen L.",
    ]);
    expect(s.json.rows.map((r: { prize: { name: string } | null }) => r.prize?.name)).toEqual([
      "Kite tote",
      "Kite mug",
      "Kite mug",
    ]);

    const { rows } = await admin.query(
      `select count(*)::int as n from public.leaderboard_results where leaderboard_id = $1`,
      [monthly],
    );
    expect(rows[0].n).toBe(3);

    const edit = await call("PATCH", `/leaderboards/${monthly}`, {
      as: "owner",
      org,
      body: board(),
    });
    expect(edit.status).toBe(409);
    expect(edit.json.error.code).toBe("LEADERBOARD_CLOSED");
    const twice = await call("POST", `/leaderboards/${monthly}/close`, { as: "owner", org });
    expect(twice.status).toBe(409);
    expect(twice.json.error.code).toBe("LEADERBOARD_NOT_LIVE");
    const del = await call("DELETE", `/leaderboards/${monthly}`, { as: "owner", org });
    expect(del.status).toBe(409);
    expect(del.json.error.code).toBe("LEADERBOARD_NOT_DRAFT");
  });

  it("deletes drafts, hides boards from other organisations and records the audit trail", async () => {
    const draft = await call("POST", "/leaderboards", {
      as: "owner",
      org,
      body: board({ name: "Scratch board", prizes: [] }),
    });
    const gone = await call("DELETE", `/leaderboards/${draft.json.id}`, { as: "owner", org });
    expect(gone.status, JSON.stringify(gone.json)).toBe(200);
    expect(gone.json.name).toBe("Scratch board");
    expect((await call("GET", `/leaderboards/${draft.json.id}`, { as: "owner", org })).status).toBe(
      404,
    );

    expect(
      (await call("GET", `/leaderboards/${monthly}`, { as: "rival", org: rivalOrg })).status,
    ).toBe(404);
    expect(
      (await call("GET", `/leaderboards/${monthly}/standings`, { as: "rival", org: rivalOrg }))
        .status,
    ).toBe(404);

    const audit = await call("GET", "/audit-logs?category=leaderboards", { as: "owner", org });
    expect(audit.status, JSON.stringify(audit.json)).toBe(200);
    expect(audit.json.items.map((i: { summary: string }) => i.summary)).toEqual(
      expect.arrayContaining([
        "Created the leaderboard Top kite flyers",
        "Published the leaderboard Top kite flyers",
        "Closed the leaderboard Kite champions and froze its standings",
        "Deleted the draft leaderboard Scratch board",
      ]),
    );
  });
});
