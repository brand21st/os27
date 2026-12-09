import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// Challenges: organisers build quizzes, visit goals and secret codes; players complete them
// through routes that never reveal answers, and each completion pays out exactly once.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
const KID = "test-key";
const WEB = "https://app.engage.test";
const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string, displayName = name) {
  const email = `${name}@challenges.test`;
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
      body: { name: "Lantern Fair", slug: "lantern-trail" },
    })
  ).json.id;
  await call("POST", "/organizations", {
    as: "rival",
    body: { name: "Rival Challenges", slug: "rival-challenges" },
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
  const teaShop = await place("Chai Point", "chai-point-ch");
  teaBiz = teaShop.business;
  tea = teaShop.location;
  const bookShop = await place("Book Nook", "book-nook-ch");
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

const quiz = (over: Record<string, unknown> = {}) => ({
  name: "Fair trivia",
  description: "Three quick questions about the fair.",
  kind: "quiz",
  startsAt: "",
  endsAt: "",
  points: 30,
  rewardId: "",
  repeat: "once",
  businessIds: [],
  questions: [
    {
      prompt: "When did the fair start?",
      options: [{ text: "1990" }, { text: "2001" }],
      correct: 1,
    },
    {
      prompt: "How many stalls are there?",
      options: [{ text: "12" }, { text: "20" }, { text: "40" }],
      correct: 2,
    },
  ],
  passMark: 2,
  visits: 1,
  distinctBusinesses: false,
  withinDays: "",
  code: "",
  hint: "",
  ...over,
});

const secret = (over: Record<string, unknown> = {}) =>
  quiz({
    name: "Lantern code",
    kind: "secret_code",
    code: "Lantern-7",
    hint: "Under the arch",
    points: 15,
    ...over,
  });

const act = (id: string, action: string) =>
  call("POST", `/challenges/${id}/${action}`, { as: "owner", org });

let quizId: string;

describe("managing challenges", () => {
  it("only lets campaign managers create, and hides challenges from other organisations", async () => {
    expect((await call("POST", "/challenges", { as: "clerk", org, body: quiz() })).status).toBe(
      403,
    );
    expect((await call("GET", "/challenges", { as: "rival", org })).status).toBe(404);
  });

  it("checks the form", async () => {
    const pass = await call("POST", "/challenges", {
      as: "owner",
      org,
      body: quiz({ passMark: 3 }),
    });
    expect(pass.status).toBe(400);
    const nothing = await call("POST", "/challenges", {
      as: "owner",
      org,
      body: quiz({ points: 0 }),
    });
    expect(nothing.status).toBe(400);
    const biz = await call("POST", "/challenges", {
      as: "owner",
      org,
      body: quiz({ businessIds: ["00000000-0000-4000-8000-000000000000"] }),
    });
    expect(biz.status).toBe(422);
    expect(biz.json.error.code).toBe("UNKNOWN_BUSINESS");
    const reward = await call("POST", "/challenges", {
      as: "owner",
      org,
      body: quiz({ rewardId: "00000000-0000-4000-8000-000000000000" }),
    });
    expect(reward.json.error.code).toBe("UNKNOWN_REWARD");
  });

  it("creates drafts with the answers for organisers only", async () => {
    const res = await call("POST", "/challenges", { as: "owner", org, body: quiz() });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    quizId = res.json.id;
    expect(res.json).toMatchObject({
      status: "draft",
      points: 30,
      reward: null,
      businesses: [],
      stats: { started: null, completions: null, pointsAwarded: null },
      goal: { kind: "quiz", passMark: 2 },
    });
    expect(res.json.goal.questions[1]).toMatchObject({
      prompt: "How many stalls are there?",
      options: ["12", "20", "40"],
      correct: 2,
    });
    expect(res.json.goal.questions[0].id).toEqual(expect.any(String));

    // Drafts aren't offered to players.
    const mine = await call("GET", `/me/organizations/${org}/challenges`, { as: "asha" });
    expect(mine.json.items.map((c: { id: string }) => c.id)).not.toContain(quizId);
  });

  it("schedules future challenges and refuses ones whose end date has passed", async () => {
    const later = await call("POST", "/challenges", {
      as: "owner",
      org,
      body: quiz({ name: "Next week", startsAt: day(3) }),
    });
    expect((await act(later.json.id, "activate")).json.status).toBe("scheduled");
    // Nobody can have played it yet, so it can still change.
    const edited = await call("PATCH", `/challenges/${later.json.id}`, {
      as: "owner",
      org,
      body: quiz({ name: "Next week", startsAt: day(3), passMark: 1, businessIds: [teaBiz] }),
    });
    expect(edited.status, JSON.stringify(edited.json)).toBe(200);
    expect(edited.json).toMatchObject({ status: "scheduled", goal: { passMark: 1 } });
    const mine = await call("GET", `/me/organizations/${org}/challenges`, { as: "asha" });
    expect(mine.json.items.map((c: { id: string }) => c.id)).not.toContain(later.json.id);

    const old = await call("POST", "/challenges", {
      as: "owner",
      org,
      body: quiz({ name: "Last month", startsAt: day(-30), endsAt: day(-2) }),
    });
    const refused = await act(old.json.id, "activate");
    expect(refused.status).toBe(409);
    expect(refused.json.error.code).toBe("CHALLENGE_DATES");
  });
});

describe("playing", () => {
  it("serves quizzes without answers and pays a pass once", async () => {
    expect((await act(quizId, "activate")).json.status).toBe("active");
    const live = await call("PATCH", `/challenges/${quizId}`, {
      as: "owner",
      org,
      body: quiz({ name: "Renamed" }),
    });
    expect(live.status).toBe(409);
    expect(live.json.error.code).toBe("CHALLENGE_LIVE");

    const mine = await call("GET", `/me/organizations/${org}/challenges`, { as: "asha" });
    expect(mine.status).toBe(200);
    const shown = mine.json.items.find((c: { id: string }) => c.id === quizId);
    expect(shown).toMatchObject({ kind: "quiz", completed: false, attemptsLeft: 3, points: 30 });
    expect(JSON.stringify(shown)).not.toContain("correct");

    const miss = await call("POST", `/me/challenges/${quizId}/quiz`, {
      as: "asha",
      body: { answers: [1, 0] },
    });
    expect(miss.json).toMatchObject({ passed: false, correct: 1, total: 2, pointsAwarded: 0 });
    const pass = await call("POST", `/me/challenges/${quizId}/quiz`, {
      as: "asha",
      body: { answers: [1, 2] },
    });
    expect(pass.json).toMatchObject({ passed: true, correct: 2, pointsAwarded: 30 });
    const again = await call("POST", `/me/challenges/${quizId}/quiz`, {
      as: "asha",
      body: { answers: [1, 2] },
    });
    expect(again.status).toBe(409);
    expect(again.json.error.code).toBe("ALREADY_COMPLETED");
    const short = await call("POST", `/me/challenges/${quizId}/quiz`, {
      as: "ben",
      body: { answers: [1] },
    });
    expect(short.status).toBe(422);
    expect(short.json.error.code).toBe("INVALID_ANSWERS");

    const wallets = await call("GET", "/me/wallets", { as: "asha" });
    const before = wallets.json.items.find(
      (w: { organizationId: string }) => w.organizationId === org,
    );
    expect(before.balance).toBeGreaterThanOrEqual(30);
  });

  it("reports stats and results to organisers", async () => {
    const c = await call("GET", `/challenges/${quizId}`, { as: "owner", org });
    expect(c.json.stats).toEqual({ started: 1, completions: 1, pointsAwarded: 30 });
    const r = await call("GET", `/challenges/${quizId}/results`, { as: "owner", org });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(
      r.json.questions.map((q: { attempts: number; correctRate: number }) => [
        q.attempts,
        q.correctRate,
      ]),
    ).toEqual([
      [2, 1],
      [2, 0.5],
    ]);
    expect(r.json.progress).toBeNull();
    expect(r.json.wrongGuesses).toBeNull();
    expect(r.json.recent).toEqual([
      {
        id: expect.any(String),
        customer: { id: (await customerId("asha")).id, label: "Asha M." },
        at: expect.any(String),
        detail: "2 of 2 right",
      },
    ]);
  });

  it("freezes the goal once someone completes it, but allows other edits when paused", async () => {
    expect((await act(quizId, "pause")).json.status).toBe("paused");
    const current = (await call("GET", `/challenges/${quizId}`, { as: "owner", org })).json;
    const sameGoal = quiz({
      name: "Fair trivia (paused)",
      questions: current.goal.questions.map(
        (q: { id: string; prompt: string; options: string[]; correct: number }) => ({
          id: q.id,
          prompt: q.prompt,
          options: q.options.map((text) => ({ text })),
          correct: q.correct,
        }),
      ),
    });
    const ok = await call("PATCH", `/challenges/${quizId}`, { as: "owner", org, body: sameGoal });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(ok.json.name).toBe("Fair trivia (paused)");
    const changed = await call("PATCH", `/challenges/${quizId}`, {
      as: "owner",
      org,
      body: quiz({ passMark: 1 }),
    });
    expect(changed.status).toBe(409);
    expect(changed.json.error.code).toBe("CHALLENGE_GOAL_LOCKED");

    expect((await act(quizId, "resume")).json.status).toBe("active");
    expect((await act(quizId, "end")).json.status).toBe("ended");
    const ended = await act(quizId, "resume");
    expect(ended.status).toBe(409);
    expect(ended.json.error.code).toBe("CHALLENGE_STATUS");
    const edit = await call("PATCH", `/challenges/${quizId}`, { as: "owner", org, body: sameGoal });
    expect(edit.json.error.code).toBe("CHALLENGE_ENDED");
  });

  it("checks secret codes on the server and limits guessing", async () => {
    const res = await call("POST", "/challenges", { as: "owner", org, body: secret() });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    expect(res.json.goal).toEqual({
      kind: "secret_code",
      code: "LANTERN-7",
      hint: "Under the arch",
    });
    const taken = await call("POST", "/challenges", {
      as: "owner",
      org,
      body: secret({ name: "Copy" }),
    });
    expect(taken.status).toBe(409);
    expect(taken.json.error.code).toBe("CODE_TAKEN");
    const id = res.json.id as string;
    await act(id, "activate");

    const shown = (
      await call("GET", `/me/organizations/${org}/challenges`, { as: "ben" })
    ).json.items.find((c: { id: string }) => c.id === id);
    expect(shown.goal).toEqual({ kind: "secret_code", hint: "Under the arch" });

    const stranger = await call("POST", `/me/challenges/${id}/code`, {
      as: "rival",
      body: { code: "lantern-7" },
    });
    expect(stranger.status).toBe(403);
    expect(stranger.json.error.code).toBe("NOT_A_PLAYER");

    expect(
      (await call("POST", `/me/challenges/${id}/code`, { as: "ben", body: { code: "nope" } })).json
        .passed,
    ).toBe(false);
    const right = await call("POST", `/me/challenges/${id}/code`, {
      as: "ben",
      body: { code: "lantern-7" },
    });
    expect(right.json).toMatchObject({ passed: true, pointsAwarded: 15 });

    for (let i = 0; i < 5; i += 1) {
      await call("POST", `/me/challenges/${id}/code`, { as: "asha", body: { code: `WRONG${i}` } });
    }
    const locked = await call("POST", `/me/challenges/${id}/code`, {
      as: "asha",
      body: { code: "lantern-7" },
    });
    expect(locked.status).toBe(429);
    expect(locked.json.error.code).toBe("TOO_MANY_GUESSES");

    const r = await call("GET", `/challenges/${id}/results`, { as: "owner", org });
    expect(r.json.wrongGuesses).toBe(6);
    expect(r.json.questions).toBeNull();
  });

  it("completes visit challenges from verified visits and issues the reward", async () => {
    const reward = await call("POST", "/rewards", {
      as: "owner",
      org,
      body: {
        name: "Fair tote",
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
    });
    expect(reward.status, JSON.stringify(reward.json)).toBe(201);
    const on = await call("POST", `/rewards/${reward.json.id}/status`, {
      as: "owner",
      org,
      body: { status: "active" },
    });
    expect(on.status, JSON.stringify(on.json)).toBeLessThan(300);

    const res = await call("POST", "/challenges", {
      as: "owner",
      org,
      body: quiz({
        name: "Visit two stalls",
        kind: "visits",
        visits: 2,
        distinctBusinesses: true,
        withinDays: "7",
        businessIds: [teaBiz, booksBiz],
        rewardId: reward.json.id,
        points: 40,
      }),
    });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    expect(res.json.businesses.map((b: { name: string }) => b.name).sort()).toEqual([
      "Book Nook",
      "Chai Point",
    ]);
    const id = res.json.id as string;
    await act(id, "activate");

    await visitAt("asha", teaQr);
    let shown = (
      await call("GET", `/me/organizations/${org}/challenges`, { as: "asha" })
    ).json.items.find((c: { id: string }) => c.id === id);
    expect(shown).toMatchObject({ progress: 1, completed: false, reward: { name: "Fair tote" } });
    await visitAt("asha", booksQr);
    shown = (
      await call("GET", `/me/organizations/${org}/challenges`, { as: "asha" })
    ).json.items.find((c: { id: string }) => c.id === id);
    expect(shown).toMatchObject({ progress: 2, completed: true });

    const claims = await call("GET", "/me/reward-claims", { as: "asha" });
    expect(
      claims.json.items.some((x: { reward?: { name: string }; rewardName?: string }) =>
        JSON.stringify(x).includes("Fair tote"),
      ),
    ).toBe(true);

    const c = await call("GET", `/challenges/${id}`, { as: "owner", org });
    expect(c.json.stats).toEqual({ started: 1, completions: 1, pointsAwarded: 40 });
    const r = await call("GET", `/challenges/${id}/results`, { as: "owner", org });
    expect(r.json.progress).toEqual([
      { step: 1, people: 1 },
      { step: 2, people: 1 },
    ]);
    expect(r.json.recent[0].detail).toBe("2 visits verified");
  });

  it("records the audit trail", async () => {
    const audit = await call("GET", "/audit-logs?category=challenges", { as: "owner", org });
    expect(audit.status, JSON.stringify(audit.json)).toBe(200);
    const summaries = audit.json.items.map((i: { summary: string }) => i.summary);
    expect(summaries).toEqual(
      expect.arrayContaining([
        "Created the challenge Fair trivia",
        "Started the challenge Fair trivia",
        "Scheduled the challenge Next week",
        "Paused the challenge Fair trivia",
        "Ended the challenge Fair trivia (paused)",
      ]),
    );
  });
});
