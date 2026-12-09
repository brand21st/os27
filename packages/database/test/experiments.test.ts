import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  businesses,
  campaignLocations,
  campaigns,
  campaignVersions,
  createDatabase,
  type DatabaseHandle,
  experimentAssignments,
  experiments,
  locations,
  type Transaction,
  withTenant,
} from "../src/index.js";

// A/B experiments: drafts are editable, started ones keep their plan; people are assigned once,
// stickily and only inside the audience; results count conversions after exposure.

let admin: pg.Pool;
let api: DatabaseHandle;
let owner: string;
let outsider: string;
let org: string;
let home: string; // campaign everyone joins first
let promo: string; // campaign the message experiment runs in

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

const join = (userId: string, campaignId: string) =>
  asUser(userId, (tx) =>
    tx.execute(sql`select * from public.engage_join_campaign(${campaignId}::uuid, '{}'::text[])`),
  );

let seq = 0;
async function newPlayer() {
  seq += 1;
  const userId = await createUser(`p${seq}@exp.test`, `Player ${seq}`);
  await join(userId, home);
  return userId;
}

const exposures = (userId: string, campaignId: string | null) =>
  asUser(userId, async (tx) => {
    const r = await tx.execute<{ experiment_id: string; variant: string; headline: string }>(
      sql`select * from public.engage_experiment_exposures(${org}::uuid, ${campaignId}::uuid)`,
    );
    return r.rows;
  });

const variant = (name: string, headline: string) => ({ name, refId: null, headline, body: "" });

async function createExperiment(over: Partial<typeof experiments.$inferInsert> = {}) {
  return inOrg(owner, async (tx) => {
    const [e] = await tx
      .insert(experiments)
      .values({
        organizationId: org,
        name: `Headline test ${++seq}`,
        kind: "message",
        objective: "Learn which headline gets more people to join",
        campaignId: promo,
        variantA: variant("Plain", "Join the trail"),
        variantB: variant("Playful", "Find all the lanterns"),
        metric: "join_rate",
        baselineRate: "20",
        minDetectable: "5",
        durationDays: 14,
        plannedPerVariant: 1100,
        createdBy: owner,
        ...over,
      })
      .returning({ id: experiments.id });
    return e!.id;
  });
}

const start = (id: string) =>
  inOrg(owner, (tx) =>
    tx
      .update(experiments)
      .set({ status: "running", startedAt: sql`now()`, endsAt: sql`now() + interval '14 days'` })
      .where(eq(experiments.id, id)),
  );

async function makeCampaign(name: string, locationId: string) {
  return inOrg(owner, async (tx) => {
    const [c] = await tx
      .insert(campaigns)
      .values({
        organizationId: org,
        name,
        type: "treasure_hunt",
        lifecycle: "published",
        publishedVersion: 1,
        startsAt: sql`now() - interval '1 hour'`,
        endsAt: sql`now() + interval '30 days'`,
        createdBy: owner,
        publishedAt: sql`now()`,
      })
      .returning({ id: campaigns.id });
    await tx.insert(campaignVersions).values({
      organizationId: org,
      campaignId: c!.id,
      version: 1,
      createdBy: owner,
      config: {
        schemaVersion: 1,
        objective: "footfall",
        type: "treasure_hunt",
        name,
        audience: { scope: "all", requireMarketingConsent: false },
        rules: {
          startsAt: "2026-12-01",
          endsAt: "2027-01-31",
          maxParticipationsPerCustomer: 1,
          verification: "rotating_qr",
        },
        locationIds: [locationId],
        rewards: { pointsPerAction: 5, rewardIds: [] },
        branding: { headline: name, accentColor: "#4c1d95" },
      },
    });
    await tx
      .insert(campaignLocations)
      .values({ organizationId: org, campaignId: c!.id, locationId });
    return c!.id;
  });
}

let locationId: string;

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  api = createDatabase({ url: inject("apiUrl"), max: 6 });
  owner = await createUser("owner@exp.test", "Olivia Owner");
  outsider = await createUser("outsider@exp.test", "Oscar Out");
  org = await asUser(owner, async (tx) => {
    const r = await tx.execute<{ id: string }>(
      sql`select public.engage_create_organization('ex-fest', 'Experiment fest') as id`,
    );
    return r.rows[0]!.id;
  });
  locationId = await inOrg(owner, async (tx) => {
    const [b] = await tx
      .insert(businesses)
      .values({ organizationId: org, slug: "ex-shop", name: "Shop", status: "active" })
      .returning({ id: businesses.id });
    const [l] = await tx
      .insert(locations)
      .values({ organizationId: org, businessId: b!.id, name: "Shop floor" })
      .returning({ id: locations.id });
    return l!.id;
  });
  home = await makeCampaign("Town trail", locationId);
  promo = await makeCampaign("Lantern walk", locationId);
});

afterAll(async () => {
  await api?.close();
  await admin?.end();
});

describe("experiment lifecycle", () => {
  it("message and offer experiments need a campaign; names are unique", async () => {
    expect((await pgError(createExperiment({ campaignId: null }))).message).toMatch(
      /experiments_campaign_needed/,
    );
    await createExperiment({ name: "Unique name" });
    expect((await pgError(createExperiment({ name: "unique NAME" }))).code).toBe("23505");
  });

  it("drafts are editable; a started experiment keeps its plan and can only stop", async () => {
    const id = await createExperiment();
    await inOrg(owner, (tx) =>
      tx.update(experiments).set({ splitA: 60 }).where(eq(experiments.id, id)),
    );
    await start(id);
    expect(
      (
        await pgError(
          inOrg(owner, (tx) =>
            tx.update(experiments).set({ splitA: 50 }).where(eq(experiments.id, id)),
          ),
        )
      ).message,
    ).toMatch(/^EXPERIMENT_LOCKED/);
    expect(
      (
        await pgError(
          inOrg(owner, (tx) =>
            tx.update(experiments).set({ status: "stopped" }).where(eq(experiments.id, id)),
          ),
        )
      ).message,
    ).toMatch(/experiments_started_shape/);
    await inOrg(owner, (tx) =>
      tx
        .update(experiments)
        .set({ status: "stopped", stoppedAt: sql`now()`, stopReason: "Wrong headline" })
        .where(eq(experiments.id, id)),
    );
    expect(
      (
        await pgError(
          inOrg(owner, (tx) =>
            tx.update(experiments).set({ status: "running" }).where(eq(experiments.id, id)),
          ),
        )
      ).message,
    ).toMatch(/^EXPERIMENT_STATUS/);
  });
});

describe("assignment and results", () => {
  let id: string;

  it("assigns people once, stickily, and only inside the audience", async () => {
    // Stop the earlier running experiments interfering: this test uses its own campaign.
    id = await createExperiment({ name: "Lantern headline" });
    const lapsedOnly = await createExperiment({ name: "Lapsed only", segment: "lapsed" });
    await start(id);
    await start(lapsedOnly);

    const p = await newPlayer();
    const first = await exposures(p, promo);
    expect(first.map((r) => r.experiment_id)).toContain(id);
    expect(first.map((r) => r.experiment_id)).not.toContain(lapsedOnly);
    const again = await exposures(p, promo);
    expect(again.find((r) => r.experiment_id === id)!.variant).toBe(
      first.find((r) => r.experiment_id === id)!.variant,
    );
    expect(await exposures(p, null)).toEqual([]);
    expect((await pgError(exposures(outsider, promo))).message).toMatch(/^NOT_A_PLAYER/);
    expect(
      (
        await pgError(
          inOrg(owner, (tx) =>
            tx.insert(experimentAssignments).values({
              experimentId: id,
              organizationId: org,
              customerId: "00000000-0000-4000-8000-000000000000",
              variant: "a",
            }),
          ),
        )
      ).code,
    ).toBe("42501");
  });

  it("counts conversions after exposure, per variant, with daily cumulative rates", async () => {
    const people: { userId: string; variant: string }[] = [];
    for (let i = 0; i < 12; i++) {
      const userId = await newPlayer();
      const [row] = (await exposures(userId, promo)).filter((r) => r.experiment_id === id);
      people.push({ userId, variant: row!.variant });
    }
    // Someone who joined before being exposed doesn't count as a conversion.
    const early = await createUser("early@exp.test", "Early Bird");
    await join(early, promo);
    await exposures(early, promo);

    const converters = people.filter((_, i) => i % 3 === 0);
    for (const c of converters) await join(c.userId, promo);

    const results = await inOrg(owner, async (tx) => {
      const r = await tx.execute<{
        r: {
          a: { exposed: number; converted: number };
          b: { exposed: number; converted: number };
          daily: { date: string; a: number | null; b: number | null }[];
        };
      }>(sql`select public.engage_experiment_results(${id}::uuid) as r`);
      return r.rows[0]!.r;
    });
    const { rows } = await admin.query<{ variant: string; n: number }>(
      `select variant, count(*)::int as n from public.experiment_assignments
       where experiment_id = $1 group by variant`,
      [id],
    );
    const exposed = Object.fromEntries(rows.map((r) => [r.variant, r.n]));
    expect(results.a.exposed).toBe(exposed.a ?? 0);
    expect(results.b.exposed).toBe(exposed.b ?? 0);
    expect(results.a.exposed + results.b.exposed).toBe(14);
    const want = (v: string) => converters.filter((c) => c.variant === v).length;
    expect(results.a.converted).toBe(want("a"));
    expect(results.b.converted).toBe(want("b"));
    expect(results.daily).toHaveLength(1);
  });

  it("other organisations and drafts get no results", async () => {
    const draft = await createExperiment({ name: "Still a draft" });
    const r = await inOrg(owner, async (tx) => {
      const x = await tx.execute<{ r: unknown }>(
        sql`select public.engage_experiment_results(${draft}::uuid) as r`,
      );
      return x.rows[0]!.r;
    });
    expect(r).toBeNull();
    const theirs = await withTenant(api.db, { userId: outsider }, async (tx) => {
      const x = await tx.execute<{ r: unknown }>(
        sql`select public.engage_experiment_results(${id}::uuid) as r`,
      );
      return x.rows[0]!.r;
    });
    expect(theirs).toBeNull();
  });
});
