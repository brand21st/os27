import { randomBytes, randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  businesses,
  businessMembers,
  campaignLocations,
  campaigns,
  campaignVersions,
  checkpoints,
  createDatabase,
  type DatabaseHandle,
  locations,
  orgMembers,
  pointLedger,
  rewardClaims,
  rewardLocations,
  rewards,
  type Transaction,
  withTenant,
} from "../src/index.js";

// M5: points wallet and ledger, reward eligibility, claims and single-use redemption, with the
// concurrency guarantees: no oversell, no negative balance, no double redemption.

let admin: pg.Pool;
let api: DatabaseHandle;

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

const newToken = () => randomBytes(32).toString("base64url");
const sha = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");

let owner: string;
let staff: string; // business_owner at the shop (loc)
let staff2: string; // business_staff at the cafe (loc2)
let sponsor: string;
let otherOwner: string;
let org: string;
let otherOrg: string;
let loc: string;
let loc2: string;
let campaignId: string;
let checkpointId: string;

function inOrg<T>(userId: string, fn: (tx: Transaction) => Promise<T>, organizationId = org) {
  return withTenant(api.db, { userId, organizationId }, fn);
}
function asUser<T>(userId: string, fn: (tx: Transaction) => Promise<T>) {
  return withTenant(api.db, { userId }, fn);
}

let customerSeq = 0;
/** A signed-in customer who joined the campaign; returns user and customer ids. */
async function newCustomer(name = "Test Customer") {
  customerSeq += 1;
  const userId = await createUser(`c${customerSeq}@m5.test`, name);
  const customerId = await asUser(userId, async (tx) => {
    const r = await tx.execute<{ customer_id: string }>(
      sql`select * from public.engage_join_campaign(${campaignId}::uuid, '{}'::text[])`,
    );
    return r.rows[0]!.customer_id;
  });
  return { userId, customerId };
}

async function adjust(customerId: string, delta: number, key = randomUUID()) {
  return inOrg(owner, async (tx) => {
    const r = await tx.execute<{ balance: number }>(
      sql`select public.engage_adjust_points(${customerId}::uuid, ${delta}, 'Test', ${key}) as balance`,
    );
    return r.rows[0]!.balance;
  });
}

async function balance(customerId: string) {
  const { rows } = await admin.query<{ balance: number }>(
    "select balance from public.point_wallets where customer_id = $1",
    [customerId],
  );
  return rows[0]?.balance ?? 0;
}

type RewardInsert = typeof rewards.$inferInsert;
async function createReward(values: Partial<RewardInsert> = {}, redeemAt: string[] = []) {
  return inOrg(owner, async (tx) => {
    const [r] = await tx
      .insert(rewards)
      .values({
        organizationId: org,
        name: "Free coffee",
        type: "physical_gift",
        status: "active",
        pointsCost: 50,
        createdBy: owner,
        ...values,
      })
      .returning({ id: rewards.id });
    if (redeemAt.length > 0) {
      await tx
        .insert(rewardLocations)
        .values(
          redeemAt.map((locationId) => ({ organizationId: org, rewardId: r!.id, locationId })),
        );
    }
    return r!.id;
  });
}

interface ClaimResult {
  claim_id: string;
  status: string;
  staff_code: string | null;
  points_spent: number;
  balance: number;
  token: string;
}
async function claim(userId: string, rewardId: string): Promise<ClaimResult> {
  const token = newToken();
  return asUser(userId, async (tx) => {
    const r = await tx.execute<Omit<ClaimResult, "token">>(
      sql`select * from public.engage_claim_reward(${rewardId}::uuid, ${sha(token)})`,
    );
    return { ...r.rows[0]!, token };
  });
}

async function redeem(
  userId: string,
  by: { token?: string; code?: string },
  locationId: string | null,
  organizationId = org,
) {
  return inOrg(
    userId,
    async (tx) => {
      const r = await tx.execute<{ claim_id: string; method: string }>(
        sql`select * from public.engage_redeem_reward(${by.token ?? null}, ${by.code ?? null}, ${locationId}::uuid)`,
      );
      return r.rows[0]!;
    },
    organizationId,
  );
}

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  api = createDatabase({ url: inject("apiUrl"), max: 8 });
  owner = await createUser("owner@m5.test", "Olivia Owner");
  staff = await createUser("staff@m5.test", "Sam Staff");
  staff2 = await createUser("staff2@m5.test", "Cara Cafe");
  sponsor = await createUser("sponsor@m5.test", "Spencer Sponsor");
  otherOwner = await createUser("other@m5.test", "Oscar Other");

  const createOrg = (userId: string, slug: string) =>
    asUser(userId, async (tx) => {
      const r = await tx.execute<{ id: string }>(
        sql`select public.engage_create_organization(${slug}, ${slug}) as id`,
      );
      return r.rows[0]!.id;
    });
  org = await createOrg(owner, "m5-fest");
  otherOrg = await createOrg(otherOwner, "m5-other");

  await inOrg(owner, async (tx) => {
    const [b] = await tx
      .insert(businesses)
      .values({ organizationId: org, slug: "m5-shop", name: "Shop", status: "active" })
      .returning({ id: businesses.id });
    const [b2] = await tx
      .insert(businesses)
      .values({ organizationId: org, slug: "m5-cafe", name: "Cafe", status: "active" })
      .returning({ id: businesses.id });
    const [l] = await tx
      .insert(locations)
      .values({ organizationId: org, businessId: b!.id, name: "Main street" })
      .returning({ id: locations.id });
    const [l2] = await tx
      .insert(locations)
      .values({ organizationId: org, businessId: b2!.id, name: "Cafe corner" })
      .returning({ id: locations.id });
    loc = l!.id;
    loc2 = l2!.id;
    await tx.insert(businessMembers).values([
      { organizationId: org, businessId: b!.id, userId: staff, role: "business_owner" },
      { organizationId: org, businessId: b2!.id, userId: staff2, role: "business_staff" },
    ]);
    await tx.insert(orgMembers).values({ organizationId: org, userId: sponsor, role: "sponsor" });

    const [c] = await tx
      .insert(campaigns)
      .values({
        organizationId: org,
        name: "Points hunt",
        type: "treasure_hunt",
        lifecycle: "published",
        publishedVersion: 1,
        startsAt: sql`now() - interval '1 hour'`,
        endsAt: sql`now() + interval '1 day'`,
        createdBy: owner,
        publishedAt: sql`now()`,
      })
      .returning({ id: campaigns.id });
    campaignId = c!.id;
    await tx.insert(campaignVersions).values({
      organizationId: org,
      campaignId,
      version: 1,
      createdBy: owner,
      config: campaignConfig([]),
    });
    await tx.insert(campaignLocations).values({ organizationId: org, campaignId, locationId: loc });
    const [cp] = await tx
      .insert(checkpoints)
      .values({ organizationId: org, campaignId, locationId: loc, name: "Front desk", points: 25 })
      .returning({ id: checkpoints.id });
    checkpointId = cp!.id;
  });
});

function campaignConfig(rewardIds: string[]) {
  return {
    schemaVersion: 1,
    objective: "footfall",
    type: "treasure_hunt",
    name: "Points hunt",
    audience: { scope: "all", requireMarketingConsent: false },
    rules: {
      startsAt: "2026-12-01",
      endsAt: "2026-12-31",
      maxParticipationsPerCustomer: 1,
      verification: "rotating_qr",
    },
    locationIds: [loc],
    rewards: { pointsPerAction: 25, rewardIds },
    branding: { headline: "Points hunt", accentColor: "#4c1d95" },
  };
}

/** Points the published config's rewards.rewardIds at the given rewards. */
async function offerRewards(rewardIds: string[]) {
  await admin.query(
    "update public.campaign_versions set config = $2 where campaign_id = $1 and version = 1",
    [campaignId, JSON.stringify(campaignConfig(rewardIds))],
  );
}

afterAll(async () => {
  await api?.close();
  await admin?.end();
});

describe("points", () => {
  it("awards a verified visit's points once, through the ledger", async () => {
    const alice = await newCustomer("Alice Wonder");
    const t = newToken();
    await inOrg(staff, (tx) =>
      tx.execute(sql`select public.engage_issue_visit_token(${checkpointId}::uuid, ${sha(t)}, 60)`),
    );
    await asUser(alice.userId, (tx) =>
      tx.execute(sql`select * from public.engage_verify_visit_with_token(${t})`),
    );
    expect(await balance(alice.customerId)).toBe(25);

    const { rows } = await admin.query(
      `select delta, balance_after, reason, source from public.point_ledger where customer_id = $1`,
      [alice.customerId],
    );
    expect(rows).toEqual([
      {
        delta: 25,
        balance_after: 25,
        reason: "checkpoint_verified",
        source: "Checkpoint: Front desk",
      },
    ]);
  });

  it("makes manual adjustments idempotent and never goes below zero", async () => {
    const c = await newCustomer();
    const key = randomUUID();
    expect(await adjust(c.customerId, 40, key)).toBe(40);
    expect(await adjust(c.customerId, 40, key)).toBe(40);
    expect(await balance(c.customerId)).toBe(40);
    const e = await pgError(adjust(c.customerId, -41));
    expect(e.message).toMatch(/^INSUFFICIENT_POINTS: You need 1 more points/);
  });

  it("only lets rewards.manage adjust points", async () => {
    const c = await newCustomer();
    const e = await pgError(
      inOrg(staff, (tx) =>
        tx.execute(sql`select public.engage_adjust_points(${c.customerId}::uuid, 10, 'x', 'k')`),
      ),
    );
    expect(e.message).toMatch(/^CUSTOMER_NOT_FOUND/);
  });

  it("keeps the ledger append-only and the posting function private", async () => {
    const c = await newCustomer();
    await adjust(c.customerId, 5);
    const update = await pgError(
      inOrg(owner, (tx) => tx.execute(sql`update public.point_ledger set delta = 500`)),
    );
    expect(update.code).toBe("42501");
    const post = await pgError(
      asUser(c.userId, (tx) =>
        tx.execute(
          sql`select public.engage_post_points(${org}::uuid, ${c.customerId}::uuid, 1000, 'adjustment', 'x', null, null, 'free')`,
        ),
      ),
    );
    expect(post.code).toBe("42501");
    const wallet = await pgError(
      inOrg(owner, (tx) => tx.execute(sql`update public.point_wallets set balance = 1000000`)),
    );
    expect(wallet.code).toBe("42501");
  });
});

describe("claiming rewards", () => {
  it("spends points, takes stock and issues a staff code", async () => {
    const c = await newCustomer();
    await adjust(c.customerId, 120);
    const rewardId = await createReward({ pointsCost: 50, inventoryTotal: 10 });
    const result = await claim(c.userId, rewardId);
    expect(result.status).toBe("claimed");
    expect(result.staff_code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(result.points_spent).toBe(50);
    expect(result.balance).toBe(70);

    const { rows } = await admin.query("select inventory_used from public.rewards where id = $1", [
      rewardId,
    ]);
    expect(rows[0]).toEqual({ inventory_used: 1 });
    const events = await admin.query(
      "select type from public.domain_events where metadata->>'rewardId' = $1",
      [rewardId],
    );
    expect(events.rows).toEqual([{ type: "reward.claimed" }]);
  });

  it("explains why a claim is refused", async () => {
    const c = await newCustomer();
    await adjust(c.customerId, 30);
    const pricey = await createReward({ pointsCost: 50 });
    expect((await pgError(claim(c.userId, pricey))).message).toMatch(/^INSUFFICIENT_POINTS/);

    const draft = await createReward({ status: "draft", pointsCost: 0 });
    expect((await pgError(claim(c.userId, draft))).message).toMatch(/^REWARD_NOT_FOUND/);
    const paused = await createReward({ status: "paused", pointsCost: 0 });
    expect((await pgError(claim(c.userId, paused))).message).toMatch(/^REWARD_NOT_AVAILABLE/);
    const later = await createReward({ pointsCost: 0, validFrom: "2099-01-01" });
    expect((await pgError(claim(c.userId, later))).message).toMatch(/^REWARD_NOT_AVAILABLE/);

    const once = await createReward({ pointsCost: 0 });
    await claim(c.userId, once);
    expect((await pgError(claim(c.userId, once))).message).toMatch(/^CLAIM_LIMIT/);

    const empty = await createReward({ pointsCost: 0, inventoryTotal: 0 });
    expect((await pgError(claim(c.userId, empty))).message).toMatch(/^OUT_OF_STOCK/);

    // Not a customer of this organization yet (never joined a campaign).
    const stranger = await createUser("stranger@m5.test", "Stranger");
    expect((await pgError(claim(stranger, once))).message).toMatch(/^NOT_ELIGIBLE/);
  });

  it("evaluates eligibility rules", async () => {
    const visited = await newCustomer();
    const t = newToken();
    await inOrg(staff, (tx) =>
      tx.execute(sql`select public.engage_issue_visit_token(${checkpointId}::uuid, ${sha(t)}, 60)`),
    );
    await asUser(visited.userId, (tx) =>
      tx.execute(sql`select * from public.engage_verify_visit_with_token(${t})`),
    );
    const idle = await newCustomer();

    const needsVisit = await createReward({
      pointsCost: 0,
      eligibility: { match: "all", rules: [{ type: "verified_visits", min: 1, days: 7 }] },
    });
    expect((await claim(visited.userId, needsVisit)).status).toBe("claimed");
    expect((await pgError(claim(idle.userId, needsVisit))).message).toMatch(/^NOT_ELIGIBLE/);

    const either = await createReward({
      pointsCost: 0,
      eligibility: {
        match: "any",
        rules: [
          { type: "unique_businesses", min: 2 },
          { type: "campaign_joined", refId: campaignId },
        ],
      },
    });
    expect((await claim(idle.userId, either)).status).toBe("claimed");

    const unsupported = await createReward({
      pointsCost: 0,
      eligibility: { match: "all", rules: [{ type: "loyalty_tier", min: 1 }] },
    });
    expect((await pgError(claim(visited.userId, unsupported))).message).toMatch(/^NOT_ELIGIBLE/);
  });

  it("fulfils points rewards at once", async () => {
    const c = await newCustomer();
    await adjust(c.customerId, 10);
    const bonus = await createReward({
      type: "points",
      fulfilment: "automatic",
      pointsCost: 10,
      pointsAmount: 100,
    });
    const result = await claim(c.userId, bonus);
    expect(result.status).toBe("redeemed");
    expect(result.staff_code).toBeNull();
    expect(result.balance).toBe(100);
    expect(await balance(c.customerId)).toBe(100);
  });
});

describe("concurrency", () => {
  it("never oversells: one unit, six simultaneous claims", async () => {
    const rewardId = await createReward({ pointsCost: 10, inventoryTotal: 1 });
    const people = await Promise.all(Array.from({ length: 6 }, () => newCustomer()));
    await Promise.all(people.map((p) => adjust(p.customerId, 10)));

    const results = await Promise.allSettled(people.map((p) => claim(p.userId, rewardId)));
    const won = results.filter((r) => r.status === "fulfilled");
    expect(won).toHaveLength(1);
    for (const r of results) {
      if (r.status === "rejected") {
        const e = r.reason as { cause?: { message?: string }; message?: string };
        expect(e.cause?.message ?? e.message).toMatch(/OUT_OF_STOCK/);
      }
    }
    const { rows } = await admin.query(
      `select r.inventory_used, (select count(*)::int from public.reward_claims rc where rc.reward_id = r.id) as claims
       from public.rewards r where r.id = $1`,
      [rewardId],
    );
    expect(rows[0]).toEqual({ inventory_used: 1, claims: 1 });
    // The losers kept their points.
    const balances = await Promise.all(people.map((p) => balance(p.customerId)));
    expect(balances.sort()).toEqual([0, 10, 10, 10, 10, 10]);
  });

  it("never goes negative: two rewards raced with points for only one", async () => {
    const c = await newCustomer();
    await adjust(c.customerId, 100);
    const a = await createReward({ pointsCost: 80 });
    const b = await createReward({ pointsCost: 80 });
    const results = await Promise.allSettled([claim(c.userId, a), claim(c.userId, b)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await balance(c.customerId)).toBe(20);
  });

  it("holds the per-customer limit under a double tap", async () => {
    const c = await newCustomer();
    const rewardId = await createReward({ pointsCost: 0, perCustomerLimit: 1 });
    const results = await Promise.allSettled([
      claim(c.userId, rewardId),
      claim(c.userId, rewardId),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("redeems once: two staff scanning the same code", async () => {
    const c = await newCustomer();
    const rewardId = await createReward({ pointsCost: 0 });
    const { token } = await claim(c.userId, rewardId);
    const results = await Promise.allSettled([
      redeem(staff, { token }, loc),
      redeem(owner, { token }, loc),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const again = await pgError(redeem(staff, { token }, loc));
    expect(again.message).toMatch(/^ALREADY_REDEEMED/);
  });
});

describe("redemption", () => {
  it("redeems by staff code and records who, where and how", async () => {
    const c = await newCustomer();
    const rewardId = await createReward({ pointsCost: 0 });
    const { staff_code, claim_id } = await claim(c.userId, rewardId);
    const done = await redeem(staff, { code: staff_code!.toLowerCase() }, loc);
    expect(done).toMatchObject({ claim_id, method: "staff_code" });
    const { rows } = await admin.query(
      "select status, redeemed_by, redeemed_location_id from public.reward_claims where id = $1",
      [claim_id],
    );
    expect(rows[0]).toEqual({ status: "redeemed", redeemed_by: staff, redeemed_location_id: loc });
    // The code is no longer open.
    expect((await pgError(redeem(staff, { code: staff_code! }, loc))).message).toMatch(
      /^CLAIM_NOT_FOUND/,
    );
  });

  it("enforces pickup locations and staff scope", async () => {
    const c = await newCustomer();
    const rewardId = await createReward({ pointsCost: 0 }, [loc]);
    const { token } = await claim(c.userId, rewardId);
    // Cafe staff at their own location: the reward is collected at the shop.
    expect((await pgError(redeem(staff2, { token }, loc2))).message).toMatch(
      /^LOCATION_NOT_ALLOWED: This reward is collected/,
    );
    // Cafe staff can't act at the shop.
    expect((await pgError(redeem(staff2, { token }, loc))).message).toMatch(
      /^LOCATION_NOT_ALLOWED/,
    );
    // Staff must say where they are for pickup rewards.
    expect((await pgError(redeem(staff, { token }, null))).message).toMatch(
      /^LOCATION_NOT_ALLOWED/,
    );
    expect((await redeem(staff, { token }, loc)).method).toBe("token_scan");
  });

  it("refuses expired and rotated tokens", async () => {
    const c = await newCustomer();
    const rewardId = await createReward({ pointsCost: 0, perCustomerLimit: 2 });
    const first = await claim(c.userId, rewardId);
    const fresh = newToken();
    await asUser(c.userId, (tx) =>
      tx.execute(
        sql`select public.engage_rotate_claim_token(${first.claim_id}::uuid, ${sha(fresh)})`,
      ),
    );
    expect((await pgError(redeem(staff, { token: first.token }, loc))).message).toMatch(
      /^CLAIM_NOT_FOUND/,
    );

    const second = await claim(c.userId, rewardId);
    await admin.query(
      "update public.reward_claims set expires_at = now() - interval '1 minute' where id = $1",
      [second.claim_id],
    );
    expect((await pgError(redeem(staff, { token: second.token }, loc))).message).toMatch(
      /^CLAIM_EXPIRED/,
    );
    expect((await redeem(staff, { token: fresh }, loc)).claim_id).toBe(first.claim_id);
  });

  it("doesn't let another organization redeem or look up the claim", async () => {
    const c = await newCustomer();
    const rewardId = await createReward({ pointsCost: 0 });
    const { token, staff_code } = await claim(c.userId, rewardId);
    expect((await pgError(redeem(otherOwner, { token }, null, otherOrg))).message).toMatch(
      /^CLAIM_NOT_FOUND/,
    );
    const lookup = await inOrg(
      otherOwner,
      (tx) => tx.execute(sql`select * from public.engage_lookup_reward_claim(null, ${staff_code})`),
      otherOrg,
    );
    expect(lookup.rows).toEqual([]);
    const own = await inOrg(staff, (tx) =>
      tx.execute<{ customer_label: string; status: string }>(
        sql`select * from public.engage_lookup_reward_claim(${token}, null)`,
      ),
    );
    expect(own.rows[0]).toMatchObject({ customer_label: "Test C.", status: "claimed" });
  });
});

describe("cancelling claims", () => {
  it("refunds the points and returns the stock", async () => {
    const c = await newCustomer();
    await adjust(c.customerId, 60);
    const rewardId = await createReward({ pointsCost: 60, inventoryTotal: 1 });
    const { claim_id } = await claim(c.userId, rewardId);
    expect(await balance(c.customerId)).toBe(0);

    const denied = await pgError(
      inOrg(staff, (tx) =>
        tx.execute(
          sql`select public.engage_cancel_reward_claim(${claim_id}::uuid, 'Not collected')`,
        ),
      ),
    );
    expect(denied.message).toMatch(/^CLAIM_NOT_FOUND/);

    await inOrg(owner, (tx) =>
      tx.execute(sql`select public.engage_cancel_reward_claim(${claim_id}::uuid, 'Not collected')`),
    );
    expect(await balance(c.customerId)).toBe(60);
    const { rows } = await admin.query("select inventory_used from public.rewards where id = $1", [
      rewardId,
    ]);
    expect(rows[0]).toEqual({ inventory_used: 0 });

    const twice = await pgError(
      inOrg(owner, (tx) =>
        tx.execute(sql`select public.engage_cancel_reward_claim(${claim_id}::uuid, 'Again')`),
      ),
    );
    expect(twice.message).toMatch(/^CLAIM_NOT_CANCELLABLE/);
  });

  it("can't cancel a redeemed claim", async () => {
    const c = await newCustomer();
    const rewardId = await createReward({ pointsCost: 0 });
    const { claim_id, token } = await claim(c.userId, rewardId);
    await redeem(staff, { token }, loc);
    const e = await pgError(
      inOrg(owner, (tx) =>
        tx.execute(sql`select public.engage_cancel_reward_claim(${claim_id}::uuid, 'Too late')`),
      ),
    );
    expect(e.message).toMatch(/^CLAIM_NOT_CANCELLABLE/);
  });
});

describe("read access", () => {
  it("shows rewards and claims to reward managers only", async () => {
    await createReward({ pointsCost: 0 });
    const managerSees = await inOrg(owner, (tx) => tx.select().from(rewards));
    expect(managerSees.length).toBeGreaterThan(0);
    expect(await inOrg(sponsor, (tx) => tx.select().from(rewards))).toEqual([]);
    expect(await inOrg(staff, (tx) => tx.select().from(rewardClaims))).toEqual([]);
    expect(await inOrg(otherOwner, (tx) => tx.select().from(rewards), otherOrg)).toEqual([]);
    expect(await inOrg(otherOwner, (tx) => tx.select().from(pointLedger), otherOrg)).toEqual([]);
  });

  it("stops the API role writing stock counters", async () => {
    const rewardId = await createReward({ pointsCost: 0, inventoryTotal: 5 });
    const e = await pgError(
      inOrg(owner, (tx) =>
        tx.execute(sql`update public.rewards set inventory_used = 0 where id = ${rewardId}::uuid`),
      ),
    );
    expect(e.code).toBe("42501");
  });

  it("gives customers their own wallets, ledger and claims", async () => {
    const c = await newCustomer();
    await adjust(c.customerId, 15);
    const wallets = await asUser(c.userId, (tx) =>
      tx.execute(sql`select * from public.engage_my_wallets()`),
    );
    expect(wallets.rows).toEqual([
      { organization_id: org, organization_name: "m5-fest", balance: 15, lifetime_earned: 15 },
    ]);
    const ledger = await asUser(c.userId, (tx) =>
      tx.execute(sql`select delta, reason from public.engage_my_ledger(${org}::uuid, 10)`),
    );
    expect(ledger.rows).toEqual([{ delta: 15, reason: "adjustment" }]);
    const other = await newCustomer();
    const theirs = await asUser(other.userId, (tx) =>
      tx.execute(sql`select * from public.engage_my_ledger(${org}::uuid, 10)`),
    );
    expect(theirs.rows).toEqual([]);
  });

  it("lists a campaign's rewards with the caller's eligibility", async () => {
    const offered = await createReward({
      name: "Campaign tote",
      pointsCost: 20,
      inventoryTotal: 3,
    });
    await createReward({ name: "Not offered", pointsCost: 0 });
    await offerRewards([offered]);
    const c = await newCustomer();
    await adjust(c.customerId, 5);
    const view = await asUser(c.userId, async (tx) => {
      const r = await tx.execute<{ v: Record<string, unknown>[] }>(
        sql`select public.engage_campaign_rewards(${campaignId}::uuid) as v`,
      );
      return r.rows[0]!.v;
    });
    expect(view).toHaveLength(1);
    expect(view[0]).toMatchObject({
      id: offered,
      name: "Campaign tote",
      pointsCost: 20,
      available: 3,
      me: { eligible: true, claimed: 0, limit: 1, balance: 5 },
    });
    const anonymous = await api.db.execute<{ v: Record<string, unknown>[] }>(
      sql`select public.engage_campaign_rewards(${campaignId}::uuid) as v`,
    );
    expect(anonymous.rows[0]!.v[0]!.me).toBeNull();
  });

  it("keeps every wallet equal to the sum of its ledger", async () => {
    const { rows } = await admin.query(
      `select w.customer_id from public.point_wallets w
       left join (select organization_id, customer_id, sum(delta)::int as total
                  from public.point_ledger group by 1, 2) l
         on l.organization_id = w.organization_id and l.customer_id = w.customer_id
       where w.balance <> coalesce(l.total, 0)`,
    );
    expect(rows).toEqual([]);
  });
});
