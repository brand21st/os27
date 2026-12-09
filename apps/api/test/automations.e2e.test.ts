import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// Automations: organisers build workflows as versioned drafts, switch them on after the same
// checks as the builder, and the database runs them when players join.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
const KID = "test-key";
const WEB = "https://app.engage.test";
const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string, displayName = name) {
  const email = `${name}@auto.test`;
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
      body: { name: "Lantern Automations", slug: "lantern-automations" },
    })
  ).json.id;
  rivalOrg = (
    await call("POST", "/organizations", {
      as: "rival",
      body: { name: "Rival Automations", slug: "rival-automations" },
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
  const teaShop = await place("Chai Point", "chai-point-au");
  tea = teaShop.location;
  const bookShop = await place("Book Nook", "book-nook-au");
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
});

afterAll(async () => {
  await app?.close();
  await admin?.end();
});

const award = (id: string, points: number) => ({
  id,
  type: "action",
  action: { kind: "award_points", points, reason: "Welcome bonus" },
});

describe("automations", () => {
  let id: string;

  it("organisers create drafts; refs must be theirs and names unique", async () => {
    const bad = await call("POST", "/automations/workflows", {
      as: "owner",
      org,
      body: {
        name: "Welcome",
        trigger: { kind: "joined_campaign", campaignId: "00000000-0000-4000-8000-000000000000" },
      },
    });
    expect(bad.status).toBe(422);
    expect(bad.json.error.code).toBe("UNKNOWN_CAMPAIGN");
    const made = await call("POST", "/automations/workflows", {
      as: "owner",
      org,
      body: {
        name: "Welcome",
        description: "Say hello",
        trigger: { kind: "joined_campaign", campaignId },
      },
    });
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    id = made.json.id;
    expect(made.json).toMatchObject({
      status: "draft",
      version: 1,
      steps: [],
      updatedBy: "Olivia Owner",
      stats: { runs30d: 0, completed30d: 0, failed30d: 0, waiting: 0 },
      lastRunAt: null,
    });
    const dup = await call("POST", "/automations/workflows", {
      as: "owner",
      org,
      body: { name: "WELCOME", trigger: { kind: "became_inactive", days: 30 } },
    });
    expect(dup.status).toBe(409);
    expect(dup.json.error.code).toBe("WORKFLOW_NAME_TAKEN");

    const options = await call("GET", "/automations/options", { as: "owner", org });
    expect(options.json).toMatchObject({
      templates: [],
      integrations: { whatsapp: false, pos: false },
      unavailableActions: ["send_whatsapp", "generate_coupon", "trigger_campaign"],
    });
    expect(options.json.campaigns).toEqual([
      expect.objectContaining({ id: campaignId, status: "active" }),
    ]);
    const other = await call("GET", `/automations/workflows/${id}`, { as: "rival", org: rivalOrg });
    expect(other.status).toBe(404);
  });

  const steps = () => [
    award("welcome", 20),
    {
      id: "regular",
      type: "branch",
      rule: { field: "verified_visits", op: "gte", value: "1" },
      yes: [{ id: "tag", type: "action", action: { kind: "assign_tag", tag: "Regular" } }],
      no: [{ id: "seg", type: "action", action: { kind: "add_to_segment", segment: "New" } }],
    },
    { id: "wait", type: "wait", amount: 2, unit: "days" },
    award("later", 5),
  ];
  const base = () => ({
    name: "Welcome",
    description: "Say hello",
    trigger: { kind: "joined_campaign", campaignId },
  });

  it("saves versions, refuses stale saves and unavailable actions", async () => {
    const whatsapp = {
      id: "wa",
      type: "action",
      action: { kind: "send_whatsapp", templateId: null },
    };
    const withWhatsapp = await call("PUT", `/automations/workflows/${id}`, {
      as: "owner",
      org,
      body: { ...base(), steps: [...steps(), whatsapp], version: 1 },
    });
    expect(withWhatsapp.status, JSON.stringify(withWhatsapp.json)).toBe(200);
    expect(withWhatsapp.json.version).toBe(2);
    const notReady = await call("POST", `/automations/workflows/${id}/activate`, {
      as: "owner",
      org,
    });
    expect(notReady.status).toBe(409);
    expect(notReady.json.error.code).toBe("WORKFLOW_NOT_READY");
    expect(notReady.json.error.message).toMatch(/isn’t available yet/);

    const stale = await call("PUT", `/automations/workflows/${id}`, {
      as: "owner",
      org,
      body: { ...base(), steps: steps(), version: 1 },
    });
    expect(stale.status).toBe(409);
    expect(stale.json.error.code).toBe("VERSION_CONFLICT");
    const saved = await call("PUT", `/automations/workflows/${id}`, {
      as: "owner",
      org,
      body: { ...base(), steps: steps(), version: 2 },
    });
    expect(saved.json.version).toBe(3);

    const test = await call("POST", `/automations/workflows/${id}/test`, {
      as: "owner",
      org,
      body: {
        trigger: base().trigger,
        steps: steps(),
        profile: {
          pointsBalance: 0,
          verifiedVisits: 3,
          tier: "",
          tags: "",
          whatsappConsent: false,
          daysSinceLastVisit: 0,
        },
      },
    });
    expect(test.status, JSON.stringify(test.json)).toBe(200);
    expect(test.json.steps.map((s: { stepId: string }) => s.stepId)).toEqual([
      "welcome",
      "regular",
      "tag",
      "wait",
      "later",
    ]);
    expect(test.json.steps[0].detail).toBe("Would add 20 points (balance 20).");
  });

  it("runs for real when someone joins, and can't be edited while on", async () => {
    const on = await call("POST", `/automations/workflows/${id}/activate`, { as: "owner", org });
    expect(on.status, JSON.stringify(on.json)).toBe(200);
    expect(on.json.status).toBe("active");
    const locked = await call("PUT", `/automations/workflows/${id}`, {
      as: "owner",
      org,
      body: { ...base(), steps: [award("x", 1)], version: 3 },
    });
    expect(locked.status).toBe(409);
    expect(locked.json.error.code).toBe("WORKFLOW_ACTIVE");

    const joined = await call("POST", `/campaigns/${campaignId}/join`, { as: "asha", body: {} });
    expect(joined.status, JSON.stringify(joined.json)).toBeLessThan(300);

    const runs = await call("GET", `/automations/workflows/${id}/runs`, { as: "owner", org });
    expect(runs.json.items).toHaveLength(1);
    const run = runs.json.items[0];
    expect(run).toMatchObject({
      customer: "Asha M.",
      status: "waiting",
      trigger: "Joined Fair passport",
      finishedAt: null,
    });
    expect(run.steps.map((s: { label: string; outcome: string }) => [s.label, s.outcome])).toEqual([
      ["Award 20 points", "done"],
      ["Branch: Verified visits ≥ 1?", "done"],
      ["Add to the segment “New”", "done"],
      ["Wait 2 days", "waiting"],
    ]);
    const { rows } = await admin.query<{ n: number }>(
      "select sum(delta)::int as n from public.point_ledger where reason = 'automation' and source = 'Welcome bonus'",
    );
    expect(rows[0]!.n).toBe(20);

    const one = await call("GET", `/automations/workflows/${id}`, { as: "owner", org });
    expect(one.json.stats).toEqual({ runs30d: 1, completed30d: 0, failed30d: 0, waiting: 1 });
    expect(one.json.lastRunAt).toBeTruthy();
  });

  it("pauses and resumes, recorded in the audit log", async () => {
    const paused = await call("POST", `/automations/workflows/${id}/pause`, { as: "owner", org });
    expect(paused.json.status).toBe("paused");
    const again = await call("POST", `/automations/workflows/${id}/pause`, { as: "owner", org });
    expect(again.status).toBe(409);
    await call("POST", `/campaigns/${campaignId}/join`, { as: "ben", body: {} });
    const runs = await call("GET", `/automations/workflows/${id}/runs`, { as: "owner", org });
    expect(runs.json.items).toHaveLength(1);
    const resumed = await call("POST", `/automations/workflows/${id}/resume`, {
      as: "owner",
      org,
    });
    expect(resumed.json.status).toBe("active");

    const audit = await call("GET", "/audit-logs?category=automations", { as: "owner", org });
    const summaries = audit.json.items.map((i: { summary: string }) => i.summary);
    expect(summaries).toEqual(
      expect.arrayContaining([
        "Created the draft workflow “Welcome”",
        "Saved version 3 of the workflow “Welcome”",
        "Switched on the workflow “Welcome”",
        "Paused the workflow “Welcome”",
        "Resumed the workflow “Welcome”",
      ]),
    );
  });
});
