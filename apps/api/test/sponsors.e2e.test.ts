import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// Sponsors: records, packages with a slot cap, placements, campaign contributions and an
// aggregate report that withholds small counts. Only owners, admins and festival admins
// may see them; the Sponsor role and business staff can't.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
const KID = "test-key";
const WEB = "https://app.engage.test";
const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string, displayName = name) {
  const email = `${name}@sponsors.test`;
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
let campaignId: string;

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  const pair = await generateKeyPair("RS256", { extractable: true });
  signingKey = pair.privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256", use: "sig" };
  for (const n of ["owner", "festival", "sponsorUser", "staff", "rival", "a", "b", "c"])
    await createUser(n);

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
      body: { name: "Monsoon Fest", slug: "monsoon-fest" },
    })
  ).json.id;
  rivalOrg = (
    await call("POST", "/organizations", {
      as: "rival",
      body: { name: "Rival Fest", slug: "rival-fest-sp" },
    })
  ).json.id;
  const b = await call("POST", "/businesses", {
    as: "owner",
    org,
    body: { name: "Tea Stall", slug: "tea-stall-sp" },
  });
  const loc = await call("POST", "/locations", {
    as: "owner",
    org,
    body: { businessId: b.json.id, name: "Tea stall", timezone: "Asia/Kolkata" },
  });
  for (const [who, role] of [
    ["festival", "festival_admin"],
    ["sponsorUser", "sponsor"],
  ] as const) {
    await admin.query(
      `insert into public.org_members (organization_id, user_id, role) values ($1, $2, $3)`,
      [org, users[who]!.id, role],
    );
  }
  await admin.query(
    `insert into public.business_members (organization_id, business_id, user_id, role)
     values ($1, $2, $3, 'business_owner')`,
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
        name: "Monsoon passport",
        audience: { scope: "everyone", requireMarketingConsent: false },
        rules: {
          startsAt: day(0),
          endsAt: day(7),
          maxParticipationsPerCustomer: 1,
          verification: "merchant_confirm",
        },
        locationIds: [loc.json.id],
        rewards: { pointsPerAction: 10, rewardIds: [] },
        branding: { headline: "Visit the stalls", accentColor: "#0f766e" },
      },
      publish: true,
    },
  });
  expect(campaign.status, JSON.stringify(campaign.json)).toBe(201);
  campaignId = campaign.json.id;
  for (const who of ["a", "b", "c"]) {
    const joined = await call("POST", `/campaigns/${campaignId}/join`, { as: who, body: {} });
    expect(joined.status, JSON.stringify(joined.json)).toBeLessThan(300);
  }
});

afterAll(async () => {
  await app?.close();
  await admin?.end();
});

const pkg = (over: Record<string, unknown> = {}) => ({
  name: "Gold",
  price: 150000,
  slots: "1",
  benefits: "Logo on the app\n\nBig screen slot ",
  placements: ["app_logo", "big_screen", "app_logo"],
  ...over,
});

const sponsor = (over: Record<string, unknown> = {}) => ({
  name: "Hill Tea Co",
  website: "https://hilltea.example",
  contactName: "Meera Nair",
  contactEmail: "meera@hilltea.example",
  contactPhone: "+91 98765 43210",
  status: "prospect",
  packageId: "",
  contractValue: "",
  startsAt: "",
  endsAt: "",
  placements: [{ kind: "app_logo", label: "Logo on the passport screen" }],
  contributions: [],
  notes: "",
  ...over,
});

let gold: string;
let hill: string;
let river: string;
let cloud: string;

describe("packages", () => {
  it("creates a package and tidies benefits and placements", async () => {
    const res = await call("POST", "/sponsor-packages", { as: "owner", org, body: pkg() });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    gold = res.json.id;
    expect(res.json).toMatchObject({
      name: "Gold",
      price: 150000,
      slots: 1,
      sold: 0,
      benefits: ["Logo on the app", "Big screen slot"],
      placements: ["app_logo", "big_screen"],
    });
    const dup = await call("POST", "/sponsor-packages", {
      as: "festival",
      org,
      body: pkg({ name: "gold" }),
    });
    expect(dup.status).toBe(409);
    expect(dup.json.error.code).toBe("PACKAGE_NAME_TAKEN");
    const bad = await call("POST", "/sponsor-packages", {
      as: "owner",
      org,
      body: pkg({ name: "Silver", placements: [], slots: "0" }),
    });
    expect(bad.status).toBe(400);
    const open = await call("POST", "/sponsor-packages", {
      as: "owner",
      org,
      body: pkg({ name: "Bronze", slots: "", price: 0 }),
    });
    expect(open.status, JSON.stringify(open.json)).toBe(201);
    expect(open.json.slots).toBeNull();
  });
});

describe("sponsors", () => {
  it("keeps sponsors to owners, admins and festival admins", async () => {
    for (const as of ["sponsorUser", "staff"]) {
      expect((await call("GET", "/sponsors", { as, org })).status).toBe(403);
      expect((await call("GET", "/sponsor-packages", { as, org })).status).toBe(403);
    }
    expect(
      (await call("POST", "/sponsors", { as: "sponsorUser", org, body: sponsor() })).status,
    ).toBe(403);
    expect((await call("GET", "/sponsors", { as: "festival", org })).status).toBe(200);
  });

  it("adds a sponsor and checks the form", async () => {
    const res = await call("POST", "/sponsors", { as: "owner", org, body: sponsor() });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    hill = res.json.id;
    expect(res.json).toMatchObject({
      name: "Hill Tea Co",
      status: "prospect",
      contact: { name: "Meera Nair", email: "meera@hilltea.example" },
      package: null,
      contractValue: null,
      startsAt: null,
      placements: [{ kind: "app_logo", label: "Logo on the passport screen", impressions: null }],
      contributions: [],
      rewards: [],
    });

    const active = await call("POST", "/sponsors", {
      as: "owner",
      org,
      body: sponsor({ name: "Nameless", status: "active", contactName: "" }),
    });
    expect(active.status).toBe(400);
    const dup = await call("POST", "/sponsors", {
      as: "owner",
      org,
      body: sponsor({ name: "hill tea co" }),
    });
    expect(dup.status).toBe(409);
    expect(dup.json.error.code).toBe("SPONSOR_NAME_TAKEN");
    const ghost = await call("POST", "/sponsors", {
      as: "owner",
      org,
      body: sponsor({
        name: "Ghost",
        contributions: [
          { campaignId: "00000000-0000-4000-8000-000000000000", kind: "cash", amount: 5, note: "" },
        ],
      }),
    });
    expect(ghost.status).toBe(422);
    expect(ghost.json.error.code).toBe("UNKNOWN_CAMPAIGN");
  });

  it("saves edits, keeps placement ids and records contributions", async () => {
    const before = (await call("GET", `/sponsors/${hill}`, { as: "owner", org })).json;
    const res = await call("PATCH", `/sponsors/${hill}`, {
      as: "owner",
      org,
      body: sponsor({
        status: "active",
        packageId: gold,
        contractValue: "150000",
        startsAt: day(-3),
        placements: [
          { id: before.placements[0].id, kind: "app_logo", label: "Logo on the passport screen" },
          { kind: "big_screen", label: "Main stage screen" },
        ],
        contributions: [
          { campaignId, kind: "cash", amount: 100000, note: "Prize money" },
          { campaignId, kind: "in_kind", amount: 20000, note: "Tea samples" },
        ],
      }),
    });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json.package).toEqual({ id: gold, name: "Gold" });
    expect(res.json.contractValue).toBe(150000);
    expect(res.json.placements[0].id).toBe(before.placements[0].id);
    expect(res.json.placements.map((p: { kind: string }) => p.kind)).toEqual([
      "app_logo",
      "big_screen",
    ]);
    expect(res.json.contributions).toHaveLength(2);
    expect(res.json.contributions[0].campaign).toEqual({
      id: campaignId,
      name: "Monsoon passport",
    });

    const packages = await call("GET", "/sponsor-packages", { as: "owner", org });
    expect(packages.json.items.find((p: { id: string }) => p.id === gold).sold).toBe(1);

    const audit = await call("GET", "/audit-logs?category=sponsors", { as: "owner", org });
    expect(audit.status, JSON.stringify(audit.json)).toBe(200);
    const summaries = audit.json.items.map((i: { summary: string }) => i.summary);
    expect(summaries).toEqual(
      expect.arrayContaining([
        "Added the sponsor Hill Tea Co",
        "Marked Hill Tea Co as active",
        "Created the sponsorship package Gold",
      ]),
    );
  });

  it("holds the package's slots, even when two sponsors race for the last one", async () => {
    const a = await call("POST", "/sponsors", {
      as: "owner",
      org,
      body: sponsor({ name: "River Bank", packageId: gold }),
    });
    const b = await call("POST", "/sponsors", {
      as: "owner",
      org,
      body: sponsor({ name: "Cloud Mobile", packageId: gold }),
    });
    expect([a.status, b.status]).toEqual([201, 201]); // prospects don't take a slot
    river = a.json.id;
    cloud = b.json.id;
    const activate = (id: string, name: string) =>
      call("PATCH", `/sponsors/${id}`, {
        as: "owner",
        org,
        body: sponsor({ name, packageId: gold, status: "active", startsAt: day(0) }),
      });

    const full = await activate(river, "River Bank");
    expect(full.status).toBe(409);
    expect(full.json.error.code).toBe("PACKAGE_FULL");

    // Free the slot (keeping Hill Tea's placements and contributions), then race two
    // sponsors for it.
    const current = (await call("GET", `/sponsors/${hill}`, { as: "owner", org })).json;
    const ended = await call("PATCH", `/sponsors/${hill}`, {
      as: "owner",
      org,
      body: sponsor({
        status: "ended",
        packageId: gold,
        startsAt: day(-3),
        endsAt: day(0),
        placements: current.placements.map((p: { id: string; kind: string; label: string }) => ({
          id: p.id,
          kind: p.kind,
          label: p.label,
        })),
        contributions: current.contributions.map(
          (c: {
            id: string;
            campaign: { id: string };
            kind: string;
            amount: number;
            note: string;
          }) => ({
            id: c.id,
            campaignId: c.campaign.id,
            kind: c.kind,
            amount: c.amount,
            note: c.note,
          }),
        ),
      }),
    });
    expect(ended.json.contributions.map((c: { id: string }) => c.id)).toEqual(
      current.contributions.map((c: { id: string }) => c.id),
    );
    expect(ended.status, JSON.stringify(ended.json)).toBe(200);
    const race = await Promise.all([
      activate(river, "River Bank"),
      activate(cloud, "Cloud Mobile"),
    ]);
    expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it("refuses to cut a package's slots below its active sponsors", async () => {
    const two = await call("PATCH", `/sponsor-packages/${gold}`, {
      as: "owner",
      org,
      body: pkg({ slots: "2" }),
    });
    expect(two.status, JSON.stringify(two.json)).toBe(200);
    const loser = (await call("GET", "/sponsors", { as: "owner", org })).json.items.find(
      (s: { id: string; status: string }) =>
        (s.id === river || s.id === cloud) && s.status === "prospect",
    );
    const second = await call("PATCH", `/sponsors/${loser.id}`, {
      as: "owner",
      org,
      body: sponsor({ name: loser.name, packageId: gold, status: "active", startsAt: day(0) }),
    });
    expect(second.status, JSON.stringify(second.json)).toBe(200);

    const cut = await call("PATCH", `/sponsor-packages/${gold}`, {
      as: "owner",
      org,
      body: pkg({ slots: "1" }),
    });
    expect(cut.status).toBe(409);
    expect(cut.json.error.code).toBe("PACKAGE_SLOTS_IN_USE");
  });

  it("deletes only prospects, and packages nobody is on", async () => {
    const del = await call("DELETE", `/sponsors/${river}`, { as: "owner", org });
    expect(del.status).toBe(409);
    expect(del.json.error.code).toBe("SPONSOR_NOT_PROSPECT");

    const inUse = await call("DELETE", `/sponsor-packages/${gold}`, { as: "owner", org });
    expect(inUse.status).toBe(409);
    expect(inUse.json.error.code).toBe("PACKAGE_IN_USE");

    const prospect = await call("POST", "/sponsors", {
      as: "owner",
      org,
      body: sponsor({ name: "Maybe Later" }),
    });
    const gone = await call("DELETE", `/sponsors/${prospect.json.id}`, { as: "owner", org });
    expect(gone.status, JSON.stringify(gone.json)).toBe(200);
    expect(gone.json).toEqual({ id: prospect.json.id, name: "Maybe Later" });
    expect((await call("GET", `/sponsors/${prospect.json.id}`, { as: "owner", org })).status).toBe(
      404,
    );
  });

  it("hides one organisation's sponsors from another", async () => {
    expect((await call("GET", `/sponsors/${hill}`, { as: "rival", org: rivalOrg })).status).toBe(
      404,
    );
    expect((await call("GET", `/sponsors/${hill}`, { as: "rival", org })).status).toBe(404);
    expect((await call("GET", "/sponsors", { as: "rival", org: rivalOrg })).json.items).toEqual([]);
  });
});

describe("the sponsor report", () => {
  it("reports aggregates, withholds small counts and never estimates impressions", async () => {
    // A reward funded by Hill Tea Co, claimed by two people.
    const { rows } = await admin.query<{ id: string }>(
      `insert into public.rewards (organization_id, name, type, status, sponsor_name, fulfilment)
       values ($1, 'Free masala chai', 'sponsor', 'active', ' hill tea co', 'pickup') returning id`,
      [org],
    );
    const rewardId = rows[0]!.id;
    const customers = await admin.query<{ id: string }>(
      `select id from public.customers where organization_id = $1 order by created_at limit 2`,
      [org],
    );
    for (const [n, c] of customers.rows.entries()) {
      await admin.query(
        `insert into public.reward_claims
           (organization_id, reward_id, customer_id, status, staff_code, expires_at)
         values ($1, $2, $3, 'claimed', $4, now() + interval '7 days')`,
        [org, rewardId, c.id, `ABCDE${n + 2}`],
      );
    }

    const s = await call("GET", `/sponsors/${hill}`, { as: "owner", org });
    expect(s.json.rewards).toEqual([{ id: rewardId, name: "Free masala chai" }]);

    const res = await call("GET", `/sponsors/${hill}/report`, { as: "festival", org });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    const r = res.json;
    expect(r.privacyThreshold).toBe(5);
    const m = Object.fromEntries(r.metrics.map((x: { key: string }) => [x.key, x]));
    expect(m.impressions).toMatchObject({ value: null, kind: "unavailable" });
    expect(m.claims).toMatchObject({ value: null, kind: "suppressed" });
    expect(m.people).toMatchObject({ value: null, kind: "suppressed" });
    expect(m.redeemed).toMatchObject({ value: 0, kind: "measured" });
    expect(m.participants).toMatchObject({ value: null, kind: "suppressed" }); // 3 joined
    expect(m.contributed).toMatchObject({ value: 120000, kind: "measured" });
    expect(r.rewards).toEqual([
      { id: rewardId, name: "Free masala chai", claims: null, redeemed: null, suppressed: true },
    ]);
    expect(r.campaigns).toEqual([
      { id: campaignId, name: "Monsoon passport", contributed: 120000 },
    ]);
    expect(r.placements.map((p: { measurable: boolean }) => p.measurable)).toEqual([true, false]);
    expect(JSON.stringify(r)).not.toContain("meera");

    expect((await call("GET", `/sponsors/${hill}/report`, { as: "sponsorUser", org })).status).toBe(
      403,
    );
  });
});
