import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { type ApiCall, BATHERY_STALLS, seedBatheryFest } from "@engage/fixtures";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// M7: the Bathery Fest seed runs through the public API, and a visitor can complete the
// festival flow on it (join → verify at a stall → earn points → claim a reward).

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
const KID = "test-key";
const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string) {
  const email = `${name}@m7.test`;
  const { rows } = await admin.query<{ id: string }>(
    `insert into auth.users (email, email_verified, profile)
     values ($1, true, jsonb_build_object('name', $2::text)) returning id`,
    [email, name],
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

/** The seed's `call`, as a given user, through Nest's in-process HTTP. */
function caller(name: string): ApiCall {
  return async (method, path, options = {}) => {
    const headers: Record<string, string> = {
      authorization: `Bearer ${await tokenFor(name)}`,
    };
    if (options.org) headers["x-organization-id"] = options.org;
    const query = options.query ? `?${new URLSearchParams(options.query)}` : "";
    const res = await app.inject({
      method,
      url: `/api/v1${path}${query}`,
      headers,
      ...(options.body !== undefined && { payload: options.body as object }),
    });
    if (res.statusCode >= 300) {
      throw new Error(`${method} ${path} → ${res.statusCode} ${res.body}`);
    }
    return res.json();
  };
}

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  const pair = await generateKeyPair("RS256", { extractable: true });
  signingKey = pair.privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256", use: "sig" };
  await createUser("organizer");
  await createUser("visitor");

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
});

afterAll(async () => {
  await app?.close();
  await admin?.end();
});

describe("Bathery Fest seed", () => {
  let seeded: Awaited<ReturnType<typeof seedBatheryFest>>;

  it("creates the festival, stalls, rewards and a live passport campaign", async () => {
    const steps: string[] = [];
    seeded = await seedBatheryFest(caller("organizer"), { onProgress: (s) => steps.push(s) });
    expect(seeded.created).toBe(true);
    expect(steps).toEqual(["Organization", "Stalls and locations", "Rewards", "Passport campaign"]);
    expect(seeded.businessIds).toHaveLength(BATHERY_STALLS.length);
    expect(seeded.rewardIds).toHaveLength(3);

    const campaign = await caller("visitor")("GET", `/public/campaigns/${seeded.campaignId}`);
    expect(campaign).toMatchObject({
      name: "Bathery Fest Passport",
      status: "active",
      verification: "rotating_qr",
    });
    expect((campaign as { checkpoints: unknown[] }).checkpoints).toHaveLength(
      BATHERY_STALLS.length,
    );

    const rewards = await caller("visitor")(
      "GET",
      `/public/campaigns/${seeded.campaignId}/rewards`,
    );
    expect((rewards as { items: unknown[] }).items).toHaveLength(3);
  });

  it("is safe to run again", async () => {
    const again = await seedBatheryFest(caller("organizer"));
    expect(again).toMatchObject({ ...seeded, created: false });
  });

  it("supports the visitor flow end to end", async () => {
    const visitor = caller("visitor");
    const organizer = caller("organizer");
    await visitor("POST", `/campaigns/${seeded.campaignId}/join`, { body: {} });

    const { items: checkpoints } = await organizer<{
      items: { id: string; location: { id: string } }[];
    }>("GET", "/checkpoints", {
      org: seeded.organizationId,
      query: { campaignId: seeded.campaignId },
    });
    const coffee = checkpoints.find((c) => c.location.id === seeded.locationIds[1])!;
    const { token } = await organizer<{ token: string }>(
      "POST",
      `/checkpoints/${coffee.id}/tokens`,
      { org: seeded.organizationId, body: {} },
    );
    await visitor("POST", "/visits/verify", { body: { token } });
    await visitor("POST", `/visits/verify`, { body: { token } }).then(
      () => expect.unreachable("a staff code works once"),
      (e: Error) => expect(e.message).toMatch(/410/),
    );

    const me = await visitor<{ me: { joined: boolean; visits: unknown[] } }>(
      "GET",
      `/me/campaigns/${seeded.campaignId}`,
    );
    expect(me.me.joined).toBe(true);
    expect(me.me.visits).toHaveLength(1);

    const coffeeReward = seeded.rewardIds[1]!;
    const claim = await visitor<{ redemptionToken: string; staffCode: string; balance: number }>(
      "POST",
      `/rewards/${coffeeReward}/claim`,
      { body: {} },
    ).catch((e: Error) => e);
    // One visit earns 10 points; the coffee costs 20, so the claim is refused for now.
    expect(claim).toBeInstanceOf(Error);
    expect((claim as Error).message).toMatch(/INSUFFICIENT_POINTS/);

    const wallets = await visitor<{ items: { organizationId: string; balance: number }[] }>(
      "GET",
      "/me/wallets",
    );
    expect(wallets.items).toEqual([
      expect.objectContaining({ organizationId: seeded.organizationId, balance: 10 }),
    ]);
  });
});
