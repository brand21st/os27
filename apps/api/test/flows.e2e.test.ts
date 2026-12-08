import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import { treasureHuntFlow } from "@engage/flows";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { ENV, type Env, loadEnv } from "../src/config/env.js";

// Campaign flows over HTTP: node library, draft save with optimistic revisions, validation,
// publishing immutable versions, permissions and tenant isolation.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
const KID = "test-key";
const WEB = "https://app.engage.test";
const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string, displayName = name) {
  const email = `${name}@flows.test`;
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
      body: { name: "Hill Fest", slug: "flow-fest" },
    })
  ).json.id;
  otherOrg = (
    await call("POST", "/organizations", {
      as: "rival",
      body: { name: "Rival", slug: "rival-flows" },
    })
  ).json.id;
  const business = await call("POST", "/businesses", {
    as: "organizer",
    org,
    body: { name: "Spice Stall", slug: "flow-stall" },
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

let campaignId: string;

describe("campaign flows", () => {
  it("serves the node library with live and planned steps and templates", async () => {
    const res = await call("GET", "/flow-nodes", { as: "organizer" });
    expect(res.status).toBe(200);
    const live = res.json.nodes.filter((n: { availability: string }) => n.availability === "live");
    expect(live.length).toBe(65);
    // Every step in the spec is live since phase 13.
    expect(
      res.json.nodes.filter((n: { availability: string }) => n.availability !== "live"),
    ).toEqual([]);
    expect(
      res.json.nodes.find((n: { type: string }) => n.type === "engagement.contest"),
    ).toMatchObject({ availability: "live" });
    // Phase 9 reward steps tell the editor which rewards fit.
    expect(res.json.nodes.find((n: { type: string }) => n.type === "reward.coupon")).toMatchObject({
      availability: "live",
      fields: [{ key: "rewardId", kind: "reward", rewardTypes: ["discount_coupon", "sponsor"] }],
    });
    expect(res.json.templates.map((t: { id: string }) => t.id)).toEqual(["blank", "treasure_hunt"]);
    expect((await call("GET", "/flow-nodes")).status).toBe(401);
  });

  it("starts from the starter flow, unsaved", async () => {
    const created = await call("POST", "/campaigns", {
      as: "organizer",
      org,
      body: { config: config({ name: "Flow hunt", locationIds: [location] }) },
    });
    expect(created.status).toBe(201);
    campaignId = created.json.id;
    const res = await call("GET", `/campaigns/${campaignId}/flow`, { as: "organizer", org });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ revision: 0, publishedVersion: null, publishable: false });
    expect(res.json.graph.nodes).toHaveLength(2);
  });

  it("saves drafts with optimistic revisions", async () => {
    const graph = treasureHuntFlow();
    const first = await call("PUT", `/campaigns/${campaignId}/flow`, {
      as: "organizer",
      org,
      body: { revision: 0, graph },
    });
    expect(first.status).toBe(200);
    expect(first.json).toMatchObject({
      revision: 1,
      publishable: true,
      hasUnpublishedChanges: true,
    });

    const stale = await call("PUT", `/campaigns/${campaignId}/flow`, {
      as: "organizer",
      org,
      body: { revision: 0, graph },
    });
    expect(stale.status).toBe(409);
    expect(stale.json.error.code).toBe("FLOW_REVISION_CONFLICT");

    const broken = await call("PUT", `/campaigns/${campaignId}/flow`, {
      as: "organizer",
      org,
      body: { revision: 1, graph: { schemaVersion: 1, nodes: "nope" } },
    });
    expect(broken.status).toBe(422);
    expect(broken.json.error.code).toBe("FLOW_INVALID");
    expect(broken.json.error.details.issues[0].code).toBe("INVALID_GRAPH");
  });

  it("keeps work in progress but refuses to publish steps that can't run", async () => {
    const graph = treasureHuntFlow();
    // WhatsApp OTP can't run until a WhatsApp provider is set up (phase 13).
    graph.nodes.push({
      id: "wa",
      type: "customer.whatsapp_otp",
      typeVersion: 1,
      position: { x: 0, y: 0 },
      config: {
        title: "Verify your number",
        intro: "",
        template: "verification_code",
        language: "en",
        expiryMinutes: 10,
        maxAttempts: 5,
        timeoutHours: 24,
      },
    });
    graph.edges = graph.edges.map((e) => (e.id === "e9" ? { ...e, target: "wa" } : e));
    const saved = await call("PUT", `/campaigns/${campaignId}/flow`, {
      as: "organizer",
      org,
      body: { revision: 1, graph },
    });
    expect(saved.status).toBe(200);
    expect(saved.json.publishable).toBe(false);
    const publish = await call("POST", `/campaigns/${campaignId}/flow/publish`, {
      as: "organizer",
      org,
      body: { revision: 2 },
    });
    expect(publish.status).toBe(422);
    expect(publish.json.error.details.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "NODE_CHECK",
          nodeId: "wa",
          message: expect.stringMatching(/WhatsApp provider/),
        }),
      ]),
    );
  });

  it("publishes immutable versions", async () => {
    const saved = await call("PUT", `/campaigns/${campaignId}/flow`, {
      as: "organizer",
      org,
      body: { revision: 2, graph: treasureHuntFlow() },
    });
    expect(saved.json.revision).toBe(3);
    const published = await call("POST", `/campaigns/${campaignId}/flow/publish`, {
      as: "organizer",
      org,
      body: { revision: 3 },
    });
    expect(published.status).toBe(200);
    expect(published.json).toMatchObject({
      version: 1,
      publishedVersion: 1,
      hasUnpublishedChanges: false,
    });

    const again = await call("POST", `/campaigns/${campaignId}/flow/publish`, {
      as: "organizer",
      org,
      body: { revision: 3 },
    });
    expect(again.json.error.code).toBe("FLOW_ALREADY_PUBLISHED");

    const versions = await call("GET", `/campaigns/${campaignId}/flow/versions`, {
      as: "organizer",
      org,
    });
    expect(versions.json).toEqual([expect.objectContaining({ version: 1, draftRevision: 3 })]);
    const v1 = await call("GET", `/campaigns/${campaignId}/flow/versions/1`, {
      as: "organizer",
      org,
    });
    expect(v1.json.graph.nodes).toHaveLength(treasureHuntFlow().nodes.length);
    expect(
      (await call("GET", `/campaigns/${campaignId}/flow/versions/9`, { as: "organizer", org }))
        .status,
    ).toBe(404);

    const events = await admin.query<{ type: string }>(
      "select type from public.domain_events where organization_id = $1 and type like 'campaign_flow.%' order by recorded_at",
      [org],
    );
    expect(events.rows.map((r) => r.type)).toContain("campaign_flow.published");
  });

  it("shows participants only their own journey", async () => {
    // Organizer hasn't joined: no journey. (The worker tests cover a running journey.)
    const mine = await call("GET", `/me/campaigns/${campaignId}/journey`, { as: "organizer" });
    expect(mine.status).toBe(200);
    expect(mine.json).toEqual({ journey: null });
    expect((await call("GET", `/me/campaigns/${campaignId}/journey`)).status).toBe(401);
    expect(
      (await call("GET", "/me/campaigns/not-a-uuid/journey", { as: "organizer" })).status,
    ).toBe(404);
  });

  it("validates without saving", async () => {
    const res = await call("POST", `/campaigns/${campaignId}/flow/validate`, {
      as: "organizer",
      org,
      body: { graph: { schemaVersion: 1, nodes: [], edges: [] } },
    });
    expect(res.status).toBe(200);
    expect(res.json.ok).toBe(false);
    expect(res.json.issues.map((i: { code: string }) => i.code)).toContain("NO_TRIGGER");
  });

  it("reports measured journey stats", async () => {
    const res = await call("GET", `/campaigns/${campaignId}/flow/stats`, { as: "organizer", org });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ measured: true, journeys: { total: 0, active: 0 } });
  });

  it("lets sponsors read but not edit, and hides flows from other organizations", async () => {
    expect(
      (await call("GET", `/campaigns/${campaignId}/flow`, { as: "sponsor", org })).status,
    ).toBe(200);
    const edit = await call("PUT", `/campaigns/${campaignId}/flow`, {
      as: "sponsor",
      org,
      body: { revision: 3, graph: treasureHuntFlow() },
    });
    expect(edit.status).toBe(403);
    expect(
      (await call("GET", `/campaigns/${campaignId}/flow`, { as: "rival", org: otherOrg })).status,
    ).toBe(404);
    expect((await call("GET", `/campaigns/${campaignId}/flow`, { as: "rival", org })).status).toBe(
      404,
    );
    const write = await call("PUT", `/campaigns/${campaignId}/flow`, {
      as: "rival",
      org: otherOrg,
      body: { revision: 3, graph: treasureHuntFlow() },
    });
    expect(write.status).toBe(404);
  });

  it("shows journeys to managers, aggregate results to sponsors", async () => {
    const launched = await call("POST", `/campaigns/${campaignId}/publish`, {
      as: "organizer",
      org,
    });
    expect(launched.status).toBeLessThan(300);
    expect(
      (await call("POST", `/campaigns/${campaignId}/join`, { as: "priya", body: {} })).status,
    ).toBeLessThan(300);
    const { rows } = await admin.query<{ id: string; customer_id: string }>(
      "select id, customer_id from public.participations where campaign_id = $1",
      [campaignId],
    );
    const participation = rows[0]!;
    const run = await admin.query<{ id: string }>(
      `insert into public.flow_runs (organization_id, campaign_id, flow_version, participation_id, customer_id, status, state)
       values ($1, $2, 1, $3, $4, 'waiting', '{"nodeId":"welcome"}') returning id`,
      [org, campaignId, participation.id, participation.customer_id],
    );
    const runId = run.rows[0]!.id;
    await admin.query(
      `insert into public.flow_run_steps (organization_id, run_id, seq, node_id, node_type, outcome, port)
       values ($1, $2, 1, 'start', 'trigger.campaign_joined', 'passed', 'out')`,
      [org, runId],
    );
    await admin.query(
      `insert into public.flow_messages (organization_id, campaign_id, run_id, node_id, customer_id, channel, status, content, provider, sent_at, unsubscribe_token_hash)
       values ($1, $2, $3, 'welcome', $4, 'email', 'sent', '{"channel":"email","subject":"Hi","body":"Hello"}', 'log', now(),
               encode(sha256(convert_to($5, 'UTF8')), 'hex'))`,
      [org, campaignId, runId, participation.customer_id, "a".repeat(64)],
    );

    // Managers see each journey, without contact details or message text.
    const list = await call("GET", `/campaigns/${campaignId}/flow/runs?limit=10`, {
      as: "organizer",
      org,
    });
    expect(list.status).toBe(200);
    expect(list.json.items).toEqual([
      expect.objectContaining({
        id: runId,
        status: "waiting",
        nodeId: "welcome",
        customer: expect.objectContaining({ label: expect.any(String) }),
      }),
    ]);
    expect(list.json.nextBefore).toBeNull();
    const filtered = await call("GET", `/campaigns/${campaignId}/flow/runs?status=completed`, {
      as: "organizer",
      org,
    });
    expect(filtered.json.items).toEqual([]);
    expect(
      (
        await call("GET", `/campaigns/${campaignId}/flow/runs?status=nope`, {
          as: "organizer",
          org,
        })
      ).status,
    ).toBe(400);

    const detail = await call("GET", `/campaigns/${campaignId}/flow/runs/${runId}`, {
      as: "organizer",
      org,
    });
    expect(detail.status).toBe(200);
    expect(detail.json.steps).toEqual([
      expect.objectContaining({ nodeId: "start", outcome: "passed" }),
    ]);
    expect(detail.json.messages).toEqual([
      expect.objectContaining({ nodeId: "welcome", channel: "email", status: "sent" }),
    ]);
    expect(JSON.stringify(detail.json)).not.toContain("Hello");
    expect(JSON.stringify(detail.json)).not.toContain("@");
    expect(
      (
        await call(
          "GET",
          `/campaigns/${campaignId}/flow/runs/00000000-0000-4000-8000-000000000000`,
          { as: "organizer", org },
        )
      ).status,
    ).toBe(404);

    // Sponsors get counts only.
    const sponsorStats = await call("GET", `/campaigns/${campaignId}/flow/stats`, {
      as: "sponsor",
      org,
    });
    expect(sponsorStats.status).toBe(200);
    expect(sponsorStats.json).toMatchObject({
      measured: true,
      journeys: { total: 1, active: 1 },
      messages: { welcome: { sent: 1, testOnly: 1 } },
    });
    const sponsorRuns = await call("GET", `/campaigns/${campaignId}/flow/runs`, {
      as: "sponsor",
      org,
    });
    expect(sponsorRuns.status).toBe(403);
    expect(sponsorRuns.json.error.code).toBe("FLOW_JOURNEYS_FORBIDDEN");
    expect(
      (await call("GET", `/campaigns/${campaignId}/flow/runs/${runId}`, { as: "sponsor", org }))
        .status,
    ).toBe(403);
    expect(
      (await call("GET", `/campaigns/${campaignId}/flow/runs`, { as: "rival", org: otherOrg }))
        .status,
    ).toBe(404);
  });

  it("unsubscribes from a message link without signing in", async () => {
    const bad = await call("POST", "/public/unsubscribe", { body: { token: "b".repeat(64) } });
    expect(bad.status).toBe(404);
    expect(bad.json.error.code).toBe("UNSUBSCRIBE_LINK_INVALID");
    expect((await call("POST", "/public/unsubscribe", { body: { token: "short" } })).status).toBe(
      400,
    );

    // She had opted in to marketing email when the message went out.
    await admin.query(
      `insert into public.consents (organization_id, customer_id, purpose, status, source)
       select organization_id, customer_id, 'marketing_email', 'granted', 'join'
       from public.flow_messages where node_id = 'welcome' and organization_id = $1`,
      [org],
    );
    const ok = await call("POST", "/public/unsubscribe", { body: { token: "a".repeat(64) } });
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({
      channel: "email",
      organization: "Hill Fest",
      alreadyOptedOut: false,
    });
    const again = await call("POST", "/public/unsubscribe", { body: { token: "a".repeat(64) } });
    expect(again.json.alreadyOptedOut).toBe(true);
    const consent = await admin.query<{ status: string; source: string }>(
      `select status, source from public.consents where purpose = 'marketing_email' order by recorded_at desc limit 1`,
    );
    expect(consent.rows[0]).toMatchObject({ status: "withdrawn", source: "unsubscribe" });
  });

  it("starts journeys by hand and from the journey webhook (phase 8)", async () => {
    const node = (id: string, type: string, y: number) => ({
      id,
      type,
      typeVersion: 1,
      position: { x: 0, y },
      config: {},
    });
    const startsWith = (trigger: string) => ({
      schemaVersion: 1,
      nodes: [node("start", trigger, 0), node("done", "end.completed", 120)],
      edges: [{ id: "e1", source: "start", sourcePort: "out", target: "done" }],
    });
    const created = await call("POST", "/campaigns", {
      as: "organizer",
      org,
      body: { config: config({ name: "Hand-started", locationIds: [location] }) },
    });
    const id = created.json.id as string;
    const saveAndPublish = async (revision: number, trigger: string) => {
      const saved = await call("PUT", `/campaigns/${id}/flow`, {
        as: "organizer",
        org,
        body: { revision, graph: startsWith(trigger) },
      });
      expect(saved.status).toBe(200);
      const published = await call("POST", `/campaigns/${id}/flow/publish`, {
        as: "organizer",
        org,
        body: { revision: saved.json.revision },
      });
      expect(published.status).toBe(200);
      return saved.json.revision as number;
    };
    let revision = await saveAndPublish(0, "trigger.manual");
    expect(
      (await call("POST", `/campaigns/${id}/publish`, { as: "organizer", org })).status,
    ).toBeLessThan(300);
    for (const who of ["priya", "ravi"]) {
      expect(
        (await call("POST", `/campaigns/${id}/join`, { as: who, body: {} })).status,
      ).toBeLessThan(300);
    }

    // Manual start: managers only; each participant is queued once.
    const start = (as: string, body: object = {}) =>
      call("POST", `/campaigns/${id}/flow/start`, { as, org, body });
    expect((await start("sponsor")).status).toBe(403);
    expect((await start("organizer", { segmentId: "not-a-uuid" })).status).toBe(400);
    const missing = await start("organizer", { segmentId: "00000000-0000-4000-8000-000000000000" });
    expect(missing.status).toBe(404);
    expect(missing.json.error.code).toBe("FLOW_SEGMENT_NOT_FOUND");
    expect((await start("organizer")).json).toEqual({ queued: 2 });
    expect((await start("organizer")).json).toEqual({ queued: 0 });
    const queued = await admin.query(
      "select 1 from public.domain_events where campaign_id = $1 and type = 'flow.manual_start'",
      [id],
    );
    expect(queued.rows).toHaveLength(2);

    // Webhook key: shown once, stored as a hash.
    expect(
      (await call("GET", `/campaigns/${id}/flow/webhook`, { as: "sponsor", org })).status,
    ).toBe(403);
    const none = await call("GET", `/campaigns/${id}/flow/webhook`, { as: "organizer", org });
    expect(none.json).toEqual({
      configured: false,
      hint: null,
      createdAt: null,
      path: `/public/journeys/${id}/webhook`,
    });
    const made = await call("POST", `/campaigns/${id}/flow/webhook/key`, { as: "organizer", org });
    expect(made.status).toBe(200);
    const key = made.json.key as string;
    expect(key).toMatch(/^whk_[A-Za-z0-9_-]{43}$/);
    const shown = await call("GET", `/campaigns/${id}/flow/webhook`, { as: "organizer", org });
    expect(shown.json).toMatchObject({ configured: true, hint: key.slice(-4) });
    expect(JSON.stringify(shown.json)).not.toContain(key);
    const stored = await admin.query<{ webhook_key_hash: string }>(
      "select webhook_key_hash from public.campaign_flows where campaign_id = $1",
      [id],
    );
    expect(stored.rows[0]!.webhook_key_hash).toMatch(/^[0-9a-f]{64}$/);

    const hook = (body: object, auth: string | null = `Bearer ${key}`) =>
      call("POST", `/public/journeys/${id}/webhook`, {
        body,
        ...(auth && { headers: { authorization: auth } }),
      });
    const priya = { email: users.priya!.email };
    expect((await hook(priya, null)).status).toBe(401);
    expect((await hook(priya, "Bearer whk_wrong")).json.error.code).toBe(
      "FLOW_WEBHOOK_KEY_INVALID",
    );
    expect((await hook({ ...priya, customerId: users.priya!.id })).status).toBe(400);
    expect((await hook({ type: "purchase", ...priya })).status).toBe(400);
    const wrong = await hook(priya);
    expect(wrong.status).toBe(409);
    expect(wrong.json.error.code).toBe("FLOW_WEBHOOK_WRONG_TRIGGER");

    revision = await saveAndPublish(revision, "trigger.webhook");
    const accepted = await hook(priya);
    expect(accepted.status).toBe(202);
    expect(accepted.json).toEqual({ status: "started" });
    expect((await hook(priya)).json).toEqual({ status: "already_started" });
    const stranger = await hook({ email: "nobody@flows.test" });
    expect(stranger.status).toBe(404);
    expect(stranger.json.error.code).toBe("FLOW_WEBHOOK_NOT_PARTICIPANT");

    // A new key replaces the old one at once.
    const rotated = await call("POST", `/campaigns/${id}/flow/webhook/key`, {
      as: "organizer",
      org,
    });
    expect(rotated.json.key).not.toBe(key);
    expect((await hook({ email: users.ravi!.email })).status).toBe(401);
    expect((await hook({ email: users.ravi!.email }, `Bearer ${rotated.json.key}`)).json).toEqual({
      status: "started",
    });
    // Other organizations can't manage it.
    expect(
      (await call("POST", `/campaigns/${id}/flow/webhook/key`, { as: "rival", org: otherOrg }))
        .status,
    ).toBe(404);
    const audit = await admin.query<{ type: string }>(
      "select type from public.domain_events where organization_id = $1 and type like 'campaign_flow.%'",
      [org],
    );
    expect(audit.rows.map((r) => r.type)).toEqual(
      expect.arrayContaining(["campaign_flow.manual_start", "campaign_flow.webhook_key_created"]),
    );
  });

  it("records purchases from the webhook whatever the trigger, with coupon codes (phase 9)", async () => {
    const created = await call("POST", "/campaigns", {
      as: "organizer",
      org,
      body: { config: config({ name: "Purchases recorded", locationIds: [location] }) },
    });
    const id = created.json.id as string;
    const node = (nid: string, type: string, y: number) => ({
      id: nid,
      type,
      typeVersion: 1,
      position: { x: 0, y },
      config: {},
    });
    const saved = await call("PUT", `/campaigns/${id}/flow`, {
      as: "organizer",
      org,
      body: {
        revision: 0,
        graph: {
          schemaVersion: 1,
          nodes: [
            node("start", "trigger.customer_registered", 0),
            node("done", "end.completed", 120),
          ],
          edges: [{ id: "e1", source: "start", sourcePort: "out", target: "done" }],
        },
      },
    });
    expect(saved.status).toBe(200);
    expect(
      (
        await call("POST", `/campaigns/${id}/flow/publish`, {
          as: "organizer",
          org,
          body: { revision: saved.json.revision },
        })
      ).status,
    ).toBe(200);
    expect(
      (await call("POST", `/campaigns/${id}/publish`, { as: "organizer", org })).status,
    ).toBeLessThan(300);
    expect(
      (await call("POST", `/campaigns/${id}/join`, { as: "priya", body: {} })).status,
    ).toBeLessThan(300);
    const key = (await call("POST", `/campaigns/${id}/flow/webhook/key`, { as: "organizer", org }))
      .json.key as string;
    const hook = (body: object) =>
      call("POST", `/public/journeys/${id}/webhook`, {
        body,
        headers: { authorization: `Bearer ${key}` },
      });
    const priya = { email: users.priya!.email };
    const buy = { type: "purchase", ...priya, amount: 120, currency: "INR" };

    expect((await hook({ ...buy, orderId: "P-1" })).json).toEqual({ status: "recorded" });
    expect((await hook({ ...buy, orderId: "P-1" })).json).toEqual({ status: "duplicate" });
    const coupon = await hook({ ...buy, orderId: "P-2", couponCode: "abcdef" });
    expect(coupon.status).toBe(202);
    expect(coupon.json).toEqual({ status: "recorded", coupon: "not_found" });
    expect((await hook({ ...buy, orderId: "P-3", couponCode: "no!" })).status).toBe(400);
    expect((await hook({ ...priya, couponCode: "ABCDEF" })).status).toBe(400);
    // Plain start calls still need the Webhook trigger.
    const start = await hook(priya);
    expect(start.status).toBe(409);
    expect(start.json.error.code).toBe("FLOW_WEBHOOK_WRONG_TRIGGER");
    const recorded = await admin.query(
      "select 1 from public.domain_events where campaign_id = $1 and type = 'purchase.recorded'",
      [id],
    );
    expect(recorded.rows).toHaveLength(2);
  });

  it("needs a signing secret before publishing Webhook request steps (phase 10)", async () => {
    const created = await call("POST", "/campaigns", {
      as: "organizer",
      org,
      body: { config: config({ name: "Webhook calls", locationIds: [location] }) },
    });
    const id = created.json.id as string;
    const node = (nid: string, type: string, y: number, cfg: object = {}) => ({
      id: nid,
      type,
      typeVersion: 1,
      position: { x: 0, y },
      config: cfg,
    });
    const saved = await call("PUT", `/campaigns/${id}/flow`, {
      as: "organizer",
      org,
      body: {
        revision: 0,
        graph: {
          schemaVersion: 1,
          nodes: [
            node("start", "trigger.customer_registered", 0),
            node("hook", "automation.webhook_request", 120, {
              url: "https://hooks.example.com/engage",
              event: "journey.step",
              includeContact: false,
              timeoutMinutes: 10,
            }),
            node("done", "end.completed", 240),
            node("lost", "end.failed", 240, { reason: "" }),
          ],
          edges: [
            { id: "e1", source: "start", sourcePort: "out", target: "hook" },
            { id: "e2", source: "hook", sourcePort: "delivered", target: "done" },
            { id: "e3", source: "hook", sourcePort: "failed", target: "lost" },
          ],
        },
      },
    });
    expect(saved.status).toBe(200);
    const secretUrl = `/campaigns/${id}/flow/signing-secret`;
    expect((await call("GET", secretUrl, { as: "organizer", org })).json).toEqual({
      configured: false,
      hint: null,
      createdAt: null,
    });
    const view = await call("GET", `/campaigns/${id}/flow`, { as: "organizer", org });
    expect(view.json.publishable).toBe(false);
    const publish = () =>
      call("POST", `/campaigns/${id}/flow/publish`, {
        as: "organizer",
        org,
        body: { revision: saved.json.revision },
      });
    const refused = await publish();
    expect(refused.status).toBe(422);
    expect(refused.json.error.code).toBe("FLOW_INVALID");
    expect(refused.json.error.details.issues).toContainEqual(
      expect.objectContaining({
        nodeId: "hook",
        message: expect.stringContaining("signing secret"),
      }),
    );

    expect((await call("POST", secretUrl, { as: "sponsor", org })).status).toBe(403);
    const made = await call("POST", secretUrl, { as: "organizer", org });
    expect(made.status).toBe(200);
    expect(made.json.secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
    expect(made.json).toMatchObject({ configured: true, hint: made.json.secret.slice(-4) });
    // Shown once: later reads say only that it exists.
    const later = await call("GET", secretUrl, { as: "organizer", org });
    expect(later.json).toMatchObject({ configured: true, hint: made.json.secret.slice(-4) });
    expect(JSON.stringify(later.json)).not.toContain(made.json.secret);
    const rotated = await call("POST", secretUrl, { as: "organizer", org });
    expect(rotated.json.secret).not.toBe(made.json.secret);

    expect((await publish()).status).toBe(200);
    const stored = await admin.query(
      "select secret from public.flow_signing_secrets where campaign_id = $1",
      [id],
    );
    expect(stored.rows[0].secret).toBe(rotated.json.secret);
  });
  it("lets participants answer forms, and starts journeys from forms and links (phase 11)", async () => {
    const step = (id: string, type: string, y: number, cfg: Record<string, unknown> = {}) => ({
      id,
      type,
      typeVersion: 1,
      position: { x: 0, y },
      config: cfg,
    });
    const startForm = {
      title: "Tell us about you",
      intro: "",
      submitLabel: "Start",
      questions: [
        {
          id: "q1",
          label: "Favourite stall?",
          kind: "choice",
          options: ["Spice", "Sweets"],
          required: true,
          saveAs: "favourite_stall",
        },
        {
          id: "q2",
          label: "Anything else?",
          kind: "text",
          options: [],
          required: false,
          saveAs: "",
        },
      ],
    };
    const quiz = {
      title: "Fest quiz",
      intro: "",
      submitLabel: "Check",
      questions: [
        { id: "q1", label: "Which road?", options: ["Main", "Hill"], correct: 0 },
        { id: "q2", label: "How many stalls?", options: ["1", "2"], correct: 0 },
      ],
      passCount: 2,
      showScore: true,
      timeoutHours: 24,
    };
    const graph = {
      schemaVersion: 1,
      nodes: [
        step("start", "trigger.form_submission", 0, startForm),
        step("quiz", "engagement.quiz", 120, quiz),
        step("done", "end.completed", 240),
        step("other", "end.failed", 360, { reason: "" }),
      ],
      edges: [
        { id: "e1", source: "start", sourcePort: "out", target: "quiz" },
        { id: "e2", source: "quiz", sourcePort: "passed", target: "done" },
        { id: "e3", source: "quiz", sourcePort: "failed", target: "other" },
      ],
    };
    const created = await call("POST", "/campaigns", {
      as: "organizer",
      org,
      body: { config: config({ name: "Quiz trail", locationIds: [location] }) },
    });
    const id = created.json.id as string;
    const saved = await call("PUT", `/campaigns/${id}/flow`, {
      as: "organizer",
      org,
      body: { revision: 0, graph },
    });
    expect(saved.status).toBe(200);
    expect(
      (
        await call("POST", `/campaigns/${id}/flow/publish`, {
          as: "organizer",
          org,
          body: { revision: saved.json.revision },
        })
      ).status,
    ).toBe(200);
    expect(
      (await call("POST", `/campaigns/${id}/publish`, { as: "organizer", org })).status,
    ).toBeLessThan(300);

    const journey = (as: string) => call("GET", `/me/campaigns/${id}/journey`, { as });
    const answer = (as: string, nodeId: string, answers: object) =>
      call("POST", `/me/campaigns/${id}/journey/answers`, { as, body: { nodeId, answers } });

    // Not joined: nothing to show or answer.
    expect((await journey("priya")).json).toEqual({ journey: null });
    const early = await answer("priya", "start", { q1: "Spice" });
    expect(early.status).toBe(404);
    expect(early.json.error.code).toBe("FORM_NOT_JOINED");

    expect(
      (await call("POST", `/campaigns/${id}/join`, { as: "priya", body: {} })).status,
    ).toBeLessThan(300);
    const notStarted = await journey("priya");
    expect(notStarted.json.journey).toMatchObject({
      status: "not_started",
      next: { title: "Tell us about you", form: { nodeId: "start", submitLabel: "Start" } },
    });
    expect(notStarted.json.journey.next.form.questions.map((q: { id: string }) => q.id)).toEqual([
      "q1",
      "q2",
    ]);
    // The start form only: other steps can't be answered yet.
    expect((await answer("priya", "quiz", { q1: "Main", q2: "1" })).json.error.code).toBe(
      "FORM_NOT_OPEN",
    );
    const invalid = await answer("priya", "start", { q1: "Noodles" });
    expect(invalid.status).toBe(422);
    expect(invalid.json.error).toMatchObject({
      code: "FORM_INVALID",
      details: { errors: { q1: "Choose one of the options." } },
    });
    expect((await answer("priya", "start", { q1: 3 })).status).toBe(422);
    const sent = await answer("priya", "start", { q1: "Sweets", q2: "Loved the music" });
    expect(sent.status).toBe(200);
    expect(sent.json).toEqual({ status: "recorded" });
    // Sent once: the form is replaced until the worker opens the journey.
    expect((await journey("priya")).json.journey).toEqual({
      status: "in_progress",
      next: { title: "Getting your journey ready" },
      milestones: [],
      thankYou: null,
      redirect: null,
    });
    expect((await answer("priya", "start", { q1: "Spice" })).json.error.code).toBe("FORM_NOT_OPEN");
    const started = await admin.query<{ customer_id: string; metadata: Record<string, unknown> }>(
      "select customer_id, metadata from public.domain_events where campaign_id = $1 and type = 'flow.form_submitted'",
      [id],
    );
    expect(started.rows).toHaveLength(1);
    expect(started.rows[0]!.metadata).toMatchObject({ nodeId: "start", port: "out" });
    const customer = started.rows[0]!.customer_id;
    const saves = await admin.query(
      "select key, value from public.customer_attributes where customer_id = $1",
      [customer],
    );
    expect(saves.rows).toEqual([{ key: "favourite_stall", value: "Sweets" }]);

    // As the worker would: the journey started and waits at the quiz.
    const p = await admin.query<{ id: string; organization_id: string }>(
      "select id, organization_id from public.participations where campaign_id = $1 and customer_id = $2",
      [id, customer],
    );
    const timeoutAt = new Date(Date.now() + 86_400_000).toISOString();
    const run = await admin.query<{ id: string }>(
      `insert into public.flow_runs (organization_id, campaign_id, flow_version, participation_id,
         customer_id, status, state, waiting_for)
       values ($1, $2, 1, $3, $4, 'waiting', $5, '{flow.form_answered}') returning id`,
      [
        p.rows[0]!.organization_id,
        id,
        p.rows[0]!.id,
        customer,
        JSON.stringify({
          status: "waiting",
          nodeId: "quiz",
          wait: { kind: "event", eventTypes: ["flow.form_answered"], timeoutAt },
          memory: {},
          stepCount: 2,
        }),
      ],
    );
    const runId = run.rows[0]!.id;
    const atQuiz = await journey("priya");
    expect(atQuiz.json.journey).toMatchObject({
      status: "in_progress",
      next: { title: "Fest quiz", deadline: timeoutAt, form: { nodeId: "quiz" } },
    });
    // The right answers never reach the participant.
    expect(JSON.stringify(atQuiz.json)).not.toContain('"correct"');
    expect((await answer("priya", "start", { q1: "Spice" })).json.error.code).toBe("FORM_NOT_OPEN");
    const scored = await answer("priya", "quiz", { q1: "Main", q2: "1" });
    expect(scored.json).toEqual({ status: "recorded", score: 2, total: 2 });
    const twice = await answer("priya", "quiz", { q1: "Main", q2: "2" });
    expect(twice.status).toBe(409);
    expect(twice.json.error.code).toBe("FORM_ALREADY_ANSWERED");
    const moved = await admin.query<{ metadata: Record<string, unknown> }>(
      "select metadata from public.domain_events where campaign_id = $1 and type = 'flow.form_answered'",
      [id],
    );
    expect(moved.rows.map((r) => r.metadata)).toEqual([
      expect.objectContaining({
        targetId: runId,
        nodeId: "quiz",
        port: "passed",
        score: 2,
        total: 2,
      }),
    ]);
    // A step whose wait ran out can't be answered.
    await admin.query(
      `update public.flow_runs set state = jsonb_set(state, '{wait,timeoutAt}', to_jsonb(now() - interval '1 minute'))
       where id = $1`,
      [runId],
    );
    await admin.query("delete from public.flow_form_responses where run_id = $1", [runId]);
    expect((await answer("priya", "quiz", { q1: "Main", q2: "1" })).json.error.code).toBe(
      "FORM_NOT_OPEN",
    );

    // Results: counts of closed answers only; free text stays in the journey detail.
    const stats = await call("GET", `/campaigns/${id}/flow/stats`, { as: "organizer", org });
    expect(stats.json.forms.start).toEqual({
      responses: 1,
      passed: 0,
      avgScore: null,
      tally: { "q1=Sweets": 1 },
    });
    expect(JSON.stringify(stats.json)).not.toContain("Loved the music");
    expect(stats.json.linkClicks).toBe(0);
    const detail = await call("GET", `/campaigns/${id}/flow/runs/${runId}`, {
      as: "organizer",
      org,
    });
    expect(detail.json.answers).toEqual([
      expect.objectContaining({
        nodeId: "start",
        nodeType: "trigger.form_submission",
        port: "out",
        items: [
          { question: "Favourite stall?", value: "Sweets" },
          { question: "Anything else?", value: "Loved the music" },
        ],
      }),
    ]);
    // Someone else can't answer Priya's journey.
    expect((await answer("ravi", "quiz", { q1: "Main", q2: "1" })).status).toBe(404);

    // Tracked link: starts a Link click journey once per participant.
    const linkCampaign = await call("POST", "/campaigns", {
      as: "organizer",
      org,
      body: { config: config({ name: "Link trail", locationIds: [location] }) },
    });
    const linkId = linkCampaign.json.id as string;
    const linkSaved = await call("PUT", `/campaigns/${linkId}/flow`, {
      as: "organizer",
      org,
      body: {
        revision: 0,
        graph: {
          schemaVersion: 1,
          nodes: [
            step("start", "trigger.link_click", 0, { url: "https://shop.example/offer" }),
            step("done", "end.completed", 120),
          ],
          edges: [{ id: "e1", source: "start", sourcePort: "out", target: "done" }],
        },
      },
    });
    await call("POST", `/campaigns/${linkId}/flow/publish`, {
      as: "organizer",
      org,
      body: { revision: linkSaved.json.revision },
    });
    await call("POST", `/campaigns/${linkId}/publish`, { as: "organizer", org });
    const click = (as: string, campaign = linkId) =>
      call("POST", `/me/campaigns/${campaign}/journey/link`, { as });
    expect((await click("ravi")).json).toEqual({
      status: "not_joined",
      url: "https://shop.example/offer",
    });
    await call("POST", `/campaigns/${linkId}/join`, { as: "ravi", body: {} });
    expect((await click("ravi")).json).toEqual({
      status: "started",
      url: "https://shop.example/offer",
    });
    expect((await click("ravi")).json).toEqual({
      status: "already_started",
      url: "https://shop.example/offer",
    });
    expect((await click("priya", id)).json).toEqual({ status: "not_link", url: null });
    const linkStats = await call("GET", `/campaigns/${linkId}/flow/stats`, {
      as: "organizer",
      org,
    });
    expect(linkStats.json.linkClicks).toBe(1);
  });

  it("plays games with stock limits and checks locations without storing them (phase 12)", async () => {
    const step = (id: string, type: string, y: number, cfg: Record<string, unknown> = {}) => ({
      id,
      type,
      typeVersion: 1,
      position: { x: 0, y },
      config: cfg,
    });
    const graph = {
      schemaVersion: 1,
      nodes: [
        step("start", "trigger.customer_registered", 0),
        step("spin", "engagement.spin_win", 120, {
          title: "Spin the wheel",
          intro: "",
          prizes: [{ id: "pa1", label: "Free coffee", chance: 100, stock: 1 }],
          loseLabel: "Next time!",
          timeoutHours: 24,
        }),
        step("here", "condition.location", 240, {
          title: "Are you at the fest?",
          intro: "",
          checkpointIds: [],
          radiusMeters: 200,
          untilNear: true,
          timeoutHours: 24,
        }),
        step("done", "end.completed", 360),
      ],
      edges: [
        { id: "e1", source: "start", sourcePort: "out", target: "spin" },
        { id: "e2", source: "spin", sourcePort: "pa1", target: "here" },
        { id: "e3", source: "spin", sourcePort: "lost", target: "done" },
        { id: "e4", source: "spin", sourcePort: "no_answer", target: "done" },
        { id: "e5", source: "here", sourcePort: "near", target: "done" },
        { id: "e6", source: "here", sourcePort: "no_answer", target: "done" },
      ],
    };
    const created = await call("POST", "/campaigns", {
      as: "organizer",
      org,
      body: { config: config({ name: "Lucky lane", locationIds: [location] }) },
    });
    const id = created.json.id as string;
    const saved = await call("PUT", `/campaigns/${id}/flow`, {
      as: "organizer",
      org,
      body: { revision: 0, graph },
    });
    expect(saved.status).toBe(200);
    const published = await call("POST", `/campaigns/${id}/flow/publish`, {
      as: "organizer",
      org,
      body: { revision: saved.json.revision },
    });
    expect(published.status).toBe(200);
    expect(
      (await call("POST", `/campaigns/${id}/publish`, { as: "organizer", org })).status,
    ).toBeLessThan(300);

    // The place the location check measures from: a checkpoint at a mapped location.
    await admin.query(
      "update public.locations set latitude = 12.971600, longitude = 77.594600 where id = $1",
      [location],
    );
    const cps = await admin.query<{ id: string }>(
      "select id from public.checkpoints where campaign_id = $1 and status = 'active'",
      [id],
    );
    if (cps.rows.length === 0) {
      await admin.query(
        `insert into public.checkpoints (organization_id, campaign_id, location_id, name)
         values ($1, $2, $3, 'Main gate')`,
        [org, id, location],
      );
    }

    const play = (as: string, nodeId = "spin") =>
      call("POST", `/me/campaigns/${id}/journey/play`, { as, body: { nodeId } });
    const share = (as: string, latitude: number, longitude: number, accuracy = 20) =>
      call("POST", `/me/campaigns/${id}/journey/location`, {
        as,
        body: { nodeId: "here", latitude, longitude, accuracy },
      });
    expect((await play("priya")).json.error.code).toBe("FORM_NOT_JOINED");

    // As the worker would: both joined and wait at the wheel.
    const runs: Record<string, string> = {};
    for (const who of ["priya", "ravi"]) {
      await call("POST", `/campaigns/${id}/join`, { as: who, body: {} });
      const part = await admin.query<{ id: string; customer_id: string }>(
        `select p.id, p.customer_id from public.participations p
         join public.customers c on c.id = p.customer_id
         where p.campaign_id = $1 and c.user_id = $2`,
        [id, users[who]!.id],
      );
      const r = await admin.query<{ id: string }>(
        `insert into public.flow_runs (organization_id, campaign_id, flow_version, participation_id,
           customer_id, status, state, waiting_for)
         values ($1, $2, 1, $3, $4, 'waiting', $5, '{flow.game_played}') returning id`,
        [
          org,
          id,
          part.rows[0]!.id,
          part.rows[0]!.customer_id,
          JSON.stringify({
            status: "waiting",
            nodeId: "spin",
            wait: {
              kind: "event",
              eventTypes: ["flow.game_played"],
              timeoutAt: new Date(Date.now() + 86_400_000).toISOString(),
            },
            memory: {},
            stepCount: 1,
          }),
        ],
      );
      runs[who] = r.rows[0]!.id;
    }

    // The participant sees the prize names, never chances or stock.
    const atWheel = await call("GET", `/me/campaigns/${id}/journey`, { as: "ravi" });
    expect(atWheel.json.journey.next.game).toEqual({
      nodeId: "spin",
      kind: "spin",
      title: "Spin the wheel",
      intro: "",
      prizes: ["Free coffee"],
      loseLabel: "Next time!",
    });
    expect(JSON.stringify(atWheel.json)).not.toMatch(/chance|stock/);
    expect((await play("ravi", "here")).json.error.code).toBe("STEP_NOT_OPEN");

    // A 100% chance, but only one in stock: the first player wins it, the second doesn't.
    expect((await play("priya")).json).toEqual({
      status: "recorded",
      won: true,
      prize: "Free coffee",
    });
    expect((await play("ravi")).json).toEqual({ status: "recorded", won: false, prize: null });
    const again = await play("priya");
    expect(again.status).toBe(409);
    expect(again.json.error.code).toBe("GAME_ALREADY_PLAYED");
    const played = await admin.query<{ metadata: Record<string, unknown> }>(
      `select metadata from public.domain_events where campaign_id = $1 and type = 'flow.game_played'
       order by occurred_at`,
      [id],
    );
    expect(played.rows.map((r) => [r.metadata.targetId, r.metadata.port])).toEqual([
      [runs.priya, "pa1"],
      [runs.ravi, "lost"],
    ]);

    // Priya's journey moves on to the location check.
    await admin.query(
      `update public.flow_runs set waiting_for = '{flow.location_checked}',
         state = jsonb_set(jsonb_set(state, '{nodeId}', '"here"'), '{wait,eventTypes}',
           '["flow.location_checked"]')
       where id = $1`,
      [runs.priya],
    );
    const atCheck = await call("GET", `/me/campaigns/${id}/journey`, { as: "priya" });
    expect(atCheck.json.journey.next.location).toEqual({
      nodeId: "here",
      title: "Are you at the fest?",
      intro: "",
      radiusMeters: 200,
    });
    expect(JSON.stringify(atCheck.json)).not.toContain("77.59");
    const vague = await share("priya", 12.9716, 77.5946, 5000);
    expect(vague.status).toBe(422);
    expect(vague.json.error.code).toBe("LOCATION_INACCURATE");
    expect((await share("priya", 91, 0)).status).toBe(400);
    // About 1.1 km away: not recorded, try again.
    const far = await share("priya", 12.9816, 77.5946);
    expect(far.json).toEqual({ status: "far", distance: 1100 });
    const near = await share("priya", 12.9721, 77.5946);
    expect(near.json).toEqual({ status: "near" });
    expect((await share("priya", 12.9721, 77.5946)).json.error.code).toBe(
      "LOCATION_ALREADY_CHECKED",
    );
    const checks = await admin.query(
      "select port, distance_m from public.flow_location_checks where run_id = $1",
      [runs.priya],
    );
    expect(checks.rows).toEqual([{ port: "near", distance_m: 60 }]);
    const checked = await admin.query<{ metadata: Record<string, unknown> }>(
      "select metadata from public.domain_events where campaign_id = $1 and type = 'flow.location_checked'",
      [id],
    );
    expect(checked.rows).toHaveLength(1);
    expect(checked.rows[0]!.metadata).toMatchObject({ nodeId: "here", port: "near" });
    expect(JSON.stringify(checked.rows[0]!.metadata)).not.toContain("12.97");

    const stats = await call("GET", `/campaigns/${id}/flow/stats`, { as: "organizer", org });
    expect(stats.json.games).toEqual({ spin: { plays: 2, lost: 1, prizes: { pa1: 1 } } });
    expect(stats.json.locations).toEqual({ here: { near: 1, far: 0 } });
    const detail = await call("GET", `/campaigns/${id}/flow/runs/${runs.priya}`, {
      as: "organizer",
      org,
    });
    expect(
      detail.json.answers.map((a: { nodeId: string; items: unknown }) => [a.nodeId, a.items]),
    ).toEqual([
      ["spin", [{ question: "Prize", value: "Free coffee" }]],
      [
        "here",
        [{ question: "Location", value: "Nearby (about 60 m from the nearest checkpoint)" }],
      ],
    ]);
  });

  it("verifies WhatsApp numbers, judges contests and credits referrals (phase 13)", async () => {
    const step = (id: string, type: string, y: number, cfg: Record<string, unknown> = {}) => ({
      id,
      type,
      typeVersion: 1,
      position: { x: 0, y },
      config: cfg,
    });
    const closesAt = new Date(Date.now() + 3_600_000).toISOString();
    const graph = {
      schemaVersion: 1,
      nodes: [
        step("start", "trigger.customer_registered", 0),
        step("otp", "customer.whatsapp_otp", 120, {
          title: "Verify your number",
          intro: "",
          template: "verification_code",
          language: "en",
          expiryMinutes: 10,
          maxAttempts: 3,
          timeoutHours: 24,
        }),
        step("ct", "engagement.contest", 240, {
          title: "Best memory",
          prompt: "Tell us in a line.",
          maxLength: 50,
          closesAt,
          placings: ["Winner"],
          resultsDays: 7,
        }),
        step("ref", "engagement.referral", 360, {
          title: "Bring a friend",
          intro: "",
          target: 1,
          timeoutHours: 0,
        }),
        step("done", "end.completed", 480),
      ],
      edges: [
        { id: "e1", source: "start", sourcePort: "out", target: "otp" },
        { id: "e2", source: "otp", sourcePort: "verified", target: "ct" },
        { id: "e3", source: "otp", sourcePort: "failed", target: "done" },
        { id: "e4", source: "otp", sourcePort: "no_answer", target: "done" },
        { id: "e5", source: "ct", sourcePort: "place1", target: "ref" },
        { id: "e6", source: "ct", sourcePort: "not_placed", target: "done" },
        { id: "e7", source: "ct", sourcePort: "no_entry", target: "done" },
        { id: "e8", source: "ref", sourcePort: "reached", target: "done" },
      ],
    };
    const created = await call("POST", "/campaigns", {
      as: "organizer",
      org,
      body: { config: config({ name: "Word of mouth", locationIds: [location] }) },
    });
    const id = created.json.id as string;
    const saved = await call("PUT", `/campaigns/${id}/flow`, {
      as: "organizer",
      org,
      body: { revision: 0, graph },
    });
    expect(saved.status).toBe(200);

    // No WhatsApp provider: the OTP step blocks publishing.
    expect(saved.json.publishable).toBe(false);
    expect(saved.json.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ nodeId: "otp", message: expect.stringMatching(/WhatsApp/) }),
      ]),
    );
    const blocked = await call("POST", `/campaigns/${id}/flow/publish`, {
      as: "organizer",
      org,
      body: { revision: saved.json.revision },
    });
    expect(blocked.status).toBe(422);
    const env = app.get<Env>(ENV);
    env.WHATSAPP_SENDER = "log";
    try {
      const published = await call("POST", `/campaigns/${id}/flow/publish`, {
        as: "organizer",
        org,
        body: { revision: saved.json.revision },
      });
      expect(published.status).toBe(200);
      expect(
        (await call("POST", `/campaigns/${id}/publish`, { as: "organizer", org })).status,
      ).toBeLessThan(300);

      // As the worker would: both joined and wait at the OTP step.
      const runs: Record<string, string> = {};
      const customers: Record<string, string> = {};
      const waitAt = (nodeId: string, event: string) =>
        JSON.stringify({
          status: "waiting",
          nodeId,
          wait: {
            kind: "event",
            eventTypes: [event],
            timeoutAt: new Date(Date.now() + 1_800_000).toISOString(),
          },
          memory: {},
          stepCount: 1,
        });
      const moveTo = (who: string, nodeId: string, event: string) =>
        admin.query("update public.flow_runs set state = $2, waiting_for = $3 where id = $1", [
          runs[who],
          waitAt(nodeId, event),
          `{${event}}`,
        ]);
      for (const who of ["priya", "ravi"]) {
        await call("POST", `/campaigns/${id}/join`, { as: who, body: {} });
        const part = await admin.query<{ id: string; customer_id: string }>(
          `select p.id, p.customer_id from public.participations p
           join public.customers c on c.id = p.customer_id
           where p.campaign_id = $1 and c.user_id = $2`,
          [id, users[who]!.id],
        );
        customers[who] = part.rows[0]!.customer_id;
        const r = await admin.query<{ id: string }>(
          `insert into public.flow_runs (organization_id, campaign_id, flow_version,
             participation_id, customer_id, status, state, waiting_for)
           values ($1, $2, 1, $3, $4, 'waiting', $5, '{flow.otp_checked}') returning id`,
          [org, id, part.rows[0]!.id, part.rows[0]!.customer_id, waitAt("otp", "flow.otp_checked")],
        );
        runs[who] = r.rows[0]!.id;
      }

      const atOtp = await call("GET", `/me/campaigns/${id}/journey`, { as: "priya" });
      expect(atOtp.json.journey.next.otp).toEqual({
        nodeId: "otp",
        title: "Verify your number",
        intro: "",
        expiryMinutes: 10,
      });
      expect(JSON.stringify(atOtp.json)).not.toContain("verification_code");

      const sendCode = (as: string, phone = "+91 98765 43210") =>
        call("POST", `/me/campaigns/${id}/journey/otp/send`, {
          as,
          body: { nodeId: "otp", phone },
        });
      const verify = (as: string, code: string) =>
        call("POST", `/me/campaigns/${id}/journey/otp/verify`, {
          as,
          body: { nodeId: "otp", code },
        });
      expect((await sendCode("priya", "123456")).json.error.code).toBe("OTP_PHONE_INVALID");
      const sent = await sendCode("priya");
      expect(sent.status).toBe(200);
      expect(sent.json).toMatchObject({ status: "sent", sendsLeft: 2 });
      const tooSoon = await sendCode("priya");
      expect(tooSoon.status).toBe(429);
      expect(tooSoon.json.error.code).toBe("OTP_WAIT");
      expect((await verify("priya", "12")).status).toBe(400);

      // Only a salted hash is kept; the worker gets the code once.
      const stored = await admin.query<{ code_hash: string; pending_code: string; phone: string }>(
        "select code_hash, pending_code, phone from public.flow_otp_codes where run_id = $1",
        [runs.priya],
      );
      expect(stored.rows[0]!.phone).toBe("+919876543210");
      expect(stored.rows[0]!.pending_code).toMatch(/^[0-9]{6}$/);
      expect(stored.rows[0]!.code_hash).not.toContain(stored.rows[0]!.pending_code);
      const claimed = await admin.query<{
        id: string;
        phone: string;
        template: string;
        code: string;
      }>("select * from public.engage_flow_claim_otps(10)");
      expect(claimed.rows).toHaveLength(1);
      expect(claimed.rows[0]).toMatchObject({
        phone: "+919876543210",
        template: "verification_code",
        code: stored.rows[0]!.pending_code,
      });
      expect((await admin.query("select * from public.engage_flow_claim_otps(10)")).rows).toEqual(
        [],
      );
      await admin.query("select public.engage_flow_otp_delivered($1, true, 'log', 'log-1', null)", [
        claimed.rows[0]!.id,
      ]);
      const after = await admin.query(
        "select pending_code, delivery_status from public.flow_otp_codes where run_id = $1",
        [runs.priya],
      );
      expect(after.rows).toEqual([{ pending_code: null, delivery_status: "sent" }]);

      const code = claimed.rows[0]!.code;
      const wrongCode = code === "000000" ? "111111" : "000000";
      expect((await verify("priya", wrongCode)).json).toEqual({ status: "wrong", attemptsLeft: 2 });
      expect((await verify("priya", code)).json).toEqual({ status: "verified" });
      const phone = await admin.query<{ phone: string }>(
        "select phone from public.customers where id = $1",
        [customers.priya],
      );
      expect(phone.rows[0]!.phone).toBe("+919876543210");

      // Ravi uses up his three attempts: "Wrong code".
      expect((await sendCode("ravi", "+447700900123")).status).toBe(200);
      const ravisCode = (
        await admin.query<{ pending_code: string }>(
          "select pending_code from public.flow_otp_codes where run_id = $1",
          [runs.ravi],
        )
      ).rows[0]!.pending_code;
      const bad = ravisCode === "222222" ? "333333" : "222222";
      expect((await verify("ravi", bad)).json.status).toBe("wrong");
      expect((await verify("ravi", bad)).json).toEqual({ status: "wrong", attemptsLeft: 1 });
      expect((await verify("ravi", bad)).json).toEqual({ status: "failed" });
      const otpEvents = await admin.query<{ metadata: Record<string, unknown> }>(
        `select metadata from public.domain_events where campaign_id = $1
         and type = 'flow.otp_checked' order by occurred_at`,
        [id],
      );
      expect(otpEvents.rows.map((r) => [r.metadata.targetId, r.metadata.port])).toEqual([
        [runs.priya, "verified"],
        [runs.ravi, "failed"],
      ]);

      // The contest: both send an entry.
      await moveTo("priya", "ct", "flow.contest_entered");
      await moveTo("ravi", "ct", "flow.contest_entered");
      const atContest = await call("GET", `/me/campaigns/${id}/journey`, { as: "priya" });
      expect(atContest.json.journey.next.contest).toEqual({
        nodeId: "ct",
        title: "Best memory",
        prompt: "Tell us in a line.",
        maxLength: 50,
        closesAt,
        entered: false,
      });
      const enter = (as: string, text: string) =>
        call("POST", `/me/campaigns/${id}/journey/contest`, { as, body: { nodeId: "ct", text } });
      expect((await enter("priya", "x".repeat(51))).json.error.code).toBe("CONTEST_TOO_LONG");
      expect((await enter("priya", "The lanterns over the lake.")).json).toEqual({
        status: "recorded",
      });
      expect((await enter("priya", "Again")).json.error.code).toBe("CONTEST_ALREADY_ENTERED");
      expect((await enter("ravi", "The chai stall at midnight.")).status).toBe(200);

      // Judging in the dashboard.
      const judging = await call("GET", `/campaigns/${id}/flow/contests/ct`, {
        as: "organizer",
        org,
      });
      expect(judging.status).toBe(200);
      expect(judging.json).toMatchObject({
        nodeId: "ct",
        title: "Best memory",
        closed: false,
        placings: [{ id: "place1", label: "Winner" }],
        announced: null,
        canSeeEntries: true,
      });
      expect(
        judging.json.entries.map((e: { participant: string; text: string }) => [
          e.participant,
          e.text,
        ]),
      ).toEqual([
        ["Priya Sharma", "The lanterns over the lake."],
        ["Ravi Kumar", "The chai stall at midnight."],
      ]);
      expect(
        (await call("GET", `/campaigns/${id}/flow/contests/ct`, { as: "sponsor", org })).status,
      ).toBe(403);
      expect(
        (await call("GET", `/campaigns/${id}/flow/contests/nope`, { as: "organizer", org })).status,
      ).toBe(404);
      const [priyaEntry, raviEntry] = judging.json.entries as { id: string }[];
      const judge = (entryId: string, body: unknown) =>
        call("PUT", `/campaigns/${id}/flow/contests/ct/entries/${entryId}`, {
          as: "organizer",
          org,
          body,
        });
      expect((await judge(priyaEntry!.id, { shortlisted: true, place: "place1" })).json).toEqual({
        id: priyaEntry!.id,
        shortlisted: true,
        place: "place1",
      });
      expect((await judge(raviEntry!.id, { shortlisted: false, place: "place2" })).status).toBe(
        422,
      );
      expect(
        (await judge(raviEntry!.id, { shortlisted: true, place: null })).json.shortlisted,
      ).toBe(true);
      const announce = () =>
        call("POST", `/campaigns/${id}/flow/contests/ct/announce`, { as: "organizer", org });
      const early = await announce();
      expect(early.status).toBe(409);
      expect(early.json.error.code).toBe("CONTEST_OPEN");

      // Entries close (as time passes): a new version with the closing time in the past.
      const closed = structuredClone(graph);
      closed.nodes.find((n) => n.id === "ct")!.config.closesAt = new Date(
        Date.now() - 60_000,
      ).toISOString();
      const resaved = await call("PUT", `/campaigns/${id}/flow`, {
        as: "organizer",
        org,
        body: { revision: saved.json.revision, graph: closed },
      });
      expect(
        (
          await call("POST", `/campaigns/${id}/flow/publish`, {
            as: "organizer",
            org,
            body: { revision: resaved.json.revision },
          })
        ).status,
      ).toBe(200);
      expect((await announce()).json).toEqual({ entries: 2, placed: 1 });
      expect((await announce()).json.error.code).toBe("CONTEST_ANNOUNCED");
      expect((await judge(raviEntry!.id, { shortlisted: false, place: null })).status).toBe(409);
      const results = await admin.query<{ metadata: Record<string, unknown> }>(
        `select metadata from public.domain_events where campaign_id = $1
         and type = 'flow.contest_result' order by metadata ->> 'port'`,
        [id],
      );
      expect(results.rows.map((r) => [r.metadata.targetId, r.metadata.port])).toEqual([
        [runs.ravi, "not_placed"],
        [runs.priya, "place1"],
      ]);

      // Referral: Priya invites Asha, who joins through her link.
      await moveTo("priya", "ref", "flow.referral_joined");
      const link = await call("POST", `/me/campaigns/${id}/journey/referral`, {
        as: "priya",
        body: { nodeId: "ref" },
      });
      expect(link.json).toEqual({ code: expect.stringMatching(/^[0-9a-f]{12}$/), joined: 0 });
      expect(
        (
          await call("POST", `/me/campaigns/${id}/journey/referral`, {
            as: "priya",
            body: { nodeId: "ref" },
          })
        ).json.code,
      ).toBe(link.json.code);
      expect(
        (await call("POST", `/campaigns/${id}/join`, { as: "ravi", body: { ref: "bad" } })).status,
      ).toBe(400);
      await createUser("asha", "Asha Nair");
      expect(
        (await call("POST", `/campaigns/${id}/join`, { as: "asha", body: { ref: link.json.code } }))
          .json.joined,
      ).toBe(true);
      // Joining again, or someone who had joined before, isn't credited.
      await call("POST", `/campaigns/${id}/join`, { as: "asha", body: { ref: link.json.code } });
      await call("POST", `/campaigns/${id}/join`, { as: "ravi", body: { ref: link.json.code } });
      const credited = await admin.query<{
        customer_id: string;
        metadata: Record<string, unknown>;
      }>(
        `select customer_id, metadata from public.domain_events where campaign_id = $1
         and type = 'flow.referral_joined'`,
        [id],
      );
      expect(credited.rows).toEqual([
        { customer_id: customers.priya, metadata: { nodeId: "ref", count: 1 } },
      ]);

      const stats = await call("GET", `/campaigns/${id}/flow/stats`, { as: "organizer", org });
      expect(stats.json.otp).toEqual({
        otp: { codes: 2, sent: 1, verified: 1, failed: 1, testOnly: 1 },
      });
      expect(stats.json.contests).toEqual({
        ct: { entries: 2, shortlisted: 2, placed: 1, announced: true },
      });
      expect(stats.json.referrals).toEqual({ ref: { links: 1, friends: 1 } });
      const detail = await call("GET", `/campaigns/${id}/flow/runs/${runs.priya}`, {
        as: "organizer",
        org,
      });
      expect(
        detail.json.answers.map((a: { nodeId: string; items: unknown }) => [a.nodeId, a.items]),
      ).toEqual([
        [
          "ct",
          [
            { question: "Entry", value: "The lanterns over the lake." },
            { question: "Judging", value: "Winner" },
          ],
        ],
        ["ref", [{ question: "Friends who joined", value: "1" }]],
      ]);
    } finally {
      env.WHATSAPP_SENDER = "none";
    }
  });
});
