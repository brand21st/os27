import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import { treasureHuntFlow } from "@engage/flows";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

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
    expect(live.length).toBe(48);
    expect(
      res.json.nodes.find((n: { type: string }) => n.type === "engagement.quiz"),
    ).toMatchObject({
      availability: "planned",
      phase: 11,
    });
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
    graph.nodes.push({
      id: "wa",
      type: "engagement.quiz",
      typeVersion: 1,
      position: { x: 0, y: 0 },
      config: {},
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
        expect.objectContaining({ code: "NODE_NOT_AVAILABLE", nodeId: "wa" }),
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
});
