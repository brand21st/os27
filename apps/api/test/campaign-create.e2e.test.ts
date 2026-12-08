import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// /dashboard/campaigns/create end to end: the exact payloads the wizard sends to POST /campaigns,
// through HTTP against real Postgres (InsForge migrations + RLS), checking the rows it writes.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let db: pg.Pool;
let signingKey: Key;
const KID = "test-key";
const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string) {
  const email = `${name}@create.test`;
  const { rows } = await db.query<{ id: string }>(
    `insert into auth.users (email, email_verified, profile)
     values ($1, true, jsonb_build_object('name', $2::text)) returning id`,
    [email, name],
  );
  users[name] = { id: rows[0]!.id, email };
}

const tokenFor = (name: string) =>
  new SignJWT({ email: users[name]!.email, role: "authenticated" })
    .setProtectedHeader({ alg: "RS256", kid: KID })
    .setSubject(users[name]!.id)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(signingKey);

async function call(
  method: "GET" | "POST" | "PUT" | "PATCH",
  url: string,
  o: { as?: string; org?: string; body?: unknown; headers?: Record<string, string> } = {},
) {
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

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** What the wizard submits when you accept every default (campaign-wizard.tsx defaultValues). */
function wizardConfig(o: Partial<Record<string, any>> & { locationIds: string[] }) {
  return {
    schemaVersion: 1,
    objective: o.objective ?? "footfall",
    type: o.type ?? "treasure_hunt",
    name: o.name ?? "Treasure Hunt campaign",
    audience: o.audience ?? { scope: "everyone", requireMarketingConsent: true },
    rules: {
      startsAt: day(1),
      endsAt: day(15),
      maxParticipationsPerCustomer: 1,
      verification: "merchant_confirm",
      ...o.rules,
    },
    locationIds: o.locationIds,
    rewards: { pointsPerAction: 10, rewardIds: [], ...o.rewards },
    branding: { headline: "Find every stall", accentColor: "#7B61FF", ...o.branding },
  };
}

const create = (body: unknown, as = "owner", orgId = org, headers?: Record<string, string>) =>
  call("POST", "/campaigns", { as, org: orgId, body, headers });

const count = async (sql: string, params: unknown[]) =>
  Number((await db.query(sql, params)).rows[0].n);

let org: string;
let otherOrg: string;
let locUtc: string;
let locKolkata: string;
let locInactive: string;
let foreignLoc: string;
let reward: string;
let archivedReward: string;
let foreignReward: string;

beforeAll(async () => {
  db = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  const pair = await generateKeyPair("RS256", { extractable: true });
  signingKey = pair.privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256", use: "sig" };
  for (const u of ["owner", "outsider", "viewer", "staff"]) await createUser(u);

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

  const mk = async (as: string, name: string, slug: string) =>
    (await call("POST", "/organizations", { as, body: { name, slug } })).json.id as string;
  org = await mk("owner", "Create Fest", "create-fest");
  otherOrg = await mk("outsider", "Other Co", "create-other");

  const biz = await call("POST", "/businesses", {
    as: "owner",
    org,
    body: { name: "Chai Point", slug: "chai-point-create" },
  });
  const loc = async (o: string, as: string, businessId: string, name: string, timezone: string) =>
    (await call("POST", "/locations", { as, org: o, body: { businessId, name, timezone } })).json
      .id as string;
  locUtc = await loc(org, "owner", biz.json.id, "Chai Point, Mall Road", "UTC");
  locKolkata = await loc(org, "owner", biz.json.id, "Chai Point, MG Road", "Asia/Kolkata");
  locInactive = await loc(org, "owner", biz.json.id, "Chai Point, Closed", "UTC");
  await db.query(`update public.locations set status = 'inactive' where id = $1`, [locInactive]);

  const otherBiz = await call("POST", "/businesses", {
    as: "outsider",
    org: otherOrg,
    body: { name: "Other Biz", slug: "other-biz-create" },
  });
  foreignLoc = await loc(otherOrg, "outsider", otherBiz.json.id, "Elsewhere", "UTC");

  const rw = async (o: string, name: string, status: string) =>
    (
      await db.query<{ id: string }>(
        `insert into public.rewards (organization_id, name, type, points_cost, status)
         values ($1, $2, 'physical_gift', 50, $3) returning id`,
        [o, name, status],
      )
    ).rows[0]!.id;
  reward = await rw(org, "Free chai", "active");
  archivedReward = await rw(org, "Old mug", "archived");
  foreignReward = await rw(otherOrg, "Not yours", "active");

  await db.query(
    `insert into public.org_members (organization_id, user_id, role) values ($1, $2, 'sponsor')`,
    [org, users.viewer!.id],
  );
  await db.query(
    `insert into public.business_members (organization_id, business_id, user_id, role)
     values ($1, $2, $3, 'business_owner')`,
    [org, biz.json.id, users.staff!.id],
  );
});

afterAll(async () => {
  await app?.close();
  await db?.end();
});

describe("Save draft (wizard defaults)", () => {
  let id: string;
  let config: ReturnType<typeof wizardConfig>;

  it("returns a draft summary", async () => {
    config = wizardConfig({ locationIds: [locUtc] });
    const res = await create({ config, publish: false });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({
      name: "Treasure Hunt campaign",
      type: "treasure_hunt",
      status: "draft",
      configVersion: 1,
      participants: 0,
      startsAt: `${day(1)}T00:00:00.000Z`,
      endsAt: `${day(15)}T23:59:59.999Z`,
    });
    id = res.json.id;
  });

  it("writes the campaign, version 1 with the exact config, and its locations", async () => {
    const { rows } = await db.query(`select * from public.campaigns where id = $1`, [id]);
    expect(rows[0]).toMatchObject({
      organization_id: org,
      lifecycle: "draft",
      current_version: 1,
      published_version: null,
      published_at: null,
      created_by: users.owner!.id,
    });
    const v = await db.query(
      `select version, config, created_by from public.campaign_versions where campaign_id = $1`,
      [id],
    );
    expect(v.rows).toHaveLength(1);
    expect(v.rows[0]).toMatchObject({ version: 1, config, created_by: users.owner!.id });
    const locs = await db.query(
      `select location_id from public.campaign_locations where campaign_id = $1`,
      [id],
    );
    expect(locs.rows.map((r) => r.location_id)).toEqual([locUtc]);
  });

  it("creates no checkpoints until published", async () => {
    expect(
      await count(`select count(*) n from public.checkpoints where campaign_id = $1`, [id]),
    ).toBe(0);
  });

  it("records the audit log, domain event and outbox message", async () => {
    expect(
      await count(
        `select count(*) n from public.audit_logs
          where target_id = $1 and action = 'campaign.created' and actor_user_id = $2`,
        [id, users.owner!.id],
      ),
    ).toBe(1);
    const ev = await db.query(
      `select e.id from public.domain_events e
        where e.type = 'campaign.created' and e.metadata->>'targetId' = $1`,
      [id],
    );
    expect(ev.rows).toHaveLength(1);
    expect(
      await count(`select count(*) n from public.outbox where event_id = $1`, [ev.rows[0].id]),
    ).toBe(1);
  });

  it("is listed and readable back as the same config", async () => {
    const list = await call("GET", "/campaigns?status=draft", { as: "owner", org });
    expect(list.json.items.map((c: { id: string }) => c.id)).toContain(id);
    const detail = await call("GET", `/campaigns/${id}`, { as: "owner", org });
    expect(detail.json.config).toEqual(config);
  });
});

describe("Schedule campaign (publish: true)", () => {
  it("future start → scheduled, published v1, a checkpoint per location", async () => {
    const res = await create({
      config: wizardConfig({
        name: "Two stall hunt",
        locationIds: [locUtc, locKolkata],
        rewards: { pointsPerAction: 25, rewardIds: [reward] },
      }),
      publish: true,
    });
    expect(res.status).toBe(201);
    expect(res.json.status).toBe("scheduled");
    const { rows } = await db.query(
      `select lifecycle, published_version, published_at from public.campaigns where id = $1`,
      [res.json.id],
    );
    expect(rows[0]).toMatchObject({ lifecycle: "published", published_version: 1 });
    expect(rows[0].published_at).toBeInstanceOf(Date);
    const cps = await db.query(
      `select location_id, points, status from public.checkpoints where campaign_id = $1
        order by name`,
      [res.json.id],
    );
    expect(cps.rows).toEqual([
      { location_id: locKolkata, points: 25, status: "active" },
      { location_id: locUtc, points: 25, status: "active" },
    ]);
    expect(
      await count(
        `select count(*) n from public.audit_logs where target_id = $1 and action = 'campaign.published'`,
        [res.json.id],
      ),
    ).toBe(1);
  });

  it("start today → active immediately", async () => {
    const res = await create({
      config: wizardConfig({
        name: "Today hunt",
        locationIds: [locUtc],
        rules: { startsAt: day(0), verification: "rotating_qr" },
      }),
      publish: true,
    });
    expect(res.status).toBe(201);
    expect(res.json.status).toBe("active");
  });

  it("digital passport publishes too", async () => {
    const res = await create({
      config: wizardConfig({ name: "Passport", type: "digital_passport", locationIds: [locUtc] }),
      publish: true,
    });
    expect(res.status).toBe(201);
    expect(res.json.type).toBe("digital_passport");
  });

  it("reads whole days in the first location's timezone", async () => {
    const res = await create({
      config: wizardConfig({
        name: "IST hunt",
        locationIds: [locKolkata, locUtc],
        rules: { startsAt: "2027-03-01", endsAt: "2027-03-05" },
      }),
    });
    expect(res.json).toMatchObject({
      startsAt: "2027-02-28T18:30:00.000Z",
      endsAt: "2027-03-05T18:29:59.999Z",
    });
  });
});

describe("publish failures roll back the whole create", () => {
  const cases: [string, () => Record<string, any>, number, string][] = [
    [
      "a type whose engine isn't live",
      () => ({ type: "quiz" }),
      422,
      "CAMPAIGN_TYPE_NOT_AVAILABLE",
    ],
    [
      "receipt verification",
      () => ({ rules: { verification: "purchase_receipt" } }),
      422,
      "VERIFICATION_NOT_AVAILABLE",
    ],
    [
      "a window that already ended",
      () => ({ rules: { startsAt: day(-10), endsAt: day(-2) } }),
      422,
      "CAMPAIGN_WINDOW_PAST",
    ],
    ["an inactive location", () => ({ locationIds: [locInactive] }), 422, "LOCATION_INACTIVE"],
    [
      "another org's reward",
      () => ({ rewards: { rewardIds: [foreignReward] } }),
      422,
      "UNKNOWN_REWARD",
    ],
    [
      "an archived reward",
      () => ({ rewards: { rewardIds: [archivedReward] } }),
      422,
      "UNKNOWN_REWARD",
    ],
    [
      "a non-UUID reward id",
      () => ({ rewards: { rewardIds: ["free-chai"] } }),
      422,
      "UNKNOWN_REWARD",
    ],
  ];

  it.each(cases)("refuses %s and leaves no rows behind", async (_, over, status, code) => {
    const name = `Rollback ${code} ${Math.random().toString(36).slice(2, 7)}`;
    const res = await create({
      config: wizardConfig({ name, locationIds: [locUtc], ...over() }),
      publish: true,
    });
    expect(res.status).toBe(status);
    expect(res.json.error.code).toBe(code);
    expect(await count(`select count(*) n from public.campaigns where name = $1`, [name])).toBe(0);
  });

  it("but the same configs save fine as drafts", async () => {
    for (const [, over] of cases) {
      const res = await create({
        config: wizardConfig({ name: "Draft ok", locationIds: [locUtc], ...over() }),
        publish: false,
      });
      expect(res.status).toBe(201);
    }
  });
});

describe("validation (what the wizard's zod schema should already block)", () => {
  const bad: [string, Record<string, any>, string][] = [
    ["short name", { name: "ab" }, "config.name"],
    ["long name", { name: "x".repeat(81) }, "config.name"],
    ["end before start", { rules: { startsAt: day(5), endsAt: day(2) } }, "config.rules.endsAt"],
    ["bad date", { rules: { startsAt: "15/01/2027" } }, "config.rules.startsAt"],
    [
      "0 participations",
      { rules: { maxParticipationsPerCustomer: 0 } },
      "config.rules.maxParticipationsPerCustomer",
    ],
    [
      "101 participations",
      { rules: { maxParticipationsPerCustomer: 101 } },
      "config.rules.maxParticipationsPerCustomer",
    ],
    ["negative points", { rewards: { pointsPerAction: -1 } }, "config.rewards.pointsPerAction"],
    ["short headline", { branding: { headline: "hi" } }, "config.branding.headline"],
    ["colour name", { branding: { accentColor: "purple" } }, "config.branding.accentColor"],
    ["unknown type", { type: "lottery" }, "config.type"],
    ["unknown objective", { objective: "fame" }, "config.objective"],
    ["no locations", { locationIds: [] }, "config.locationIds"],
    ["non-uuid location", { locationIds: ["main-road"] }, "config.locationIds.0"],
  ];

  it.each(bad)("rejects %s with a field path", async (_, over, path) => {
    const res = await create({ config: wizardConfig({ locationIds: [locUtc], ...over }) });
    expect(res.status).toBe(400);
    expect(res.json.error.details.issues.map((i: { path: string }) => i.path)).toContain(path);
  });

  it("rejects a missing body and an unknown schema version", async () => {
    expect((await create(undefined)).status).toBe(400);
    const v2 = { ...wizardConfig({ locationIds: [locUtc] }), schemaVersion: 2 };
    expect((await create({ config: v2 })).status).toBe(400);
  });

  it("coerces numeric strings from <input type=number>", async () => {
    const res = await create({
      config: wizardConfig({
        name: "Coerced",
        locationIds: [locUtc],
        rules: { maxParticipationsPerCustomer: "3" },
        rewards: { pointsPerAction: "15" },
      }),
    });
    expect(res.status).toBe(201);
    const v = await db.query(`select config from public.campaign_versions where campaign_id = $1`, [
      res.json.id,
    ]);
    expect(v.rows[0].config.rules.maxParticipationsPerCustomer).toBe(3);
    expect(v.rows[0].config.rewards.pointsPerAction).toBe(15);
  });

  it("dedupes and lowercases location ids before storing them", async () => {
    const res = await create({
      config: wizardConfig({
        name: "Dupes",
        locationIds: [locUtc, locUtc.toUpperCase(), locKolkata],
      }),
    });
    expect(res.status).toBe(201);
    const locs = await count(
      `select count(*) n from public.campaign_locations where campaign_id = $1`,
      [res.json.id],
    );
    expect(locs).toBe(2);
  });

  it("refuses locations from another org or that don't exist", async () => {
    for (const l of [foreignLoc, crypto.randomUUID()]) {
      const res = await create({ config: wizardConfig({ locationIds: [locUtc, l] }) });
      expect(res.status).toBe(422);
      expect(res.json.error.code).toBe("UNKNOWN_LOCATION");
    }
  });
});

describe("access", () => {
  const body = () => ({ config: wizardConfig({ name: "Access", locationIds: [locUtc] }) });

  it("needs sign-in", async () => {
    const res = await call("POST", "/campaigns", { org, body: body() });
    expect(res.status).toBe(401);
  });

  it("needs campaigns.manage (sponsors and shop owners can't create)", async () => {
    expect((await create(body(), "viewer")).status).toBe(403);
    expect((await create(body(), "staff")).status).toBe(403);
  });

  it("can't create in an org you're not in", async () => {
    const res = await create(body(), "outsider", org);
    expect([403, 404]).toContain(res.status);
    expect(
      await count(`select count(*) n from public.campaigns where created_by = $1`, [
        users.outsider!.id,
      ]),
    ).toBe(0);
  });

  it("needs an organization header", async () => {
    const res = await call("POST", "/campaigns", { as: "owner", body: body() });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });
});

describe("idempotency (the wizard sends a fresh Idempotency-Key per click)", () => {
  it("replays a retried submit instead of creating twice", async () => {
    const key = crypto.randomUUID();
    const body = { config: wizardConfig({ name: "Retry me", locationIds: [locUtc] }) };
    const a = await create(body, "owner", org, { "idempotency-key": key });
    const b = await create(body, "owner", org, { "idempotency-key": key });
    expect(b.json.id).toBe(a.json.id);
    expect(b.headers["idempotent-replayed"]).toBe("true");
    expect(await count(`select count(*) n from public.campaigns where name = 'Retry me'`, [])).toBe(
      1,
    );
  });

  it("refuses the same key with a different body", async () => {
    const key = crypto.randomUUID();
    await create({ config: wizardConfig({ name: "Key A", locationIds: [locUtc] }) }, "owner", org, {
      "idempotency-key": key,
    });
    const res = await create(
      { config: wizardConfig({ name: "Key B", locationIds: [locUtc] }) },
      "owner",
      org,
      { "idempotency-key": key },
    );
    expect(res.status).toBe(422);
    expect(res.json.error.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("double-click with the same key at once creates one campaign", async () => {
    const key = crypto.randomUUID();
    const body = { config: wizardConfig({ name: "Double click", locationIds: [locUtc] }) };
    const results = await Promise.all([
      create(body, "owner", org, { "idempotency-key": key }),
      create(body, "owner", org, { "idempotency-key": key }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(expect.arrayContaining([201]));
    expect(
      await count(`select count(*) n from public.campaigns where name = 'Double click'`, []),
    ).toBe(1);
  });
});

describe("RLS", () => {
  it("another org's member can't read the new campaign", async () => {
    const res = await create({ config: wizardConfig({ name: "Private", locationIds: [locUtc] }) });
    const peek = await call("GET", `/campaigns/${res.json.id}`, { as: "outsider", org: otherOrg });
    expect(peek.status).toBe(404);
    const list = await call("GET", "/campaigns?q=Private", { as: "outsider", org: otherOrg });
    expect(list.json.total).toBe(0);
  });
});
