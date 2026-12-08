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
  challengeBusinesses,
  challengeCompletions,
  challenges,
  checkpoints,
  createDatabase,
  type DatabaseHandle,
  locations,
  orgMembers,
  rewards,
  type StoredChallengeGoal,
  type Transaction,
  withTenant,
} from "../src/index.js";

// Challenges: staff manage them under RLS and a lifecycle guard; players complete them through
// definer functions that never reveal answers or codes, and completions pay out exactly once.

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
  const userId = await createUser(`p${seq}@challenges.test`, name);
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

const quizGoal: StoredChallengeGoal = {
  kind: "quiz",
  passMark: 2,
  questions: [
    {
      id: "q1",
      prompt: "Which year did it start?",
      options: ["1990", "2001"],
      correct: 1,
    },
    {
      id: "q2",
      prompt: "How many stages are there?",
      options: ["2", "3", "4"],
      correct: 2,
    },
  ],
};

type ChallengeInsert = typeof challenges.$inferInsert;
async function createChallenge(
  values: Partial<ChallengeInsert> & Pick<ChallengeInsert, "kind" | "goal">,
  businessIds: string[] = [],
) {
  return inOrg(owner, async (tx) => {
    const [c] = await tx
      .insert(challenges)
      .values({
        organizationId: org,
        name: "Test challenge",
        points: 20,
        createdBy: owner,
        ...values,
      })
      .returning({ id: challenges.id });
    if (businessIds.length > 0) {
      await tx.insert(challengeBusinesses).values(
        businessIds.map((businessId) => ({
          organizationId: org,
          challengeId: c!.id,
          businessId,
        })),
      );
    }
    return c!.id;
  });
}

async function setStatus(id: string, status: "live" | "paused" | "ended") {
  return inOrg(owner, (tx) =>
    tx
      .update(challenges)
      .set({
        status,
        ...(status === "live" ? { publishedAt: sql`coalesce(published_at, now())` } : {}),
        ...(status === "ended" ? { endedAt: sql`now()` } : {}),
      })
      .where(eq(challenges.id, id)),
  );
}

async function balance(customerId: string) {
  const { rows } = await admin.query<{ balance: number }>(
    "select balance from public.point_wallets where customer_id = $1",
    [customerId],
  );
  return rows[0]?.balance ?? 0;
}

async function myChallenges(userId: string, business: string | null = null) {
  return asUser(userId, async (tx) => {
    const r = await tx.execute<{
      id: string;
      kind: string;
      goal: Record<string, unknown>;
      progress: number;
      completed: boolean;
      attempts_left: number | null;
    }>(sql`select * from public.engage_my_challenges(${org}::uuid, ${business}::uuid)`);
    return r.rows;
  });
}

async function quiz(userId: string, id: string, answers: number[]) {
  return asUser(userId, async (tx) => {
    const r = await tx.execute<{
      passed: boolean;
      correct: number;
      total: number;
      points_awarded: number;
      reward_claim_id: string | null;
    }>(
      sql`select * from public.engage_attempt_challenge_quiz(${id}::uuid, ${`{${answers.join(",")}}`}::int[])`,
    );
    return r.rows[0]!;
  });
}

async function code(userId: string, id: string, value: string) {
  return asUser(userId, async (tx) => {
    const r = await tx.execute<{
      passed: boolean;
      points_awarded: number;
      reward_claim_id: string | null;
    }>(sql`select * from public.engage_attempt_challenge_code(${id}::uuid, ${value})`);
    return r.rows[0]!;
  });
}

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  api = createDatabase({ url: inject("apiUrl"), max: 6 });
  owner = await createUser("owner@challenges.test", "Olivia Owner");
  staff = await createUser("staff@challenges.test", "Sam Staff");
  staff2 = await createUser("staff2@challenges.test", "Cara Cafe");
  viewer = await createUser("viewer@challenges.test", "Vic Viewer");

  org = await asUser(owner, async (tx) => {
    const r = await tx.execute<{ id: string }>(
      sql`select public.engage_create_organization('ch-fest', 'Challenge fest') as id`,
    );
    return r.rows[0]!.id;
  });

  await inOrg(owner, async (tx) => {
    const [b] = await tx
      .insert(businesses)
      .values({ organizationId: org, slug: "ch-shop", name: "Shop", status: "active" })
      .returning({ id: businesses.id });
    const [b2] = await tx
      .insert(businesses)
      .values({ organizationId: org, slug: "ch-cafe", name: "Cafe", status: "active" })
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

describe("managing challenges", () => {
  it("rejects malformed goals and challenges that pay nothing", async () => {
    const bad = await pgError(
      createChallenge({ kind: "quiz", goal: { ...quizGoal, passMark: 3 } as StoredChallengeGoal }),
    );
    expect(bad.message).toMatch(/challenges_goal_valid/);
    const free = await pgError(
      createChallenge({
        kind: "visits",
        points: 0,
        goal: { kind: "visits", visits: 1, distinctBusinesses: false, withinDays: null },
      }),
    );
    expect(free.message).toMatch(/challenges_pays_something/);
    const repeatCode = await pgError(
      createChallenge({
        kind: "secret_code",
        code: "ABCD",
        repeat: "daily",
        goal: { kind: "secret_code", hint: "" },
      }),
    );
    expect(repeatCode.message).toMatch(/challenges_code_once/);
  });

  it("only lets campaigns.manage create, and campaigns.read see", async () => {
    const id = await createChallenge({ kind: "quiz", goal: quizGoal });
    const denied = await pgError(
      inOrg(staff, (tx) =>
        tx
          .insert(challenges)
          .values({ organizationId: org, name: "Nope", kind: "quiz", goal: quizGoal, points: 5 }),
      ),
    );
    expect(denied.code).toBe("42501");
    const seen = await inOrg(viewer, (tx) =>
      tx.select({ id: challenges.id }).from(challenges).where(eq(challenges.id, id)),
    );
    expect(seen).toHaveLength(1);
    const hidden = await inOrg(staff, (tx) => tx.select({ id: challenges.id }).from(challenges));
    expect(hidden).toHaveLength(0);
  });

  it("follows the lifecycle and blocks edits while live", async () => {
    const id = await createChallenge({ kind: "quiz", goal: quizGoal });
    const skip = await pgError(setStatus(id, "paused"));
    expect(skip.message).toMatch(/^CHALLENGE_STATUS/);
    await setStatus(id, "live");
    const edit = await pgError(
      inOrg(owner, (tx) =>
        tx.update(challenges).set({ name: "Renamed" }).where(eq(challenges.id, id)),
      ),
    );
    expect(edit.message).toMatch(/^CHALLENGE_LIVE: Pause the challenge/);
    await setStatus(id, "paused");
    await inOrg(owner, (tx) =>
      tx.update(challenges).set({ name: "Renamed" }).where(eq(challenges.id, id)),
    );
    await setStatus(id, "ended");
    // Ended rows fail the update policy, so nothing changes.
    await inOrg(owner, (tx) =>
      tx.update(challenges).set({ status: "live" }).where(eq(challenges.id, id)),
    );
    const { rows } = await admin.query("select status from public.challenges where id = $1", [id]);
    expect(rows[0].status).toBe("ended");
  });

  it("keeps secret codes unique among running challenges", async () => {
    const first = await createChallenge({
      kind: "secret_code",
      code: "LANTERN",
      goal: { kind: "secret_code", hint: "Look up" },
    });
    const dup = await pgError(
      createChallenge({
        kind: "secret_code",
        code: "LANTERN",
        goal: { kind: "secret_code", hint: "" },
      }),
    );
    expect(dup.message).toMatch(/challenges_code_key/);
    await setStatus(first, "live");
    await setStatus(first, "ended");
    await createChallenge({
      kind: "secret_code",
      code: "LANTERN",
      goal: { kind: "secret_code", hint: "" },
    });
  });
});

describe("playing", () => {
  it("never shows quiz answers or codes to players, and scopes by business", async () => {
    const q = await createChallenge({ name: "Quiz shown", kind: "quiz", goal: quizGoal }, [cafe]);
    const s = await createChallenge({
      name: "Code shown",
      kind: "secret_code",
      code: "HIDDEN-1",
      goal: { kind: "secret_code", hint: "By the fountain" },
    });
    await setStatus(q, "live");
    await setStatus(s, "live");
    const p = await newPlayer();
    const all = await myChallenges(p.userId);
    const quizRow = all.find((c) => c.id === q)!;
    expect(JSON.stringify(quizRow.goal)).not.toMatch(/correct/);
    expect(quizRow.attempts_left).toBe(3);
    const codeRow = all.find((c) => c.id === s)!;
    expect(codeRow.goal).toEqual({ kind: "secret_code", hint: "By the fountain" });
    expect(JSON.stringify(codeRow)).not.toContain("HIDDEN-1");

    const atShop = await myChallenges(p.userId, shop);
    expect(atShop.map((c) => c.id)).not.toContain(q);
    expect(atShop.map((c) => c.id)).toContain(s);
  });

  it("scores quizzes, pays once and limits tries", async () => {
    const reward = await inOrg(owner, async (tx) => {
      const [r] = await tx
        .insert(rewards)
        .values({
          organizationId: org,
          name: "Tote bag",
          type: "physical_gift",
          status: "active",
          pointsCost: 500,
          inventoryTotal: 1,
          createdBy: owner,
        })
        .returning({ id: rewards.id });
      return r!.id;
    });
    const id = await createChallenge({
      kind: "quiz",
      goal: quizGoal,
      points: 30,
      rewardId: reward,
    });
    await setStatus(id, "live");

    const p = await newPlayer();
    expect(await quiz(p.userId, id, [0, 2])).toMatchObject({
      passed: false,
      correct: 1,
      total: 2,
      points_awarded: 0,
    });
    const won = await quiz(p.userId, id, [1, 2]);
    expect(won).toMatchObject({ passed: true, correct: 2, points_awarded: 30 });
    expect(won.reward_claim_id).not.toBeNull();
    expect(await balance(p.customerId)).toBe(30);
    const { rows: claim } = await admin.query(
      "select points_spent, status, token_hash from public.reward_claims where id = $1",
      [won.reward_claim_id],
    );
    expect(claim[0]).toEqual({ points_spent: 0, status: "claimed", token_hash: null });
    const again = await pgError(quiz(p.userId, id, [1, 2]));
    expect(again.message).toMatch(/^ALREADY_COMPLETED/);

    // The reward is now out of stock: the next winner still gets the points.
    const p2 = await newPlayer();
    const won2 = await quiz(p2.userId, id, [1, 2]);
    expect(won2).toMatchObject({ passed: true, points_awarded: 30, reward_claim_id: null });
    const { rows: note } = await admin.query(
      "select reward_note from public.challenge_completions where challenge_id = $1 and customer_id = $2",
      [id, p2.customerId],
    );
    expect(note[0].reward_note).toBe("out_of_stock");

    const p3 = await newPlayer();
    for (let i = 0; i < 3; i += 1) await quiz(p3.userId, id, [0, 0]);
    const out = await pgError(quiz(p3.userId, id, [1, 2]));
    expect(out.message).toMatch(/^NO_ATTEMPTS_LEFT/);
    const wrongCount = await pgError(quiz(p3.userId, id, [1]));
    expect(wrongCount.message).toMatch(/^NO_ATTEMPTS_LEFT|^INVALID_ANSWERS/);
  });

  it("accepts secret codes case-insensitively and limits wrong guesses", async () => {
    const id = await createChallenge({
      kind: "secret_code",
      code: "GOLD-42",
      points: 15,
      goal: { kind: "secret_code", hint: "" },
    });
    const p = await newPlayer();
    const closed = await pgError(code(p.userId, id, "gold-42"));
    expect(closed.message).toMatch(/^CHALLENGE_NOT_OPEN/);
    await setStatus(id, "live");
    for (let i = 0; i < 5; i += 1) expect((await code(p.userId, id, "nope")).passed).toBe(false);
    const locked = await pgError(code(p.userId, id, "gold-42"));
    expect(locked.message).toMatch(/^TOO_MANY_GUESSES/);

    const p2 = await newPlayer();
    expect(await code(p2.userId, id, " gold-42 ")).toMatchObject({
      passed: true,
      points_awarded: 15,
    });
    expect(await balance(p2.customerId)).toBe(15);
  });

  it("refuses players who haven't joined the organisation", async () => {
    const id = await createChallenge({
      kind: "secret_code",
      code: "JOINFIRST",
      goal: { kind: "secret_code", hint: "" },
    });
    await setStatus(id, "live");
    const stranger = await createUser("stranger@challenges.test", "Stan Ger");
    const e = await pgError(code(stranger, id, "JOINFIRST"));
    expect(e.message).toMatch(/^NOT_A_PLAYER/);
  });

  it("completes visit challenges from verified visits at distinct businesses", async () => {
    const id = await createChallenge({
      kind: "visits",
      points: 40,
      goal: { kind: "visits", visits: 2, distinctBusinesses: true, withinDays: 7 },
    });
    await setStatus(id, "live");
    const p = await newPlayer();
    await visit(staff, checkpointShop, p.userId);
    expect((await myChallenges(p.userId)).find((c) => c.id === id)).toMatchObject({
      progress: 1,
      completed: false,
    });
    await visit(staff2, checkpointCafe, p.userId);
    expect((await myChallenges(p.userId)).find((c) => c.id === id)).toMatchObject({
      progress: 2,
      completed: true,
    });
    // 5 + 5 checkpoint points and the challenge's 40.
    expect(await balance(p.customerId)).toBe(50);
    const { rows } = await admin.query(
      `select reason, delta from public.point_ledger where customer_id = $1 and reason = 'challenge'`,
      [p.customerId],
    );
    expect(rows).toEqual([{ reason: "challenge", delta: 40 }]);
    const { rows: events } = await admin.query(
      `select count(*)::int as n from public.domain_events where type = 'challenge.completed' and customer_id = $1`,
      [p.customerId],
    );
    expect(events[0].n).toBe(1);

    const report = await inOrg(owner, async (tx) => {
      const stats = await tx.execute(sql`select * from public.engage_challenge_stats(${id}::uuid)`);
      const steps = await tx.execute(
        sql`select * from public.engage_challenge_visit_steps(${id}::uuid)`,
      );
      return { stats: stats.rows, steps: steps.rows };
    });
    expect(report.stats).toEqual([{ started: 1, completions: 1, points_awarded: 40 }]);
    expect(report.steps).toEqual([
      { step: 1, people: 1 },
      { step: 2, people: 1 },
    ]);
    const outsider = await inOrg(staff, (tx) =>
      tx.execute(sql`select * from public.engage_challenge_stats(${id}::uuid)`),
    );
    expect(outsider.rows).toEqual([]);

    // Its goal is now frozen.
    await setStatus(id, "paused");
    const locked = await pgError(
      inOrg(owner, (tx) =>
        tx
          .update(challenges)
          .set({ goal: { kind: "visits", visits: 3, distinctBusinesses: true, withinDays: 7 } })
          .where(eq(challenges.id, id)),
      ),
    );
    expect(locked.message).toMatch(/^CHALLENGE_GOAL_LOCKED/);
  });

  it("gives the API role no way to write completions or call the payout", async () => {
    const p = await newPlayer();
    const insert = await pgError(
      inOrg(owner, (tx) =>
        tx.insert(challengeCompletions).values({
          organizationId: org,
          challengeId: "00000000-0000-0000-0000-000000000000",
          customerId: p.customerId,
          periodKey: "once",
          detail: "x",
        }),
      ),
    );
    expect(insert.code).toBe("42501");
    const call = await pgError(
      asUser(p.userId, (tx) =>
        tx.execute(
          sql`select public.engage_challenge_complete(c, ${p.customerId}::uuid, 'once', 'x') from public.challenges c limit 1`,
        ),
      ),
    );
    expect(call.code).toBe("42501");
  });
});
