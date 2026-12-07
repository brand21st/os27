import { createHash, randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  businesses,
  businessMembers,
  createDatabase,
  type DatabaseHandle,
  invitations,
  orgMembers,
  type Transaction,
  withTenant,
} from "../src/index.js";

// M3 guards: privilege escalation through the API role, invitations and member directories.

let admin: pg.Pool;
let api: DatabaseHandle;

async function createUser(email: string, verified = true): Promise<string> {
  const { rows } = await admin.query<{ id: string }>(
    `insert into auth.users (email, email_verified, profile)
     values ($1, $2, jsonb_build_object('name', split_part($1, '@', 1))) returning id`,
    [email, verified],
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

const token = () => randomBytes(32).toString("base64url");
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");

let owner: string;
let admin1: string;
let admin2: string;
let shopOwner: string;
let org: string;
let biz: string;

function as<T>(userId: string, fn: (tx: Transaction) => Promise<T>): Promise<T> {
  return withTenant(api.db, { userId, organizationId: org }, fn);
}

async function addMember(userId: string, role: "org_admin" | "sponsor") {
  await as(owner, (tx) => tx.insert(orgMembers).values({ organizationId: org, userId, role }));
}

type InviteRole = (typeof invitations.$inferInsert)["role"];

async function invite(
  by: string,
  email: string,
  role: InviteRole,
  businessId: string | null = null,
) {
  const t = token();
  await as(by, (tx) =>
    tx.insert(invitations).values({
      organizationId: org,
      businessId,
      email,
      role,
      tokenHash: hash(t),
      invitedBy: by,
    }),
  );
  return t;
}

async function accept(userId: string, t: string) {
  return withTenant(api.db, { userId }, async (tx) => {
    const r = await tx.execute<{
      organization_id: string;
      business_id: string | null;
      role: string;
    }>(sql`select * from public.engage_accept_invitation(${t})`);
    return r.rows[0]!;
  });
}

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  api = createDatabase({ url: inject("apiUrl"), max: 2 });
  owner = await createUser("owner@access.test");
  admin1 = await createUser("admin1@access.test");
  admin2 = await createUser("admin2@access.test");
  shopOwner = await createUser("shop@access.test");
  org = await withTenant(api.db, { userId: owner }, async (tx) => {
    const r = await tx.execute<{ id: string }>(
      sql`select public.engage_create_organization('access-org', 'Access Org') as id`,
    );
    return r.rows[0]!.id;
  });
  await addMember(admin1, "org_admin");
  await addMember(admin2, "org_admin");
  biz = await as(owner, async (tx) => {
    const [row] = await tx
      .insert(businesses)
      .values({ organizationId: org, slug: "shop", name: "Shop", status: "pending" })
      .returning({ id: businesses.id });
    return row!.id;
  });
  await as(owner, (tx) =>
    tx
      .insert(businessMembers)
      .values({ organizationId: org, businessId: biz, userId: shopOwner, role: "business_owner" }),
  );
});

afterAll(async () => {
  await api?.close();
  await admin?.end();
});

describe("owner role guard", () => {
  it("stops an org admin from making themselves owner", async () => {
    const e = await pgError(
      as(admin1, (tx) =>
        tx.update(orgMembers).set({ role: "org_owner" }).where(eq(orgMembers.userId, admin1)),
      ),
    );
    expect(e.code).toBe("42501");
    expect(e.message).toMatch(/Only an organization owner/);
  });

  it("stops an org admin from adding a new owner", async () => {
    const outsider = await createUser("outsider@access.test");
    const e = await pgError(
      as(admin1, (tx) =>
        tx.insert(orgMembers).values({ organizationId: org, userId: outsider, role: "org_owner" }),
      ),
    );
    expect(e.code).toBe("42501");
  });

  it("stops an org admin from demoting or removing the owner", async () => {
    const demote = await pgError(
      as(admin1, (tx) =>
        tx.update(orgMembers).set({ role: "sponsor" }).where(eq(orgMembers.userId, owner)),
      ),
    );
    expect(demote.code).toBe("42501");
    const remove = await pgError(
      as(admin1, (tx) => tx.delete(orgMembers).where(eq(orgMembers.userId, owner))),
    );
    expect(remove.code).toBe("42501");
  });

  it("still lets an org admin manage non-owner members", async () => {
    await as(admin1, (tx) =>
      tx.update(orgMembers).set({ role: "festival_admin" }).where(eq(orgMembers.userId, admin2)),
    );
    const rows = await as(owner, (tx) =>
      tx.select().from(orgMembers).where(eq(orgMembers.userId, admin2)),
    );
    expect(rows[0]!.role).toBe("festival_admin");
  });

  it("lets an owner promote another member to owner and back", async () => {
    await as(owner, (tx) =>
      tx.update(orgMembers).set({ role: "org_owner" }).where(eq(orgMembers.userId, admin2)),
    );
    await as(owner, (tx) =>
      tx.update(orgMembers).set({ role: "org_admin" }).where(eq(orgMembers.userId, admin2)),
    );
  });

  it("does not let a membership move to another user", async () => {
    const e = await pgError(
      as(owner, (tx) =>
        tx.update(orgMembers).set({ userId: shopOwner }).where(eq(orgMembers.userId, admin2)),
      ),
    );
    expect(e.code).toBe("42501");
  });
});

describe("business status guard", () => {
  it("stops a business owner from approving their own business", async () => {
    const e = await pgError(
      as(shopOwner, (tx) =>
        tx.update(businesses).set({ status: "active" }).where(eq(businesses.id, biz)),
      ),
    );
    expect(e.code).toBe("42501");
    expect(e.message).toMatch(/businesses\.manage/);
  });

  it("lets a business owner edit their profile but not the status", async () => {
    await as(shopOwner, (tx) =>
      tx
        .update(businesses)
        .set({ description: "Fresh bread daily", contactPhone: "+91 98470 12345" })
        .where(eq(businesses.id, biz)),
    );
  });

  it("lets staff with businesses.manage approve it", async () => {
    await as(admin1, (tx) =>
      tx.update(businesses).set({ status: "active" }).where(eq(businesses.id, biz)),
    );
  });

  it("rejects malformed contact details", async () => {
    const e = await pgError(
      as(owner, (tx) =>
        tx.update(businesses).set({ website: "javascript:alert(1)" }).where(eq(businesses.id, biz)),
      ),
    );
    expect(e.code).toBe("23514");
  });
});

describe("invitations", () => {
  it("lets a verified invitee with the matching email join with the invited role", async () => {
    const user = await createUser("new.admin@access.test");
    const t = await invite(owner, "new.admin@access.test", "org_admin");
    const result = await accept(user, t);
    expect(result).toEqual({ organization_id: org, business_id: null, role: "org_admin" });
    const rows = await as(user, (tx) =>
      tx.select().from(orgMembers).where(eq(orgMembers.userId, user)),
    );
    expect(rows[0]).toMatchObject({ role: "org_admin", status: "active", invitedBy: owner });
  });

  it("is single-use", async () => {
    const user = await createUser("twice@access.test");
    const t = await invite(owner, "twice@access.test", "sponsor");
    await accept(user, t);
    expect((await pgError(accept(user, t))).code).toBe("P0002");
  });

  it("rejects a different signed-in email", async () => {
    await createUser("intended@access.test");
    const thief = await createUser("thief@access.test");
    const t = await invite(owner, "intended@access.test", "org_admin");
    const e = await pgError(accept(thief, t));
    expect(e.code).toBe("42501");
    expect(e.message).toMatch(/different email/);
  });

  it("rejects an unverified email", async () => {
    const user = await createUser("unverified@access.test", false);
    const t = await invite(owner, "unverified@access.test", "org_admin");
    expect((await pgError(accept(user, t))).message).toMatch(/Verify your email/);
  });

  it("rejects expired, revoked and unknown tokens the same way", async () => {
    const user = await createUser("late@access.test");
    const expired = await invite(owner, "late@access.test", "sponsor");
    await admin.query(
      "update invitations set expires_at = now() - interval '1 minute' where token_hash = $1",
      [hash(expired)],
    );
    expect((await pgError(accept(user, expired))).code).toBe("P0002");

    const revoked = await invite(owner, "late2@access.test", "sponsor");
    await as(owner, (tx) =>
      tx
        .update(invitations)
        .set({ status: "revoked" })
        .where(eq(invitations.tokenHash, hash(revoked))),
    );
    expect((await pgError(accept(user, revoked))).code).toBe("P0002");
    expect((await pgError(accept(user, token()))).code).toBe("P0002");
  });

  it("allows only one pending invitation per email and scope", async () => {
    await invite(owner, "dup@access.test", "sponsor");
    expect((await pgError(invite(owner, "dup@access.test", "org_admin"))).code).toBe("23505");
  });

  it("stops an org admin from inviting an owner", async () => {
    expect((await pgError(invite(admin1, "boss@access.test", "org_owner"))).code).toBe("42501");
  });

  it("lets an owner invite another owner", async () => {
    await invite(owner, "coowner@access.test", "org_owner");
  });

  it("lets a business owner invite staff to their own business only", async () => {
    const staff = await createUser("staff@access.test");
    const t = await invite(shopOwner, "staff@access.test", "business_staff", biz);
    expect(await accept(staff, t)).toMatchObject({ business_id: biz, role: "business_staff" });
    expect((await pgError(invite(shopOwner, "x@access.test", "org_admin"))).code).toBe("42501");
  });

  it("does not let invitation managers mark an invitation accepted", async () => {
    const t = await invite(owner, "forged@access.test", "sponsor");
    const e = await pgError(
      as(owner, (tx) =>
        tx
          .update(invitations)
          .set({ status: "accepted" })
          .where(eq(invitations.tokenHash, hash(t))),
      ),
    );
    expect(e.code).toBe("42501");
  });

  it("hides invitations from members without members.manage", async () => {
    const sponsor = await createUser("viewer@access.test");
    await addMember(sponsor, "sponsor");
    const rows = await as(sponsor, (tx) => tx.select().from(invitations));
    expect(rows).toHaveLength(0);
  });
});

describe("member directory", () => {
  it("returns names and emails to members with members.read", async () => {
    const r = await as(admin1, (tx) =>
      tx.execute<{ email: string; display_name: string; role: string }>(
        sql`select * from public.engage_org_member_directory(${org})`,
      ),
    );
    expect(r.rows.find((m) => m.email === "owner@access.test")).toMatchObject({
      display_name: "owner",
      role: "org_owner",
    });
  });

  it("returns nothing for another organization or without permission", async () => {
    const other = await createUser("other-owner@access.test");
    const otherOrg = await withTenant(api.db, { userId: other }, async (tx) => {
      const r = await tx.execute<{ id: string }>(
        sql`select public.engage_create_organization('other-access', 'Other') as id`,
      );
      return r.rows[0]!.id;
    });
    // Acting on this org while asking for the other org's roster.
    const cross = await as(owner, (tx) =>
      tx.execute(sql`select * from public.engage_org_member_directory(${otherOrg})`),
    );
    expect(cross.rows).toHaveLength(0);
    const staffOnly = await as(shopOwner, (tx) =>
      tx.execute(sql`select * from public.engage_org_member_directory(${org})`),
    );
    expect(staffOnly.rows).toHaveLength(0);
  });

  it("shows a business's members to that business's owner", async () => {
    const r = await as(shopOwner, (tx) =>
      tx.execute<{ email: string }>(
        sql`select * from public.engage_business_member_directory(${org}, ${biz})`,
      ),
    );
    expect(r.rows.map((m) => m.email)).toEqual(
      expect.arrayContaining(["shop@access.test", "staff@access.test"]),
    );
  });
});
