import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  auditLogs,
  businesses,
  businessMembers,
  consents,
  createDatabase,
  customers,
  type DatabaseHandle,
  domainEvents,
  idempotencyKeys,
  locations,
  orgMembers,
  organizations,
  withTenant,
} from "../src/index.js";

const ENGAGE_TABLES = [
  "organizations",
  "org_members",
  "role_permissions",
  "platform_admins",
  "businesses",
  "business_members",
  "locations",
  "customers",
  "consents",
  "consent_current",
  "audit_logs",
  "domain_events",
  "outbox",
  "idempotency_keys",
  "invitations",
  "campaigns",
  "campaign_versions",
  "campaign_locations",
  "checkpoints",
  "qr_codes",
  "qr_scans",
  "participations",
  "visit_tokens",
  "visit_claims",
  "visits",
  "point_wallets",
  "point_ledger",
  "rewards",
  "reward_locations",
  "reward_claims",
  "processed_events",
  "failed_jobs",
  "campaign_daily_stats",
  "org_daily_stats",
  "analytics_channels",
  "user_sessions",
];

let admin: pg.Pool;
let api: DatabaseHandle;

async function createUser(email: string): Promise<string> {
  const { rows } = await admin.query<{ id: string }>(
    "insert into auth.users (email) values ($1) returning id",
    [email],
  );
  return rows[0]!.id;
}

/** The Postgres error from a rejected query (drizzle wraps the driver error in `cause`). */
async function pgError(promise: Promise<unknown>): Promise<{ code?: string; message?: string }> {
  try {
    await promise;
  } catch (error) {
    const e = error as {
      code?: string;
      message?: string;
      cause?: { code?: string; message?: string };
    };
    return e.cause?.code ? e.cause : e;
  }
  return {};
}

async function pgErrorCode(promise: Promise<unknown>): Promise<string | undefined> {
  return (await pgError(promise)).code;
}

const RLS_VIOLATION = "42501"; // insufficient_privilege (also raised for WITH CHECK failures)
const FK_VIOLATION = "23503";
const UNIQUE_VIOLATION = "23505";

let ownerA: string;
let ownerB: string;
let shopOwner: string;
let customerUser: string;
let sponsorUser: string;
let orgA: string;
let orgB: string;
let bizA1: string;
let bizA2: string;
let bizB1: string;

async function createOrg(userId: string, slug: string): Promise<string> {
  return withTenant(api.db, { userId }, async (tx) => {
    const result = await tx.execute<{ id: string }>(
      sql`select public.engage_create_organization(${slug}, ${slug.toUpperCase()}) as id`,
    );
    return result.rows[0]!.id;
  });
}

async function createBusiness(userId: string, orgId: string, slug: string): Promise<string> {
  return withTenant(api.db, { userId, organizationId: orgId }, async (tx) => {
    const [row] = await tx
      .insert(businesses)
      .values({ organizationId: orgId, slug, name: slug })
      .returning({ id: businesses.id });
    return row!.id;
  });
}

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  // max: 1 forces every transaction onto the same connection (context-leak test).
  api = createDatabase({ url: inject("apiUrl"), max: 1 });

  ownerA = await createUser("owner-a@example.com");
  ownerB = await createUser("owner-b@example.com");
  shopOwner = await createUser("shop@example.com");
  customerUser = await createUser("visitor@example.com");
  sponsorUser = await createUser("sponsor@example.com");

  orgA = await createOrg(ownerA, "bathery-fest");
  orgB = await createOrg(ownerB, "other-org");
  bizA1 = await createBusiness(ownerA, orgA, "spice-house");
  bizA2 = await createBusiness(ownerA, orgA, "tea-stall");
  bizB1 = await createBusiness(ownerB, orgB, "other-shop");

  await withTenant(api.db, { userId: ownerA, organizationId: orgA }, async (tx) => {
    await tx.insert(businessMembers).values({
      organizationId: orgA,
      businessId: bizA1,
      userId: shopOwner,
      role: "business_owner",
    });
    await tx
      .insert(orgMembers)
      .values({ organizationId: orgA, userId: sponsorUser, role: "sponsor" });
  });
});

afterAll(async () => {
  await api?.close();
  await admin?.end();
});

describe("database roles", () => {
  it("connects as a restricted role that cannot bypass RLS", async () => {
    const result = await api.pool.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      "select rolsuper, rolbypassrls from pg_roles where rolname = current_user",
    );
    expect(result.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it("gives InsForge's anon and authenticated roles no access to Engage tables", async () => {
    const { rows } = await admin.query<{ role: string; tbl: string; priv: string }>(
      `select r.role, t.tbl, p.priv
         from unnest($1::text[]) as t(tbl)
         cross join unnest(array['anon','authenticated']) as r(role)
         cross join unnest(array['SELECT','INSERT','UPDATE','DELETE']) as p(priv)
        where has_table_privilege(r.role, 'public.' || t.tbl, p.priv)`,
      [ENGAGE_TABLES],
    );
    expect(rows).toEqual([]);
  });

  it("does not let anon or authenticated call the access helpers", async () => {
    const { rows } = await admin.query<{ allowed: boolean }>(
      "select has_function_privilege('authenticated', 'public.engage_create_organization(text,text)', 'EXECUTE') as allowed",
    );
    expect(rows[0]!.allowed).toBe(false);
  });
});

describe("request context", () => {
  it("returns no tenant rows without a context", async () => {
    expect(await api.db.select().from(organizations)).toEqual([]);
    expect(await api.db.select().from(businesses)).toEqual([]);
  });

  it("does not leak context to the next transaction on the same connection", async () => {
    await withTenant(api.db, { userId: ownerA, organizationId: orgA }, async (tx) => {
      expect((await tx.select().from(businesses)).length).toBe(2);
    });
    const after = await api.pool.query<{ user_id: string | null }>(
      "select nullif(current_setting('app.user_id', true), '') as user_id",
    );
    expect(after.rows[0]!.user_id).toBeNull();
    expect(await api.db.select().from(businesses)).toEqual([]);
  });

  it("rejects malformed ids before touching the database", async () => {
    await expect(
      withTenant(api.db, { userId: "x' or 1=1 --" }, async () => undefined),
    ).rejects.toThrow(/userId must be a UUID/);
  });
});

describe("organizations", () => {
  it("makes the creator the owner and lists only the user's organizations", async () => {
    const mine = await withTenant(api.db, { userId: ownerA }, (tx) =>
      tx.select({ id: organizations.id }).from(organizations),
    );
    expect(mine.map((o) => o.id)).toEqual([orgA]);

    const memberships = await withTenant(api.db, { userId: ownerA }, (tx) =>
      tx.select({ role: orgMembers.role }).from(orgMembers).where(eq(orgMembers.userId, ownerA)),
    );
    expect(memberships).toEqual([{ role: "org_owner" }]);
  });

  it("rejects duplicate slugs", async () => {
    expect(await pgErrorCode(createOrg(ownerB, "bathery-fest"))).toBe(UNIQUE_VIOLATION);
  });

  it("keeps at least one active owner", async () => {
    const removeSelf = withTenant(api.db, { userId: ownerA, organizationId: orgA }, (tx) =>
      tx.delete(orgMembers).where(eq(orgMembers.userId, ownerA)),
    );
    expect((await pgError(removeSelf)).message).toMatch(/at least one active owner/);
  });
});

describe("tenant isolation", () => {
  it("shows an owner only their own organization's businesses", async () => {
    const rows = await withTenant(api.db, { userId: ownerA, organizationId: orgA }, (tx) =>
      tx.select({ id: businesses.id }).from(businesses),
    );
    expect(rows.map((r) => r.id).sort()).toEqual([bizA1, bizA2].sort());
  });

  it("returns nothing when a user points the context at an organization they don't belong to", async () => {
    const rows = await withTenant(api.db, { userId: ownerA, organizationId: orgB }, (tx) =>
      tx.select().from(businesses),
    );
    expect(rows).toEqual([]);
  });

  it("refuses writes into another organization", async () => {
    const write = withTenant(api.db, { userId: ownerA, organizationId: orgB }, (tx) =>
      tx.insert(businesses).values({ organizationId: orgB, slug: "intruder", name: "Intruder" }),
    );
    expect(await pgErrorCode(write)).toBe(RLS_VIOLATION);
  });

  it("refuses rows whose organization differs from the request context", async () => {
    const write = withTenant(api.db, { userId: ownerA, organizationId: orgA }, (tx) =>
      tx.insert(businesses).values({ organizationId: orgB, slug: "mismatch", name: "Mismatch" }),
    );
    expect(await pgErrorCode(write)).toBe(RLS_VIOLATION);
  });

  it("cannot link a child row to another organization's parent (composite FK)", async () => {
    const write = withTenant(api.db, { userId: ownerA, organizationId: orgA }, (tx) =>
      tx.insert(locations).values({ organizationId: orgA, businessId: bizB1, name: "Sneaky" }),
    );
    expect(await pgErrorCode(write)).toBe(FK_VIOLATION);
  });

  it("silently updates nothing outside the tenant", async () => {
    const updated = await withTenant(api.db, { userId: ownerA, organizationId: orgA }, (tx) =>
      tx
        .update(businesses)
        .set({ name: "Hijacked" })
        .where(eq(businesses.id, bizB1))
        .returning({ id: businesses.id }),
    );
    expect(updated).toEqual([]);
  });
});

describe("business members", () => {
  it("see only their own business, not the rest of the organization", async () => {
    const rows = await withTenant(api.db, { userId: shopOwner, organizationId: orgA }, (tx) =>
      tx.select({ id: businesses.id }).from(businesses),
    );
    expect(rows.map((r) => r.id)).toEqual([bizA1]);
  });

  it("can update their own business and add locations to it", async () => {
    await withTenant(api.db, { userId: shopOwner, organizationId: orgA }, async (tx) => {
      const updated = await tx
        .update(businesses)
        .set({ description: "Fresh spices since 1962" })
        .where(eq(businesses.id, bizA1))
        .returning({ id: businesses.id });
      expect(updated).toHaveLength(1);
      await tx
        .insert(locations)
        .values({ organizationId: orgA, businessId: bizA1, name: "Main St" });
    });
  });

  it("cannot create businesses or touch other businesses", async () => {
    const create = withTenant(api.db, { userId: shopOwner, organizationId: orgA }, (tx) =>
      tx.insert(businesses).values({ organizationId: orgA, slug: "new-one", name: "New" }),
    );
    expect(await pgErrorCode(create)).toBe(RLS_VIOLATION);

    const addLocation = withTenant(api.db, { userId: shopOwner, organizationId: orgA }, (tx) =>
      tx.insert(locations).values({ organizationId: orgA, businessId: bizA2, name: "Not mine" }),
    );
    expect(await pgErrorCode(addLocation)).toBe(RLS_VIOLATION);
  });
});

describe("customers and consent", () => {
  let customerId: string;

  it("lets a visitor register themselves in an organization", async () => {
    customerId = await withTenant(
      api.db,
      { userId: customerUser, organizationId: orgA },
      async (tx) => {
        const [row] = await tx
          .insert(customers)
          .values({ organizationId: orgA, userId: customerUser, displayName: "Visitor" })
          .returning({ id: customers.id });
        return row!.id;
      },
    );
    expect(customerId).toBeTruthy();
  });

  it("does not let a visitor create a profile for someone else", async () => {
    const write = withTenant(api.db, { userId: customerUser, organizationId: orgA }, (tx) =>
      tx.insert(customers).values({ organizationId: orgA, userId: ownerB }),
    );
    expect(await pgErrorCode(write)).toBe(RLS_VIOLATION);
  });

  it("shows customers to staff with customers.read but not to sponsors", async () => {
    const staff = await withTenant(api.db, { userId: ownerA, organizationId: orgA }, (tx) =>
      tx.select({ id: customers.id }).from(customers),
    );
    expect(staff.map((c) => c.id)).toEqual([customerId]);

    const sponsor = await withTenant(api.db, { userId: sponsorUser, organizationId: orgA }, (tx) =>
      tx.select().from(customers),
    );
    expect(sponsor).toEqual([]);
  });

  it("records consent changes as history and exposes the latest state", async () => {
    await withTenant(api.db, { userId: customerUser, organizationId: orgA }, async (tx) => {
      await tx.insert(consents).values({
        organizationId: orgA,
        customerId,
        purpose: "marketing_whatsapp",
        status: "granted",
        source: "signup",
        recordedAt: new Date(Date.UTC(2026, 11, 1)),
      });
      await tx.insert(consents).values({
        organizationId: orgA,
        customerId,
        purpose: "marketing_whatsapp",
        status: "withdrawn",
        source: "profile",
        recordedAt: new Date(Date.UTC(2026, 11, 2)),
      });
    });

    const current = await withTenant(api.db, { userId: customerUser, organizationId: orgA }, (tx) =>
      tx.execute<{ status: string }>(
        sql`select status from public.consent_current where customer_id = ${customerId} and purpose = 'marketing_whatsapp'`,
      ),
    );
    expect(current.rows).toEqual([{ status: "withdrawn" }]);
  });

  it("does not allow consent history to be rewritten", async () => {
    const rewrite = withTenant(api.db, { userId: ownerA, organizationId: orgA }, (tx) =>
      tx.update(consents).set({ status: "granted" }).where(eq(consents.customerId, customerId)),
    );
    expect(await pgErrorCode(rewrite)).toBe(RLS_VIOLATION);
  });
});

describe("append-only records", () => {
  it("rejects updates and deletes on audit logs and domain events", async () => {
    await withTenant(api.db, { userId: ownerA, organizationId: orgA }, async (tx) => {
      await tx.insert(auditLogs).values({
        organizationId: orgA,
        actorUserId: ownerA,
        action: "business.created",
      });
      await tx.insert(domainEvents).values({
        organizationId: orgA,
        type: "campaign.created",
        source: "api",
        idempotencyKey: "evt-campaign-1",
      });
    });

    for (const attempt of [
      (tx: Parameters<Parameters<typeof withTenant>[2]>[0]) =>
        tx.update(auditLogs).set({ action: "tampered" }),
      (tx: Parameters<Parameters<typeof withTenant>[2]>[0]) => tx.delete(auditLogs),
      (tx: Parameters<Parameters<typeof withTenant>[2]>[0]) =>
        tx.update(domainEvents).set({ type: "tampered.event" }),
      (tx: Parameters<Parameters<typeof withTenant>[2]>[0]) => tx.delete(domainEvents),
    ]) {
      const code = await pgErrorCode(
        withTenant(api.db, { userId: ownerA, organizationId: orgA }, (tx) => attempt(tx)),
      );
      expect(code).toBe(RLS_VIOLATION);
    }
  });

  it("deduplicates domain events by idempotency key", async () => {
    const duplicate = withTenant(api.db, { userId: ownerA, organizationId: orgA }, (tx) =>
      tx.insert(domainEvents).values({
        organizationId: orgA,
        type: "campaign.created",
        source: "api",
        idempotencyKey: "evt-campaign-1",
      }),
    );
    expect(await pgErrorCode(duplicate)).toBe(UNIQUE_VIOLATION);
  });

  it("does not let actors write audit entries in someone else's name", async () => {
    const forged = withTenant(api.db, { userId: ownerA, organizationId: orgA }, (tx) =>
      tx.insert(auditLogs).values({ organizationId: orgA, actorUserId: ownerB, action: "forged" }),
    );
    expect(await pgErrorCode(forged)).toBe(RLS_VIOLATION);
  });
});

describe("idempotency keys", () => {
  it("are private to the user who created them", async () => {
    await withTenant(api.db, { userId: ownerA }, (tx) =>
      tx.insert(idempotencyKeys).values({
        userId: ownerA,
        scope: "POST /api/v1/businesses",
        key: "key-abcdef-123",
        requestHash: "hash",
      }),
    );
    const otherUser = await withTenant(api.db, { userId: ownerB }, (tx) =>
      tx.select().from(idempotencyKeys),
    );
    expect(otherUser).toEqual([]);
  });
});
