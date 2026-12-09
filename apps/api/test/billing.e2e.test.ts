import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import {
  type CreateSubscriptionInput,
  type GatewaySubscription,
  InsforgePaymentsGateway,
  PaymentsGateway,
  PaymentsGatewayError,
} from "../src/billing/payments.gateway.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";

// Billing: owners subscribe through Razorpay Checkout (via InsForge), switch plans at the end of
// the paid period and cancel; admins only look. Razorpay webhooks keep the state current.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

/** Stands in for InsForge's Razorpay routes and remembers what it was asked. */
class FakeGateway extends PaymentsGateway {
  subs = new Map<string, GatewaySubscription>();
  created: { token: string; input: CreateSubscriptionInput }[] = [];
  cancelled: { id: string; atCycleEnd: boolean }[] = [];
  failNext: PaymentsGatewayError | null = null;
  private n = 0;

  private maybeFail() {
    const e = this.failNext;
    this.failNext = null;
    if (e) throw e;
  }

  async createSubscription(token: string, _env: "test" | "live", input: CreateSubscriptionInput) {
    this.maybeFail();
    this.created.push({ token, input });
    const id = `sub_Fake${String(++this.n).padStart(6, "0")}`;
    const s: GatewaySubscription = {
      subscriptionId: id,
      planId: input.planId,
      status: "created",
      startAt: input.startAt ? new Date(input.startAt * 1000).toISOString() : null,
      currentStart: null,
      currentEnd: null,
      endedAt: null,
    };
    this.subs.set(id, s);
    return {
      subscription: s,
      checkoutOptions: {
        key: "rzp_test_public",
        subscription_id: id,
        name: "Engage OS",
        description: input.description,
        prefill: { email: input.customerEmail },
      },
    };
  }

  async verifySubscription(
    _token: string,
    _env: "test" | "live",
    input: { subscriptionId: string; paymentId: string; signature: string },
  ) {
    this.maybeFail();
    const s = { ...this.subs.get(input.subscriptionId)!, status: "authenticated" };
    this.subs.set(s.subscriptionId, s);
    return { verified: input.signature !== "0".repeat(64), subscription: s };
  }

  async cancelSubscription(_t: string, _e: "test" | "live", id: string, atCycleEnd: boolean) {
    this.maybeFail();
    this.cancelled.push({ id, atCycleEnd });
    const s = this.subs.get(id)!;
    const next = atCycleEnd ? s : { ...s, status: "cancelled" };
    this.subs.set(id, next);
    return { subscription: next };
  }
}

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
let gateway: FakeGateway;
const KID = "test-key";
const users: Record<string, { id: string; email: string }> = {};
let org: string;
let lastToken = "";

async function createUser(name: string, displayName = name) {
  const email = `${name}@billing.test`;
  const { rows } = await admin.query<{ id: string }>(
    `insert into auth.users (email, email_verified, profile)
     values ($1, true, jsonb_build_object('name', $2::text)) returning id`,
    [email, displayName],
  );
  users[name] = { id: rows[0]!.id, email };
}

async function call(
  method: "GET" | "POST" | "PATCH",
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
  lastToken = token;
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

const unix = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const PERIOD_START = "2026-12-01T00:00:00.000Z";
const PERIOD_END = "2027-01-01T00:00:00.000Z";

async function webhook(event: string, entity: Record<string, unknown>, at: string, extra = {}) {
  // Razorpay's side moves on too.
  const known = gateway.subs.get(String(entity.id));
  if (known) {
    gateway.subs.set(known.subscriptionId, {
      ...known,
      status: String(entity.status),
      currentStart: new Date(Number(entity.current_start) * 1000).toISOString(),
      currentEnd: new Date(Number(entity.current_end) * 1000).toISOString(),
    });
  }
  await admin.query(
    `insert into payments.webhook_events (provider, environment, event_type, processing_status, payload)
     values ('razorpay', 'test', $1, 'processed', $2)`,
    [
      event,
      JSON.stringify({
        entity: "event",
        event,
        created_at: unix(at),
        payload: { subscription: { entity }, ...extra },
      }),
    ],
  );
}

const activeEntity = (id: string, planId: string) => ({
  id,
  plan_id: planId,
  status: "active",
  current_start: unix(PERIOD_START),
  current_end: unix(PERIOD_END),
  notes: { insforge_subject_type: "organization", insforge_subject_id: org },
});

const sig = "a".repeat(64);

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  const pair = await generateKeyPair("RS256", { extractable: true });
  signingKey = pair.privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256", use: "sig" };
  await createUser("owner", "Olivia Owner");
  await createUser("adminuser", "Adam Admin");
  await createUser("rival");

  const env = loadEnv({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DATABASE_URL: inject("apiUrl"),
    INSFORGE_URL: "https://insforge.test",
    WEB_APP_URL: "https://app.engage.test",
    SHORT_LINK_BASE_URL: "https://go.engage.test/q",
    RAZORPAY_ENVIRONMENT: "test",
  });
  gateway = new FakeGateway();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(env)] })
    .overrideProvider(TOKEN_KEYS)
    .useValue(createLocalJWKSet({ keys: [jwk] }))
    .overrideProvider(PaymentsGateway)
    .useValue(gateway)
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
      body: { name: "Lantern Billing", slug: "lantern-billing" },
    })
  ).json.id;
  await admin.query(
    "insert into public.org_members (organization_id, user_id, role) values ($1, $2, 'org_admin')",
    [org, users.adminuser!.id],
  );
});

afterAll(async () => {
  await app?.close();
  await admin?.end();
});

describe("billing", () => {
  it("isn't for sale until a plan is linked to an active Razorpay plan", async () => {
    const b = await call("GET", "/billing", { as: "owner", org });
    expect(b.status, JSON.stringify(b.json)).toBe(200);
    expect(b.json).toMatchObject({
      ready: false,
      setupNote: expect.stringMatching(/No plans are on sale/),
      environment: "test",
      plan: null,
      status: "none",
      details: null,
      invoices: [],
      usage: { team: 2, locations: 0 },
    });
    const buy = await call("POST", "/billing/subscription", {
      as: "owner",
      org,
      body: { plan: "growth", interval: "month" },
    });
    expect(buy.status).toBe(422);
    expect(buy.json.error.code).toBe("PLAN_UNAVAILABLE");

    await admin.query(
      `insert into public.billing_plans (code, name, summary, features, limits, sort_order) values
         ('starter', 'Starter', 'Small', '{QR codes}', '{"locations": 3, "team": 10}', 1),
         ('growth', 'Growth', 'Bigger', '{Everything}', '{"locations": 15, "team": 30, "campaigns": null}', 2)`,
    );
    await admin.query(
      `insert into public.billing_plan_prices (plan_code, environment, interval, razorpay_plan_id) values
         ('starter', 'test', 'month', 'plan_starterM'),
         ('growth', 'test', 'month', 'plan_growthM'),
         ('growth', 'test', 'year', 'plan_growthY')`,
    );
    await admin.query(
      `insert into payments.razorpay_plans (environment, plan_id, amount, currency) values
         ('test', 'plan_starterM', 249900, 'inr'),
         ('test', 'plan_growthM', 799900, 'inr'),
         ('test', 'plan_growthY', 7999000, 'inr')`,
    );
    const plans = await call("GET", "/billing/plans", { as: "adminuser", org });
    expect(plans.json.items).toEqual([
      {
        id: "starter",
        name: "Starter",
        summary: "Small",
        price: { month: 2499, year: null },
        currency: "INR",
        limits: { locations: 3, team: 10, campaigns: null, qrCodes: null, customers: null },
        features: ["QR codes"],
      },
      expect.objectContaining({ id: "growth", price: { month: 7999, year: 79990 } }),
    ]);
    expect((await call("GET", "/billing", { as: "owner", org })).json).toMatchObject({
      ready: true,
      setupNote: null,
    });
  });

  it("admins look, owners act, outsiders get nothing", async () => {
    expect((await call("GET", "/billing", { as: "adminuser", org })).status).toBe(200);
    const denied = await call("POST", "/billing/subscription", {
      as: "adminuser",
      org,
      body: { plan: "growth", interval: "month" },
    });
    expect(denied.status).toBe(403);
    expect((await call("PATCH", "/billing/details", { as: "adminuser", org, body: {} })).status).toBe(
      403,
    );
    expect((await call("GET", "/billing", { as: "rival", org })).status).toBe(404);
    expect(gateway.created).toHaveLength(0);
  });

  it("saves billing details, checking the GSTIN", async () => {
    const bad = await call("PATCH", "/billing/details", {
      as: "owner",
      org,
      body: { legalName: "Lantern Fest", email: "a@b.test", taxId: "12345", address: "Town Hall, Main Road" },
    });
    expect(bad.status).toBe(400);
    const ok = await call("PATCH", "/billing/details", {
      as: "owner",
      org,
      body: {
        legalName: "Lantern Fest Committee",
        email: "Accounts@Lantern.test",
        taxId: "32abcde1234f1z5",
        address: "Town Hall, Main Road, Kerala",
      },
    });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(ok.json.details).toEqual({
      legalName: "Lantern Fest Committee",
      email: "accounts@lantern.test",
      taxId: "32ABCDE1234F1Z5",
      address: "Town Hall, Main Road, Kerala",
    });
  });

  let first: string;

  it("subscribes through Checkout; nothing changes until Razorpay confirms", async () => {
    const start = await call("POST", "/billing/subscription", {
      as: "owner",
      org,
      body: { plan: "growth", interval: "month" },
    });
    expect(start.status, JSON.stringify(start.json)).toBe(200);
    first = start.json.checkout.subscription_id;
    expect(start.json.checkout).toMatchObject({ key: "rzp_test_public" });
    expect(gateway.created[0]!.token).toBe(lastToken);
    expect(gateway.created[0]!.input).toMatchObject({
      planId: "plan_growthM",
      totalCount: 120,
      subject: { type: "organization", id: org },
      customerName: "Lantern Fest Committee",
      customerEmail: "accounts@lantern.test",
    });
    expect(gateway.created[0]!.input.startAt).toBeUndefined();
    expect(start.json.billing.status).toBe("none");

    const forged = await call("POST", "/billing/subscription/verify", {
      as: "owner",
      org,
      body: { subscriptionId: first, paymentId: "pay_Abc123456", signature: "0".repeat(64) },
    });
    expect(forged.status).toBe(422);
    expect(forged.json.error.code).toBe("CHECKOUT_NOT_VERIFIED");
    const unknown = await call("POST", "/billing/subscription/verify", {
      as: "owner",
      org,
      body: { subscriptionId: "sub_Someone0else", paymentId: "pay_Abc123456", signature: sig },
    });
    expect(unknown.status).toBe(404);

    const ok = await call("POST", "/billing/subscription/verify", {
      as: "owner",
      org,
      body: { subscriptionId: first, paymentId: "pay_Abc123456", signature: sig },
    });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(ok.json).toMatchObject({ status: "activating", plan: "growth", interval: "month" });

    await webhook("subscription.charged", activeEntity(first, "plan_growthM"), "2026-12-01T00:05:00Z", {
      payment: { entity: { status: "captured", method: "upi" } },
    });
    const b = await call("GET", "/billing", { as: "owner", org });
    expect(b.json).toMatchObject({
      status: "active",
      plan: "growth",
      interval: "month",
      currentPeriodStart: PERIOD_START,
      currentPeriodEnd: PERIOD_END,
      cancelAtPeriodEnd: false,
      scheduledChange: null,
      paymentMethod: { label: "UPI" },
    });
  });

  it("switches plans when the paid period ends, and can drop the switch", async () => {
    const same = await call("POST", "/billing/subscription", {
      as: "owner",
      org,
      body: { plan: "growth", interval: "month" },
    });
    expect(same.json.error.code).toBe("ALREADY_ON_PLAN");

    const down = await call("POST", "/billing/subscription", {
      as: "owner",
      org,
      body: { plan: "starter", interval: "month" },
    });
    expect(down.status, JSON.stringify(down.json)).toBe(200);
    expect(gateway.created.at(-1)!.input.startAt).toBe(unix(PERIOD_END));
    const next = down.json.checkout.subscription_id as string;
    const done = await call("POST", "/billing/subscription/verify", {
      as: "owner",
      org,
      body: { subscriptionId: next, paymentId: "pay_Def123456", signature: sig },
    });
    expect(done.json).toMatchObject({
      status: "active",
      plan: "growth",
      cancelAtPeriodEnd: false,
      scheduledChange: { plan: "starter", interval: "month", at: PERIOD_END },
    });
    expect(gateway.cancelled).toEqual([{ id: first, atCycleEnd: true }]);

    const again = await call("POST", "/billing/subscription", {
      as: "owner",
      org,
      body: { plan: "starter", interval: "month" },
    });
    expect(again.json.error.code).toBe("CHANGE_ALREADY_SCHEDULED");

    const keep = await call("POST", "/billing/subscription", {
      as: "owner",
      org,
      body: { plan: "growth", interval: "month" },
    });
    expect(keep.status, JSON.stringify(keep.json)).toBe(200);
    expect(gateway.cancelled.at(-1)).toEqual({ id: next, atCycleEnd: false });
    // The growth subscription is already set to end, so carrying on needs a new one.
    expect(keep.json.billing).toMatchObject({ scheduledChange: null, cancelAtPeriodEnd: true });
    expect(gateway.created.at(-1)!.input).toMatchObject({
      planId: "plan_growthM",
      startAt: unix(PERIOD_END),
    });
    const kept = await call("POST", "/billing/subscription/verify", {
      as: "owner",
      org,
      body: { subscriptionId: keep.json.checkout.subscription_id, paymentId: "pay_Jkl123456", signature: sig },
    });
    expect(kept.json).toMatchObject({ cancelAtPeriodEnd: false, scheduledChange: null });
  });

  it("cancels at period end; keeping it going starts a new subscription then", async () => {
    const off = await call("POST", "/billing/subscription/cancel", { as: "owner", org });
    expect(off.status, JSON.stringify(off.json)).toBe(200);
    expect(off.json).toMatchObject({ status: "active", cancelAtPeriodEnd: true });
    // The renewal waiting to take over is dropped straight away.
    expect(gateway.cancelled.at(-1)).toMatchObject({ atCycleEnd: false });
    const twice = await call("POST", "/billing/subscription/cancel", { as: "owner", org });
    expect(twice.json.error.code).toBe("NOTHING_TO_CANCEL");

    const keep = await call("POST", "/billing/subscription", {
      as: "owner",
      org,
      body: { plan: "growth", interval: "month" },
    });
    expect(keep.status, JSON.stringify(keep.json)).toBe(200);
    expect(gateway.created.at(-1)!.input).toMatchObject({
      planId: "plan_growthM",
      startAt: unix(PERIOD_END),
    });
    const renewed = await call("POST", "/billing/subscription/verify", {
      as: "owner",
      org,
      body: { subscriptionId: keep.json.checkout.subscription_id, paymentId: "pay_Ghi123456", signature: sig },
    });
    expect(renewed.json).toMatchObject({ cancelAtPeriodEnd: false, scheduledChange: null });
  });

  it("shows invoices, reports provider trouble, and logs every change", async () => {
    await admin.query(
      `insert into payments.webhook_events (provider, environment, event_type, processing_status, payload)
       values ('razorpay', 'test', 'invoice.paid', 'processed', $1)`,
      [
        JSON.stringify({
          entity: "event",
          created_at: unix("2026-12-01T00:06:00Z"),
          payload: {
            invoice: {
              entity: {
                id: "inv_1",
                invoice_number: "INV-1",
                subscription_id: first,
                status: "paid",
                amount: 943882,
                tax_amount: 143982,
                currency: "INR",
                issued_at: unix("2026-12-01T00:05:00Z"),
                short_url: "https://rzp.io/i/x",
                line_items: [{ name: "Growth, monthly" }],
              },
            },
          },
        }),
      ],
    );
    const b = await call("GET", "/billing", { as: "adminuser", org });
    expect(b.json.invoices).toEqual([
      expect.objectContaining({
        number: "INV-1",
        subtotal: 7999,
        tax: 1439.82,
        total: 9438.82,
        status: "paid",
        url: "https://rzp.io/i/x",
      }),
    ]);

    gateway.failNext = new PaymentsGatewayError("unavailable", "down");
    const down = await call("POST", "/billing/subscription", {
      as: "owner",
      org,
      body: { plan: "starter", interval: "month" },
    });
    expect(down.status).toBe(503);
    expect(down.json.error.code).toBe("PAYMENTS_UNAVAILABLE");

    const audit = await call("GET", "/audit-logs?category=billing", { as: "owner", org });
    expect(audit.json.items.map((i: { summary: string }) => i.summary)).toEqual(
      expect.arrayContaining([
        "Updated the billing details",
        "Opened checkout for Growth, monthly",
        "Subscribed to Growth, monthly",
        "Scheduled a switch to Starter, monthly at the end of the billing period",
        "Kept the current plan and dropped the scheduled switch",
        "Set the subscription to end at the close of the billing period",
        "Kept the subscription going on Growth, monthly after the current period",
      ]),
    );
  });
});

describe("InsforgePaymentsGateway", () => {
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://x:y@localhost/z",
    INSFORGE_URL: "https://insforge.test/",
  });

  it("forwards the user's token to InsForge's Razorpay routes", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const g = new InsforgePaymentsGateway(env).useFetch(async (url, init) => {
      seen.push({ url: String(url), init: init! });
      return new Response(JSON.stringify({ subscription: { subscriptionId: "sub_1" } }), {
        status: 200,
      });
    });
    await g.cancelSubscription("tok", "live", "sub_1", true);
    expect(seen[0]!.url).toBe("https://insforge.test/api/payments/razorpay/live/subscriptions/sub_1/cancel");
    expect((seen[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect(JSON.parse(String(seen[0]!.init.body))).toEqual({ cancelAtCycleEnd: true });
  });

  it("tells refusals apart from outages", async () => {
    const answer = (status: number, body: unknown) =>
      new InsforgePaymentsGateway(env).useFetch(
        async () => new Response(JSON.stringify(body), { status }),
      );
    await expect(
      answer(400, { message: "Plan is inactive" }).cancelSubscription("t", "test", "sub_1", false),
    ).rejects.toMatchObject({ kind: "rejected", message: "Plan is inactive" });
    await expect(
      answer(502, {}).cancelSubscription("t", "test", "sub_1", false),
    ).rejects.toMatchObject({ kind: "unavailable" });
    const offline = new InsforgePaymentsGateway(env).useFetch(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(offline.cancelSubscription("t", "test", "sub_1", false)).rejects.toMatchObject({
      kind: "unavailable",
    });
  });
});
