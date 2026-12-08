import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type JWK,
  type JWTPayload,
  SignJWT,
} from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// M3 end to end: real Postgres (InsForge migrations + RLS), real guards, signed tokens.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
let otherKey: Key;
const KID = "test-key";

const users: Record<string, { id: string; email: string }> = {};

async function createUser(name: string, verified = true) {
  const email = `${name}@platform.test`;
  const { rows } = await admin.query<{ id: string }>(
    `insert into auth.users (email, email_verified, profile)
     values ($1, $2, jsonb_build_object('name', $3::text)) returning id`,
    [email, verified, name],
  );
  users[name] = { id: rows[0]!.id, email };
  return users[name]!;
}

async function tokenFor(
  name: string,
  overrides: { key?: Key; alg?: string; payload?: JWTPayload; expiresIn?: string | number } = {},
) {
  const user = users[name]!;
  return new SignJWT({ email: user.email, role: "authenticated", ...overrides.payload })
    .setProtectedHeader({ alg: overrides.alg ?? "RS256", kid: KID })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(overrides.expiresIn ?? "15m")
    .sign(overrides.key ?? signingKey);
}

interface CallOptions {
  as?: string;
  token?: string;
  org?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

async function call(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, o: CallOptions = {}) {
  const headers: Record<string, string> = { ...o.headers };
  const token = o.token ?? (o.as ? await tokenFor(o.as) : undefined);
  if (token) headers.authorization = `Bearer ${token}`;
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

let orgA: string;
let orgB: string;
let bakery: string;

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  const pair = await generateKeyPair("RS256", { extractable: true });
  signingKey = pair.privateKey;
  otherKey = (await generateKeyPair("RS256")).privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256", use: "sig" };

  for (const name of ["owner", "admin", "rival", "shop", "staff", "stranger"]) {
    await createUser(name);
  }
  await createUser("unverified", false);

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
});

afterAll(async () => {
  await app?.close();
  await admin?.end();
});

describe("authentication", () => {
  it("keeps health checks public", async () => {
    const res = await app.inject({ method: "GET", url: "/health/live" });
    expect(res.statusCode).toBe(200);
  });

  it("requires a bearer token", async () => {
    const res = await call("GET", "/organizations");
    expect(res.status).toBe(401);
    expect(res.json.error.code).toBe("UNAUTHENTICATED");
  });

  it("rejects tokens signed with an unknown key", async () => {
    const res = await call("GET", "/organizations", {
      token: await tokenFor("owner", { key: otherKey }),
    });
    expect(res.status).toBe(401);
  });

  it("reports an expired session distinctly", async () => {
    const res = await call("GET", "/organizations", {
      token: await tokenFor("owner", { expiresIn: Math.floor(Date.now() / 1000) - 120 }),
    });
    expect(res.status).toBe(401);
    expect(res.json.error.code).toBe("SESSION_EXPIRED");
  });

  it("rejects HS256 tokens such as the InsForge anon key", async () => {
    const secret = new TextEncoder().encode("anon-key-secret-anon-key-secret-32b");
    const token = await new SignJWT({ role: "authenticated" })
      .setProtectedHeader({ alg: "HS256", kid: KID })
      .setSubject(users.owner!.id)
      .setExpirationTime("15m")
      .sign(secret);
    expect((await call("GET", "/organizations", { token })).status).toBe(401);
  });

  it("rejects admin tokens (role other than authenticated)", async () => {
    const token = await tokenFor("owner", { payload: { role: "project_admin" } });
    expect((await call("GET", "/organizations", { token })).status).toBe(401);
  });
});

describe("organizations", () => {
  it("creates an organization with the caller as owner", async () => {
    const res = await call("POST", "/organizations", {
      as: "owner",
      body: { name: "Bathery Fest", slug: "bathery-fest" },
    });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({ slug: "bathery-fest", role: "org_owner" });
    orgA = res.json.id;

    const rival = await call("POST", "/organizations", {
      as: "rival",
      body: { name: "Rival Org", slug: "rival-org" },
    });
    orgB = rival.json.id;
  });

  it("rejects a taken slug", async () => {
    const res = await call("POST", "/organizations", {
      as: "rival",
      body: { name: "Copy", slug: "bathery-fest" },
    });
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe("SLUG_TAKEN");
  });

  it("lists only the caller's organizations", async () => {
    const res = await call("GET", "/organizations", { as: "owner" });
    expect(res.json.items.map((o: { id: string }) => o.id)).toEqual([orgA]);
  });

  it("needs X-Organization-Id on org routes", async () => {
    const res = await call("GET", "/organizations/current", { as: "owner" });
    expect(res.status).toBe(400);
    expect(res.json.error.code).toBe("ORGANIZATION_REQUIRED");
  });

  it("answers 404 for an organization the caller doesn't belong to", async () => {
    expect((await call("GET", "/organizations/current", { as: "owner", org: orgB })).status).toBe(
      404,
    );
    expect((await call("GET", "/businesses", { as: "stranger", org: orgA })).status).toBe(404);
    expect((await call("GET", "/businesses", { as: "owner", org: "not-a-uuid" })).status).toBe(404);
  });

  it("returns the caller's role and permissions", async () => {
    const res = await call("GET", "/organizations/current", { as: "owner", org: orgA });
    expect(res.status).toBe(200);
    expect(res.json.role).toBe("org_owner");
    expect(res.json.permissions).toContain("businesses.manage");
  });
});

describe("businesses", () => {
  const input = {
    name: "Malabar Bakery",
    slug: "malabar-bakery",
    category: "Café & restaurant",
    description: "Fresh bread since 1987",
    contact: { phone: "+91 98470 12345", email: "Hello@Malabar.test", website: "" },
  };

  it("registers a business and returns the dashboard's BusinessSummary shape", async () => {
    const res = await call("POST", "/businesses", {
      as: "owner",
      org: orgA,
      body: input,
      headers: { "idempotency-key": "create-bakery-0001" },
    });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({
      slug: "malabar-bakery",
      status: "active",
      contact: { phone: "+91 98470 12345", email: "hello@malabar.test", website: null },
      stats: { locations: 0, activeCampaigns: 0, verifiedVisits30d: null },
    });
    bakery = res.json.id;
  });

  it("replays a retried create with the same Idempotency-Key", async () => {
    const res = await call("POST", "/businesses", {
      as: "owner",
      org: orgA,
      body: input,
      headers: { "idempotency-key": "create-bakery-0001" },
    });
    expect(res.status).toBe(201);
    expect(res.json.id).toBe(bakery);
    expect(res.headers["idempotent-replayed"]).toBe("true");
  });

  it("refuses an Idempotency-Key reused for a different body", async () => {
    const res = await call("POST", "/businesses", {
      as: "owner",
      org: orgA,
      body: { ...input, slug: "other" },
      headers: { "idempotency-key": "create-bakery-0001" },
    });
    expect(res.status).toBe(422);
    expect(res.json.error.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("rejects a duplicate slug in the same organization", async () => {
    const res = await call("POST", "/businesses", { as: "owner", org: orgA, body: input });
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe("SLUG_TAKEN");
  });

  it("records the change in the audit log, events and outbox", async () => {
    const { rows } = await admin.query(
      `select
         (select count(*)::int from audit_logs where target_id = $1 and action = 'business.created') audit,
         (select count(*)::int from domain_events where type = 'business.created' and metadata->>'targetId' = $1::text) events,
         (select count(*)::int from outbox where topic = 'business.created' and payload->'metadata'->>'targetId' = $1::text) outbox`,
      [bakery],
    );
    expect(rows[0]).toEqual({ audit: 1, events: 1, outbox: 1 });
  });

  it("validates input with field-level issues", async () => {
    const res = await call("POST", "/businesses", {
      as: "owner",
      org: orgA,
      body: { ...input, slug: "Bad Slug", contact: { website: "ftp://x" } },
    });
    expect(res.status).toBe(400);
    const paths = res.json.error.details.issues.map((i: { path: string }) => i.path);
    expect(paths).toEqual(expect.arrayContaining(["slug", "contact.website"]));
  });

  it("lists with search, filters and pagination", async () => {
    await call("POST", "/businesses", {
      as: "owner",
      org: orgA,
      body: { name: "Wayanad Spices", slug: "wayanad-spices", category: "Retail" },
    });
    const all = await call("GET", "/businesses?pageSize=1", { as: "owner", org: orgA });
    expect(all.json).toMatchObject({ page: 1, pageSize: 1, total: 2 });
    expect(all.json.items).toHaveLength(1);
    const search = await call("GET", "/businesses?q=spice", { as: "owner", org: orgA });
    expect(search.json.items.map((b: { slug: string }) => b.slug)).toEqual(["wayanad-spices"]);
    const retail = await call("GET", "/businesses?category=Retail", { as: "owner", org: orgA });
    expect(retail.json.total).toBe(1);
  });

  it("enforces status transitions", async () => {
    const suspend = await call("POST", `/businesses/${bakery}/suspend`, { as: "owner", org: orgA });
    expect(suspend.status).toBe(200);
    expect(suspend.json.status).toBe("suspended");
    const approve = await call("POST", `/businesses/${bakery}/approve`, { as: "owner", org: orgA });
    expect(approve.status).toBe(409);
    expect(approve.json.error.code).toBe("INVALID_STATUS_TRANSITION");
    const back = await call("POST", `/businesses/${bakery}/reactivate`, { as: "owner", org: orgA });
    expect(back.json.status).toBe("active");
    expect(
      (await call("POST", `/businesses/${bakery}/explode`, { as: "owner", org: orgA })).status,
    ).toBe(404);
  });

  it("does not leak businesses across organizations", async () => {
    // The rival acts on their own organization but asks for org A's business.
    expect((await call("GET", `/businesses/${bakery}`, { as: "rival", org: orgB })).status).toBe(
      404,
    );
    const patch = await call("PATCH", `/businesses/${bakery}`, {
      as: "rival",
      org: orgB,
      body: { name: "Hijacked" },
    });
    expect(patch.status).toBe(404);
    const list = await call("GET", "/businesses", { as: "rival", org: orgB });
    expect(list.json.total).toBe(0);
    expect((await call("GET", "/businesses/not-a-uuid", { as: "owner", org: orgA })).status).toBe(
      404,
    );
  });
});

describe("invitations and business access", () => {
  let staffInvite: string;

  it("invites a business owner and returns the accept link once", async () => {
    const res = await call("POST", "/invitations", {
      as: "owner",
      org: orgA,
      body: { email: "SHOP@platform.test", role: "business_owner", businessId: bakery },
    });
    expect(res.status).toBe(201);
    expect(res.json.invitation).toMatchObject({
      email: "shop@platform.test",
      role: "business_owner",
      businessId: bakery,
      status: "pending",
    });
    expect(res.json.acceptUrl).toMatch(/^https:\/\/app\.engage\.test\/invite\/[A-Za-z0-9_-]{43}$/);
    staffInvite = res.json.acceptUrl.split("/").pop();
    expect(JSON.stringify(res.json.invitation)).not.toContain(staffInvite);
  });

  it("refuses the invitation for a different signed-in email", async () => {
    const res = await call("POST", "/invitations/accept", {
      as: "stranger",
      body: { token: staffInvite },
    });
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe("INVITATION_EMAIL_MISMATCH");
  });

  it("lets the invitee accept and see only their business", async () => {
    const res = await call("POST", "/invitations/accept", {
      as: "shop",
      body: { token: staffInvite },
    });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ organizationId: orgA, businessId: bakery, role: "business_owner" });

    const list = await call("GET", "/businesses", { as: "shop", org: orgA });
    expect(list.json.items.map((b: { id: string }) => b.id)).toEqual([bakery]);
    const again = await call("POST", "/invitations/accept", {
      as: "shop",
      body: { token: staffInvite },
    });
    expect(again.status).toBe(404);
    expect(again.json.error.code).toBe("INVITATION_INVALID");
  });

  it("lets a business owner edit their profile but not approve or create businesses", async () => {
    const edit = await call("PATCH", `/businesses/${bakery}`, {
      as: "shop",
      org: orgA,
      body: { description: "Now with filter coffee" },
    });
    expect(edit.status).toBe(200);
    expect(edit.json.description).toBe("Now with filter coffee");
    expect(edit.json.name).toBe("Malabar Bakery");

    expect(
      (await call("POST", `/businesses/${bakery}/suspend`, { as: "shop", org: orgA })).status,
    ).toBe(403);
    const create = await call("POST", "/businesses", {
      as: "shop",
      org: orgA,
      body: { name: "Side Hustle", slug: "side-hustle" },
    });
    expect(create.status).toBe(403);
  });

  it("lets a business owner add locations to their business only", async () => {
    const own = await call("POST", "/locations", {
      as: "shop",
      org: orgA,
      body: { businessId: bakery, name: "Main Street", latitude: 11.6658, longitude: 76.2621 },
    });
    expect(own.status).toBe(201);
    expect(own.json).toMatchObject({
      businessId: bakery,
      businessName: "Malabar Bakery",
      latitude: 11.6658,
      longitude: 76.2621,
      timezone: "Asia/Kolkata",
      status: "active",
      stats: { checkpoints: 0, staff: 1 },
      campaigns: [],
    });

    const spices = await call("GET", "/businesses?q=spice", { as: "owner", org: orgA });
    const other = await call("POST", "/locations", {
      as: "shop",
      org: orgA,
      body: { businessId: spices.json.items[0].id, name: "Not mine" },
    });
    expect(other.status).toBe(404);
  });

  it("lets a business owner invite staff to their business", async () => {
    const res = await call("POST", "/invitations", {
      as: "shop",
      org: orgA,
      body: { email: "staff@platform.test", role: "business_staff", businessId: bakery },
    });
    expect(res.status).toBe(201);
    const accept = await call("POST", "/invitations/accept", {
      as: "staff",
      body: { token: res.json.acceptUrl.split("/").pop() },
    });
    expect(accept.status).toBe(200);
    const members = await call("GET", `/businesses/${bakery}/members`, { as: "shop", org: orgA });
    expect(members.json.items.map((m: { email: string }) => m.email).sort()).toEqual([
      "shop@platform.test",
      "staff@platform.test",
    ]);
  });

  it("does not let business staff manage the business", async () => {
    const edit = await call("PATCH", `/businesses/${bakery}`, {
      as: "staff",
      org: orgA,
      body: { name: "Staff Bakery" },
    });
    expect(edit.status).toBe(403);
  });

  it("does not accept invitations for unverified emails", async () => {
    const res = await call("POST", "/invitations", {
      as: "owner",
      org: orgA,
      body: { email: "unverified@platform.test", role: "sponsor" },
    });
    const accept = await call("POST", "/invitations/accept", {
      as: "unverified",
      body: { token: res.json.acceptUrl.split("/").pop() },
    });
    expect(accept.status).toBe(403);
    expect(accept.json.error.code).toBe("EMAIL_NOT_VERIFIED");
  });

  it("revokes and lists invitations", async () => {
    const res = await call("POST", "/invitations", {
      as: "owner",
      org: orgA,
      body: { email: "later@platform.test", role: "sponsor" },
    });
    const id = res.json.invitation.id;
    const revoke = await call("POST", `/invitations/${id}/revoke`, { as: "owner", org: orgA });
    expect(revoke.json.status).toBe("revoked");
    const pending = await call("GET", "/invitations", { as: "owner", org: orgA });
    expect(pending.json.items.map((i: { id: string }) => i.id)).not.toContain(id);
  });
});

describe("members", () => {
  let adminMemberId: string;
  let ownerMemberId: string;

  it("adds an org admin through an invitation", async () => {
    const res = await call("POST", "/invitations", {
      as: "owner",
      org: orgA,
      body: { email: "admin@platform.test", role: "org_admin" },
    });
    await call("POST", "/invitations/accept", {
      as: "admin",
      body: { token: res.json.acceptUrl.split("/").pop() },
    });
    const members = await call("GET", "/members", { as: "admin", org: orgA });
    expect(members.status).toBe(200);
    const byEmail = Object.fromEntries(
      members.json.items.map((m: { email: string }) => [m.email, m]),
    );
    expect(byEmail["owner@platform.test"]).toMatchObject({ orgRole: "org_owner", name: "owner" });
    adminMemberId = byEmail["admin@platform.test"].id;
    ownerMemberId = byEmail["owner@platform.test"].id;
  });

  it("stops an org admin from inviting or becoming an owner", async () => {
    const invite = await call("POST", "/invitations", {
      as: "admin",
      org: orgA,
      body: { email: "boss@platform.test", role: "org_owner" },
    });
    expect(invite.status).toBe(403);
    const promote = await call("PATCH", `/members/${adminMemberId}`, {
      as: "admin",
      org: orgA,
      body: { orgRole: "org_owner" },
    });
    expect(promote.status).toBe(403);
    expect(promote.json.error.message).toMatch(/Only an organization owner/);
  });

  it("keeps at least one owner", async () => {
    const res = await call("PATCH", `/members/${ownerMemberId}`, {
      as: "owner",
      org: orgA,
      body: { orgRole: "org_admin" },
    });
    expect(res.status).toBe(409);
    expect(res.json.error.message).toMatch(/at least one active owner/);
  });

  it("doesn't let you remove yourself", async () => {
    const res = await call("DELETE", `/members/${ownerMemberId}`, { as: "owner", org: orgA });
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe("CANNOT_REMOVE_SELF");
  });

  it("hides the roster from business staff", async () => {
    expect((await call("GET", "/members", { as: "shop", org: orgA })).status).toBe(403);
  });
});

describe("locations", () => {
  it("requires both coordinates or neither", async () => {
    const res = await call("POST", "/locations", {
      as: "owner",
      org: orgA,
      body: { businessId: bakery, name: "Half", latitude: 11.6 },
    });
    expect(res.status).toBe(400);
    expect(res.json.error.details.issues[0].path).toBe("longitude");
  });

  it("rejects unknown time zones", async () => {
    const res = await call("POST", "/locations", {
      as: "owner",
      org: orgA,
      body: { businessId: bakery, name: "Mars", timezone: "Mars/Olympus" },
    });
    expect(res.status).toBe(400);
  });

  it("lists, filters and deactivates locations", async () => {
    const list = await call("GET", `/locations?businessId=${bakery}`, { as: "owner", org: orgA });
    expect(list.json.items).toHaveLength(1);
    const id = list.json.items[0].id;
    const off = await call("PATCH", `/locations/${id}`, {
      as: "owner",
      org: orgA,
      body: { status: "inactive" },
    });
    expect(off.json.status).toBe("inactive");
    const active = await call("GET", "/locations?status=active", { as: "owner", org: orgA });
    expect(active.json.items).toHaveLength(0);
  });

  it("does not leak locations across organizations", async () => {
    const list = await call("GET", "/locations", { as: "rival", org: orgB });
    expect(list.json.items).toHaveLength(0);
  });
});
