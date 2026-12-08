import { randomBytes } from "node:crypto";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  businesses,
  businessMembers,
  campaignDailyStats,
  campaignLocations,
  campaigns,
  campaignVersions,
  checkpoints,
  createDatabase,
  type DatabaseHandle,
  locations,
  orgDailyStats,
  orgMembers,
  type Transaction,
  withTenant,
} from "../src/index.js";

// M6: the worker's database API (outbox relay, idempotent analytics consumer, dead letters and
// replay), the aggregates and who can read them, and the live analytics channel.

let admin: pg.Pool;
let worker: pg.Pool;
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

const sha = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");

let owner: string;
let staff: string;
let sponsor: string;
let platformAdmin: string;
let org: string;
let campaignId: string;
let checkpointId: string;
let customerSeq = 0;

function inOrg<T>(userId: string, fn: (tx: Transaction) => Promise<T>) {
  return withTenant(api.db, { userId, organizationId: org }, fn);
}
function asUser<T>(userId: string, fn: (tx: Transaction) => Promise<T>) {
  return withTenant(api.db, { userId }, fn);
}

/** A customer joins the campaign and verifies one visit. */
async function visitor() {
  customerSeq += 1;
  const userId = await createUser(`v${customerSeq}@m6.test`, `Visitor ${customerSeq}`);
  await asUser(userId, (tx) =>
    tx.execute(sql`select * from public.engage_join_campaign(${campaignId}::uuid, '{}'::text[])`),
  );
  const token = randomBytes(32).toString("base64url");
  await inOrg(staff, (tx) =>
    tx.execute(
      sql`select public.engage_issue_visit_token(${checkpointId}::uuid, ${sha(token)}, 60)`,
    ),
  );
  await asUser(userId, (tx) =>
    tx.execute(sql`select * from public.engage_verify_visit_with_token(${token})`),
  );
  return userId;
}

async function eventsOf(type: string) {
  const { rows } = await admin.query<{ id: string }>(
    "select id from public.domain_events where organization_id = $1 and type = $2 order by occurred_at",
    [org, type],
  );
  return rows.map((r) => r.id);
}

async function consume(eventId: string) {
  const { rows } = await worker.query<{ applied: boolean }>(
    "select public.engage_consume_analytics($1) as applied",
    [eventId],
  );
  return rows[0]!.applied;
}

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  worker = new pg.Pool({ connectionString: inject("workerUrl"), max: 4 });
  api = createDatabase({ url: inject("apiUrl"), max: 4 });
  owner = await createUser("owner@m6.test", "Olivia Owner");
  staff = await createUser("staff@m6.test", "Sam Staff");
  sponsor = await createUser("sponsor@m6.test", "Spencer Sponsor");
  platformAdmin = await createUser("ops@m6.test", "Ops");
  await admin.query("insert into public.platform_admins (user_id) values ($1)", [platformAdmin]);

  org = await asUser(owner, async (tx) => {
    const r = await tx.execute<{ id: string }>(
      sql`select public.engage_create_organization('m6-fest', 'M6 Fest') as id`,
    );
    return r.rows[0]!.id;
  });
  await inOrg(owner, async (tx) => {
    const [b] = await tx
      .insert(businesses)
      .values({ organizationId: org, slug: "m6-shop", name: "Shop", status: "active" })
      .returning({ id: businesses.id });
    const [l] = await tx
      .insert(locations)
      .values({
        organizationId: org,
        businessId: b!.id,
        name: "Main street",
        timezone: "Asia/Kolkata",
      })
      .returning({ id: locations.id });
    await tx
      .insert(businessMembers)
      .values({ organizationId: org, businessId: b!.id, userId: staff, role: "business_owner" });
    await tx.insert(orgMembers).values({ organizationId: org, userId: sponsor, role: "sponsor" });
    const [c] = await tx
      .insert(campaigns)
      .values({
        organizationId: org,
        name: "Stats hunt",
        type: "treasure_hunt",
        lifecycle: "published",
        publishedVersion: 1,
        startsAt: sql`now() - interval '1 day'`,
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
      config: {
        schemaVersion: 1,
        objective: "footfall",
        type: "treasure_hunt",
        name: "Stats hunt",
        audience: { scope: "all", requireMarketingConsent: false },
        rules: {
          startsAt: "2026-12-01",
          endsAt: "2026-12-31",
          maxParticipationsPerCustomer: 1,
          verification: "rotating_qr",
        },
        locationIds: [l!.id],
        rewards: { pointsPerAction: 10, rewardIds: [] },
        branding: { headline: "Stats hunt", accentColor: "#4c1d95" },
      },
    });
    await tx
      .insert(campaignLocations)
      .values({ organizationId: org, campaignId, locationId: l!.id });
    const [cp] = await tx
      .insert(checkpoints)
      .values({ organizationId: org, campaignId, locationId: l!.id, name: "Desk", points: 10 })
      .returning({ id: checkpoints.id });
    checkpointId = cp!.id;
  });
});

afterAll(async () => {
  await api?.close();
  await worker?.end();
  await admin?.end();
});

describe("worker role", () => {
  it("has no table access, only the worker functions", async () => {
    expect((await pgError(worker.query("select * from public.outbox"))).code).toBe("42501");
    expect((await pgError(worker.query("select * from public.customers"))).code).toBe("42501");
    expect((await pgError(worker.query("update public.outbox set status = 'dead'"))).code).toBe(
      "42501",
    );
    const { rows } = await worker.query<{ bypass: boolean; member: boolean }>(
      `select r.rolbypassrls as bypass, pg_has_role('engage_worker', 'engage_app', 'member') as member
       from pg_roles r where r.rolname = current_user`,
    );
    expect(rows[0]).toEqual({ bypass: false, member: false });
  });

  it("is the only role that can drive the outbox", async () => {
    const e = await pgError(
      inOrg(owner, (tx) => tx.execute(sql`select * from public.engage_outbox_claim(10, 30)`)),
    );
    expect(e.code).toBe("42501");
  });
});

describe("outbox relay", () => {
  it("leases rows once and marks them published", async () => {
    await visitor();
    const first = await worker.query<{ id: string; topic: string; attempts: number }>(
      "select * from public.engage_outbox_claim(500, 30)",
    );
    expect(first.rows.length).toBeGreaterThan(0);
    expect(first.rows.map((r) => r.topic)).toEqual(
      expect.arrayContaining(["participation.created", "visit.verified"]),
    );
    // Leased: a second relay doesn't see them.
    const second = await worker.query("select * from public.engage_outbox_claim(500, 30)");
    expect(second.rows).toEqual([]);

    const ids = first.rows.map((r) => r.id);
    const marked = await worker.query<{ n: number }>(
      "select public.engage_outbox_mark_published($1::bigint[]) as n",
      [ids],
    );
    expect(marked.rows[0]!.n).toBe(ids.length);
    const { rows } = await admin.query(
      "select distinct status from public.outbox where id = any($1::bigint[])",
      [ids],
    );
    expect(rows).toEqual([{ status: "published" }]);
  });

  it("never hands the same row to two relays at once", async () => {
    await visitor();
    await visitor();
    const [a, b] = await Promise.all([
      worker.query<{ id: string }>("select id from public.engage_outbox_claim(2, 30)"),
      worker.query<{ id: string }>("select id from public.engage_outbox_claim(500, 30)"),
    ]);
    const ids = [...a.rows, ...b.rows].map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    await worker.query("select public.engage_outbox_mark_published($1::bigint[])", [ids]);
  });

  it("backs off on failure and dead-letters after the last attempt", async () => {
    await visitor();
    const { rows } = await worker.query<{ id: string; attempts: number }>(
      "select id, attempts from public.engage_outbox_claim(1, 30)",
    );
    const id = rows[0]!.id;
    const retry = await worker.query<{ s: string }>(
      "select public.engage_outbox_mark_retry($1, 'redis down', 5) as s",
      [id],
    );
    expect(retry.rows[0]!.s).toBe("pending");
    const after = await admin.query<{ later: boolean; last_error: string }>(
      "select available_at > now() as later, last_error from public.outbox where id = $1",
      [id],
    );
    expect(after.rows[0]).toEqual({ later: true, last_error: "redis down" });

    await admin.query("update public.outbox set attempts = 5 where id = $1", [id]);
    const dead = await worker.query<{ s: string }>(
      "select public.engage_outbox_mark_retry($1, 'still down', 5) as s",
      [id],
    );
    expect(dead.rows[0]!.s).toBe("dead");
    const failed = await admin.query(
      "select consumer, error, attempts from public.failed_jobs where outbox_id = $1",
      [id],
    );
    expect(failed.rows).toEqual([{ consumer: "relay", error: "still down", attempts: 5 }]);
  });
});

describe("analytics consumer", () => {
  it("applies each event once and recomputes the day", async () => {
    const before = (await eventsOf("visit.verified")).length;
    await visitor();
    const visitsEvents = await eventsOf("visit.verified");
    expect(visitsEvents.length).toBe(before + 1);

    const all = [...(await eventsOf("participation.created")), ...visitsEvents];
    for (const id of all) await consume(id);
    // Redelivery is a no-op.
    expect(await consume(visitsEvents.at(-1)!)).toBe(false);

    const stats = await admin.query<{
      joined: number;
      verified: number;
      unique_visitors: number;
      points_awarded: number;
    }>(
      `select sum(joined)::int as joined, sum(verified)::int as verified,
         sum(unique_visitors)::int as unique_visitors, sum(points_awarded)::int as points_awarded
       from public.campaign_daily_stats where campaign_id = $1`,
      [campaignId],
    );
    const truth = await admin.query<{ joined: number; verified: number }>(
      `select (select count(*)::int from public.participations where campaign_id = $1) as joined,
              (select count(*)::int from public.visits where campaign_id = $1) as verified`,
      [campaignId],
    );
    expect(stats.rows[0]).toMatchObject({
      joined: truth.rows[0]!.joined,
      verified: truth.rows[0]!.verified,
      points_awarded: truth.rows[0]!.verified * 10,
    });

    const orgStats = await admin.query<{ verified: number; points_earned: number }>(
      "select sum(verified)::int as verified, sum(points_earned)::int as points_earned from public.org_daily_stats where organization_id = $1",
      [org],
    );
    expect(orgStats.rows[0]).toEqual({
      verified: truth.rows[0]!.verified,
      points_earned: truth.rows[0]!.verified * 10,
    });
  });

  it("uses the campaign's local day", async () => {
    const { rows } = await admin.query<{ day: string; local: string }>(
      `select s.day::text, ((v.verified_at at time zone 'Asia/Kolkata')::date)::text as local
       from public.visits v
       join public.campaign_daily_stats s on s.campaign_id = v.campaign_id
         and s.day = (v.verified_at at time zone 'Asia/Kolkata')::date
       where v.campaign_id = $1 limit 1`,
      [campaignId],
    );
    expect(rows[0]!.day).toBe(rows[0]!.local);
  });

  it("publishes aggregates to the organization's live channel", async () => {
    const { rows } = await admin.query<{ channel_name: string; event_name: string; payload: any }>(
      `select channel_name, event_name, payload from realtime.messages
       where channel_name like $1 order by created_at desc limit 1`,
      [`analytics:${org}:%`],
    );
    expect(rows[0]!.event_name).toBe("stats_updated");
    expect(rows[0]!.channel_name).toMatch(new RegExp(`^analytics:${org}:[0-9a-f]{64}$`));
    expect(rows[0]!.payload.campaign).toMatchObject({ id: campaignId });
    expect(JSON.stringify(rows[0]!.payload)).not.toMatch(/Visitor|@m6\.test/);

    // Only analytics.read holders learn the channel name.
    const ownerChannel = await inOrg(owner, (tx) =>
      tx.execute<{ c: string | null }>(
        sql`select public.engage_analytics_channel(${org}::uuid) as c`,
      ),
    );
    expect(ownerChannel.rows[0]!.c).toBe(rows[0]!.channel_name);
    const sponsorChannel = await inOrg(sponsor, (tx) =>
      tx.execute<{ c: string | null }>(
        sql`select public.engage_analytics_channel(${org}::uuid) as c`,
      ),
    );
    expect(sponsorChannel.rows[0]!.c).toBeNull();
  });

  it("rolls up scans and rebuilds ranges on schedule", async () => {
    const { rows } = await worker.query<{ n: number }>(
      "select public.engage_refresh_recent_stats() as n",
    );
    expect(rows[0]!.n).toBeGreaterThanOrEqual(2);
    const rebuilt = await worker.query<{ n: number }>(
      "select public.engage_rebuild_stats($1, current_date - 2, current_date) as n",
      [org],
    );
    expect(rebuilt.rows[0]!.n).toBe(3);
    const bad = await pgError(
      worker.query("select public.engage_rebuild_stats($1, current_date, current_date - 1)", [org]),
    );
    expect(bad.message).toMatch(/^INVALID_RANGE/);
  });
});

describe("reading aggregates", () => {
  it("lets analytics readers and sponsors read aggregates, not staff or other orgs", async () => {
    expect(
      (await inOrg(owner, (tx) => tx.select().from(campaignDailyStats))).length,
    ).toBeGreaterThan(0);
    expect((await inOrg(sponsor, (tx) => tx.select().from(orgDailyStats))).length).toBeGreaterThan(
      0,
    );
    expect(await inOrg(staff, (tx) => tx.select().from(campaignDailyStats))).toEqual([]);
    const outsider = await createUser("outsider@m6.test", "Outsider");
    const otherOrg = await asUser(outsider, async (tx) => {
      const r = await tx.execute<{ id: string }>(
        sql`select public.engage_create_organization('m6-other', 'Other') as id`,
      );
      return r.rows[0]!.id;
    });
    const leak = await withTenant(api.db, { userId: outsider, organizationId: otherOrg }, (tx) =>
      tx.select().from(campaignDailyStats),
    );
    expect(leak).toEqual([]);
  });
});

describe("dead letters", () => {
  it("records consumer failures and lets platform admins replay them", async () => {
    const [eventId] = await eventsOf("visit.verified");
    const { rows: outboxRows } = await admin.query<{ id: string }>(
      "select id from public.outbox where event_id = $1",
      [eventId],
    );
    const recorded = await worker.query<{ id: string }>(
      "select public.engage_record_failed_job('analytics', $1, $2, 'boom', 5) as id",
      [eventId, outboxRows[0]!.id],
    );
    const jobId = recorded.rows[0]!.id;
    const row = await admin.query(
      "select organization_id, topic from public.failed_jobs where id = $1",
      [jobId],
    );
    expect(row.rows[0]).toEqual({ organization_id: org, topic: "visit.verified" });

    const denied = await pgError(
      asUser(owner, (tx) =>
        tx.execute(sql`select * from public.engage_replay_failed_job(${jobId}::bigint)`),
      ),
    );
    expect(denied.message).toMatch(/^FORBIDDEN/);

    const list = await asUser(platformAdmin, (tx) =>
      tx.execute<{ id: string }>(sql`select id from public.engage_list_failed_jobs(false, 50)`),
    );
    expect(list.rows.map((r) => String(r.id))).toContain(String(jobId));

    await asUser(platformAdmin, (tx) =>
      tx.execute(sql`select * from public.engage_replay_failed_job(${jobId}::bigint)`),
    );
    const outbox = await admin.query("select status, attempts from public.outbox where id = $1", [
      outboxRows[0]!.id,
    ]);
    expect(outbox.rows[0]).toEqual({ status: "pending", attempts: 0 });
    const again = await pgError(
      asUser(platformAdmin, (tx) =>
        tx.execute(sql`select * from public.engage_replay_failed_job(${jobId}::bigint)`),
      ),
    );
    expect(again.message).toMatch(/^ALREADY_REPLAYED/);
    // The replayed event is already applied, so the consumer skips it.
    expect(await consume(eventId!)).toBe(false);
  });
});
