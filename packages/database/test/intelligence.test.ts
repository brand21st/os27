import { createHash, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  businesses,
  campaignLocations,
  campaigns,
  campaignVersions,
  checkpoints,
  createDatabase,
  type DatabaseHandle,
  intelligenceAnswers,
  intelligenceRecommendations,
  locations,
  orgMembers,
  type Transaction,
  withTenant,
} from "../src/index.js";

// AI Intelligence: the figures behind every answer are counts only and need analytics.read.
// Recommendations open once per kind, are decided once, by someone who can manage campaigns,
// and their content never changes.

let admin: pg.Pool;
let api: DatabaseHandle;
let owner: string;
let staff: string;
let sponsor: string;
let org: string;
let campaignId: string;
let checkpointId: string;
let seq = 0;

const sha = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");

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
const asUser = <T>(userId: string, fn: (tx: Transaction) => Promise<T>) =>
  withTenant(api.db, { userId }, fn);

/** A customer joins the campaign and verifies one visit today. */
async function visitor() {
  seq += 1;
  const userId = await createUser(`v${seq}@intel.test`, `Visitor ${seq}`);
  await asUser(userId, (tx) =>
    tx.execute(sql`select * from public.engage_join_campaign(${campaignId}::uuid, '{}'::text[])`),
  );
  await verify(userId);
  return userId;
}

async function verify(userId: string) {
  const token = randomBytes(32).toString("base64url");
  await inOrg(staff, (tx) =>
    tx.execute(
      sql`select public.engage_issue_visit_token(${checkpointId}::uuid, ${sha(token)}, 60)`,
    ),
  );
  await asUser(userId, (tx) =>
    tx.execute(sql`select * from public.engage_verify_visit_with_token(${token})`),
  );
}

const facts = (userId: string) =>
  inOrg(userId, async (tx) => {
    const r = await tx.execute<{ f: Record<string, unknown> }>(
      sql`select public.engage_intelligence_facts(${org}::uuid) as f`,
    );
    return r.rows[0]!.f as {
      campaigns: { name: string; participants: number; verified: number }[];
      locations: { name: string; verified: number; visitors: number; repeat_visitors: number }[];
      secondVisit: { firstTimers: number; returned: number };
      customers: Record<string, number>;
      busiest: { day: number; hour: number; count: number } | null;
    };
  });

const rec = (kind = "repeat_visits") => ({
  organizationId: org,
  kind,
  title: "Few people come back",
  evidence: [{ label: "Came back", value: "50%" }],
  objective: "More second visits",
  suggestedAction: "Reward a second visit.",
  priority: "high",
  origin: "analysis",
  analysisFrom: "2026-11-10",
  analysisTo: "2026-12-09",
  createdBy: owner,
});

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  api = createDatabase({ url: inject("apiUrl"), max: 4 });
  owner = await createUser("owner@intel.test", "Olivia Owner");
  staff = await createUser("staff@intel.test", "Sam Staff");
  sponsor = await createUser("sponsor@intel.test", "Spencer Sponsor");
  org = await asUser(owner, async (tx) => {
    const r = await tx.execute<{ id: string }>(
      sql`select public.engage_create_organization('intel-fest', 'Intel Fest') as id`,
    );
    return r.rows[0]!.id;
  });
  await inOrg(owner, async (tx) => {
    const [b] = await tx
      .insert(businesses)
      .values({ organizationId: org, slug: "intel-shop", name: "Shop", status: "active" })
      .returning({ id: businesses.id });
    const [l] = await tx
      .insert(locations)
      .values({ organizationId: org, businessId: b!.id, name: "Main street", timezone: "UTC" })
      .returning({ id: locations.id });
    await tx.insert(orgMembers).values([
      { organizationId: org, userId: staff, role: "festival_admin" },
      { organizationId: org, userId: sponsor, role: "sponsor" },
    ]);
    const [c] = await tx
      .insert(campaigns)
      .values({
        organizationId: org,
        name: "Street hunt",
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
        name: "Street hunt",
        audience: { scope: "all", requireMarketingConsent: false },
        rules: {
          startsAt: "2026-12-01",
          endsAt: "2026-12-31",
          maxParticipationsPerCustomer: 5,
          verification: "rotating_qr",
        },
        locationIds: [l!.id],
        rewards: { pointsPerAction: 10, rewardIds: [] },
        branding: { headline: "Street hunt", accentColor: "#4c1d95" },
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

  const first = await visitor();
  await visitor();
  // The first visitor also came three days ago: move today's visit back, then verify again.
  await admin.query(
    `update public.visits set visit_date = visit_date - 3, verified_at = verified_at - interval '3 days'
     where organization_id = $1
       and customer_id = (select id from public.customers where organization_id = $1
                          and user_id = $2)`,
    [org, first],
  );
  await verify(first);
  // A customer who hasn't been back for a month and agreed to WhatsApp, then withdrew email.
  const { rows } = await admin.query<{ id: string }>(
    `insert into public.customers (organization_id, display_name, email, created_at, updated_at)
     values ($1, 'Lapsed Person', 'lapsed@intel.test', now() - interval '40 days',
             now() - interval '40 days') returning id`,
    [org],
  );
  await admin.query(
    `insert into public.consents (organization_id, customer_id, purpose, status, source, recorded_at)
     values ($1, $2, 'marketing_whatsapp', 'granted', 'test', now() - interval '40 days'),
            ($1, $2, 'marketing_email', 'granted', 'test', now() - interval '40 days'),
            ($1, $2, 'marketing_email', 'withdrawn', 'test', now() - interval '35 days')`,
    [org, rows[0]!.id],
  );
});

afterAll(async () => {
  await api?.close();
  await admin?.end();
});

describe("intelligence figures", () => {
  it("counts campaigns, locations, second visits and lapsed customers", async () => {
    const f = await facts(owner);
    expect(f.campaigns).toEqual([
      expect.objectContaining({ name: "Street hunt", participants: 2, verified: 2 }),
    ]);
    expect(f.locations[0]).toMatchObject({
      name: "Main street",
      verified: 3,
      visitors: 2,
      repeat_visitors: 1,
    });
    expect(f.secondVisit).toEqual({ firstTimers: 2, returned: 1 });
    expect(f.customers).toMatchObject({
      total: 3,
      active: 2,
      lapsed: 1,
      lapsedWhatsapp: 1,
      lapsedAnyConsent: 1,
    });
    expect(f.busiest?.count).toBeGreaterThanOrEqual(2);
  });

  it("never carries customer details", async () => {
    const text = JSON.stringify(await facts(owner));
    expect(text).not.toMatch(/@intel\.test|Visitor|Lapsed Person/);
  });

  it("needs analytics.read", async () => {
    expect((await pgError(facts(staff))).message).toBeUndefined();
    expect((await pgError(facts(sponsor))).message).toMatch(/FORBIDDEN/);
  });
});

describe("recommendations", () => {
  it("opens one pending recommendation per kind, visible to analytics readers only", async () => {
    await inOrg(owner, (tx) => tx.insert(intelligenceRecommendations).values(rec()));
    expect(
      (await pgError(inOrg(owner, (tx) => tx.insert(intelligenceRecommendations).values(rec()))))
        .code,
    ).toBe("23505");
    expect(await inOrg(staff, (tx) => tx.select().from(intelligenceRecommendations))).toHaveLength(
      1,
    );
    expect(
      await inOrg(sponsor, (tx) => tx.select().from(intelligenceRecommendations)),
    ).toHaveLength(0);
    expect(
      (
        await pgError(
          inOrg(sponsor, (tx) =>
            tx.insert(intelligenceRecommendations).values(rec("top_locations")),
          ),
        )
      ).code,
    ).toBe("42501");
  });

  it("is decided once, by the person recorded, and its content never changes", async () => {
    const [r] = await inOrg(owner, (tx) => tx.select().from(intelligenceRecommendations));
    expect(
      (
        await pgError(
          inOrg(staff, (tx) =>
            tx
              .update(intelligenceRecommendations)
              .set({ approval: "approved", decidedBy: owner, decidedAt: new Date() })
              .where(sql`id = ${r!.id}`),
          ),
        )
      ).code,
    ).toBe("42501");
    await inOrg(staff, (tx) =>
      tx
        .update(intelligenceRecommendations)
        .set({ approval: "approved", decidedBy: staff, decidedAt: new Date() })
        .where(sql`id = ${r!.id}`),
    );
    expect(
      (
        await pgError(
          inOrg(owner, (tx) =>
            tx
              .update(intelligenceRecommendations)
              .set({ approval: "dismissed", decidedBy: owner, decidedAt: new Date() })
              .where(sql`id = ${r!.id}`),
          ),
        )
      ).message,
    ).toMatch(/ALREADY_DECIDED/);
    expect(
      (
        await admin
          .query("update public.intelligence_recommendations set title = 'x' where id = $1", [
            r!.id,
          ])
          .then(() => ({}))
          .catch((e: { message: string }) => e)
      ).message,
    ).toMatch(/ALREADY_DECIDED|can.t be changed/);
    // Decided, so a new one of the same kind may open.
    await inOrg(owner, (tx) => tx.insert(intelligenceRecommendations).values(rec()));
  });
});

describe("answers", () => {
  it("are recorded under the asker and shared with analytics readers", async () => {
    const answer = {
      organizationId: org,
      question: "How can I get more repeat visits?",
      scope: "Last 30 days · Whole organisation",
      topic: "repeat",
      paragraphs: ["Half come back."],
      refs: [],
    };
    expect(
      (
        await pgError(
          inOrg(owner, (tx) =>
            tx.insert(intelligenceAnswers).values({ ...answer, askedBy: staff }),
          ),
        )
      ).code,
    ).toBe("42501");
    await inOrg(owner, (tx) =>
      tx.insert(intelligenceAnswers).values({ ...answer, askedBy: owner }),
    );
    expect(await inOrg(staff, (tx) => tx.select().from(intelligenceAnswers))).toHaveLength(1);
    expect(await inOrg(sponsor, (tx) => tx.select().from(intelligenceAnswers))).toHaveLength(0);
  });
});
