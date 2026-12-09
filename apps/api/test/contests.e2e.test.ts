import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// Contests: organisers build and publish them, players send text entries, organisers moderate,
// the assigned judge scores anonymously, and publishing results ranks and awards in one go.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
const KID = "test-key";
const WEB = "https://app.engage.test";
const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string, displayName = name) {
  const email = `${name}@contest.test`;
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
  await createUser("judge", "Jo Judge");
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
      body: { name: "Lantern Contests", slug: "lantern-contests" },
    })
  ).json.id;
  rivalOrg = (
    await call("POST", "/organizations", {
      as: "rival",
      body: { name: "Rival Contests", slug: "rival-contests" },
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
  const teaShop = await place("Chai Point", "chai-point-ct");
  tea = teaShop.location;
  const bookShop = await place("Book Nook", "book-nook-ct");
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

const criteria = [
  { name: "Idea", description: "How original it is", weight: 60 },
  { name: "Craft", description: "How well it's made", weight: 40 },
];
const contestBody = (o: Record<string, unknown> = {}) => ({
  name: "Lantern windows",
  kind: "creative",
  description: "Decorate your window",
  rules: "One idea per entry",
  entryOpensAt: day(-1),
  entryClosesAt: day(5),
  judgingEndsAt: day(8),
  maxEntriesPerPerson: 1,
  criteria,
  judgeIds: [users.judge!.id],
  prizes: [{ rewardId: "", label: "Certificate" }],
  ...o,
});

describe("contests", () => {
  let contestId: string;
  let ashaEntry: string;
  let benEntry: string;

  it("organisers create drafts; photo contests, outsiders and bad judges are refused", async () => {
    await admin.query(
      `insert into public.org_members (organization_id, user_id, role) values ($1, $2, 'contest_judge')`,
      [org, users.judge!.id],
    );
    const photo = await call("POST", "/contests", {
      as: "owner",
      org,
      body: contestBody({ kind: "photo" }),
    });
    expect(photo.status).toBe(422);
    expect(photo.json.error.code).toBe("PHOTO_UPLOADS_NOT_AVAILABLE");
    const stranger = await call("POST", "/contests", {
      as: "owner",
      org,
      body: contestBody({ judgeIds: [users.rival!.id] }),
    });
    expect(stranger.status).toBe(422);
    expect(stranger.json.error.code).toBe("UNKNOWN_JUDGE");
    const weights = await call("POST", "/contests", {
      as: "owner",
      org,
      body: contestBody({ criteria: [{ ...criteria[0], weight: 50 }, criteria[1]] }),
    });
    expect(weights.status).toBe(400);
    const judgeTries = await call("POST", "/contests", { as: "judge", org, body: contestBody() });
    expect(judgeTries.status).toBe(403);

    const made = await call("POST", "/contests", { as: "owner", org, body: contestBody() });
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    contestId = made.json.id;
    expect(made.json).toMatchObject({
      status: "draft",
      maxEntriesPerPerson: 1,
      judges: [{ id: users.judge!.id, name: "Jo Judge", isYou: false, scored: 0 }],
      prizes: [{ rank: 1, reward: null, label: "Certificate" }],
      stats: { entries: 0, pending: 0, approved: 0, rejected: 0 },
      resultsPublishedAt: null,
    });
    expect(made.json.criteria.map((k: { id: string }) => k.id).every(Boolean)).toBe(true);

    const other = await call("GET", `/contests/${contestId}`, { as: "rival", org: rivalOrg });
    expect(other.status).toBe(404);
  });

  it("publishing opens it; it then locks, and players enter once", async () => {
    const pub = await call("POST", `/contests/${contestId}/publish`, { as: "owner", org });
    expect(pub.status, JSON.stringify(pub.json)).toBe(200);
    expect(pub.json.status).toBe("open");
    const edit = await call("PATCH", `/contests/${contestId}`, {
      as: "owner",
      org,
      body: contestBody(),
    });
    expect(edit.status).toBe(409);
    expect(edit.json.error.code).toBe("CONTEST_LOCKED");

    const a = await call("POST", `/me/contests/${contestId}/entries`, {
      as: "asha",
      body: { title: "Paper lanterns", caption: "Hung in rows" },
    });
    expect(a.status, JSON.stringify(a.json)).toBe(201);
    ashaEntry = a.json.id;
    const again = await call("POST", `/me/contests/${contestId}/entries`, {
      as: "asha",
      body: { title: "Another one" },
    });
    expect(again.status).toBe(409);
    expect(again.json.error.code).toBe("ENTRY_LIMIT");
    const b = await call("POST", `/me/contests/${contestId}/entries`, {
      as: "ben",
      body: { title: "Star garland" },
    });
    benEntry = b.json.id;
    const outsider = await call("POST", `/me/contests/${contestId}/entries`, {
      as: "rival",
      body: { title: "Sneaky entry" },
    });
    expect(outsider.status).toBe(403);
    expect(outsider.json.error.code).toBe("NOT_A_PLAYER");
  });

  it("organisers see entrants and moderate; judges see entries anonymously", async () => {
    const forOwner = await call("GET", `/contests/${contestId}/entries`, { as: "owner", org });
    expect(forOwner.json.items).toHaveLength(2);
    expect(forOwner.json.items[0].customer.label).toBeTruthy();
    const forJudge = await call("GET", `/contests/${contestId}/entries`, { as: "judge", org });
    expect(forJudge.status).toBe(200);
    expect(forJudge.json.items.every((e: { customer: unknown }) => e.customer === null)).toBe(true);

    const byJudge = await call("POST", `/contests/${contestId}/entries/${ashaEntry}/moderate`, {
      as: "judge",
      org,
      body: { decision: "approved", reason: "" },
    });
    expect(byJudge.status).toBe(403);
    const noReason = await call("POST", `/contests/${contestId}/entries/${benEntry}/moderate`, {
      as: "owner",
      org,
      body: { decision: "rejected", reason: "" },
    });
    expect(noReason.status).toBe(400);
    for (const id of [ashaEntry, benEntry]) {
      const ok = await call("POST", `/contests/${contestId}/entries/${id}/moderate`, {
        as: "owner",
        org,
        body: { decision: "approved", reason: "" },
      });
      expect(ok.status, JSON.stringify(ok.json)).toBe(200);
      expect(ok.json.moderation).toBe("approved");
    }
  });

  it("only the assigned judge scores; results rank entries and are final", async () => {
    const contest = await call("GET", `/contests/${contestId}`, { as: "owner", org });
    const [idea, craft] = contest.json.criteria.map((k: { id: string }) => k.id);
    const notJudge = await call("PUT", `/contests/${contestId}/entries/${ashaEntry}/score`, {
      as: "owner",
      org,
      body: { scores: { [idea]: 5, [craft]: 5 }, note: "" },
    });
    expect(notJudge.status).toBe(403);
    expect(notJudge.json.error.code).toBe("NOT_A_JUDGE");
    const partial = await call("PUT", `/contests/${contestId}/entries/${ashaEntry}/score`, {
      as: "judge",
      org,
      body: { scores: { [idea]: 5 }, note: "" },
    });
    expect(partial.status).toBe(422);

    const s1 = await call("PUT", `/contests/${contestId}/entries/${ashaEntry}/score`, {
      as: "judge",
      org,
      body: { scores: { [idea]: 9, [craft]: 8 }, note: "Lovely" },
    });
    expect(s1.status, JSON.stringify(s1.json)).toBe(200);
    expect(s1.json.total).toBe(86);
    await call("PUT", `/contests/${contestId}/entries/${benEntry}/score`, {
      as: "judge",
      org,
      body: { scores: { [idea]: 4, [craft]: 4 }, note: "" },
    });
    const rescore = await call("PUT", `/contests/${contestId}/entries/${benEntry}/score`, {
      as: "judge",
      org,
      body: { scores: { [idea]: 6, [craft]: 5 }, note: "Better on a second look" },
    });
    expect(rescore.json.scores).toHaveLength(1);
    expect(rescore.json.total).toBe(56);

    const early = await call("POST", `/contests/${contestId}/publish-results`, {
      as: "owner",
      org,
    });
    expect(early.status).toBe(409);
    expect(early.json.error.code).toBe("CONTEST_STATUS");
    const closed = await call("POST", `/contests/${contestId}/close-entries`, { as: "owner", org });
    expect(closed.json.status).toBe("judging");
    expect(closed.json.fullyScored).toBe(2);
    expect(closed.json.judges[0].scored).toBe(2);

    const done = await call("POST", `/contests/${contestId}/publish-results`, { as: "owner", org });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect(done.json.status).toBe("published");
    expect(done.json.resultsPublishedAt).toBeTruthy();
    const ranked = await call("GET", `/contests/${contestId}/entries`, { as: "owner", org });
    expect(ranked.json.items.map((e: { id: string; rank: number }) => [e.id, e.rank])).toEqual([
      [ashaEntry, 1],
      [benEntry, 2],
    ]);

    const mine = await call("GET", `/me/organizations/${org}/contests`, { as: "asha" });
    expect(mine.json.items[0].winners).toEqual([
      expect.objectContaining({ rank: 1, isYou: true, title: "Paper lanterns" }),
    ]);

    const log = await call("GET", "/audit-logs?category=contests", { as: "owner", org });
    const actions = (log.json.items as { action: string }[]).map((i) => i.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "contest.created",
        "contest.publish",
        "contest.entry_approved",
        "contest.scored",
        "contest.score_changed",
        "contest.close_entries",
        "contest.publish_results",
      ]),
    );
  });
});
