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
    await call("POST", "/organizations", { as: "rival", body: { name: "Rival", slug: "rival-flows" } })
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
    expect(live.length).toBe(16);
    expect(res.json.nodes.find((n: { type: string }) => n.type === "communication.whatsapp")).toMatchObject({
      availability: "planned",
      phase: 4,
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
    expect(first.json).toMatchObject({ revision: 1, publishable: true, hasUnpublishedChanges: true });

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
    graph.nodes.push({ id: "wa", type: "communication.whatsapp", typeVersion: 1, position: { x: 0, y: 0 }, config: {} });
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
      expect.arrayContaining([expect.objectContaining({ code: "NODE_NOT_AVAILABLE", nodeId: "wa" })]),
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
    expect(published.json).toMatchObject({ version: 1, publishedVersion: 1, hasUnpublishedChanges: false });

    const again = await call("POST", `/campaigns/${campaignId}/flow/publish`, {
      as: "organizer",
      org,
      body: { revision: 3 },
    });
    expect(again.json.error.code).toBe("FLOW_ALREADY_PUBLISHED");

    const versions = await call("GET", `/campaigns/${campaignId}/flow/versions`, { as: "organizer", org });
    expect(versions.json).toEqual([expect.objectContaining({ version: 1, draftRevision: 3 })]);
    const v1 = await call("GET", `/campaigns/${campaignId}/flow/versions/1`, { as: "organizer", org });
    expect(v1.json.graph.nodes).toHaveLength(treasureHuntFlow().nodes.length);
    expect((await call("GET", `/campaigns/${campaignId}/flow/versions/9`, { as: "organizer", org })).status).toBe(404);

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
    expect((await call("GET", "/me/campaigns/not-a-uuid/journey", { as: "organizer" })).status).toBe(404);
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
    expect((await call("GET", `/campaigns/${campaignId}/flow`, { as: "sponsor", org })).status).toBe(200);
    const edit = await call("PUT", `/campaigns/${campaignId}/flow`, {
      as: "sponsor",
      org,
      body: { revision: 3, graph: treasureHuntFlow() },
    });
    expect(edit.status).toBe(403);
    expect((await call("GET", `/campaigns/${campaignId}/flow`, { as: "rival", org: otherOrg })).status).toBe(404);
    expect((await call("GET", `/campaigns/${campaignId}/flow`, { as: "rival", org })).status).toBe(404);
    const write = await call("PUT", `/campaigns/${campaignId}/flow`, {
      as: "rival",
      org: otherOrg,
      body: { revision: 3, graph: treasureHuntFlow() },
    });
    expect(write.status).toBe(404);
  });
});
