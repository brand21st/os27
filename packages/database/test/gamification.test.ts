import { createHash, randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  businesses,
  businessMembers,
  campaignLocations,
  campaigns,
  campaignVersions,
  achievementAwards,
  achievements,
  challenges,
  gameLevels,
  checkpoints,
  createDatabase,
  type DatabaseHandle,
  locations,
  orgMembers,
  rewards,
  type Transaction,
  withTenant,
} from "../src/index.js";

// Gamification: XP is earned by the database once per activity within the daily cap, levels hand
// out perks once, and achievements are awarded (and backfilled) under a lifecycle guard.

let admin: pg.Pool;
let api: DatabaseHandle;
let owner: string;
let staff: string;
let staff2: string;
let viewer: string;
let org: string;
let shop: string;
let cafe: string;
let checkpointShop: string;
let checkpointCafe: string;
let campaignId: string;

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
const inOrg = <T>(userId: string, fn: (tx: Transaction) => Promise<T>) =>
  withTenant(api.db, { userId, organizationId: org }, fn);
const asUser = <T>(userId: string, fn: (tx: Transaction) => Promise<T>) =>
  withTenant(api.db, { userId }, fn);

let seq = 0;
async function newPlayer(name = "Pat Player") {
  seq += 1;
  const userId = await createUser(`p${seq}@game.test`, name);
  const customerId = await asUser(userId, async (tx) => {
    const r = await tx.execute<{ customer_id: string }>(
      sql`select * from public.engage_join_campaign(${campaignId}::uuid, '{}'::text[])`,
    );
    return r.rows[0]!.customer_id;
  });
  return { userId, customerId };
}

async function visit(staffId: string, checkpointId: string, userId: string) {
  const t = randomBytes(32).toString("base64url");
  await inOrg(staffId, (tx) =>
    tx.execute(sql`select public.engage_issue_visit_token(${checkpointId}::uuid, ${sha(t)}, 60)`),
  );
  await asUser(userId, (tx) =>
    tx.execute(sql`select * from public.engage_verify_visit_with_token(${t})`),
  );
}

type Rules = Record<
  "verified_visit" | "checkpoint" | "hunt_completed" | "challenge_completed" | "contest_entry",
  number
>;
const rules = (o: Partial<Rules> = {}): Rules => ({
  verified_visit: 15,
  checkpoint: 0,
  hunt_completed: 0,
  challenge_completed: 50,
  contest_entry: 0,
  ...o,
});
type LevelIn = { id?: string; name: string; xp: number; perkRewardId?: string };

async function saveSettings(
  userId: string,
  ladder: LevelIn[],
  r: Rules = rules(),
  cap: number | null = null,
) {
  return inOrg(userId, (tx) =>
    tx.execute(
      sql`select public.engage_save_game_settings(${JSON.stringify(ladder)}::jsonb, ${JSON.stringify(r)}::jsonb, ${cap}::int)`,
    ),
  );
}

async function xpOf(customerId: string) {
  const { rows } = await admin.query<{ xp: number }>(
    "select xp from public.game_players where customer_id = $1",
    [customerId],
  );
  return rows[0]?.xp ?? 0;
}

async function levels() {
  const { rows } = await admin.query<{ id: string; name: string; xp: number }>(
    "select id, name, xp from public.game_levels where organization_id = $1 order by position",
    [org],
  );
  return rows;
}

async function unlocks(customerId: string) {
  const { rows } = await admin.query<{ level_name: string; reward_claim_id: string | null }>(
    `select u.level_name, u.reward_claim_id from public.game_level_unlocks u
     left join public.game_levels l on l.id = u.level_id
     where u.customer_id = $1 order by l.position`,
    [customerId],
  );
  return rows;
}

async function awarded(achievementId: string) {
  const { rows } = await admin.query<{ customer_id: string; xp_awarded: number }>(
    "select customer_id, xp_awarded from public.achievement_awards where achievement_id = $1",
    [achievementId],
  );
  return rows;
}

type AchievementInsert = typeof achievements.$inferInsert;
async function createAchievement(
  values: Partial<AchievementInsert> & Pick<AchievementInsert, "name" | "criterion" | "threshold">,
) {
  return inOrg(owner, async (tx) => {
    const [a] = await tx
      .insert(achievements)
      .values({
        organizationId: org,
        description: "Earn it by playing.",
        icon: "star",
        createdBy: owner,
        ...values,
      })
      .returning({ id: achievements.id });
    return a!.id;
  });
}

interface MyGame {
  xp: number;
  todayXp: number;
  dailyCap: number | null;
  level: { name: string } | null;
  nextLevel: { name: string; xp: number } | null;
  achievements: { id: string; name: string; progress: number; earnedAt: string | null }[];
}

async function myGame(userId: string) {
  return asUser(userId, async (tx) => {
    const r = await tx.execute<{ g: MyGame }>(sql`select public.engage_my_game(${org}::uuid) as g`);
    return r.rows[0]!.g;
  });
}

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  api = createDatabase({ url: inject("apiUrl"), max: 6 });
  owner = await createUser("owner@game.test", "Olivia Owner");
  staff = await createUser("staff@game.test", "Sam Staff");
  staff2 = await createUser("staff2@game.test", "Cara Cafe");
  viewer = await createUser("viewer@game.test", "Vic Viewer");

  org = await asUser(owner, async (tx) => {
    const r = await tx.execute<{ id: string }>(
      sql`select public.engage_create_organization('gm-fest', 'Game fest') as id`,
    );
    return r.rows[0]!.id;
  });

  await inOrg(owner, async (tx) => {
    const [b] = await tx
      .insert(businesses)
      .values({ organizationId: org, slug: "gm-shop", name: "Shop", status: "active" })
      .returning({ id: businesses.id });
    const [b2] = await tx
      .insert(businesses)
      .values({ organizationId: org, slug: "gm-cafe", name: "Cafe", status: "active" })
      .returning({ id: businesses.id });
    shop = b!.id;
    cafe = b2!.id;
    const [l] = await tx
      .insert(locations)
      .values({ organizationId: org, businessId: shop, name: "Shop floor" })
      .returning({ id: locations.id });
    const [l2] = await tx
      .insert(locations)
      .values({ organizationId: org, businessId: cafe, name: "Cafe corner" })
      .returning({ id: locations.id });
    await tx.insert(businessMembers).values([
      { organizationId: org, businessId: shop, userId: staff, role: "business_owner" },
      { organizationId: org, businessId: cafe, userId: staff2, role: "business_staff" },
    ]);
    await tx.insert(orgMembers).values({ organizationId: org, userId: viewer, role: "sponsor" });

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
        locationIds: [l!.id, l2!.id],
        rewards: { pointsPerAction: 5, rewardIds: [] },
        branding: { headline: "Town trail", accentColor: "#4c1d95" },
      },
    });
    await tx.insert(campaignLocations).values([
      { organizationId: org, campaignId, locationId: l!.id },
      { organizationId: org, campaignId, locationId: l2!.id },
    ]);
    const [cp] = await tx
      .insert(checkpoints)
      .values({ organizationId: org, campaignId, locationId: l!.id, name: "Shop desk", points: 5 })
      .returning({ id: checkpoints.id });
    const [cp2] = await tx
      .insert(checkpoints)
      .values({ organizationId: org, campaignId, locationId: l2!.id, name: "Cafe till", points: 5 })
      .returning({ id: checkpoints.id });
    checkpointShop = cp!.id;
    checkpointCafe = cp2!.id;
  });
});

afterAll(async () => {
  await api?.close();
  await admin?.end();
});

let tote: string;
let pat: { userId: string; customerId: string };

describe("levels and XP rules", () => {
  it("only managers save them, and refuses unavailable sources and bad ladders", async () => {
    const ladder = [
      { name: "Starter", xp: 0 },
      { name: "Regular", xp: 20 },
    ];
    expect((await pgError(saveSettings(staff, ladder))).code).toBe("42501");
    expect((await pgError(saveSettings(owner, ladder, rules({ checkpoint: 5 })))).message).toMatch(
      /^XP_SOURCE_NOT_AVAILABLE/,
    );
    const zero = rules({ verified_visit: 0, challenge_completed: 0 });
    expect((await pgError(saveSettings(owner, ladder, zero))).message).toMatch(/^INVALID_XP_RULES/);
    const flat = [
      { name: "Starter", xp: 0 },
      { name: "Regular", xp: 0 },
    ];
    expect((await pgError(saveSettings(owner, flat))).message).toMatch(/^INVALID_LEVELS/);
    const late = [
      { name: "Starter", xp: 5 },
      { name: "Regular", xp: 20 },
    ];
    expect((await pgError(saveSettings(owner, late))).message).toMatch(/game_levels_first_at_zero/);
    const ghost = [
      { name: "Starter", xp: 0 },
      { name: "Regular", xp: 20, perkRewardId: "00000000-0000-4000-8000-000000000000" },
    ];
    expect((await pgError(saveSettings(owner, ghost))).message).toMatch(/^UNKNOWN_REWARD/);
    expect(await levels()).toHaveLength(0);
  });

  it("saves levels with stable ids; sponsors can read them, business staff can't", async () => {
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
    await saveSettings(owner, [
      { name: "Starter", xp: 0 },
      { name: "Regulr", xp: 20 },
    ]);
    const first = await levels();
    await saveSettings(
      owner,
      [
        { id: first[0]!.id, name: "Starter", xp: 0 },
        { id: first[1]!.id, name: "Regular", xp: 20, perkRewardId: tote },
      ],
      rules(),
      25,
    );
    const second = await levels();
    expect(second.map((l) => l.id)).toEqual(first.map((l) => l.id));
    expect(second[1]!.name).toBe("Regular");

    expect(await inOrg(viewer, (tx) => tx.select().from(gameLevels))).toHaveLength(2);
    expect(await inOrg(staff, (tx) => tx.select().from(gameLevels))).toHaveLength(0);
  });
});

describe("earning XP", () => {
  it("pays visits once, within the daily cap, and hands out a level's perk once", async () => {
    pat = await newPlayer("Pat Player");
    await visit(staff, checkpointShop, pat.userId);
    expect(await xpOf(pat.customerId)).toBe(15);
    await visit(staff2, checkpointCafe, pat.userId);
    expect(await xpOf(pat.customerId)).toBe(25);

    const { rows: ledger } = await admin.query(
      "select source, xp, requested from public.xp_ledger where customer_id = $1 order by created_at, xp desc",
      [pat.customerId],
    );
    expect(ledger).toEqual([
      { source: "verified_visit", xp: 15, requested: 15 },
      { source: "verified_visit", xp: 10, requested: 15 },
    ]);

    const u = await unlocks(pat.customerId);
    expect(u.map((x) => x.level_name)).toEqual(["Starter", "Regular"]);
    const claim = u.find((x) => x.level_name === "Regular")!.reward_claim_id;
    expect(claim).not.toBeNull();
    const { rows: claims } = await admin.query(
      "select reward_id, points_spent from public.reward_claims where id = $1",
      [claim],
    );
    expect(claims[0]).toEqual({ reward_id: tote, points_spent: 0 });
    const { rows: events } = await admin.query(
      "select count(*)::int as n from public.domain_events where customer_id = $1 and type = 'game.level_reached'",
      [pat.customerId],
    );
    expect(events[0].n).toBe(2);
  });

  it("re-levels existing players when the ladder changes, without repeating perks", async () => {
    const [s, r] = await levels();
    await saveSettings(
      owner,
      [
        { id: s!.id, name: "Starter", xp: 0 },
        { id: r!.id, name: "Regular", xp: 20, perkRewardId: tote },
        { name: "Star", xp: 25 },
      ],
      rules(),
      null,
    );
    expect((await unlocks(pat.customerId)).map((x) => x.level_name)).toEqual([
      "Starter",
      "Regular",
      "Star",
    ]);
    const { rows } = await admin.query(
      "select count(*)::int as n from public.reward_claims where customer_id = $1",
      [pat.customerId],
    );
    expect(rows[0].n).toBe(1);
  });
});

describe("achievements", () => {
  it("refuses hunt criteria and duplicate names, and backfills people who qualify", async () => {
    const hunt = await pgError(
      createAchievement({ name: "Hunter", criterion: "checkpoints", threshold: 1 }),
    );
    expect(hunt.message).toMatch(/^CRITERION_NOT_AVAILABLE/);
    const before = await xpOf(pat.customerId);
    const first = await createAchievement({
      name: "First steps",
      criterion: "visits",
      threshold: 1,
      xp: 5,
    });
    expect(await awarded(first)).toEqual([{ customer_id: pat.customerId, xp_awarded: 5 }]);
    expect(await xpOf(pat.customerId)).toBe(before + 5);
    const dup = await pgError(
      createAchievement({ name: "FIRST steps", criterion: "visits", threshold: 2 }),
    );
    expect(dup.message).toMatch(/achievements_name_key/);
  });

  it("awards on the next qualifying visit, then freezes the goal and blocks deletion", async () => {
    const [first] = await inOrg(owner, (tx) =>
      tx.select().from(achievements).where(eq(achievements.name, "First steps")),
    );
    const sam = await newPlayer("Sam Second");
    await visit(staff, checkpointShop, sam.userId);
    expect((await awarded(first!.id)).map((a) => a.customer_id)).toContain(sam.customerId);

    const update = (set: Partial<AchievementInsert>) =>
      inOrg(owner, (tx) => tx.update(achievements).set(set).where(eq(achievements.id, first!.id)));
    expect((await pgError(update({ threshold: 3 }))).message).toMatch(/^ACHIEVEMENT_LOCKED/);
    const del = await pgError(
      inOrg(owner, (tx) => tx.delete(achievements).where(eq(achievements.id, first!.id))),
    );
    expect(del.message).toMatch(/^ACHIEVEMENT_EARNED/);
    await update({ name: "First footsteps" });
    await update({ status: "retired" });
    const { rows } = await admin.query("select retired_at from public.achievements where id = $1", [
      first!.id,
    ]);
    expect(rows[0].retired_at).not.toBeNull();
    expect((await pgError(update({ name: "Renamed" }))).message).toMatch(/^ACHIEVEMENT_RETIRED/);
    await update({ status: "active" });

    const unearned = await createAchievement({
      name: "Marathon",
      criterion: "visits",
      threshold: 50,
    });
    await inOrg(owner, (tx) => tx.delete(achievements).where(eq(achievements.id, unearned)));
  });

  it("counts completed challenges and the longest daily streak", async () => {
    const champ = await createAchievement({
      name: "Challenger",
      criterion: "challenges_completed",
      threshold: 1,
      xp: 20,
    });
    expect(await awarded(champ)).toEqual([]);
    const challengeId = await inOrg(owner, async (tx) => {
      const [c] = await tx
        .insert(challenges)
        .values({
          organizationId: org,
          name: "Find the word",
          kind: "secret_code",
          code: "LANTERN",
          goal: { kind: "secret_code", hint: "" },
          points: 10,
          createdBy: owner,
        })
        .returning({ id: challenges.id });
      await tx
        .update(challenges)
        .set({ status: "live", publishedAt: sql`now()` })
        .where(eq(challenges.id, c!.id));
      return c!.id;
    });
    const before = await xpOf(pat.customerId);
    await asUser(pat.userId, (tx) =>
      tx.execute(
        sql`select * from public.engage_attempt_challenge_code(${challengeId}::uuid, 'lantern')`,
      ),
    );
    expect(await xpOf(pat.customerId)).toBe(before + 50 + 20);
    expect(await awarded(champ)).toEqual([{ customer_id: pat.customerId, xp_awarded: 20 }]);

    await admin.query(
      "update public.visits set visit_date = visit_date - 1 where customer_id = $1 and checkpoint_id = $2",
      [pat.customerId, checkpointCafe],
    );
    const { rows } = await admin.query<{ n: number }>(
      "select public.engage_game_metric($1, $2, 'streak_days') as n",
      [org, pat.customerId],
    );
    expect(rows[0]!.n).toBe(2);
    const streak = await createAchievement({
      name: "Two days",
      criterion: "streak_days",
      threshold: 2,
    });
    expect((await awarded(streak)).map((a) => a.customer_id)).toEqual([pat.customerId]);
  });
});

describe("players and access", () => {
  it("shows players their own progress but never unearned secret badges", async () => {
    await createAchievement({
      name: "Hidden gem",
      criterion: "visits",
      threshold: 100,
      secret: true,
    });
    await createAchievement({ name: "Ten visits", criterion: "visits", threshold: 10 });
    const g = await myGame(pat.userId);
    expect(g.xp).toBe(await xpOf(pat.customerId));
    expect(g.level?.name).toBe("Star");
    expect(g.nextLevel).toBeNull();
    expect(g.achievements.map((a) => a.name)).not.toContain("Hidden gem");
    expect(g.achievements.find((a) => a.name === "Ten visits")).toMatchObject({
      progress: 2,
      earnedAt: null,
    });
    expect(g.achievements.find((a) => a.name === "Challenger")?.earnedAt).not.toBeNull();

    const stranger = await createUser("stranger@game.test", "Stranger");
    expect((await pgError(myGame(stranger))).message).toMatch(/^NOT_A_PLAYER/);
  });

  it("keeps XP, awards and levels out of the API role's direct reach", async () => {
    const denied = async (q: ReturnType<typeof sql>) =>
      (await pgError(inOrg(owner, (tx) => tx.execute(q)))).code;
    expect(
      await denied(
        sql`insert into public.xp_ledger (organization_id, customer_id, source, xp, requested, ref_key, earned_on)
            values (${org}::uuid, ${pat.customerId}::uuid, 'verified_visit', 999, 999, 'forged', current_date)`,
      ),
    ).toBe("42501");
    expect(
      await denied(
        sql`update public.game_players set xp = 9999 where organization_id = ${org}::uuid`,
      ),
    ).toBe("42501");
    expect(
      await denied(sql`update public.game_levels set xp = 1 where organization_id = ${org}::uuid`),
    ).toBe("42501");
    expect(
      await denied(
        sql`insert into public.achievement_awards (organization_id, achievement_id, customer_id)
            select organization_id, id, ${pat.customerId}::uuid from public.achievements limit 1`,
      ),
    ).toBe("42501");
    expect(
      await denied(
        sql`select public.engage_game_grant(${org}::uuid, ${pat.customerId}::uuid, 'achievement', 'x', 500)`,
      ),
    ).toBe("42501");

    const overview = await inOrg(owner, async (tx) => {
      const r = await tx.execute<{ o: { players: number; achievementsEarned: number } }>(
        sql`select public.engage_game_overview(${org}::uuid) as o`,
      );
      return r.rows[0]!.o;
    });
    expect(overview.players).toBe(2);
    expect(overview.achievementsEarned).toBeGreaterThanOrEqual(4);
    const blind = await inOrg(staff, async (tx) => {
      const r = await tx.execute<{ o: unknown }>(
        sql`select public.engage_game_overview(${org}::uuid) as o`,
      );
      return r.rows[0]!.o;
    });
    expect(blind).toBeNull();
    const peek = await pgError(inOrg(viewer, (tx) => tx.select().from(achievementAwards)));
    expect(peek.code).toBe("42501");
  });
});
