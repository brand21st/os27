import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  automationRuns,
  automationWorkflows,
  businesses,
  campaignLocations,
  campaigns,
  campaignVersions,
  createDatabase,
  type DatabaseHandle,
  locations,
  type Transaction,
  withTenant,
} from "../src/index.js";

// Automations: organisers edit workflows only while they're off; the database starts a run
// when a join is recorded, advances it straight away, parks it on waits and never lets a
// failing workflow break the join. The worker resumes waits and finds inactive customers.

let admin: pg.Pool;
let api: DatabaseHandle;
let worker: pg.Pool;
let owner: string;
let outsider: string;
let org: string;
let campaignId: string;
let otherCampaign: string;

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

let seq = 0;
async function newPlayer(campaign = campaignId) {
  seq += 1;
  const userId = await createUser(`p${seq}@auto.test`, `Player ${seq}`);
  const customerId = await asUser(userId, async (tx) => {
    const r = await tx.execute<{ customer_id: string }>(
      sql`select * from public.engage_join_campaign(${campaign}::uuid, '{}'::text[])`,
    );
    return r.rows[0]!.customer_id;
  });
  return { userId, customerId };
}

type Steps = unknown[];
async function createWorkflow(trigger: Record<string, unknown>, steps: Steps, name?: string) {
  return inOrg(owner, async (tx) => {
    const [w] = await tx
      .insert(automationWorkflows)
      .values({
        organizationId: org,
        name: name ?? `Workflow ${++seq}`,
        trigger,
        steps,
        createdBy: owner,
      })
      .returning({ id: automationWorkflows.id });
    return w!.id;
  });
}

const setStatus = (id: string, status: "active" | "paused") =>
  inOrg(owner, (tx) =>
    tx
      .update(automationWorkflows)
      .set({ status, activatedAt: sql`coalesce(activated_at, now())` })
      .where(eq(automationWorkflows.id, id)),
  );

async function runsOf(workflowId: string) {
  const { rows } = await admin.query<{
    id: string;
    customer_id: string;
    status: string;
    resume_at: Date | null;
  }>(
    "select id, customer_id, status, resume_at from public.automation_runs where workflow_id = $1 order by started_at",
    [workflowId],
  );
  return rows;
}

async function stepLog(runId: string) {
  const { rows } = await admin.query<{ step_id: string; outcome: string; detail: string }>(
    "select step_id, outcome, detail from public.automation_run_steps where run_id = $1 order by id",
    [runId],
  );
  return rows;
}

async function automationPoints(customerId: string) {
  const { rows } = await admin.query<{ n: number }>(
    "select coalesce(sum(delta), 0)::int as n from public.point_ledger where customer_id = $1 and reason = 'automation'",
    [customerId],
  );
  return rows[0]!.n;
}

async function tagsOf(customerId: string) {
  const { rows } = await admin.query<{ kind: string; name: string }>(
    "select kind, name from public.automation_customer_tags where customer_id = $1 order by kind, name",
    [customerId],
  );
  return rows;
}

const tick = async () =>
  (await worker.query<{ n: number }>("select public.engage_automation_tick(500) as n")).rows[0]!.n;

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

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  worker = new pg.Pool({ connectionString: inject("workerUrl"), max: 1 });
  api = createDatabase({ url: inject("apiUrl"), max: 6 });
  owner = await createUser("owner@auto.test", "Olivia Owner");
  outsider = await createUser("outsider@auto.test", "Oscar Out");
  org = await asUser(owner, async (tx) => {
    const r = await tx.execute<{ id: string }>(
      sql`select public.engage_create_organization('auto-fest', 'Automation fest') as id`,
    );
    return r.rows[0]!.id;
  });
  const locationId = await inOrg(owner, async (tx) => {
    const [b] = await tx
      .insert(businesses)
      .values({ organizationId: org, slug: "auto-shop", name: "Shop", status: "active" })
      .returning({ id: businesses.id });
    const [l] = await tx
      .insert(locations)
      .values({ organizationId: org, businessId: b!.id, name: "Shop floor" })
      .returning({ id: locations.id });
    return l!.id;
  });
  campaignId = await makeCampaign("Town trail", locationId);
  otherCampaign = await makeCampaign("Lantern walk", locationId);
});

afterAll(async () => {
  await api?.close();
  await admin?.end();
  await worker?.end();
});

const award = (id: string, points: number) => ({
  id,
  type: "action",
  action: { kind: "award_points", points, reason: "" },
});

describe("managing workflows", () => {
  it("only org members see them, names are unique and new ones start as drafts", async () => {
    const id = await createWorkflow({ kind: "joined_campaign", campaignId: null }, [], "Welcome");
    expect((await pgError(createWorkflow({ kind: "joined_campaign" }, [], "WELCOME"))).code).toBe(
      "23505",
    );
    const active = await pgError(
      inOrg(owner, (tx) =>
        tx.insert(automationWorkflows).values({
          organizationId: org,
          name: "Sneaky",
          status: "active",
          activatedAt: sql`now()`,
          trigger: { kind: "joined_campaign" },
        }),
      ),
    );
    expect(active.code).toBe("42501");
    const seen = await withTenant(api.db, { userId: outsider, organizationId: org }, (tx) =>
      tx.select().from(automationWorkflows).where(eq(automationWorkflows.id, id)),
    ).catch(() => []);
    expect(seen).toEqual([]);
  });

  it("can't be edited while on, and only switch draft → on ⇄ paused", async () => {
    const id = await createWorkflow({ kind: "joined_campaign", campaignId: otherCampaign }, [
      award("a", 1),
    ]);
    expect(
      (
        await pgError(
          inOrg(owner, (tx) =>
            tx
              .update(automationWorkflows)
              .set({ status: "paused" })
              .where(eq(automationWorkflows.id, id)),
          ),
        )
      ).message,
    ).toMatch(/WORKFLOW_STATUS/);
    await setStatus(id, "active");
    expect(
      (
        await pgError(
          inOrg(owner, (tx) =>
            tx.update(automationWorkflows).set({ steps: [] }).where(eq(automationWorkflows.id, id)),
          ),
        )
      ).message,
    ).toMatch(/WORKFLOW_ACTIVE/);
    await setStatus(id, "paused");
    await inOrg(owner, (tx) =>
      tx.update(automationWorkflows).set({ steps: [] }).where(eq(automationWorkflows.id, id)),
    );
  });

  it("runs, steps and tags are read-only for the API role", async () => {
    const err = await pgError(
      inOrg(owner, (tx) =>
        tx.insert(automationRuns).values({
          organizationId: org,
          workflowId: "00000000-0000-4000-8000-000000000000",
          workflowVersion: 1,
          customerId: "00000000-0000-4000-8000-000000000000",
          triggerKey: "x",
          triggerLabel: "x",
          steps: [],
          pending: [],
        }),
      ),
    );
    expect(err.code).toBe("42501");
  });
});

describe("running workflows", () => {
  it("a join starts a run that acts, branches, parks on a wait and resumes from the worker", async () => {
    const id = await createWorkflow({ kind: "joined_campaign", campaignId }, [
      award("welcome", 10),
      {
        id: "first",
        type: "branch",
        rule: { field: "verified_visits", op: "gte", value: "1" },
        yes: [{ id: "tag", type: "action", action: { kind: "assign_tag", tag: "Regular" } }],
        no: [
          {
            id: "seg",
            type: "action",
            action: { kind: "add_to_segment", segment: "First-timers" },
          },
        ],
      },
      { id: "wait", type: "wait", amount: 1, unit: "days" },
      award("later", 5),
    ]);
    await setStatus(id, "active");

    const p = await newPlayer();
    const [run] = await runsOf(id);
    expect(run).toMatchObject({ customer_id: p.customerId, status: "waiting" });
    expect(await automationPoints(p.customerId)).toBe(10);
    expect(await tagsOf(p.customerId)).toEqual([{ kind: "segment", name: "First-timers" }]);
    expect((await stepLog(run!.id)).map((s) => [s.step_id, s.outcome])).toEqual([
      ["welcome", "done"],
      ["first", "done"],
      ["seg", "done"],
      ["wait", "waiting"],
    ]);

    // Not due yet: the tick leaves it alone.
    await tick();
    expect((await runsOf(id))[0]!.status).toBe("waiting");

    await admin.query(
      "update public.automation_runs set resume_at = now() - interval '1 second' where id = $1",
      [run!.id],
    );
    expect(await tick()).toBeGreaterThanOrEqual(1);
    expect((await runsOf(id))[0]!.status).toBe("completed");
    expect(await automationPoints(p.customerId)).toBe(15);
    const log = await stepLog(run!.id);
    expect(log.find((s) => s.step_id === "wait")).toMatchObject({
      outcome: "done",
      detail: "Waited.",
    });

    // Paused workflows don't resume or start.
    await setStatus(id, "paused");
    await newPlayer();
    expect(await runsOf(id)).toHaveLength(1);
  });

  it("a condition that fails stops the run; an unavailable action fails it without breaking the join", async () => {
    const stops = await createWorkflow({ kind: "joined_campaign", campaignId: otherCampaign }, [
      {
        id: "rich",
        type: "condition",
        rule: { field: "points_balance", op: "gte", value: "100000" },
      },
      award("never", 5),
    ]);
    const fails = await createWorkflow({ kind: "joined_campaign", campaignId: otherCampaign }, [
      { id: "wa", type: "action", action: { kind: "send_whatsapp", templateId: null } },
    ]);
    await setStatus(stops, "active");
    await setStatus(fails, "active");

    const p = await newPlayer(otherCampaign);
    const { rows } = await admin.query(
      "select 1 from public.participations where customer_id = $1 and campaign_id = $2",
      [p.customerId, otherCampaign],
    );
    expect(rows).toHaveLength(1);
    expect((await runsOf(stops))[0]!.status).toBe("stopped");
    expect((await runsOf(fails))[0]!.status).toBe("failed");
    expect(await automationPoints(p.customerId)).toBe(0);
    await setStatus(stops, "paused");
    await setStatus(fails, "paused");
  });

  it("the worker starts one run per inactive spell", async () => {
    const id = await createWorkflow({ kind: "became_inactive", days: 3 }, [
      { id: "tag", type: "action", action: { kind: "assign_tag", tag: "Lapsed" } },
    ]);
    const quiet = await newPlayer();
    const busy = await newPlayer();
    await setStatus(id, "active");
    // Pretend the workflow was switched on a week ago and `quiet` was last seen 5 days ago.
    await admin.query(
      "update public.automation_workflows set activated_at = now() - interval '7 days' where id = $1",
      [id],
    );
    await admin.query(
      "update public.customers set created_at = now() - interval '5 days' where id = $1",
      [quiet.customerId],
    );
    await admin.query(
      "update public.participations set joined_at = now() - interval '5 days' where customer_id = $1",
      [quiet.customerId],
    );
    await tick();
    await tick();
    const runs = await runsOf(id);
    expect(runs.map((r) => [r.customer_id, r.status])).toEqual([[quiet.customerId, "completed"]]);
    expect(await tagsOf(quiet.customerId)).toEqual([{ kind: "tag", name: "Lapsed" }]);
    expect(await tagsOf(busy.customerId)).toEqual([]);
    await setStatus(id, "paused");
  });
});
