import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  businesses,
  businessMembers,
  campaignLocations,
  campaigns,
  campaignVersions,
  contestEntries,
  contestJudges,
  contestPrizes,
  contests,
  createDatabase,
  type DatabaseHandle,
  locations,
  orgMembers,
  rewards,
  type Transaction,
  withTenant,
} from "../src/index.js";

// Contests: organisers build and publish them, people send text entries while they're open,
// organisers moderate, assigned judges score, and publishing results ranks the entries and
// awards the prizes in one transaction.

let admin: pg.Pool;
let api: DatabaseHandle;
let owner: string;
let judge: string;
let judge2: string;
let shopStaff: string;
let outsider: string;
let org: string;
let campaignId: string;
let today: string;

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

function day(offset: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

let seq = 0;
async function newPlayer(name = "Pat Player") {
  seq += 1;
  const userId = await createUser(`p${seq}@contest.test`, name);
  const customerId = await asUser(userId, async (tx) => {
    const r = await tx.execute<{ customer_id: string }>(
      sql`select * from public.engage_join_campaign(${campaignId}::uuid, '{}'::text[])`,
    );
    return r.rows[0]!.customer_id;
  });
  return { userId, customerId };
}

const criteria = [
  { id: "idea", name: "Idea", description: "How original it is", weight: 60 },
  { id: "craft", name: "Craft", description: "How well it's made", weight: 40 },
];

async function createContest(
  over: Partial<typeof contests.$inferInsert> = {},
  judges: string[] = [judge],
) {
  return inOrg(owner, async (tx) => {
    const [c] = await tx
      .insert(contests)
      .values({
        organizationId: org,
        name: "Window display",
        kind: "creative",
        entryOpensAt: day(-1),
        entryClosesAt: day(5),
        judgingEndsAt: day(10),
        maxEntries: 2,
        criteria,
        createdBy: owner,
        ...over,
      })
      .returning({ id: contests.id });
    if (judges.length > 0) {
      await tx
        .insert(contestJudges)
        .values(judges.map((userId) => ({ organizationId: org, contestId: c!.id, userId })));
    }
    return c!.id;
  });
}

const publish = (id: string) =>
  inOrg(owner, (tx) =>
    tx
      .update(contests)
      .set({ status: "live", publishedAt: sql`now()` })
      .where(eq(contests.id, id)),
  );
const closeEntries = (id: string) =>
  inOrg(owner, (tx) =>
    tx
      .update(contests)
      .set({ status: "judging", entriesClosedAt: sql`now()` })
      .where(eq(contests.id, id)),
  );
const submit = (userId: string, contestId: string, title: string, caption = "") =>
  asUser(userId, async (tx) => {
    const r = await tx.execute<{ id: string }>(
      sql`select public.engage_submit_contest_entry(${contestId}::uuid, ${title}, ${caption}) as id`,
    );
    return r.rows[0]!.id;
  });
const moderate = (userId: string, entry: string, decision: string, reason: string | null = null) =>
  inOrg(userId, (tx) =>
    tx.execute(
      sql`select public.engage_moderate_contest_entry(${entry}::uuid, ${decision}, ${reason})`,
    ),
  );
const score = (userId: string, entry: string, scores: Record<string, number>, note = "") =>
  inOrg(userId, (tx) =>
    tx.execute(
      sql`select public.engage_score_contest_entry(${entry}::uuid, ${JSON.stringify(scores)}::jsonb, ${note})`,
    ),
  );
const publishResults = (userId: string, id: string) =>
  inOrg(userId, (tx) => tx.execute(sql`select public.engage_publish_contest_results(${id}::uuid)`));

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  api = createDatabase({ url: inject("apiUrl"), max: 6 });
  owner = await createUser("owner@contest.test", "Olivia Owner");
  judge = await createUser("judge@contest.test", "Jo Judge");
  judge2 = await createUser("judge2@contest.test", "Jay Judge");
  shopStaff = await createUser("staff@contest.test", "Sam Staff");
  outsider = await createUser("outsider@contest.test", "Oscar Out");

  org = await asUser(owner, async (tx) => {
    const r = await tx.execute<{ id: string }>(
      sql`select public.engage_create_organization('ct-fest', 'Contest fest') as id`,
    );
    return r.rows[0]!.id;
  });
  const { rows } = await admin.query<{ d: string }>(
    "select public.engage_challenge_today($1)::text as d",
    [org],
  );
  today = rows[0]!.d;

  await inOrg(owner, async (tx) => {
    const [b] = await tx
      .insert(businesses)
      .values({ organizationId: org, slug: "ct-shop", name: "Shop", status: "active" })
      .returning({ id: businesses.id });
    const [l] = await tx
      .insert(locations)
      .values({ organizationId: org, businessId: b!.id, name: "Shop floor" })
      .returning({ id: locations.id });
    await tx
      .insert(businessMembers)
      .values({
        organizationId: org,
        businessId: b!.id,
        userId: shopStaff,
        role: "business_staff",
      });
    await tx.insert(orgMembers).values([
      { organizationId: org, userId: judge, role: "contest_judge" },
      { organizationId: org, userId: judge2, role: "contest_judge" },
    ]);
    const [c] = await tx
      .insert(campaigns)
      .values({
        organizationId: org,
        name: "Town trail",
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
      config: {
        schemaVersion: 1,
        objective: "footfall",
        type: "treasure_hunt",
        name: "Town trail",
        audience: { scope: "all", requireMarketingConsent: false },
        rules: {
          startsAt: "2026-12-01",
          endsAt: "2026-12-31",
          maxParticipationsPerCustomer: 1,
          verification: "rotating_qr",
        },
        locationIds: [l!.id],
        rewards: { pointsPerAction: 5, rewardIds: [] },
        branding: { headline: "Town trail", accentColor: "#4c1d95" },
      },
    });
    await tx
      .insert(campaignLocations)
      .values({ organizationId: org, campaignId, locationId: l!.id });
  });
});

afterAll(async () => {
  await api?.close();
  await admin?.end();
});

describe("building a contest", () => {
  it("only managers create drafts, with criteria weighing 100 in total", async () => {
    expect(
      (
        await pgError(
          inOrg(judge, (tx) =>
            tx.insert(contests).values({
              organizationId: org,
              name: "Sneaky",
              kind: "creative",
              entryOpensAt: day(1),
              entryClosesAt: day(2),
              judgingEndsAt: day(3),
              criteria,
            }),
          ),
        )
      ).code,
    ).toBe("42501");
    const lopsided = [{ ...criteria[0]!, weight: 70 }, criteria[1]!];
    expect((await pgError(createContest({ criteria: lopsided }))).message).toMatch(
      /contests_criteria_valid/,
    );
    expect((await pgError(createContest({ entryClosesAt: day(-1) }))).message).toMatch(
      /contests_dates/,
    );
    expect((await pgError(createContest({ status: "live", publishedAt: new Date() }))).code).toBe(
      "42501",
    );
  });

  it("judges must be active members of the organisation", async () => {
    const id = await createContest({}, []);
    expect(
      (
        await pgError(
          inOrg(owner, (tx) =>
            tx
              .insert(contestJudges)
              .values({ organizationId: org, contestId: id, userId: outsider }),
          ),
        )
      ).code,
    ).toBe("42501");
  });

  it("can't publish a contest whose entries would already be closed", async () => {
    const id = await createContest({
      entryOpensAt: day(-5),
      entryClosesAt: day(-2),
      judgingEndsAt: day(1),
    });
    expect((await pgError(publish(id))).message).toMatch(/^CONTEST_ENDED/);
  });

  it("stays editable while scheduled, then locks once entries open", async () => {
    const id = await createContest({ entryOpensAt: day(2), entryClosesAt: day(5) });
    await publish(id);
    await inOrg(owner, (tx) =>
      tx.update(contests).set({ name: "Window display 2" }).where(eq(contests.id, id)),
    );
    await inOrg(owner, (tx) =>
      tx
        .insert(contestPrizes)
        .values({ organizationId: org, contestId: id, rank: 1, label: "Glory" }),
    );
    expect((await pgError(closeEntries(id))).message).toMatch(/^CONTEST_STATUS/);
    const p = await newPlayer();
    expect((await pgError(submit(p.userId, id, "Too early"))).message).toMatch(/^ENTRIES_CLOSED/);

    const open = await createContest();
    await publish(open);
    expect(
      (
        await pgError(
          inOrg(owner, (tx) =>
            tx.update(contests).set({ name: "Changed" }).where(eq(contests.id, open)),
          ),
        )
      ).message,
    ).toMatch(/^CONTEST_LOCKED/);
    expect(
      (
        await pgError(
          inOrg(owner, (tx) =>
            tx
              .insert(contestJudges)
              .values({ organizationId: org, contestId: open, userId: judge2 }),
          ),
        )
      ).code,
    ).toBe("42501");
  });

  it("business staff without campaign access see no contests", async () => {
    await createContest();
    const seen = await withTenant(api.db, { userId: shopStaff, organizationId: org }, (tx) =>
      tx.select().from(contests),
    );
    expect(seen).toHaveLength(0);
  });
});

describe("entries, moderation, judging and results", () => {
  let contestId: string;
  let tote: string;
  let ana: { userId: string; customerId: string };
  let ben: { userId: string; customerId: string };
  let cal: { userId: string; customerId: string };
  const entries: Record<string, string> = {};

  it("players send text entries within the limit; photo contests wait for uploads", async () => {
    tote = await inOrg(owner, async (tx) => {
      const [r] = await tx
        .insert(rewards)
        .values({
          organizationId: org,
          name: "Tote bag",
          type: "physical_gift",
          status: "active",
          pointsCost: 500,
          inventoryTotal: 5,
          createdBy: owner,
        })
        .returning({ id: rewards.id });
      return r!.id;
    });
    contestId = await createContest({ name: "Best shopfront" }, [judge, judge2]);
    await inOrg(owner, (tx) =>
      tx.insert(contestPrizes).values([
        { organizationId: org, contestId, rank: 1, rewardId: tote },
        { organizationId: org, contestId, rank: 2, label: "Shout-out" },
      ]),
    );
    await publish(contestId);

    ana = await newPlayer("Ana Artist");
    ben = await newPlayer("Ben Baker");
    cal = await newPlayer("Cal Crafts");
    entries.ana = await submit(ana.userId, contestId, "Lanterns", "Paper lanterns");
    entries.ana2 = await submit(ana.userId, contestId, "Garland");
    expect((await pgError(submit(ana.userId, contestId, "Third"))).message).toMatch(/^ENTRY_LIMIT/);
    entries.ben = await submit(ben.userId, contestId, "Bread tower");
    entries.cal = await submit(cal.userId, contestId, "Knitted sign");
    expect((await pgError(submit(ana.userId, contestId, "x"))).message).toMatch(/^ENTRY_LIMIT/);
    expect((await pgError(submit(outsider, contestId, "Hello there"))).message).toMatch(
      /^NOT_A_PLAYER/,
    );

    const photo = await createContest({ kind: "photo", name: "Best photo" });
    await publish(photo);
    expect((await pgError(submit(ben.userId, photo, "Sunset"))).message).toMatch(
      /^PHOTO_UPLOADS_NOT_AVAILABLE/,
    );
  });

  it("organisers moderate; approval earns contest XP", async () => {
    await inOrg(owner, (tx) =>
      tx.execute(sql`select public.engage_save_game_settings(
        ${JSON.stringify([
          { name: "Starter", xp: 0 },
          { name: "Regular", xp: 100 },
        ])}::jsonb,
        ${JSON.stringify({ verified_visit: 10, checkpoint: 0, hunt_completed: 0, challenge_completed: 0, contest_entry: 25 })}::jsonb,
        null::int)`),
    );
    expect((await pgError(moderate(judge, entries.ana!, "approved"))).code).toBe("42501");
    expect((await pgError(moderate(owner, entries.ana2!, "rejected", "no"))).message).toMatch(
      /^REASON_REQUIRED/,
    );
    await moderate(owner, entries.ana!, "approved");
    await moderate(owner, entries.ana2!, "rejected", "Off topic for this contest");
    expect(
      (await pgError(moderate(owner, entries.ana!, "rejected", "Changed my mind"))).message,
    ).toMatch(/^ALREADY_MODERATED/);
    await moderate(owner, entries.ben!, "approved");

    const { rows } = await admin.query<{ xp: number }>(
      "select xp from public.game_players where customer_id = $1",
      [ana.customerId],
    );
    expect(rows[0]?.xp).toBe(25);
  });

  it("only assigned judges score approved entries, on every criterion", async () => {
    expect((await pgError(score(owner, entries.ana!, { idea: 5, craft: 5 }))).message).toMatch(
      /^NOT_A_JUDGE/,
    );
    expect((await pgError(score(judge, entries.ana2!, { idea: 5, craft: 5 }))).message).toMatch(
      /^ENTRY_NOT_APPROVED/,
    );
    expect((await pgError(score(judge, entries.ana!, { idea: 5 }))).message).toMatch(
      /^INVALID_SCORES/,
    );
    expect((await pgError(score(judge, entries.ana!, { idea: 11, craft: 5 }))).message).toMatch(
      /^INVALID_SCORES/,
    );
    await score(judge, entries.ana!, { idea: 2, craft: 2 });
    await score(judge, entries.ana!, { idea: 8, craft: 6 }, "Lovely");
    const { rows } = await admin.query<{ n: number }>(
      "select count(*)::int as n from public.contest_scores where entry_id = $1",
      [entries.ana],
    );
    expect(rows[0]!.n).toBe(1);
  });

  it("publishing results needs entries closed, moderated and fully scored", async () => {
    expect((await pgError(publishResults(owner, contestId))).message).toMatch(/^CONTEST_STATUS/);
    await closeEntries(contestId);
    expect((await pgError(submit(cal.userId, contestId, "Late one"))).message).toMatch(
      /^ENTRIES_CLOSED/,
    );
    expect((await pgError(publishResults(owner, contestId))).message).toMatch(/^ENTRIES_PENDING/);
    await moderate(owner, entries.cal!, "approved");
    expect((await pgError(publishResults(owner, contestId))).message).toMatch(
      /^SCORING_INCOMPLETE/,
    );
    // ana: (8*6 + 6*4) = 72 and (6*6 + 7*4) = 64 → 68.0
    await score(judge2, entries.ana!, { idea: 6, craft: 7 });
    // ben: 68.0 from both judges, entered later → ranks after ana
    await score(judge, entries.ben!, { idea: 6, craft: 8 });
    await score(judge2, entries.ben!, { idea: 8, craft: 5 });
    // cal: 50.0
    await score(judge, entries.cal!, { idea: 5, craft: 5 });
    await score(judge2, entries.cal!, { idea: 5, craft: 5 });
    expect((await pgError(publishResults(judge, contestId))).code).toBe("42501");

    const ranked = await inOrg(owner, async (tx) => {
      const r = await tx.execute<{ entry_id: string; total: string; rank: number }>(
        sql`select * from public.engage_contest_results(${contestId}::uuid) order by rank`,
      );
      return r.rows;
    });
    expect(ranked.map((r) => [r.entry_id, Number(r.total), r.rank])).toEqual([
      [entries.ana, 68, 1],
      [entries.ben, 68, 2],
      [entries.cal, 50, 3],
    ]);

    await publishResults(owner, contestId);
    const { rows: winners } = await admin.query<{
      rank: number;
      entry_id: string;
      reward_claim_id: string | null;
    }>(
      "select rank, entry_id, reward_claim_id from public.contest_winners where contest_id = $1 order by rank",
      [contestId],
    );
    expect(winners.map((w) => [w.rank, w.entry_id])).toEqual([
      [1, entries.ana],
      [2, entries.ben],
    ]);
    expect(winners[0]!.reward_claim_id).not.toBeNull();
    expect(winners[1]!.reward_claim_id).toBeNull();
    const { rows: claims } = await admin.query<{ customer_id: string; points_spent: number }>(
      "select customer_id, points_spent from public.reward_claims where id = $1",
      [winners[0]!.reward_claim_id],
    );
    expect(claims[0]).toEqual({ customer_id: ana.customerId, points_spent: 0 });

    expect((await pgError(score(judge, entries.cal!, { idea: 9, craft: 9 }))).message).toMatch(
      /^CONTEST_PUBLISHED/,
    );
    expect(
      (
        await pgError(
          inOrg(owner, (tx) =>
            tx.update(contests).set({ description: "After" }).where(eq(contests.id, contestId)),
          ),
        )
      ).message,
    ).toMatch(/^CONTEST_PUBLISHED/);
  });

  it("players see their entries and the winners, never drafts", async () => {
    await createContest({ name: "Secret draft" });
    const mine = await asUser(ana.userId, async (tx) => {
      const r = await tx.execute<{
        c: {
          name: string;
          status: string;
          myEntries: { moderation: string; rejectReason: string | null }[];
          winners: { rank: number; name: string; isYou: boolean }[] | null;
        }[];
      }>(sql`select public.engage_my_contests(${org}::uuid) as c`);
      return r.rows[0]!.c;
    });
    expect(mine.find((c) => c.name === "Secret draft")).toBeUndefined();
    const best = mine.find((c) => c.name === "Best shopfront")!;
    expect(best.status).toBe("published");
    expect(best.myEntries.map((e) => e.moderation)).toEqual(["approved", "rejected"]);
    expect(best.myEntries[1]!.rejectReason).toBe("Off topic for this contest");
    expect(best.winners).toEqual([
      expect.objectContaining({ rank: 1, isYou: true }),
      expect.objectContaining({ rank: 2, isYou: false }),
    ]);
    expect(best.winners![0]!.name).not.toContain("Artist");
  });

  it("the API role can't write entries, scores or winners directly", async () => {
    expect(
      (
        await pgError(
          inOrg(owner, (tx) =>
            tx
              .update(contestEntries)
              .set({ moderation: "approved" })
              .where(eq(contestEntries.id, entries.cal!)),
          ),
        )
      ).code,
    ).toBe("42501");
    expect(
      (
        await pgError(
          inOrg(owner, (tx) =>
            tx.execute(sql`select * from public.engage_contest_totals(${contestId}::uuid)`),
          ),
        )
      ).code,
    ).toBe("42501");
  });
});
