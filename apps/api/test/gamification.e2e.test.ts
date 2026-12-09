import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// Gamification: organisers set levels, XP rules and achievements; verified visits earn XP and
// badges in the database, and players see only their own progress.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
const KID = "test-key";
const WEB = "https://app.engage.test";
const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string, displayName = name) {
  const email = `${name}@game.test`;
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
      body: { name: "Lantern Games", slug: "lantern-games" },
    })
  ).json.id;
  await call("POST", "/organizations", {
    as: "rival",
    body: { name: "Rival Games", slug: "rival-games" },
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
  const teaShop = await place("Chai Point", "chai-point-gm");
  teaBiz = teaShop.business;
  tea = teaShop.location;
  const bookShop = await place("Book Nook", "book-nook-gm");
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

async function visitAt(customer: string, qr: string) {
  const claim = await requestVisit(customer, qr);
  const ok = await call("POST", `/visit-claims/${claim}/confirm`, { as: "owner", org });
  expect(ok.status, JSON.stringify(ok.json)).toBeLessThan(300);
}

const ladder = (perkId = "", ids: string[] = []) => ({
  levels: [
    { id: ids[0] ?? "", name: "Newcomer", xp: 0, perkId: "" },
    { id: ids[1] ?? "", name: "Regular", xp: 20, perkId },
  ],
  xp: {
    verified_visit: 25,
    checkpoint: 0,
    hunt_completed: 0,
    challenge_completed: 40,
    contest_entry: 0,
  },
  dailyCap: "",
});

const badge = (over: Record<string, unknown> = {}) => ({
  name: "First steps",
  description: "Make your first verified visit.",
  icon: "footprints",
  criterion: "visits",
  threshold: 1,
  xp: 10,
  secret: false,
  ...over,
});

let mug: string;

describe("levels and XP rules", () => {
  it("starts unset, and only managers change it", async () => {
    const empty = await call("GET", "/gamification/settings", { as: "owner", org });
    expect(empty.status, JSON.stringify(empty.json)).toBe(200);
    expect(empty.json).toMatchObject({ levels: [], dailyCap: null, updatedAt: null });
    expect(Object.values(empty.json.xp)).toEqual([0, 0, 0, 0, 0]);

    const clerk = await call("PUT", "/gamification/settings", {
      as: "clerk",
      org,
      body: ladder(),
    });
    expect(clerk.status).toBe(403);

    const hunts = await call("PUT", "/gamification/settings", {
      as: "owner",
      org,
      body: { ...ladder(), xp: { ...ladder().xp, checkpoint: 5 } },
    });
    expect(hunts.status).toBe(422);
    expect(hunts.json.error.code).toBe("XP_SOURCE_NOT_AVAILABLE");

    const late = await call("PUT", "/gamification/settings", {
      as: "owner",
      org,
      body: {
        ...ladder(),
        levels: [
          { name: "Newcomer", xp: 5, perkId: "" },
          { name: "Regular", xp: 2, perkId: "" },
        ],
      },
    });
    expect(late.status).toBe(400);
  });

  it("saves the ladder, and verified visits earn XP that unlocks a level's perk", async () => {
    const { rows } = await admin.query<{ id: string }>(
      `insert into public.rewards (organization_id, name, type, status, points_cost, inventory_total, created_by)
       values ($1, 'Fair mug', 'physical_gift', 'active', 100, 10, $2) returning id`,
      [org, users.owner!.id],
    );
    mug = rows[0]!.id;
    const saved = await call("PUT", "/gamification/settings", {
      as: "owner",
      org,
      body: ladder(mug),
    });
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    expect(saved.json.levels.map((l: { name: string }) => l.name)).toEqual(["Newcomer", "Regular"]);
    expect(saved.json.levels[1].perk).toEqual({ id: mug, name: "Fair mug" });
    expect(saved.json.updatedAt).not.toBeNull();

    // Saving again with the same ids keeps them.
    const ids = saved.json.levels.map((l: { id: string }) => l.id);
    const again = await call("PUT", "/gamification/settings", {
      as: "owner",
      org,
      body: { ...ladder(mug, ids), dailyCap: "500" },
    });
    expect(again.json.levels.map((l: { id: string }) => l.id)).toEqual(ids);
    expect(again.json.dailyCap).toBe(500);

    await visitAt("asha", teaQr);
    const me = await call("GET", `/me/organizations/${org}/game`, { as: "asha" });
    expect(me.status, JSON.stringify(me.json)).toBe(200);
    expect(me.json).toMatchObject({
      xp: 25,
      todayXp: 25,
      dailyCap: 500,
      level: { name: "Regular" },
      nextLevel: null,
    });
    const asha = await customerId("asha");
    const claims = await admin.query(
      "select reward_id, points_spent from public.reward_claims where customer_id = $1",
      [asha.id],
    );
    expect(claims.rows).toEqual([{ reward_id: mug, points_spent: 0 }]);

    const overview = await call("GET", "/gamification/overview", { as: "owner", org });
    expect(overview.status).toBe(200);
    expect(overview.json).toMatchObject({
      players: 1,
      achievementsEarned: 0,
      hunts: null,
      checkpoints: null,
      contests: { open: 0, total: 0 },
      challenges: { live: 0, total: 0 },
      leaderboards: { live: 0, total: 0 },
    });
    expect(
      overview.json.levels.map((l: { name: string; players: number }) => [l.name, l.players]),
    ).toEqual([
      ["Newcomer", 0],
      ["Regular", 1],
    ]);
  });
});

describe("achievements", () => {
  it("creates, backfills, locks, retires, restores and deletes", async () => {
    const first = await call("POST", "/achievements", { as: "owner", org, body: badge() });
    expect(first.status, JSON.stringify(first.json)).toBe(201);
    expect(first.json).toMatchObject({ name: "First steps", status: "active", earned: 1 });
    const id = first.json.id as string;

    const dup = await call("POST", "/achievements", {
      as: "owner",
      org,
      body: badge({ name: "first STEPS" }),
    });
    expect(dup.status).toBe(409);
    expect(dup.json.error.code).toBe("ACHIEVEMENT_NAME_TAKEN");
    const hunt = await call("POST", "/achievements", {
      as: "owner",
      org,
      body: badge({ name: "Hunter", criterion: "hunts_completed" }),
    });
    expect(hunt.status).toBe(422);
    expect(hunt.json.error.code).toBe("CRITERION_NOT_AVAILABLE");
    const clerk = await call("POST", "/achievements", {
      as: "clerk",
      org,
      body: badge({ name: "Clerk badge" }),
    });
    expect(clerk.status).toBe(403);

    const locked = await call("PATCH", `/achievements/${id}`, {
      as: "owner",
      org,
      body: badge({ threshold: 2 }),
    });
    expect(locked.status).toBe(409);
    expect(locked.json.error.code).toBe("ACHIEVEMENT_LOCKED");
    const renamed = await call("PATCH", `/achievements/${id}`, {
      as: "owner",
      org,
      body: badge({ name: "First footsteps", xp: 15 }),
    });
    expect(renamed.status).toBe(200);
    expect(renamed.json.name).toBe("First footsteps");

    const del = await call("DELETE", `/achievements/${id}`, { as: "owner", org });
    expect(del.status).toBe(409);
    expect(del.json.error.code).toBe("ACHIEVEMENT_EARNED");

    const retired = await call("POST", `/achievements/${id}/retire`, { as: "owner", org });
    expect(retired.status).toBe(200);
    expect(retired.json.status).toBe("retired");
    const twice = await call("POST", `/achievements/${id}/retire`, { as: "owner", org });
    expect(twice.json.error.code).toBe("ACHIEVEMENT_STATUS");
    const edit = await call("PATCH", `/achievements/${id}`, {
      as: "owner",
      org,
      body: badge({ name: "Renamed" }),
    });
    expect(edit.json.error.code).toBe("ACHIEVEMENT_RETIRED");
    const restored = await call("POST", `/achievements/${id}/restore`, { as: "owner", org });
    expect(restored.json.status).toBe("active");

    const spare = await call("POST", "/achievements", {
      as: "owner",
      org,
      body: badge({ name: "Marathon", threshold: 50 }),
    });
    expect(spare.json.earned).toBe(0);
    const gone = await call("DELETE", `/achievements/${spare.json.id}`, { as: "owner", org });
    expect(gone.status).toBe(200);
    expect(gone.json.name).toBe("Marathon");

    const list = await call("GET", "/achievements", { as: "owner", org });
    expect(list.json.items.map((a: { name: string }) => a.name)).toEqual(["First footsteps"]);
  });

  it("awards badges on the next visit and shows players their progress", async () => {
    await call("POST", "/achievements", {
      as: "owner",
      org,
      body: badge({ name: "Two stalls", criterion: "distinct_businesses", threshold: 2, xp: 30 }),
    });
    await call("POST", "/achievements", {
      as: "owner",
      org,
      body: badge({ name: "Hidden gem", threshold: 40, secret: true }),
    });
    await visitAt("asha", booksQr);
    const me = await call("GET", `/me/organizations/${org}/game`, { as: "asha" });
    const names = me.json.achievements.map((a: { name: string }) => a.name);
    expect(names).toEqual(expect.arrayContaining(["First footsteps", "Two stalls"]));
    expect(names).not.toContain("Hidden gem");
    // 25 + 10 (first badge, before it was renamed) + 25 (second visit) + 30 (two stalls).
    expect(me.json.xp).toBe(90);

    const ben = await call("GET", `/me/organizations/${org}/game`, { as: "ben" });
    expect(ben.json).toMatchObject({ xp: 0, level: { name: "Newcomer" } });
    expect(
      ben.json.achievements.find((a: { name: string }) => a.name === "Two stalls"),
    ).toMatchObject({ progress: 0, earnedAt: null });

    const stranger = await call("GET", `/me/organizations/${org}/game`, { as: "rival" });
    expect(stranger.status).toBe(403);
    expect(stranger.json.error.code).toBe("NOT_A_PLAYER");
    const peek = await call("GET", "/achievements", { as: "rival", org });
    expect(peek.status).toBe(404);
  });

  it("records the audit trail", async () => {
    const audit = await call("GET", "/audit-logs?category=gamification", { as: "owner", org });
    expect(audit.status, JSON.stringify(audit.json)).toBe(200);
    const summaries = audit.json.items.map((i: { summary: string }) => i.summary);
    expect(summaries).toEqual(
      expect.arrayContaining([
        "Updated the levels and XP rules (2 levels)",
        "Created the achievement First steps",
        "Retired the achievement First footsteps",
        "Restored the achievement First footsteps",
        "Deleted the achievement Marathon",
      ]),
    );
  });
});
