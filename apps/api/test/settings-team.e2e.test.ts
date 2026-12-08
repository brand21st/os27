import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// Core loop, part 1: organisation settings, the invite domain rule, the audit log and the
// team (people with an org role and/or business roles), against real Postgres with RLS.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
const KID = "test-key";
const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string, domain = "settings.test", displayName = name) {
  const email = `${name}@${domain}`;
  const { rows } = await admin.query<{ id: string }>(
    `insert into auth.users (email, email_verified, profile)
     values ($1, true, jsonb_build_object('name', $2::text)) returning id`,
    [email, displayName],
  );
  users[name] = { id: rows[0]!.id, email };
  return users[name]!;
}

async function tokenFor(name: string) {
  const user = users[name]!;
  return new SignJWT({ email: user.email, role: "authenticated" })
    .setProtectedHeader({ alg: "RS256", kid: KID })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(signingKey);
}

async function call(
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  url: string,
  o: { as?: string; org?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = {};
  if (o.as) headers.authorization = `Bearer ${await tokenFor(o.as)}`;
  if (o.org) headers["x-organization-id"] = o.org;
  const res = await app.inject({
    method,
    url: `/api/v1${url}`,
    headers,
    ...(o.body !== undefined && { payload: o.body as object }),
  });
  const json = res.body ? (res.json() as Record<string, any>) : {};
  return { status: res.statusCode, json };
}

/** Invites `email` and accepts as `who`. */
async function join(org: string, who: string, body: Record<string, unknown>) {
  const invite = await call("POST", "/invitations", {
    as: "owner",
    org,
    body: { email: users[who]!.email, ...body },
  });
  expect(invite.status, JSON.stringify(invite.json)).toBe(201);
  const accepted = await call("POST", "/invitations/accept", {
    as: who,
    body: { token: invite.json.acceptUrl.split("/").pop() },
  });
  expect(accepted.status).toBe(200);
}

let org: string;
let bakery: string;
let mill: string;

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  const pair = await generateKeyPair("RS256", { extractable: true });
  signingKey = pair.privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256", use: "sig" };

  await createUser("owner", "settings.test", "Olivia Owner");
  await createUser("helper", "settings.test", "Hari Helper");
  await createUser("shopkeeper", "settings.test", "Sana Shop");
  await createUser("outsider", "elsewhere.test");
  await createUser("partner", "partner.test");
  await createUser("rival");

  const env = loadEnv({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DATABASE_URL: inject("apiUrl"),
    INSFORGE_URL: "https://insforge.test",
    WEB_APP_URL: "https://app.engage.test",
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
      body: { name: "Harbour Market", slug: "harbour-market" },
    })
  ).json.id;
  await call("POST", "/organizations", {
    as: "rival",
    body: { name: "Rival Market", slug: "rival-market" },
  });
  const business = (name: string, slug: string) =>
    call("POST", "/businesses", {
      as: "owner",
      org,
      body: { name, slug, category: "Food", description: "", contact: {} },
    });
  bakery = (await business("Harbour Bakery", "harbour-bakery")).json.id;
  mill = (await business("Old Mill Café", "old-mill")).json.id;
  expect(bakery).toBeTruthy();
  expect(mill).toBeTruthy();
});

afterAll(async () => {
  await app?.close();
  await admin?.end();
});

/* ------------------------------------------------------------------------------------------ */

describe("organisation settings", () => {
  it("starts with regional defaults and no domain rule", async () => {
    const res = await call("GET", "/organizations/current", { as: "owner", org });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      name: "Harbour Market",
      slug: "harbour-market",
      type: "business",
      status: "active",
      contactEmail: null,
      website: null,
      country: "IN",
      timezone: "Asia/Kolkata",
      currency: "INR",
      security: { allowedEmailDomains: [] },
      role: "org_owner",
      updatedBy: null,
    });
    expect(res.json.updatedAt).toMatch(/^\d{4}-/);
  });

  it("saves the profile and says who changed it", async () => {
    const res = await call("PATCH", "/organizations/current", {
      as: "owner",
      org,
      body: {
        name: "Harbour Market Collective",
        slug: "harbour-collective",
        contactEmail: "Hello@Harbour.test",
        website: "https://harbour.test",
        country: "ae",
        timezone: "Asia/Dubai",
        currency: "AED",
      },
    });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json).toMatchObject({
      name: "Harbour Market Collective",
      slug: "harbour-collective",
      contactEmail: "Hello@Harbour.test",
      website: "https://harbour.test",
      country: "AE",
      timezone: "Asia/Dubai",
      currency: "AED",
      updatedBy: "Olivia Owner",
    });
  });

  it("changes only the fields sent, and an empty string clears an optional one", async () => {
    const res = await call("PATCH", "/organizations/current", {
      as: "owner",
      org,
      body: { contactEmail: "" },
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ contactEmail: null, website: "https://harbour.test" });
  });

  it("refuses an address another organisation uses", async () => {
    const res = await call("PATCH", "/organizations/current", {
      as: "owner",
      org,
      body: { slug: "rival-market" },
    });
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe("SLUG_TAKEN");
  });

  it.each<Record<string, unknown>>([
    { timezone: "Mars/Olympus" },
    { website: "harbour.test" },
    { currency: "JPY" },
    { slug: "-bad-" },
    { country: "India" },
    {},
  ])("validates %j", async (body) => {
    const res = await call("PATCH", "/organizations/current", { as: "owner", org, body });
    expect(res.status).toBe(400);
  });

  it("needs org.update to change settings", async () => {
    await join(org, "shopkeeper", { role: "business_owner", businessId: bakery });
    const res = await call("PATCH", "/organizations/current", {
      as: "shopkeeper",
      org,
      body: { name: "Mine now" },
    });
    expect(res.status).toBe(403);
  });
});

describe("invite domain rule", () => {
  it("validates domains", async () => {
    for (const domain of ["@settings.test", "https://settings.test", "nodot"]) {
      const res = await call("PATCH", "/organizations/current/security", {
        as: "owner",
        org,
        body: { allowedEmailDomains: [domain] },
      });
      expect(res.status, domain).toBe(400);
    }
    const tooMany = Array.from({ length: 11 }, (_, i) => `d${i}.test`);
    expect(
      (
        await call("PATCH", "/organizations/current/security", {
          as: "owner",
          org,
          body: { allowedEmailDomains: tooMany },
        })
      ).status,
    ).toBe(400);
  });

  it("limits invitations to the listed domains", async () => {
    const set = await call("PATCH", "/organizations/current/security", {
      as: "owner",
      org,
      body: { allowedEmailDomains: ["Settings.test", "partner.test", "settings.test"] },
    });
    expect(set.status).toBe(200);
    expect(set.json.security.allowedEmailDomains).toEqual(["settings.test", "partner.test"]);

    const refused = await call("POST", "/invitations", {
      as: "owner",
      org,
      body: { email: users.outsider!.email, role: "org_admin" },
    });
    expect(refused.status).toBe(422);
    expect(refused.json.error).toMatchObject({ code: "DOMAIN_NOT_ALLOWED" });
    expect(refused.json.error.message).toContain("settings.test, partner.test");

    const allowed = await call("POST", "/invitations", {
      as: "owner",
      org,
      body: { email: users.partner!.email, role: "sponsor" },
    });
    expect(allowed.status).toBe(201);
  });

  it("is enforced by the database as well", async () => {
    await expect(
      admin.query(
        `insert into public.invitations (organization_id, email, role, token_hash)
         values ($1, 'someone@elsewhere.test', 'org_admin', repeat('a', 64))`,
        [org],
      ),
    ).rejects.toThrow(/DOMAIN_NOT_ALLOWED/);
  });

  it("an empty list allows any domain again", async () => {
    const res = await call("PATCH", "/organizations/current/security", {
      as: "owner",
      org,
      body: { allowedEmailDomains: [] },
    });
    expect(res.json.security.allowedEmailDomains).toEqual([]);
    const invite = await call("POST", "/invitations", {
      as: "owner",
      org,
      body: { email: users.outsider!.email, role: "contest_judge" },
    });
    expect(invite.status).toBe(201);
  });
});

describe("invitations", () => {
  it("lists invitations in the dashboard's shape", async () => {
    const res = await call("GET", "/invitations", { as: "owner", org });
    const judge = res.json.items.find((i: { email: string }) => i.email === users.outsider!.email);
    expect(judge).toMatchObject({
      orgRole: "contest_judge",
      business: null,
      invitedBy: "Olivia Owner",
      status: "pending",
    });
    expect(judge.sentAt).toBe(judge.createdAt);
  });

  it("names the business of a business invitation", async () => {
    const res = await call("POST", "/invitations", {
      as: "owner",
      org,
      body: { email: "new.staff@settings.test", role: "business_staff", businessId: mill },
    });
    expect(res.json).toMatchObject({
      orgRole: null,
      business: { id: mill, name: "Old Mill Café", role: "business_staff" },
    });
  });

  it("resends with a fresh link; the old one stops working", async () => {
    const first = await call("POST", "/invitations", {
      as: "owner",
      org,
      body: { email: users.helper!.email, role: "org_admin" },
    });
    const resent = await call("POST", `/invitations/${first.json.id}/resend`, {
      as: "owner",
      org,
    });
    expect(resent.status).toBe(200);
    expect(resent.json.acceptUrl).not.toBe(first.json.acceptUrl);
    expect(new Date(resent.json.expiresAt).getTime()).toBeGreaterThan(Date.now() + 6 * 864e5);

    const old = await call("POST", "/invitations/accept", {
      as: "helper",
      body: { token: first.json.acceptUrl.split("/").pop() },
    });
    expect(old.status).toBe(404);
    const fresh = await call("POST", "/invitations/accept", {
      as: "helper",
      body: { token: resent.json.acceptUrl.split("/").pop() },
    });
    expect(fresh.status).toBe(200);
  });

  it("can't resend an invitation that was revoked or used", async () => {
    const list = await call("GET", "/invitations?status=accepted", { as: "owner", org });
    const used = list.json.items[0];
    expect(
      (await call("POST", `/invitations/${used.id}/resend`, { as: "owner", org })).status,
    ).toBe(404);
  });
});

describe("team", () => {
  const byEmail = async (as = "owner") => {
    const res = await call("GET", "/members", { as, org });
    expect(res.status).toBe(200);
    return Object.fromEntries(res.json.items.map((m: { email: string }) => [m.email, m])) as Record<
      string,
      Record<string, any>
    >;
  };

  it("lists one row per person with org and business roles", async () => {
    const team = await byEmail();
    expect(team[users.owner!.email]).toMatchObject({
      id: users.owner!.id,
      name: "Olivia Owner",
      orgRole: "org_owner",
      businesses: [],
      status: "active",
      isYou: true,
      invitedBy: null,
    });
    expect(team[users.owner!.email]!.lastActiveAt).not.toBeNull();
    expect(team[users.helper!.email]).toMatchObject({
      orgRole: "org_admin",
      invitedBy: "Olivia Owner",
      isYou: false,
    });
    expect(team[users.shopkeeper!.email]).toMatchObject({
      orgRole: null,
      businesses: [{ id: bakery, name: "Harbour Bakery", role: "business_owner" }],
    });
  });

  it("gets one member by user id, and 404s for anyone else", async () => {
    const res = await call("GET", `/members/${users.helper!.id}`, { as: "owner", org });
    expect(res.json).toMatchObject({ name: "Hari Helper", orgRole: "org_admin" });
    expect((await call("GET", `/members/${users.rival!.id}`, { as: "owner", org })).status).toBe(
      404,
    );
  });

  it("gives, changes and takes away business access", async () => {
    const id = users.helper!.id;
    const add = await call("PUT", `/members/${id}/businesses/${mill}`, {
      as: "owner",
      org,
      body: { role: "business_staff" },
    });
    expect(add.status, JSON.stringify(add.json)).toBe(200);
    expect(add.json.businesses).toEqual([
      { id: mill, name: "Old Mill Café", role: "business_staff" },
    ]);

    const change = await call("PUT", `/members/${id}/businesses/${mill}`, {
      as: "owner",
      org,
      body: { role: "business_owner" },
    });
    expect(change.json.businesses[0].role).toBe("business_owner");

    const remove = await call("DELETE", `/members/${id}/businesses/${mill}`, {
      as: "owner",
      org,
    });
    expect(remove.status).toBe(200);
    expect(remove.json.businesses).toEqual([]);
  });

  it("refuses a business from another organisation", async () => {
    const rivalBiz = (
      await call("POST", "/businesses", {
        as: "rival",
        org: (await call("GET", "/organizations", { as: "rival" })).json.items[0].id,
        body: { name: "Rival Shop", slug: "rival-shop", category: "Food", contact: {} },
      })
    ).json.id;
    const res = await call("PUT", `/members/${users.helper!.id}/businesses/${rivalBiz}`, {
      as: "owner",
      org,
      body: { role: "business_staff" },
    });
    expect(res.status).toBe(404);
  });

  it("gives a business-only person an org role, and takes it back", async () => {
    const id = users.shopkeeper!.id;
    const grant = await call("PATCH", `/members/${id}`, {
      as: "owner",
      org,
      body: { orgRole: "festival_admin" },
    });
    expect(grant.status, JSON.stringify(grant.json)).toBe(200);
    expect(grant.json).toMatchObject({ orgRole: "festival_admin", invitedBy: "Olivia Owner" });

    const revoke = await call("PATCH", `/members/${id}`, {
      as: "owner",
      org,
      body: { orgRole: null },
    });
    expect(revoke.json).toMatchObject({ orgRole: null, businesses: [{ id: bakery }] });
  });

  it("won't take away someone's last role", async () => {
    const res = await call("DELETE", `/members/${users.shopkeeper!.id}/businesses/${bakery}`, {
      as: "owner",
      org,
    });
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe("LAST_ROLE");
  });

  it("suspends someone everywhere in the organisation, and reactivates them", async () => {
    const id = users.shopkeeper!.id;
    const off = await call("PATCH", `/members/${id}`, {
      as: "owner",
      org,
      body: { status: "suspended" },
    });
    expect(off.json.status).toBe("suspended");
    expect((await call("GET", "/businesses", { as: "shopkeeper", org })).json.items ?? []).toEqual(
      [],
    );

    const on = await call("PATCH", `/members/${id}`, {
      as: "owner",
      org,
      body: { status: "active" },
    });
    expect(on.json.status).toBe("active");
    expect((await call("GET", "/businesses", { as: "shopkeeper", org })).json.items).toHaveLength(
      1,
    );
  });

  it("doesn't let you suspend yourself", async () => {
    const res = await call("PATCH", `/members/${users.owner!.id}`, {
      as: "owner",
      org,
      body: { status: "suspended" },
    });
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe("CANNOT_SUSPEND_SELF");
  });

  it("keeps team changes to people who may manage members", async () => {
    const res = await call("PATCH", `/members/${users.helper!.id}`, {
      as: "shopkeeper",
      org,
      body: { status: "suspended" },
    });
    expect(res.status).toBe(403);
    expect((await call("GET", "/members", { as: "shopkeeper", org })).status).toBe(403);
  });

  it("lists the pickups a member confirmed", async () => {
    const { rows: customer } = await admin.query<{ id: string }>(
      `insert into public.customers (organization_id, display_name) values ($1, 'Meera')
       returning id`,
      [org],
    );
    const { rows: reward } = await admin.query<{ id: string }>(
      `insert into public.rewards (organization_id, name, type, status)
       values ($1, 'Free croissant', 'physical_gift', 'active') returning id`,
      [org],
    );
    const { rows: location } = await admin.query<{ id: string }>(
      `insert into public.locations (organization_id, business_id, name)
       values ($1, $2, 'Bakery counter') returning id`,
      [org, bakery],
    );
    await admin.query(
      `insert into public.reward_claims
         (organization_id, reward_id, customer_id, status, staff_code, expires_at,
          redeemed_at, redeemed_location_id, redeemed_by, method)
       values ($1, $2, $3, 'redeemed', 'ABC234', now() + interval '1 day',
               now(), $4, $5, 'staff_code')`,
      [org, reward[0]!.id, customer[0]!.id, location[0]!.id, users.shopkeeper!.id],
    );

    const res = await call("GET", `/members/${users.shopkeeper!.id}/activity`, {
      as: "owner",
      org,
    });
    expect(res.status).toBe(200);
    expect(res.json.confirmed.total).toBe(1);
    expect(res.json.confirmed.items[0]).toMatchObject({
      kind: "pickup",
      what: { id: reward[0]!.id, name: "Free croissant" },
      customer: { id: customer[0]!.id, label: "Meera" },
      location: { id: location[0]!.id, name: "Bakery counter" },
    });

    const none = await call("GET", `/members/${users.helper!.id}/activity`, { as: "owner", org });
    expect(none.json.confirmed).toEqual({ total: 0, items: [] });
  });

  it("removes someone from the organisation and all its businesses", async () => {
    const res = await call("DELETE", `/members/${users.shopkeeper!.id}`, { as: "owner", org });
    expect(res.status).toBe(204);
    expect(
      (await call("GET", `/members/${users.shopkeeper!.id}`, { as: "owner", org })).status,
    ).toBe(404);
    expect((await call("GET", "/businesses", { as: "shopkeeper", org })).status).toBe(404);
  });
});

describe("audit log", () => {
  it("lists changes newest first, with who, what and a summary", async () => {
    const res = await call("GET", "/audit-logs", { as: "owner", org });
    expect(res.status).toBe(200);
    const items = res.json.items as Record<string, any>[];
    const times = items.map((i) => i.at);
    expect([...times].sort().reverse()).toEqual(times);

    const profile = items.find(
      (i) => i.action === "organization.updated" && i.summary.includes("slug"),
    );
    expect(profile).toMatchObject({
      actor: { id: users.owner!.id, name: "Olivia Owner" },
      category: "settings",
      target: { type: "organization", id: org, name: "Harbour Market Collective" },
    });
    expect(profile!.summary).toBe(
      "Updated organisation contactEmail, country, currency, name, slug, timezone, website",
    );

    const domains = items.find((i) => i.action === "organization.security_updated");
    expect(domains?.summary).toBe("Allowed invitations to any email domain");

    const removed = items.find((i) => i.action === "member.removed");
    expect(removed).toMatchObject({
      category: "team",
      summary: "Removed Sana Shop from the team",
      target: { type: "user", id: users.shopkeeper!.id, name: "Sana Shop" },
    });

    const business = items.find((i) => i.action === "business.created");
    expect(business).toMatchObject({ category: "network", target: { name: "Old Mill Café" } });
  });

  it("filters by category", async () => {
    const res = await call("GET", "/audit-logs?category=team", { as: "owner", org });
    expect(res.json.items.length).toBeGreaterThan(0);
    expect(new Set(res.json.items.map((i: { category: string }) => i.category))).toEqual(
      new Set(["team"]),
    );
    const none = await call("GET", "/audit-logs?category=billing", { as: "owner", org });
    expect(none.json).toEqual({ items: [], nextBefore: null });
  });

  it("pages with before", async () => {
    const first = await call("GET", "/audit-logs?limit=3", { as: "owner", org });
    expect(first.json.items).toHaveLength(3);
    expect(first.json.nextBefore).toBe(first.json.items[2].at);
    const next = await call(
      "GET",
      `/audit-logs?limit=3&before=${encodeURIComponent(first.json.nextBefore)}`,
      { as: "owner", org },
    );
    expect(next.json.items[0].at < first.json.nextBefore).toBe(true);
  });

  it("is only for people with audit.read, and only for their organisation", async () => {
    await join(org, "partner", { role: "sponsor" });
    expect((await call("GET", "/audit-logs", { as: "partner", org })).status).toBe(403);
    expect((await call("GET", "/audit-logs", { as: "rival", org })).status).toBe(404);
  });
});
