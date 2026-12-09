import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// M4 end to end: campaigns, checkpoints, smart QR codes, short links and verified visits,
// through HTTP against real Postgres with the InsForge migrations and RLS.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
const KID = "test-key";
const WEB = "https://app.engage.test";
const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string, displayName = name) {
  const email = `${name}@m4.test`;
  const { rows } = await admin.query<{ id: string }>(
    `insert into auth.users (email, email_verified, profile)
     values ($1, true, jsonb_build_object('name', $2::text)) returning id`,
    [email, displayName],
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

interface CallOptions {
  as?: string;
  org?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

async function call(method: "GET" | "POST" | "PUT" | "PATCH", url: string, o: CallOptions = {}) {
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

const today = () => new Date().toISOString().slice(0, 10);
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

function config(overrides: {
  name: string;
  type?: string;
  verification?: string;
  locationIds: string[];
  max?: number;
}) {
  return {
    schemaVersion: 1,
    objective: "footfall",
    type: overrides.type ?? "treasure_hunt",
    name: overrides.name,
    audience: { scope: "everyone", requireMarketingConsent: false },
    rules: {
      startsAt: today(),
      endsAt: inDays(7),
      maxParticipationsPerCustomer: overrides.max ?? 1,
      verification: overrides.verification ?? "rotating_qr",
    },
    locationIds: overrides.locationIds,
    rewards: { pointsPerAction: 20, rewardIds: [] },
    branding: { headline: "Find every stall", accentColor: "#4c1d95" },
  };
}

let org: string;
let otherOrg: string;
let location: string;

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  const pair = await generateKeyPair("RS256", { extractable: true });
  signingKey = pair.privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256", use: "sig" };

  await createUser("organizer");
  await createUser("rival");
  await createUser("shopkeeper");
  await createUser("sponsor");
  await createUser("priya", "Priya Sharma");
  await createUser("ravi", "Ravi Kumar");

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
      as: "organizer",
      body: { name: "Hill Fest", slug: "hill-fest" },
    })
  ).json.id;
  otherOrg = (
    await call("POST", "/organizations", { as: "rival", body: { name: "Rival", slug: "rival-m4" } })
  ).json.id;
  const business = await call("POST", "/businesses", {
    as: "organizer",
    org,
    body: { name: "Spice Stall", slug: "spice-stall" },
  });
  const loc = await call("POST", "/locations", {
    as: "organizer",
    org,
    body: { businessId: business.json.id, name: "Spice Stall, Main Road", timezone: "UTC" },
  });
  location = loc.json.id;
  await admin.query(
    `insert into public.business_members (organization_id, business_id, user_id, role)
     values ($1, $2, $3, 'business_owner')`,
    [org, business.json.id, users.shopkeeper!.id],
  );
  await admin.query(
    `insert into public.org_members (organization_id, user_id, role) values ($1, $2, 'sponsor')`,
    [org, users.sponsor!.id],
  );
});

afterAll(async () => {
  await app?.close();
  await admin?.end();
});

describe("campaign lifecycle", () => {
  let draftId: string;

  it("creates a draft from the wizard config, replaying retries", async () => {
    const body = {
      config: config({ name: "Winter hunt", locationIds: [location] }),
      publish: false,
    };
    const headers = { "idempotency-key": "create-winter-hunt-01" };
    const res = await call("POST", "/campaigns", { as: "organizer", org, body, headers });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({
      name: "Winter hunt",
      type: "treasure_hunt",
      status: "draft",
      participants: 0,
      configVersion: 1,
      budget: null,
    });
    expect(res.json.startsAt).toBe(`${today()}T00:00:00.000Z`);
    draftId = res.json.id;
    const again = await call("POST", "/campaigns", { as: "organizer", org, body, headers });
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.json.id).toBe(draftId);
  });

  it("validates the config and the locations", async () => {
    const bad = await call("POST", "/campaigns", {
      as: "organizer",
      org,
      body: { config: { ...config({ name: "x", locationIds: [] }) } },
    });
    expect(bad.status).toBe(400);
    const paths = bad.json.error.details.issues.map((i: { path: string }) => i.path);
    expect(paths).toEqual(expect.arrayContaining(["config.name", "config.locationIds"]));

    const foreign = await call("POST", "/campaigns", {
      as: "organizer",
      org,
      body: { config: config({ name: "Nope", locationIds: [crypto.randomUUID()] }) },
    });
    expect(foreign.status).toBe(422);
    expect(foreign.json.error.code).toBe("UNKNOWN_LOCATION");
  });

  it("lists campaigns with filters, and only for members with campaigns.read", async () => {
    const res = await call("GET", "/campaigns?status=draft&q=winter", { as: "organizer", org });
    expect(res.json).toMatchObject({ total: 1, page: 1, items: [{ id: draftId }] });
    expect((await call("GET", "/campaigns", { as: "shopkeeper", org })).status).toBe(403);
    expect((await call("GET", "/campaigns", { as: "sponsor", org })).status).toBe(200);
    expect(
      (await call("GET", `/campaigns/${draftId}`, { as: "rival", org: otherOrg })).status,
    ).toBe(404);
  });

  it("refuses to publish types and verification methods that aren't live yet", async () => {
    const quiz = await call("POST", "/campaigns", {
      as: "organizer",
      org,
      body: { config: config({ name: "Quiz night", type: "quiz", locationIds: [location] }) },
    });
    const res = await call("POST", `/campaigns/${quiz.json.id}/publish`, { as: "organizer", org });
    expect(res.status).toBe(422);
    expect(res.json.error.code).toBe("CAMPAIGN_TYPE_NOT_AVAILABLE");
  });

  it("schedules a future campaign and starts it now when published again", async () => {
    const later = config({ name: "Starts next week", locationIds: [location] });
    later.rules.startsAt = inDays(3);
    later.rules.endsAt = inDays(10);
    const created = await call("POST", "/campaigns", {
      as: "organizer",
      org,
      body: { config: later, publish: true },
    });
    expect(created.json).toMatchObject({ status: "scheduled", configVersion: 1 });

    const started = await call("POST", `/campaigns/${created.json.id}/publish`, {
      as: "organizer",
      org,
    });
    expect(started.status).toBe(200);
    expect(started.json).toMatchObject({ status: "active", configVersion: 2 });

    const detail = await call("GET", `/campaigns/${created.json.id}`, { as: "organizer", org });
    expect(detail.json).toMatchObject({ publishedVersion: 2, hasUnpublishedChanges: false });
    expect(detail.json.config.rules.startsAt).toBe(today());
    expect(detail.json.versions[1].changed).toEqual(["rules"]);

    // Already live with nothing new: publishing again is still refused.
    const again = await call("POST", `/campaigns/${created.json.id}/publish`, {
      as: "organizer",
      org,
    });
    expect(again.status).toBe(409);
    await call("POST", `/campaigns/${created.json.id}/archive`, { as: "organizer", org });
  });

  it("versions edits, publishes, republishes edits, pauses, resumes, duplicates and archives", async () => {
    const edit = await call("PUT", `/campaigns/${draftId}/config`, {
      as: "organizer",
      org,
      body: { config: config({ name: "Winter treasure hunt", locationIds: [location] }) },
    });
    expect(edit.json).toMatchObject({ name: "Winter treasure hunt", configVersion: 2 });

    const published = await call("POST", `/campaigns/${draftId}/publish`, { as: "organizer", org });
    expect(published.status).toBe(200);
    expect(published.json.status).toBe("active");
    const cps = await call("GET", `/campaigns/${draftId}/checkpoints`, { as: "organizer", org });
    expect(cps.json.items).toEqual([
      expect.objectContaining({ name: "Spice Stall, Main Road", points: 20, status: "active" }),
    ]);

    const again = await call("POST", `/campaigns/${draftId}/publish`, { as: "organizer", org });
    expect(again.status).toBe(409);

    await call("PUT", `/campaigns/${draftId}/config`, {
      as: "organizer",
      org,
      body: { config: config({ name: "Winter hunt 2", locationIds: [location], max: 3 }) },
    });
    const detail = await call("GET", `/campaigns/${draftId}`, { as: "organizer", org });
    expect(detail.json).toMatchObject({
      name: "Winter treasure hunt",
      publishedVersion: 2,
      configVersion: 3,
      hasUnpublishedChanges: true,
    });
    // The dashboard's detail page reads the version history from this response.
    expect(detail.json.versions).toEqual([
      expect.objectContaining({ version: 1, changed: [], savedBy: expect.any(String) }),
      expect.objectContaining({ version: 2, changed: expect.arrayContaining(["name"]) }),
      expect.objectContaining({ version: 3, changed: expect.arrayContaining(["name", "rules"]) }),
    ]);
    expect(typeof detail.json.versions[0].savedAt).toBe("string");
    const typeChange = await call("PUT", `/campaigns/${draftId}/config`, {
      as: "organizer",
      org,
      body: {
        config: config({ name: "x-type", type: "digital_passport", locationIds: [location] }),
      },
    });
    expect(typeChange.json.error.code).toBe("CAMPAIGN_TYPE_LOCKED");
    const republished = await call("POST", `/campaigns/${draftId}/publish`, {
      as: "organizer",
      org,
    });
    expect(republished.json).toMatchObject({ name: "Winter hunt 2", configVersion: 3 });

    expect(
      (await call("POST", `/campaigns/${draftId}/pause`, { as: "organizer", org })).json.status,
    ).toBe("paused");
    expect(
      (await call("POST", `/campaigns/${draftId}/resume`, { as: "organizer", org })).json.status,
    ).toBe("active");
    const copy = await call("POST", `/campaigns/${draftId}/duplicate`, { as: "organizer", org });
    expect(copy.json).toMatchObject({ name: "Winter hunt 2 (copy)", status: "draft" });
    const versions = await call("GET", `/campaigns/${draftId}/versions`, { as: "organizer", org });
    expect(versions.json.items.map((v: { version: number }) => v.version)).toEqual([3, 2, 1]);
    expect(
      (await call("POST", `/campaigns/${copy.json.id}/archive`, { as: "organizer", org })).json
        .status,
    ).toBe("archived");
    expect(
      (await call("POST", `/campaigns/${draftId}/launch`, { as: "organizer", org })).status,
    ).toBe(404);
    expect((await call("POST", `/campaigns/${draftId}/pause`, { as: "sponsor", org })).status).toBe(
      403,
    );
  });
});

describe("rotating QR visits", () => {
  let campaignId: string;
  let checkpointId: string;

  beforeAll(async () => {
    const res = await call("POST", "/campaigns", {
      as: "organizer",
      org,
      body: { config: config({ name: "Stall hop", locationIds: [location] }), publish: true },
    });
    campaignId = res.json.id;
    const cps = await call("GET", `/checkpoints?locationId=${location}&campaignId=${campaignId}`, {
      as: "shopkeeper",
      org,
    });
    checkpointId = cps.json.items[0].id;
  });

  it("shows the public campaign without sign-in and progress when signed in", async () => {
    const pub = await call("GET", `/public/campaigns/${campaignId}`);
    expect(pub.status).toBe(200);
    expect(pub.json).toMatchObject({ name: "Stall hop", status: "active", me: null });
    expect(pub.json.checkpoints).toHaveLength(1);
  });

  it("verifies a visit from the staff screen's token exactly once", async () => {
    const token = await call("POST", `/checkpoints/${checkpointId}/tokens`, {
      as: "shopkeeper",
      org,
      body: { ttlSeconds: 60 },
    });
    expect(token.status).toBe(201);
    expect(token.json.verifyUrl).toBe(`${WEB}/v/${token.json.token}`);

    const notJoined = await call("POST", "/visits/verify", {
      as: "priya",
      body: { token: token.json.token },
    });
    expect(notJoined.status).toBe(409);
    expect(notJoined.json.error.code).toBe("NOT_JOINED");

    const join = await call("POST", `/campaigns/${campaignId}/join`, {
      as: "priya",
      body: { consents: ["marketing_email"] },
    });
    expect(join.status).toBe(200);
    expect(join.json).toMatchObject({ campaignId, joined: true });

    const visit = await call("POST", "/visits/verify", {
      as: "priya",
      body: { token: token.json.token },
    });
    expect(visit.status).toBe(200);
    expect(visit.json).toMatchObject({ campaignId, checkpointId, points: 20 });

    const replay = await call("POST", "/visits/verify", {
      as: "priya",
      body: { token: token.json.token },
    });
    expect(replay.status).toBe(410);
    expect(replay.json.error).toMatchObject({
      code: "TOKEN_INVALID",
      message: "This code has expired. Ask staff to show a new one.",
    });

    const me = await call("GET", `/me/campaigns/${campaignId}`, { as: "priya" });
    expect(me.json.me).toMatchObject({ joined: true, visits: [{ checkpointId, points: 20 }] });

    const list = await call("GET", `/campaigns?q=Stall`, { as: "sponsor", org });
    expect(list.json.items[0]).toMatchObject({ participants: 1, verifiedConversions: 1 });
  });

  it("says when the visit is already verified today", async () => {
    const token = await call("POST", `/checkpoints/${checkpointId}/tokens`, {
      as: "shopkeeper",
      org,
      body: {},
    });
    const res = await call("POST", "/visits/verify", {
      as: "priya",
      body: { token: token.json.token },
    });
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe("ALREADY_VERIFIED_TODAY");
  });

  it("only lets staff at the location or visits.verify holders issue tokens", async () => {
    const sponsor = await call("POST", `/checkpoints/${checkpointId}/tokens`, {
      as: "sponsor",
      org,
      body: {},
    });
    expect(sponsor.status).toBe(404);
    expect(sponsor.json.error.code).toBe("CHECKPOINT_NOT_FOUND");
    const rival = await call("POST", `/checkpoints/${checkpointId}/tokens`, {
      as: "rival",
      org: otherOrg,
      body: {},
    });
    expect(rival.status).toBe(404);
  });

  it("stops verification while the campaign is paused", async () => {
    await call("POST", `/campaigns/${campaignId}/pause`, { as: "organizer", org });
    const res = await call("POST", `/checkpoints/${checkpointId}/tokens`, {
      as: "shopkeeper",
      org,
      body: {},
    });
    expect(res.json.error.code).toBe("CAMPAIGN_NOT_LIVE");
    await call("POST", `/campaigns/${campaignId}/resume`, { as: "organizer", org });
  });
});

describe("smart QR codes and short links", () => {
  let campaignId: string;
  let qrId: string;
  let code: string;

  beforeAll(async () => {
    const res = await call("POST", "/campaigns", {
      as: "organizer",
      org,
      body: {
        config: config({
          name: "Passport",
          type: "digital_passport",
          verification: "merchant_confirm",
          locationIds: [location],
        }),
        publish: true,
      },
    });
    campaignId = res.json.id;
  });

  const scan = (c: string) =>
    app.inject({ method: "GET", url: `/q/${c}`, headers: { "user-agent": "vitest" } });

  it("creates a campaign code with a short link and default destination", async () => {
    const res = await call("POST", "/qr-codes", {
      as: "organizer",
      org,
      body: {
        type: "campaign",
        label: "Entrance poster",
        campaignId,
        destination: { kind: "default" },
        style: { color: "#1e1b4b", ecc: "Q" },
      },
    });
    expect(res.status).toBe(201);
    qrId = res.json.id;
    code = res.json.code;
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(res.json).toMatchObject({
      shortUrl: `https://go.engage.test/q/${code}`,
      campaign: { id: campaignId, name: "Passport" },
      destination: { kind: "default", url: `${WEB}/c/${campaignId}` },
      style: { color: "#1e1b4b", ecc: "Q" },
      stats: { scans30d: 0, uniqueVisitors30d: 0, verifiedVisits30d: null },
    });
  });

  it("redirects scans, counts them, and follows destination and status changes", async () => {
    const first = await scan(code);
    expect(first.statusCode).toBe(302);
    expect(first.headers.location).toBe(`${WEB}/c/${campaignId}`);
    expect(first.headers["cache-control"]).toBe("no-store");
    await scan(code.toLowerCase());

    const got = await call("GET", `/qr-codes/${qrId}`, { as: "organizer", org });
    expect(got.json.stats).toMatchObject({ scans30d: 2, uniqueVisitors30d: 1 });
    const analytics = await call("GET", `/qr-codes/${qrId}/analytics?range=7d`, {
      as: "organizer",
      org,
    });
    expect(analytics.json.series).toHaveLength(7);
    expect(analytics.json.totals).toMatchObject({
      scans: 2,
      uniqueVisitors: 1,
      verifiedVisits: null,
    });

    await call("PATCH", `/qr-codes/${qrId}`, {
      as: "organizer",
      org,
      body: { destination: { kind: "custom", url: "https://example.org/menu" } },
    });
    expect((await scan(code)).headers.location).toBe("https://example.org/menu");

    await call("PATCH", `/qr-codes/${qrId}`, {
      as: "organizer",
      org,
      body: { status: "disabled" },
    });
    expect((await scan(code)).headers.location).toBe(`${WEB}/qr/unavailable`);
    expect((await scan("ZZZZZZ")).headers.location).toBe(`${WEB}/qr/unavailable`);

    const after = await call("GET", `/qr-codes/${qrId}`, { as: "organizer", org });
    expect(after.json.stats.scans30d).toBe(3); // disabled scans aren't counted
  });

  it("renames, moves to a custom short link and keeps the old link working", async () => {
    await call("PATCH", `/qr-codes/${qrId}`, { as: "organizer", org, body: { status: "active" } });
    const renamed = await call("PATCH", `/qr-codes/${qrId}`, {
      as: "organizer",
      org,
      body: { label: "Main gate poster", code: "diwali-24" },
    });
    expect(renamed.status, JSON.stringify(renamed.json)).toBe(200);
    expect(renamed.json).toMatchObject({
      label: "Main gate poster",
      code: "DIWALI-24",
      shortUrl: "https://go.engage.test/q/DIWALI-24",
    });
    // New link, its lower-case form, and the printed old link all open the same code.
    expect((await scan("DIWALI-24")).headers.location).toBe("https://example.org/menu");
    expect((await scan("diwali-24")).headers.location).toBe("https://example.org/menu");
    expect((await scan(code)).headers.location).toBe("https://example.org/menu");

    const got = await call("GET", `/qr-codes/${qrId}`, { as: "organizer", org });
    expect(got.json.previousShortUrls).toEqual([`https://go.engage.test/q/${code}`]);
    expect(got.json.stats.scans30d).toBe(6);

    // Taking back its own old link drops the alias instead of colliding with it.
    const back = await call("PATCH", `/qr-codes/${qrId}`, { as: "organizer", org, body: { code } });
    expect(back.status, JSON.stringify(back.json)).toBe(200);
    const again = await call("GET", `/qr-codes/${qrId}`, { as: "organizer", org });
    expect(again.json.previousShortUrls).toEqual(["https://go.engage.test/q/DIWALI-24"]);

    const other = await call("POST", "/qr-codes", {
      as: "organizer",
      org,
      body: {
        type: "campaign",
        label: "Flyer",
        campaignId,
        destination: { kind: "default" },
        style: { color: "#000000", ecc: "M" },
      },
    });
    const taken = await call("PATCH", `/qr-codes/${other.json.id}`, {
      as: "organizer",
      org,
      body: { code: "DIWALI-24" },
    });
    expect(taken.status).toBe(409);
    expect(taken.json.error.code).toBe("SHORT_LINK_TAKEN");
    const bad = await call("PATCH", `/qr-codes/${other.json.id}`, {
      as: "organizer",
      org,
      body: { code: "no spaces!" },
    });
    expect(bad.status).toBe(400);
  });

  it("saves a visual design and returns its picture only on the detail view", async () => {
    const design = {
      v: 1,
      format: "stamp",
      dark: "#111111",
      light: "#FFFFFF",
      background: "#ffffff",
      image: { zoom: 1.2, x: 0, y: 0.1, brightness: 1, contrast: 1.1, saturation: 1, opacity: 1 },
      subject: {
        shape: "ellipse",
        x: 0,
        y: 0.08,
        w: 0.58,
        h: 0.8,
        soft: 0.35,
        onSubject: 0.4,
        onBackground: 1,
      },
      protection: 0.5,
    };
    const png = "data:image/png;base64,iVBORw0KGgo=";
    const saved = await call("PATCH", `/qr-codes/${qrId}`, {
      as: "organizer",
      org,
      body: { design, designImage: png, ecc: "H" },
    });
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    expect(saved.json).toMatchObject({
      design: { ...design, light: "#ffffff" },
      hasDesignImage: true,
      style: { ecc: "H" },
    });
    const detail = await call("GET", `/qr-codes/${qrId}`, { as: "organizer", org });
    expect(detail.json.designImage).toBe(png);
    const list = await call("GET", "/qr-codes", { as: "organizer", org });
    const row = list.json.items.find((i: { id: string }) => i.id === qrId);
    expect(row.hasDesignImage).toBe(true);
    expect(row).not.toHaveProperty("designImage");

    const cleared = await call("PATCH", `/qr-codes/${qrId}`, {
      as: "organizer",
      org,
      body: { design: null, designImage: null, ecc: "Q" },
    });
    expect(cleared.json).toMatchObject({ design: null, hasDesignImage: false });
  });

  it("refuses coupon codes until coupons are live", async () => {
    const res = await call("POST", "/qr-codes", {
      as: "organizer",
      org,
      body: {
        type: "coupon",
        label: "Coupon",
        campaignId,
        couponCode: "SAVE10",
        destination: { kind: "default" },
        style: { color: "#000000", ecc: "M" },
      },
    });
    expect(res.status).toBe(422);
    expect(res.json.error.code).toBe("FEATURE_NOT_AVAILABLE");
  });

  it("rejects http destinations, unknown colours and other orgs' campaigns", async () => {
    const base = {
      type: "campaign",
      label: "Bad",
      campaignId,
      style: { color: "#000000", ecc: "M" },
    };
    const http = await call("POST", "/qr-codes", {
      as: "organizer",
      org,
      body: { ...base, destination: { kind: "custom", url: "http://example.org" } },
    });
    expect(http.status).toBe(400);
    const colour = await call("POST", "/qr-codes", {
      as: "organizer",
      org,
      body: { ...base, destination: { kind: "default" }, style: { color: "#ffff00", ecc: "M" } },
    });
    expect(colour.status).toBe(400);
    const foreign = await call("POST", "/qr-codes", {
      as: "rival",
      org: otherOrg,
      body: { ...base, destination: { kind: "default" } },
    });
    expect(foreign.status).toBe(404); // another org's campaign doesn't exist for them
  });

  it("verifies a visit by staff confirmation through a checkpoint code", async () => {
    const qr = await call("POST", "/qr-codes", {
      as: "organizer",
      org,
      body: {
        type: "checkpoint",
        label: "Spice Stall counter",
        campaignId,
        locationId: location,
        checkpointName: "Counter",
        destination: { kind: "default" },
        style: { color: "#000000", ecc: "M" },
      },
    });
    expect(qr.status).toBe(201);
    expect(qr.json).toMatchObject({
      checkpointName: "Counter",
      destination: { url: `${WEB}/c/${campaignId}/checkpoint/${qr.json.code}` },
      stats: { verifiedVisits30d: 0 },
    });

    await call("POST", `/campaigns/${campaignId}/join`, { as: "ravi", body: {} });
    const claim = await call("POST", "/visit-claims", {
      as: "ravi",
      body: { qrCode: qr.json.code.toLowerCase() },
    });
    expect(claim.status).toBe(201);
    expect(claim.json).toMatchObject({ status: "pending", created: true });
    expect(claim.json.shortCode).toMatch(/^\d{4}$/);

    const cps = await call("GET", `/checkpoints?campaignId=${campaignId}`, {
      as: "shopkeeper",
      org,
    });
    const counter = cps.json.items.find((c: { name: string }) => c.name === "Counter");
    const pending = await call("GET", `/checkpoints/${counter.id}/claims`, {
      as: "shopkeeper",
      org,
    });
    expect(pending.json.items).toEqual([
      expect.objectContaining({ id: claim.json.id, customerLabel: "Ravi K." }),
    ]);

    const decided = await call("POST", `/visit-claims/${claim.json.id}/confirm`, {
      as: "shopkeeper",
      org,
    });
    expect(decided.status).toBe(200);
    expect(decided.json).toMatchObject({ status: "confirmed" });
    expect(decided.json.visitId).toBeTruthy();
    const twice = await call("POST", `/visit-claims/${claim.json.id}/confirm`, {
      as: "shopkeeper",
      org,
    });
    expect(twice.json.error.code).toBe("CLAIM_NOT_PENDING");

    const status = await call("GET", `/visit-claims/${claim.json.id}`, { as: "ravi" });
    expect(status.json).toMatchObject({ status: "confirmed", visitId: decided.json.visitId });
    expect((await call("GET", `/visit-claims/${claim.json.id}`, { as: "priya" })).status).toBe(404);

    const after = await call("GET", `/qr-codes/${qr.json.id}`, { as: "organizer", org });
    expect(after.json.stats.verifiedVisits30d).toBe(1);
  });

  it("bulk-creates checkpoint codes for the campaign's locations", async () => {
    const res = await call("POST", "/qr-codes/bulk", {
      as: "organizer",
      org,
      body: {
        type: "checkpoint",
        campaignId,
        locationIds: [location],
        perLocation: 2,
        color: "#14532d",
        ecc: "M",
      },
    });
    expect(res.status).toBe(201);
    expect(res.json.items).toHaveLength(2);
    expect(new Set(res.json.items.map((i: { code: string }) => i.code)).size).toBe(2);
  });
});

describe("business and location stats", () => {
  it("counts real checkpoints, campaigns, visits and scans", async () => {
    const count = async (q: string) => Number((await admin.query(q, [location])).rows[0].n);
    const visits = await count(
      `select count(*) as n from public.visits where location_id = $1
         and verified_at > now() - interval '30 days'`,
    );
    const scans = await count(
      `select count(*) as n from public.qr_scans s
         join public.qr_codes q on q.id = s.qr_code_id
         left join public.checkpoints cp on cp.id = q.checkpoint_id
        where (q.location_id = $1 or cp.location_id = $1)
          and s.scanned_at > now() - interval '30 days'`,
    );
    const checkpoints = await count(
      `select count(*) as n from public.checkpoints where location_id = $1 and status = 'active'`,
    );
    // The earlier tests verified visits and scanned codes here; make sure that happened.
    expect(visits).toBeGreaterThan(0);
    expect(checkpoints).toBeGreaterThan(0);

    const loc = await call("GET", `/locations/${location}`, { as: "organizer", org });
    expect(loc.json.stats).toMatchObject({
      checkpoints,
      verifiedVisits30d: visits,
      qrScans30d: scans,
    });
    expect(loc.json.campaigns.length).toBeGreaterThan(0);
    const perCampaign = loc.json.campaigns.reduce(
      (n: number, c: { verifiedVisits: number }) => n + c.verifiedVisits,
      0,
    );
    expect(perCampaign).toBe(visits);

    const biz = await call("GET", `/businesses/${loc.json.businessId}`, { as: "organizer", org });
    expect(biz.json.stats.verifiedVisits30d).toBe(visits);
    expect(biz.json.stats.locations).toBe(1); // was always 0 before the subquery fix
    const published = await count(
      `select count(distinct c.id) as n from public.campaign_locations cl
         join public.campaigns c on c.id = cl.campaign_id
        where cl.location_id = $1 and c.lifecycle = 'published'
          and (c.ends_at is null or c.ends_at > now())`,
    );
    expect(biz.json.stats.activeCampaigns).toBe(published);
    const listed = await call("GET", "/businesses", { as: "organizer", org });
    expect(listed.json.items[0].stats).toEqual(biz.json.stats);
  });
});

describe("campaign links", () => {
  it("lists the campaign's QR codes and the rewards that depend on it", async () => {
    const { rows } = await admin.query(
      `select q.campaign_id as id, count(*)::int as n from public.qr_codes q
        where q.organization_id = $1 and q.campaign_id is not null
        group by 1 order by 2 desc limit 1`,
      [org],
    );
    const campaignId = rows[0].id as string;
    const reward = await admin.query(
      `insert into public.rewards (organization_id, name, type, points_cost, status, eligibility)
       values ($1, 'Joiner gift', 'physical_gift', 0, 'active',
               jsonb_build_object('match', 'all', 'rules',
                 jsonb_build_array(jsonb_build_object('type', 'campaign_joined', 'refId', $2::text))))
       returning id`,
      [org, campaignId],
    );

    const res = await call("GET", `/campaigns/${campaignId}/links`, { as: "organizer", org });
    expect(res.status).toBe(200);
    expect(res.json.qrCodes).toHaveLength(rows[0].n);
    expect(res.json.qrCodes[0]).toEqual({
      id: expect.any(String),
      name: expect.any(String),
      type: expect.any(String),
      status: expect.any(String),
      scans: expect.any(Number),
    });
    expect(res.json.rewards).toContainEqual({
      id: reward.rows[0].id,
      name: "Joiner gift",
      status: "active",
      via: "eligibility",
    });
    expect(res.json).toMatchObject({ hunts: [], coupons: [] });

    // Without analytics or QR permissions, scan counts are hidden rather than shown as 0.
    const sponsor = await call("GET", `/campaigns/${campaignId}/links`, { as: "sponsor", org });
    if (sponsor.status === 200) {
      for (const q of sponsor.json.qrCodes) expect(q.scans).toBeNull();
    } else {
      expect(sponsor.status).toBe(403);
    }
    // Outsiders can't tell the organisation exists.
    const rival = await call("GET", `/campaigns/${campaignId}/links`, { as: "rival", org });
    expect(rival.status).toBe(404);
  });
});
