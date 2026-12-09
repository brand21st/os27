import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  billingDetails,
  billingSubscriptions,
  createDatabase,
  type DatabaseHandle,
  type Transaction,
  withTenant,
} from "../src/index.js";

// Billing: owners manage it, admins read it, nobody else sees it. Razorpay webhooks that
// InsForge has verified keep subscriptions and invoices current, in any order and any number
// of times. InsForge's own subscription table answers to the same permissions.

let admin: pg.Pool;
let api: DatabaseHandle;
let owner: string;
let orgAdmin: string;
let outsider: string;
let org: string;

async function createUser(email: string, name: string): Promise<string> {
  const { rows } = await admin.query<{ id: string }>(
    `insert into auth.users (email, email_verified, profile)
     values ($1, true, jsonb_build_object('name', $2::text)) returning id`,
    [email, name],
  );
  return rows[0]!.id;
}

async function pgError(promise: Promise<unknown>): Promise<{ code?: string; message?: string }> {
  try {
    await promise;
  } catch (error) {
    const e = error as { code?: string; message?: string; cause?: { code?: string } };
    return e.cause?.code ? (e.cause as { code?: string; message?: string }) : e;
  }
  return {};
}

const inOrg = <T>(userId: string, fn: (tx: Transaction) => Promise<T>) =>
  withTenant(api.db, { userId, organizationId: org }, fn);

const unix = (iso: string) => Math.floor(Date.parse(iso) / 1000);

async function webhook(
  eventType: string,
  payload: Record<string, unknown>,
  createdAt: string,
  opts: { provider?: string; status?: string } = {},
) {
  await admin.query(
    `insert into payments.webhook_events (provider, environment, event_type, provider_event_id,
       processing_status, payload)
     values ($1, 'test', $2, $3, $4, $5)`,
    [
      opts.provider ?? "razorpay",
      eventType,
      `evt_${Math.random().toString(36).slice(2)}`,
      opts.status ?? "processed",
      JSON.stringify({ entity: "event", event: eventType, payload, created_at: unix(createdAt) }),
    ],
  );
}

const subEntity = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
  subscription: {
    entity: {
      id,
      entity: "subscription",
      plan_id: "plan_growth_m",
      status,
      current_start: unix("2026-12-01T00:00:00Z"),
      current_end: unix("2027-01-01T00:00:00Z"),
      start_at: unix("2026-12-01T00:00:00Z"),
      notes: { insforge_subject_type: "organization", insforge_subject_id: org },
      ...extra,
    },
  },
});

async function subRow(id: string) {
  const { rows } = await admin.query(
    "select * from public.billing_subscriptions where subscription_id = $1",
    [id],
  );
  return rows[0] as Record<string, unknown> | undefined;
}

/** Runs as InsForge does when it checks payments.razorpay_subscriptions with a user's token. */
async function asInsforgeUser<T>(userId: string, fn: (c: pg.PoolClient) => Promise<T>) {
  const c = await admin.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: userId, role: "authenticated" }),
    ]);
    await c.query("set local role authenticated");
    return await fn(c);
  } finally {
    await c.query("rollback");
    c.release();
  }
}

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 3 });
  api = createDatabase({ url: inject("apiUrl"), max: 4 });
  owner = await createUser("owner@bill.test", "Olivia Owner");
  orgAdmin = await createUser("admin@bill.test", "Adam Admin");
  outsider = await createUser("outsider@bill.test", "Oscar Out");
  org = await withTenant(api.db, { userId: owner }, async (tx) => {
    const r = await tx.execute<{ id: string }>(
      sql`select public.engage_create_organization('bill-fest', 'Billing fest') as id`,
    );
    return r.rows[0]!.id;
  });
  await admin.query(
    "insert into public.org_members (organization_id, user_id, role) values ($1, $2, 'org_admin')",
    [org, orgAdmin],
  );
  await admin.query(
    `insert into public.billing_plans (code, name, summary, features, limits, sort_order) values
       ('starter', 'Starter', 'Small', '{QR codes}', '{"locations": 3}', 1),
       ('growth', 'Growth', 'Bigger', '{Everything}', '{"locations": 15, "campaigns": null}', 2)`,
  );
  await admin.query(
    `insert into public.billing_plan_prices (plan_code, environment, interval, razorpay_plan_id) values
       ('starter', 'test', 'month', 'plan_starter_m'),
       ('growth', 'test', 'month', 'plan_growth_m'),
       ('growth', 'test', 'year', 'plan_growth_y'),
       ('growth', 'live', 'month', 'plan_growth_live')`,
  );
  await admin.query(
    `insert into payments.razorpay_plans (environment, plan_id, amount, currency, active) values
       ('test', 'plan_starter_m', 249900, 'inr', true),
       ('test', 'plan_growth_m', 799900, 'inr', true),
       ('test', 'plan_growth_y', 7999000, 'inr', false)`,
  );
});

afterAll(async () => {
  await api?.close();
  await admin?.end();
});

describe("billing access", () => {
  it("owners edit details, admins only read them, outsiders see nothing", async () => {
    await inOrg(owner, (tx) =>
      tx.insert(billingDetails).values({
        organizationId: org,
        legalName: "Billing Fest Committee",
        email: "accounts@bill.test",
        taxId: "32ABCDE1234F1Z5",
        address: "Town Hall, Main Road, Kerala",
        updatedBy: owner,
      }),
    );
    const seen = await inOrg(orgAdmin, (tx) => tx.select().from(billingDetails));
    expect(seen.map((d) => d.legalName)).toEqual(["Billing Fest Committee"]);
    const denied = await pgError(
      inOrg(orgAdmin, (tx) => tx.update(billingDetails).set({ legalName: "Hijacked Ltd" })),
    );
    // The update matches no rows the admin may change.
    expect(denied.code).toBeUndefined();
    const after = await admin.query("select legal_name from public.billing_details");
    expect(after.rows[0].legal_name).toBe("Billing Fest Committee");
    expect(await inOrg(outsider, (tx) => tx.select().from(billingDetails))).toEqual([]);

    const badGstin = await pgError(
      admin.query("update public.billing_details set tax_id = 'not-a-gstin'"),
    );
    expect(badGstin.code).toBe("23514");
  });

  it("only billing managers start subscriptions, as themselves", async () => {
    const row = {
      organizationId: org,
      environment: "test" as const,
      subscriptionId: "sub_admin",
      razorpayPlanId: "plan_growth_m",
      status: "created" as const,
    };
    const asAdmin = await pgError(
      inOrg(orgAdmin, (tx) =>
        tx.insert(billingSubscriptions).values({ ...row, createdBy: orgAdmin }),
      ),
    );
    expect(asAdmin.code).toBe("42501");
    const forged = await pgError(
      inOrg(owner, (tx) => tx.insert(billingSubscriptions).values({ ...row, createdBy: orgAdmin })),
    );
    expect(forged.code).toBe("42501");
  });

  it("InsForge's subscription table follows the same permissions", async () => {
    const insert = (c: pg.PoolClient, subject: string) =>
      c.query(
        `insert into payments.razorpay_subscriptions
           (environment, subscription_id, plan_id, subject_type, subject_id, status)
         values ('test', 'sub_probe', 'plan_growth_m', 'organization', $1, 'created')
         returning subscription_id`,
        [subject],
      );
    expect((await asInsforgeUser(owner, (c) => insert(c, org))).rowCount).toBe(1);
    expect((await pgError(asInsforgeUser(orgAdmin, (c) => insert(c, org)))).code).toBe("42501");
    expect((await pgError(asInsforgeUser(outsider, (c) => insert(c, org)))).code).toBe("42501");
    expect((await pgError(asInsforgeUser(owner, (c) => insert(c, "not-a-uuid")))).code).toBe(
      "42501",
    );

    await admin.query(
      `insert into payments.razorpay_subscriptions
         (environment, subscription_id, plan_id, subject_type, subject_id, status)
       values ('test', 'sub_existing', 'plan_growth_m', 'organization', $1, 'active')`,
      [org],
    );
    const probe = (c: pg.PoolClient) =>
      c.query(
        "update payments.razorpay_subscriptions set updated_at = updated_at where subscription_id = 'sub_existing'",
      );
    expect((await asInsforgeUser(owner, probe)).rowCount).toBe(1);
    expect((await asInsforgeUser(orgAdmin, probe)).rowCount).toBe(0);
    const read = (c: pg.PoolClient) =>
      c.query("select subscription_id from payments.razorpay_subscriptions");
    expect((await asInsforgeUser(orgAdmin, read)).rows).toEqual([
      { subscription_id: "sub_existing" },
    ]);
    expect((await asInsforgeUser(outsider, read)).rows).toEqual([]);
  });
});

describe("catalog and usage", () => {
  it("prices come from the Razorpay plans InsForge mirrors", async () => {
    const rows = await inOrg(outsider, (tx) =>
      tx.execute<Record<string, unknown>>(sql`select * from public.engage_billing_catalog('test')`),
    );
    expect(
      rows.rows.map((r) => [r.code, r.month_amount, r.month_currency, r.year_plan_id, r.year_amount]),
    ).toEqual([
      ["starter", "249900", "INR", null, null],
      // The yearly plan is linked, but inactive in Razorpay, so it has no price.
      ["growth", "799900", "INR", "plan_growth_y", null],
    ]);
  });

  it("counts usage for billing readers only", async () => {
    const usage = await inOrg(orgAdmin, (tx) =>
      tx.execute<{ u: Record<string, number> }>(
        sql`select public.engage_billing_usage(${org}::uuid) as u`,
      ),
    );
    expect(usage.rows[0]!.u).toEqual({
      locations: 0,
      team: 2,
      campaigns: 0,
      qrCodes: 0,
      customers: 0,
    });
    const denied = await pgError(
      inOrg(outsider, (tx) => tx.execute(sql`select public.engage_billing_usage(${org}::uuid)`)),
    );
    expect(denied.message).toMatch(/FORBIDDEN/);
  });
});

describe("webhook projection", () => {
  it("keeps the checkout row current, ignoring stale and unprocessed events", async () => {
    await inOrg(owner, (tx) =>
      tx.insert(billingSubscriptions).values({
        organizationId: org,
        environment: "test",
        subscriptionId: "sub_1",
        razorpayPlanId: "plan_growth_m",
        planCode: "growth",
        interval: "month",
        status: "created",
        createdBy: owner,
      }),
    );
    await webhook("subscription.activated", subEntity("sub_1", "active"), "2026-12-01T00:01:00Z");
    await webhook(
      "subscription.charged",
      {
        ...subEntity("sub_1", "active"),
        payment: {
          entity: { id: "pay_1", status: "captured", method: "card", card: { network: "VISA", last4: "4242" } },
        },
      },
      "2026-12-01T00:02:00Z",
    );
    // Arrives late; must not move the subscription back.
    await webhook(
      "subscription.authenticated",
      subEntity("sub_1", "authenticated"),
      "2026-12-01T00:00:30Z",
    );
    await webhook("subscription.halted", subEntity("sub_1", "halted"), "2026-12-02T00:00:00Z", {
      status: "pending",
    });
    await webhook("subscription.halted", subEntity("sub_1", "halted"), "2026-12-02T00:00:00Z", {
      provider: "stripe",
    });

    const row = await subRow("sub_1");
    expect(row).toMatchObject({
      status: "active",
      plan_code: "growth",
      interval: "month",
      payment_method: "Visa •••• 4242",
      created_by: owner,
    });
    expect((row!.current_end as Date).toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("picks up subscriptions it hasn't seen from the subject InsForge stamps", async () => {
    await webhook("subscription.activated", subEntity("sub_2", "active", { plan_id: "plan_growth_y" }), "2026-12-03T00:00:00Z");
    expect(await subRow("sub_2")).toMatchObject({
      organization_id: org,
      plan_code: "growth",
      interval: "year",
      status: "active",
    });
    // Unknown organisation: nothing is recorded.
    await webhook(
      "subscription.activated",
      subEntity("sub_3", "active", {
        notes: { insforge_subject_type: "organization", insforge_subject_id: outsider },
      }),
      "2026-12-03T00:00:00Z",
    );
    expect(await subRow("sub_3")).toBeUndefined();
  });

  it("records invoices once, and a paid invoice stays paid", async () => {
    const invoice = (status: string) => ({
      invoice: {
        entity: {
          id: "inv_1",
          entity: "invoice",
          invoice_number: "INV-0001",
          subscription_id: "sub_1",
          status,
          amount: 943882,
          tax_amount: 143982,
          currency: "INR",
          issued_at: unix("2026-12-01T00:02:00Z"),
          billing_start: unix("2026-12-01T00:00:00Z"),
          billing_end: unix("2027-01-01T00:00:00Z"),
          short_url: "https://rzp.io/i/abc",
          line_items: [{ name: "Growth, monthly" }],
        },
      },
    });
    await webhook("invoice.paid", invoice("paid"), "2026-12-01T00:03:00Z");
    await webhook("invoice.paid", invoice("paid"), "2026-12-01T00:03:00Z");
    await webhook("invoice.expired", invoice("expired"), "2026-12-01T00:04:00Z");
    const { rows } = await admin.query("select * from public.billing_invoices");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      organization_id: org,
      number: "INV-0001",
      status: "paid",
      description: "Growth, monthly",
      subtotal: "799900",
      tax: "143982",
      total: "943882",
      url: "https://rzp.io/i/abc",
    });
    const seen = await inOrg(orgAdmin, (tx) =>
      tx.execute(sql`select number from public.billing_invoices`),
    );
    expect(seen.rows).toEqual([{ number: "INV-0001" }]);
    expect(
      (await inOrg(outsider, (tx) => tx.execute(sql`select number from public.billing_invoices`)))
        .rows,
    ).toEqual([]);
  });

  it("never fails InsForge's webhook processing", async () => {
    await webhook(
      "subscription.activated",
      { subscription: { entity: { id: "sub_bad", status: "active", plan_id: "x", current_start: "soon", notes: { insforge_subject_type: "organization", insforge_subject_id: org } } } },
      "2026-12-05T00:00:00Z",
    );
    const { rows } = await admin.query(
      "select count(*)::int as n from payments.webhook_events where payload #>> '{payload,subscription,entity,id}' = 'sub_bad'",
    );
    expect(rows[0].n).toBe(1);
  });
});
