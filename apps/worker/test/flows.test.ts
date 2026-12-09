import { randomBytes, createHash, createHmac } from "node:crypto";
import {
  createDatabase,
  type DatabaseHandle,
  type Transaction,
  withTenant,
} from "@engage/database";
import {
  assignVariant,
  type CustomerProfile,
  type FlowGraph,
  type SegmentDefinition,
  segmentMatches,
  treasureHuntFlow,
  validateFlow,
} from "@engage/flows";
import { sql } from "drizzle-orm";
import pg from "pg";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { type AiChooser, AiStepRunner } from "../src/ai-steps.js";
import { createWorkerApp, type WorkerApp } from "../src/app.js";
import { analyticsConsumer, flowsConsumer } from "../src/consumers.js";
import { loadEnv } from "../src/env.js";
import { FlowEngine } from "../src/flow-engine.js";
import { type MessageSender, MessageDispatcher, SendError } from "../src/messages.js";
import { WebPushSender } from "../src/push.js";
import { OtpDispatcher } from "../src/otp.js";
import { type WebhookDelivery, type WebhookOutcome, WebhookRunner } from "../src/flow-webhooks.js";
import type { RenderedMessage } from "@engage/flows";

// Campaign flows end to end on the real migrations: journeys start on join, move on verified
// visits, pay points exactly once, fire timers, stay pinned to their version and stay inside
// their organization. The Bathery Fest treasure hunt runs from registration to completion.

const log = pino({ level: "silent" });
let admin: pg.Pool;
let workerDb: pg.Pool;
let api: DatabaseHandle;
let owner: string;
let otherOwner: string;
let org: string;
let otherOrg: string;
const shops: { business: string; location: string }[] = [];
let userSeq = 0;

async function createUser(name: string): Promise<string> {
  userSeq += 1;
  const { rows } = await admin.query<{ id: string }>(
    `insert into auth.users (email, email_verified, profile)
     values ($1, true, jsonb_build_object('name', $2::text)) returning id`,
    [`flow-${process.pid}-${userSeq}@flows.test`, name],
  );
  return rows[0]!.id;
}

const inOrg = <T>(userId: string, fn: (tx: Transaction) => Promise<T>, organizationId = org) =>
  withTenant(api.db, { userId, organizationId }, fn);
const asUser = <T>(userId: string, fn: (tx: Transaction) => Promise<T>) =>
  withTenant(api.db, { userId }, fn);

interface Hunt {
  campaignId: string;
  checkpoints: string[];
}

/** A published rotating-QR campaign with one checkpoint per shop and a published flow. */
async function createHunt(name: string, graph: FlowGraph = treasureHuntFlow()): Promise<Hunt> {
  const { rows } = await admin.query<{ id: string }>(
    `insert into public.campaigns (organization_id, name, type, lifecycle, published_version,
       starts_at, ends_at, created_by, published_at)
     values ($1, $2, 'treasure_hunt', 'published', 1, now() - interval '1 hour',
       now() + interval '30 days', $3, now()) returning id`,
    [org, name, owner],
  );
  const campaignId = rows[0]!.id;
  await admin.query(
    `insert into public.campaign_versions (organization_id, campaign_id, version, config, created_by)
     values ($1, $2, 1, $3::jsonb, $4)`,
    [
      org,
      campaignId,
      JSON.stringify({
        rules: { verification: "rotating_qr", maxParticipationsPerCustomer: 5 },
        audience: {},
      }),
      owner,
    ],
  );
  const checkpoints: string[] = [];
  for (const [i, shop] of shops.entries()) {
    await admin.query(
      "insert into public.campaign_locations (organization_id, campaign_id, location_id) values ($1, $2, $3)",
      [org, campaignId, shop.location],
    );
    const cp = await admin.query<{ id: string }>(
      `insert into public.checkpoints (organization_id, campaign_id, location_id, name, points)
       values ($1, $2, $3, $4, 5) returning id`,
      [org, campaignId, shop.location, `Shop ${i + 1}`],
    );
    checkpoints.push(cp.rows[0]!.id);
  }
  await publishFlow(campaignId, graph);
  return { campaignId, checkpoints };
}

/** Saves the graph as the draft and publishes it, through the API role and RLS. */
async function publishFlow(campaignId: string, graph: FlowGraph): Promise<number> {
  const valid = validateFlow(graph, { forPublish: true });
  expect(valid.ok).toBe(true);
  return inOrg(owner, async (tx) => {
    const existing = await tx.execute<{ revision: number; published_version: number | null }>(
      sql`select revision, published_version from public.campaign_flows where campaign_id = ${campaignId}::uuid`,
    );
    const current = existing.rows[0];
    let revision = 1;
    if (!current) {
      await tx.execute(sql`insert into public.campaign_flows (organization_id, campaign_id, graph, updated_by)
        values (${org}::uuid, ${campaignId}::uuid, ${JSON.stringify(valid.graph)}::jsonb, ${owner}::uuid)`);
    } else {
      revision = current.revision + 1;
      await tx.execute(sql`update public.campaign_flows set graph = ${JSON.stringify(valid.graph)}::jsonb,
        revision = ${revision} where campaign_id = ${campaignId}::uuid`);
    }
    const version = (current?.published_version ?? 0) + 1;
    await tx.execute(sql`insert into public.campaign_flow_versions
        (organization_id, campaign_id, version, graph, draft_revision, published_by)
      values (${org}::uuid, ${campaignId}::uuid, ${version}, ${JSON.stringify(valid.graph)}::jsonb, ${revision}, ${owner}::uuid)`);
    await tx.execute(sql`update public.campaign_flows set published_version = ${version}
      where campaign_id = ${campaignId}::uuid`);
    return version;
  });
}

async function join(userId: string, campaignId: string) {
  return asUser(userId, async (tx) => {
    const r = await tx.execute<{ participation_id: string; customer_id: string }>(
      sql`select * from public.engage_join_campaign(${campaignId}::uuid, '{}'::text[])`,
    );
    return r.rows[0]!;
  });
}

async function verifyVisit(userId: string, checkpointId: string) {
  const token = randomBytes(32).toString("base64url");
  const hash = createHash("sha256").update(token, "utf8").digest("hex");
  await inOrg(owner, (tx) =>
    tx.execute(sql`select public.engage_issue_visit_token(${checkpointId}::uuid, ${hash}, 60)`),
  );
  await asUser(userId, (tx) =>
    tx.execute(sql`select * from public.engage_verify_visit_with_token(${token})`),
  );
}

async function lastEvent(type: string, customerId: string): Promise<string> {
  const { rows } = await admin.query<{ id: string }>(
    `select id from public.domain_events where type = $1 and customer_id = $2
     order by recorded_at desc, occurred_at desc limit 1`,
    [type, customerId],
  );
  return rows[0]!.id;
}

async function runOf(participationId: string) {
  const { rows } = await admin.query<{
    id: string;
    status: string;
    flow_version: number;
    revision: number;
    node: string | null;
    waiting_for: string[];
    wait_until: Date | null;
  }>(
    `select id, status, flow_version, revision, state ->> 'nodeId' as node, waiting_for, wait_until
     from public.flow_runs where participation_id = $1`,
    [participationId],
  );
  return rows[0];
}

async function balance(customerId: string): Promise<number> {
  const { rows } = await admin.query<{ balance: number }>(
    "select balance from public.point_wallets where customer_id = $1",
    [customerId],
  );
  return rows[0]?.balance ?? 0;
}

async function flowLedger(customerId: string) {
  const { rows } = await admin.query<{ delta: number; key: string }>(
    `select delta, idempotency_key as key from public.point_ledger
     where customer_id = $1 and idempotency_key like 'flow:%' order by id`,
    [customerId],
  );
  return rows;
}

/** The Postgres error message (Drizzle wraps it in `cause`). */
async function pgMessage(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const e = error as { message?: string; cause?: { message?: string } };
    return e.cause?.message ?? e.message ?? "";
  }
  return "";
}

const engine = (now?: () => Date) => new FlowEngine(workerDb, log, undefined, now);

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 3 });
  workerDb = new pg.Pool({ connectionString: inject("workerUrl"), max: 6 });
  api = createDatabase({ url: inject("apiUrl"), max: 6 });
  owner = await createUser("Fiona Flow");
  otherOwner = await createUser("Oscar Other");
  const createOrg = (userId: string, slug: string) =>
    asUser(userId, async (tx) => {
      const r = await tx.execute<{ id: string }>(
        sql`select public.engage_create_organization(${slug}, ${slug}) as id`,
      );
      return r.rows[0]!.id;
    });
  org = await createOrg(owner, `flows-${process.pid}`);
  otherOrg = await createOrg(otherOwner, `flows-other-${process.pid}`);
  for (let i = 1; i <= 5; i++) {
    const b = await admin.query<{ id: string }>(
      `insert into public.businesses (organization_id, slug, name, status)
       values ($1, $2, $3, 'active') returning id`,
      [org, `flow-shop-${i}`, `Shop ${i}`],
    );
    const l = await admin.query<{ id: string }>(
      `insert into public.locations (organization_id, business_id, name, timezone)
       values ($1, $2, $3, 'Asia/Kolkata') returning id`,
      [org, b.rows[0]!.id, `Street ${i}`],
    );
    shops.push({ business: b.rows[0]!.id, location: l.rows[0]!.id });
  }
});

afterAll(async () => {
  await api?.close();
  await workerDb?.end();
  await admin?.end();
});

describe("Bathery Fest treasure hunt journey", () => {
  it("runs from registration through every check-in to completion", async () => {
    const hunt = await createHunt("Bathery Fest hunt");
    const visitor = await createUser("Vinay Visitor");
    const joined = await join(visitor, hunt.campaignId);
    const e = engine();

    const start = await e.handleEvent(await lastEvent("participation.created", joined.customer_id));
    expect(start).toEqual({ applied: true, runs: ["applied"] });
    let run = (await runOf(joined.participation_id))!;
    expect(run).toMatchObject({
      status: "waiting",
      node: "hunt",
      flow_version: 1,
      waiting_for: ["visit.verified"],
    });
    expect(run.wait_until).not.toBeNull(); // the 72-hour deadline
    expect(await flowLedger(joined.customer_id)).toEqual([
      { delta: 10, key: `flow:${run.id}:welcome` },
    ]);

    for (const cp of hunt.checkpoints) {
      await verifyVisit(visitor, cp);
      await e.handleEvent(await lastEvent("visit.verified", joined.customer_id));
    }

    run = (await runOf(joined.participation_id))!;
    expect(run.status).toBe("completed");
    expect(run.node).toBe("complete");
    // The hunt finishes at the third shop, when the visitor has explored 3 (< 5) shops: welcome
    // 10 + finisher 100, no explorer bonus. Later visits still pay their checkpoint points and
    // don't touch the finished journey.
    expect((await flowLedger(joined.customer_id)).map((l) => l.delta)).toEqual([10, 100]);
    expect(await balance(joined.customer_id)).toBe(10 + 100 + 5 * 5);
    const explorer = await admin.query(
      "select port from public.flow_run_steps where run_id = $1 and node_id = 'explorer'",
      [run.id],
    );
    expect(explorer.rows).toEqual([{ port: "no" }]);

    const tags = await admin.query("select tag from public.customer_tags where customer_id = $1", [
      joined.customer_id,
    ]);
    expect(tags.rows).toEqual([{ tag: "festival-finisher" }]);
    const events = await admin.query<{ type: string }>(
      `select type from public.domain_events where customer_id = $1 and source = 'flow' order by type`,
      [joined.customer_id],
    );
    expect(events.rows.map((r) => r.type)).toEqual(["flow.goal_reached", "flow_run.completed"]);

    const steps = await admin.query<{ node_id: string; outcome: string }>(
      "select node_id, outcome from public.flow_run_steps where run_id = $1 order by seq",
      [run.id],
    );
    expect(steps.rows.at(0)).toEqual({ node_id: "join", outcome: "passed" });
    expect(steps.rows.at(-1)).toEqual({ node_id: "complete", outcome: "completed" });
  });

  it("takes the timeout path when the deadline passes", async () => {
    const hunt = await createHunt("Hunt with deadline");
    const visitor = await createUser("Lata Late");
    const joined = await join(visitor, hunt.campaignId);
    await engine().handleEvent(await lastEvent("participation.created", joined.customer_id));
    await verifyVisit(visitor, hunt.checkpoints[0]!);
    await engine().handleEvent(await lastEvent("visit.verified", joined.customer_id));

    // Not due yet: nothing happens.
    await admin.query(
      "update public.flow_runs set wait_until = now() + interval '1 hour' where participation_id = $1",
      [joined.participation_id],
    );
    expect(await engine().processDue()).toBe(0);

    // Deadline reached (the interpreter also checks its own clock).
    await admin.query(
      "update public.flow_runs set wait_until = now() - interval '1 second' where participation_id = $1",
      [joined.participation_id],
    );
    const later = () => new Date(Date.now() + 73 * 3_600_000);
    expect(await engine(later).processDue()).toBe(1);
    const run = (await runOf(joined.participation_id))!;
    expect(run).toMatchObject({ status: "failed", node: "late" });
    expect(await engine(later).processDue()).toBe(0);
  });
});

describe("phase 3: consent, reward unlock and thank-you", () => {
  const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({
    id,
    type,
    typeVersion: 1,
    position: { x: 0, y: 0 },
    config,
  });
  const edge = (source: string, target: string, sourcePort = "out") => ({
    id: `${source}-${sourcePort}-${target}`,
    source,
    sourcePort,
    target,
  });
  const unlockFlow = (rewardId: string): FlowGraph => ({
    schemaVersion: 1,
    nodes: [
      node("join", "trigger.customer_registered"),
      node("consent", "customer.consent", { purpose: "marketing_whatsapp" }),
      node("unlock", "reward.unlock", { rewardId }),
      node("thanks", "end.thank_you", { title: "Well done!", message: "Show this at the stall." }),
      node("plain", "end.completed"),
    ],
    edges: [
      edge("join", "consent"),
      edge("consent", "unlock", "yes"),
      edge("consent", "plain", "no"),
      edge("unlock", "thanks"),
    ],
  });
  async function createReward(name: string, extra: Record<string, unknown> = {}) {
    const cols = { type: "physical_gift", status: "active", per_customer_limit: 1, ...extra };
    const keys = Object.keys(cols);
    const { rows } = await admin.query<{ id: string }>(
      `insert into public.rewards (organization_id, name, ${keys.join(", ")})
       values ($1, $2, ${keys.map((_, i) => `$${i + 3}`).join(", ")}) returning id`,
      [org, name, ...Object.values(cols)],
    );
    return rows[0]!.id;
  }
  async function joinWithConsent(name: string, campaignId: string, consents: string[]) {
    const visitor = await createUser(name);
    const joined = await asUser(visitor, async (tx) => {
      const r = await tx.execute<{ participation_id: string; customer_id: string }>(
        sql`select * from public.engage_join_campaign(${campaignId}::uuid, ${`{${consents.join(",")}}`}::text[])`,
      );
      return r.rows[0]!;
    });
    await engine().handleEvent(await lastEvent("participation.created", joined.customer_id));
    return { visitor, ...joined };
  }
  const grants = async (customerId: string) =>
    (
      await admin.query<{
        status: string;
        reason: string | null;
        claim_status: string | null;
        points_spent: number | null;
      }>(
        `select g.status, g.reason, rc.status as claim_status, rc.points_spent
         from public.flow_reward_grants g
         join public.flow_runs r on r.id = g.run_id
         left join public.reward_claims rc on rc.id = g.claim_id
         where r.customer_id = $1`,
        [customerId],
      )
    ).rows;

  it("unlocks a free reward for consenting participants and ends on the thank-you step", async () => {
    const reward = await createReward("Free chai", { inventory_total: 1 });
    const hunt = await createHunt("Unlock hunt", unlockFlow(reward));

    const yes = await joinWithConsent("Uma Unlock", hunt.campaignId, ["marketing_whatsapp"]);
    expect(await runOf(yes.participation_id)).toMatchObject({
      status: "completed",
      node: "thanks",
    });
    expect(await grants(yes.customer_id)).toEqual([
      { status: "unlocked", reason: null, claim_status: "claimed", points_spent: 0 },
    ]);
    const stock = await admin.query("select inventory_used from public.rewards where id = $1", [
      reward,
    ]);
    expect(stock.rows).toEqual([{ inventory_used: 1 }]);
    const claimed = await admin.query<{ metadata: Record<string, unknown> }>(
      `select metadata from public.domain_events where type = 'reward.claimed' and customer_id = $1`,
      [yes.customer_id],
    );
    expect(claimed.rows[0]!.metadata).toMatchObject({
      source: "flow",
      nodeId: "unlock",
      pointsSpent: 0,
    });

    // The participant sees their own journey, with the reward.
    const mine = await asUser(yes.visitor, (tx) =>
      tx.execute<{ j: { status: string; grants: unknown[] } }>(
        sql`select public.engage_my_flow_journey(${hunt.campaignId}::uuid) as j`,
      ),
    );
    expect(mine.rows[0]!.j.status).toBe("completed");
    expect(mine.rows[0]!.j.grants).toEqual([
      { nodeId: "unlock", rewardName: "Free chai", status: "unlocked" },
    ]);

    // Out of stock: recorded as unavailable, and the journey still finishes.
    const late = await joinWithConsent("Leo Late", hunt.campaignId, ["marketing_whatsapp"]);
    expect(await runOf(late.participation_id)).toMatchObject({
      status: "completed",
      node: "thanks",
    });
    expect(await grants(late.customer_id)).toEqual([
      { status: "unavailable", reason: "out_of_stock", claim_status: null, points_spent: null },
    ]);

    // No consent: the "no" path, nothing issued.
    const no = await joinWithConsent("Nina No", hunt.campaignId, []);
    expect(await runOf(no.participation_id)).toMatchObject({ status: "completed", node: "plain" });
    expect(await grants(no.customer_id)).toEqual([]);
  });

  it("fulfils points rewards at once and never issues a reward twice for one step", async () => {
    const reward = await createReward("Bonus 40", {
      type: "points",
      points_amount: 40,
      fulfilment: "automatic",
    });
    const hunt = await createHunt("Points unlock", unlockFlow(reward));
    const p = await joinWithConsent("Pia Points", hunt.campaignId, ["marketing_whatsapp"]);
    expect(await grants(p.customer_id)).toEqual([
      { status: "unlocked", reason: null, claim_status: "redeemed", points_spent: 0 },
    ]);
    expect(await balance(p.customer_id)).toBe(40);

    // Calling the private function again for the same run and step does nothing.
    const run = (await runOf(p.participation_id))!;
    await admin.query("select public.engage_flow_unlock_reward($1, $2, $3, $4, 'unlock', $5)", [
      run.id,
      org,
      p.customer_id,
      hunt.campaignId,
      reward,
    ]);
    expect(await grants(p.customer_id)).toHaveLength(1);
    expect(await balance(p.customer_id)).toBe(40);
  });

  it("records paused rewards as unavailable and keeps unlocks and journeys private", async () => {
    const reward = await createReward("Paused gift", { status: "paused" });
    const hunt = await createHunt("Paused unlock", unlockFlow(reward));
    const p = await joinWithConsent("Paul Paused", hunt.campaignId, ["marketing_whatsapp"]);
    expect(await grants(p.customer_id)).toEqual([
      { status: "unavailable", reason: "not_active", claim_status: null, points_spent: null },
    ]);
    expect(
      await pgMessage(
        asUser(p.visitor, (tx) =>
          tx.execute(sql`select public.engage_flow_unlock_reward(gen_random_uuid(), ${org}::uuid,
            ${p.customer_id}::uuid, ${hunt.campaignId}::uuid, 'x', ${reward}::uuid)`),
        ),
      ),
    ).toMatch(/permission denied/);
    const other = await createUser("Olga Other");
    const r = await asUser(other, (tx) =>
      tx.execute<{ j: unknown }>(
        sql`select public.engage_my_flow_journey(${hunt.campaignId}::uuid) as j`,
      ),
    );
    expect(r.rows[0]!.j).toBeNull();
  });
});

describe("phase 4: messages", () => {
  const step = (id: string, type: string, config: Record<string, unknown> = {}) => ({
    id,
    type,
    typeVersion: 1,
    position: { x: 0, y: 0 },
    config,
  });
  const link = (source: string, target: string) => ({
    id: `${source}-${target}`,
    source,
    sourcePort: "out",
    target,
  });
  const messageFlow: FlowGraph = {
    schemaVersion: 1,
    nodes: [
      step("join", "trigger.customer_registered"),
      step("mail", "communication.email", {
        subject: "Hi {{name}}",
        body: "Welcome to {{campaign}}.",
      }),
      step("text", "communication.sms", { body: "See you at {{campaign}}" }),
      step("wa", "communication.whatsapp", {
        template: "fest_welcome",
        language: "en",
        variables: [],
      }),
      step("done", "end.completed"),
    ],
    edges: [link("join", "mail"), link("mail", "text"), link("text", "wa"), link("wa", "done")],
  };

  /** Records what it was asked to send; can be told to fail. */
  class RecordingSender implements MessageSender {
    readonly name = "test";
    sent: { to: string; message: RenderedMessage }[] = [];
    fail: SendError | null = null;
    send(to: string, message: RenderedMessage) {
      if (this.fail) return Promise.reject(this.fail);
      this.sent.push({ to, message });
      return Promise.resolve({ providerMessageId: `test-${this.sent.length}` });
    }
  }
  const dispatcher = (sender: MessageSender) =>
    new MessageDispatcher(workerDb, sender, log, { publicWebUrl: "https://app.engage.test" });

  async function joinWith(name: string, campaignId: string, consents: string[]) {
    const visitor = await createUser(name);
    const joined = await asUser(visitor, async (tx) => {
      const r = await tx.execute<{ participation_id: string; customer_id: string }>(
        sql`select * from public.engage_join_campaign(${campaignId}::uuid, ${`{${consents.join(",")}}`}::text[])`,
      );
      return r.rows[0]!;
    });
    await engine().handleEvent(await lastEvent("participation.created", joined.customer_id));
    return joined;
  }
  const messagesOf = async (customerId: string) =>
    (
      await admin.query<{
        node_id: string;
        status: string;
        skip_reason: string | null;
        provider: string | null;
        attempts: number;
      }>(
        `select node_id, status, skip_reason, provider, attempts from public.flow_messages
         where customer_id = $1 order by node_id`,
        [customerId],
      )
    ).rows;
  /** Leaves only this test's messages due, so batches are predictable. */
  const parkOthers = (customerId: string) =>
    admin.query(
      `update public.flow_messages set next_attempt_at = now() + interval '1 day'
       where customer_id <> $1 and status = 'queued'`,
      [customerId],
    );

  it("queues only what consent and contact details allow, and sends it with an opt-out link", async () => {
    const hunt = await createHunt("Message hunt", messageFlow);
    const asha = await joinWith("Asha Message", hunt.campaignId, ["marketing_email"]);
    expect(await runOf(asha.participation_id)).toMatchObject({ status: "completed" });
    expect(await messagesOf(asha.customer_id)).toEqual([
      { node_id: "mail", status: "queued", skip_reason: null, provider: null, attempts: 0 },
      {
        node_id: "text",
        status: "skipped",
        skip_reason: "no_consent",
        provider: null,
        attempts: 0,
      },
      { node_id: "wa", status: "skipped", skip_reason: "no_consent", provider: null, attempts: 0 },
    ]);
    // No address is stored with the message.
    const stored = await admin.query("select * from public.flow_messages where customer_id = $1", [
      asha.customer_id,
    ]);
    expect(JSON.stringify(stored.rows)).not.toContain("@flows.test");

    await parkOthers(asha.customer_id);
    const sender = new RecordingSender();
    expect(await dispatcher(sender).dispatch()).toEqual({ sent: 1, retry: 0, failed: 0 });
    expect(sender.sent).toHaveLength(1);
    const email = sender.sent[0]!;
    expect(email.to).toMatch(/@flows\.test$/);
    expect(email.message).toMatchObject({ channel: "email", subject: "Hi Asha" });
    expect(email.message.channel === "email" && email.message.text).toContain(
      "Welcome to Message hunt.",
    );
    expect(await messagesOf(asha.customer_id)).toContainEqual(
      expect.objectContaining({ node_id: "mail", status: "sent", provider: "test", attempts: 1 }),
    );
    // Nothing is due any more.
    expect(await dispatcher(sender).dispatch()).toEqual({ sent: 0, retry: 0, failed: 0 });

    // The link withdraws email consent, once; the API role can use it without signing in.
    const token =
      email.message.channel === "email" ? email.message.unsubscribeUrl.split("/u/")[1]! : "";
    // Signed out, like the API's public routes.
    const unsubscribe = (t: string) =>
      api.db.execute<{ r: Record<string, unknown> | null }>(
        sql`select public.engage_unsubscribe(${t}) as r`,
      );
    const out = await unsubscribe(token);
    expect(out.rows[0]!.r).toMatchObject({ channel: "email", alreadyOptedOut: false });
    const again = await unsubscribe(token);
    expect(again.rows[0]!.r).toMatchObject({ alreadyOptedOut: true });
    const bogus = await unsubscribe("0".repeat(64));
    expect(bogus.rows[0]!.r).toBeNull();
    const consent = await admin.query(
      `select status, source from public.consent_current where customer_id = $1 and purpose = 'marketing_email'`,
      [asha.customer_id],
    );
    expect(consent.rows).toEqual([{ status: "withdrawn", source: "unsubscribe" }]);

    // Opted-out customers are skipped in the next journey.
    const second = await createHunt("Second message hunt", messageFlow);
    const again2 = await asUser(
      (
        await admin.query<{ user_id: string }>(
          "select user_id from public.customers where id = $1",
          [asha.customer_id],
        )
      ).rows[0]!.user_id,
      async (tx) => {
        const r = await tx.execute<{ participation_id: string; customer_id: string }>(
          sql`select * from public.engage_join_campaign(${second.campaignId}::uuid, '{}'::text[])`,
        );
        return r.rows[0]!;
      },
    );
    await engine().handleEvent(await lastEvent("participation.created", again2.customer_id));
    const latest = await admin.query<{ status: string; skip_reason: string }>(
      `select m.status, m.skip_reason from public.flow_messages m join public.flow_runs r on r.id = m.run_id
       where r.participation_id = $1 and m.node_id = 'mail'`,
      [again2.participation_id],
    );
    expect(latest.rows).toEqual([{ status: "skipped", skip_reason: "opted_out" }]);
  });

  it("re-checks consent when sending, retries transient failures and stops on permanent ones", async () => {
    const hunt = await createHunt("Retry hunt", messageFlow);
    const bea = await joinWith("Bea Retry", hunt.campaignId, ["marketing_email"]);
    await parkOthers(bea.customer_id);
    const sender = new RecordingSender();

    sender.fail = new SendError("Provider timeout");
    expect(await dispatcher(sender).dispatch()).toEqual({ sent: 0, retry: 1, failed: 0 });
    expect(await messagesOf(bea.customer_id)).toContainEqual(
      expect.objectContaining({ node_id: "mail", status: "queued", attempts: 1 }),
    );
    await admin.query(
      "update public.flow_messages set next_attempt_at = now() where customer_id = $1 and node_id = 'mail'",
      [bea.customer_id],
    );
    sender.fail = new SendError("Mailbox does not exist", true);
    expect(await dispatcher(sender).dispatch()).toEqual({ sent: 0, retry: 0, failed: 1 });
    expect(await messagesOf(bea.customer_id)).toContainEqual(
      expect.objectContaining({ node_id: "mail", status: "failed", attempts: 2 }),
    );

    // Opt-out after queueing: the lease skips it instead of sending.
    const cai = await joinWith("Cai Optout", hunt.campaignId, ["marketing_email"]);
    await parkOthers(cai.customer_id);
    await admin.query(
      `insert into public.consents (organization_id, customer_id, purpose, status, source)
       values ($1, $2, 'marketing_email', 'withdrawn', 'test')`,
      [org, cai.customer_id],
    );
    sender.fail = null;
    expect(await dispatcher(sender).dispatch()).toEqual({ sent: 0, retry: 0, failed: 0 });
    expect(sender.sent).toEqual([]);
    expect(await messagesOf(cai.customer_id)).toContainEqual(
      expect.objectContaining({ node_id: "mail", status: "skipped", skip_reason: "opted_out" }),
    );
  });

  it("gives sponsors aggregate insights but not who was messaged, and keeps sending to the worker", async () => {
    const hunt = await createHunt("Insight hunt", messageFlow);
    await joinWith("Dev Insight", hunt.campaignId, ["marketing_email"]);
    await joinWith("Eli Insight", hunt.campaignId, []);
    const sponsor = await createUser("Sam Sponsor");
    await admin.query(
      "insert into public.org_members (organization_id, user_id, role) values ($1, $2, 'sponsor')",
      [org, sponsor],
    );
    const insights = await inOrg(sponsor, (tx) =>
      tx.execute<{ i: Record<string, any> }>(
        sql`select public.engage_flow_insights(${hunt.campaignId}::uuid) as i`,
      ),
    );
    const i = insights.rows[0]!.i;
    expect(i.journeys).toEqual({ total: 2, active: 0, completed: 2, failed: 0 });
    expect(i.nodes.mail.passed).toBe(2);
    expect(i.messages.mail).toMatchObject({ queued: 1, skipped: 1, sent: 0 });
    expect(i.messages.wa).toMatchObject({ skipped: 2 });

    const rows = await inOrg(sponsor, (tx) =>
      tx.execute<{ n: number }>(sql`select count(*)::int as n from public.flow_messages`),
    );
    expect(rows.rows[0]).toEqual({ n: 0 });
    // Another organization's campaign: nothing.
    const outsider = await inOrg(
      otherOwner,
      (tx) =>
        tx.execute<{ i: unknown }>(
          sql`select public.engage_flow_insights(${hunt.campaignId}::uuid) as i`,
        ),
      otherOrg,
    );
    expect(outsider.rows[0]!.i).toBeNull();
    expect(
      await pgMessage(
        inOrg(owner, (tx) =>
          tx.execute(sql`select * from public.engage_flow_claim_messages(1, 10)`),
        ),
      ),
    ).toMatch(/permission denied/);
  });
});

describe("phase 5: segments and A/B tests", () => {
  const step = (id: string, type: string, config: Record<string, unknown> = {}) => ({
    id,
    type,
    typeVersion: 1,
    position: { x: 0, y: 0 },
    config,
  });
  const link = (source: string, target: string, sourcePort = "out") => ({
    id: `${source}-${sourcePort}-${target}`,
    source,
    sourcePort,
    target,
  });

  async function createSegment(userId: string, name: string, definition: SegmentDefinition) {
    return inOrg(userId, async (tx) => {
      const r = await tx.execute<{ id: string }>(
        sql`insert into public.customer_segments (organization_id, name, definition, created_by)
            values (${org}::uuid, ${name}, ${JSON.stringify(definition)}::jsonb, ${userId}::uuid)
            returning id`,
      );
      return r.rows[0]!.id;
    });
  }

  it("routes by segment, splits stably by variant and reports both as aggregates", async () => {
    const vip = await createSegment(owner, `VIP ${process.pid}`, {
      match: "all",
      rules: [{ field: "has_tag", op: "is", value: "vip" }],
    });
    await createSegment(owner, `Rare ${process.pid}`, {
      match: "all",
      rules: [{ field: "has_tag", op: "is", value: "rare" }],
    });
    const graph: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        step("join", "trigger.customer_registered"),
        step("seg", "condition.segment", { segmentId: vip }),
        step("ab", "analytics.ab_test", {
          name: "Welcome",
          variants: [
            { label: "Short", weight: 50 },
            { label: "Long", weight: 50 },
          ],
        }),
        step("short", "end.completed"),
        step("long", "end.completed"),
        step("other", "end.completed"),
      ],
      edges: [
        link("join", "seg"),
        link("seg", "ab", "yes"),
        link("seg", "other", "no"),
        link("ab", "short", "a"),
        link("ab", "long", "b"),
      ],
    };
    const hunt = await createHunt("Segment hunt", graph);
    const e = engine();
    const people: { customer: string; participation: string; vip: boolean }[] = [];
    for (let i = 0; i < 9; i++) {
      const joined = await join(await createUser(`Seg ${i}`), hunt.campaignId);
      const isVip = i < 6;
      if (isVip) {
        await admin.query(
          `insert into public.customer_tags (organization_id, customer_id, tag, source)
           values ($1, $2, 'vip', 'test')`,
          [org, joined.customer_id],
        );
      }
      await e.handleEvent(await lastEvent("participation.created", joined.customer_id));
      people.push({
        customer: joined.customer_id,
        participation: joined.participation_id,
        vip: isVip,
      });
    }

    const counts: Record<string, number> = { a: 0, b: 0 };
    for (const p of people) {
      const run = (await runOf(p.participation))!;
      expect(run.status).toBe("completed");
      if (!p.vip) {
        expect(run.node).toBe("other");
        continue;
      }
      // The database hands the engine the customer id, so assignment is the shared stable hash.
      const expected = assignVariant(p.customer, "ab:Welcome", [50, 50]).id;
      expect(run.node).toBe(expected === "a" ? "short" : "long");
      counts[expected] = (counts[expected] ?? 0) + 1;
    }

    const insights = await inOrg(owner, (tx) =>
      tx.execute<{ i: Record<string, any> }>(
        sql`select public.engage_flow_insights(${hunt.campaignId}::uuid) as i`,
      ),
    );
    const variants = insights.rows[0]!.i.variants.ab;
    expect(variants.a?.entered ?? 0).toBe(counts.a);
    expect(variants.b?.entered ?? 0).toBe(counts.b);
    expect((variants.a?.completed ?? 0) + (variants.b?.completed ?? 0)).toBe(6);

    const sponsor = await createUser("Sia Segments");
    await admin.query(
      "insert into public.org_members (organization_id, user_id, role) values ($1, $2, 'sponsor')",
      [org, sponsor],
    );
    const bySegment = await inOrg(sponsor, (tx) =>
      tx.execute<{ i: { minGroup: number; items: Record<string, unknown>[] } }>(
        sql`select public.engage_flow_segment_insights(${hunt.campaignId}::uuid) as i`,
      ),
    );
    const items = bySegment.rows[0]!.i.items;
    expect(items.find((x) => x.segmentId === vip)).toMatchObject({
      suppressed: false,
      journeys: 6,
      completed: 6,
    });
    // Groups under five journeys never show their numbers.
    expect(items.find((x) => String(x.name).startsWith("Rare"))).toMatchObject({
      suppressed: true,
      journeys: null,
      completed: null,
    });
  });

  it("evaluates segment rules in SQL exactly like the engine", async () => {
    const now = new Date("2026-12-08T10:00:00Z");
    const definitions: SegmentDefinition[] = [
      {
        match: "all",
        rules: [
          { field: "points_balance", op: "gte", value: 50 },
          { field: "verified_visits", op: "lte", value: 3 },
        ],
      },
      {
        match: "any",
        rules: [
          { field: "has_tag", op: "is_not", value: "vip" },
          { field: "consent", op: "is", value: "marketing_email" },
        ],
      },
      {
        match: "all",
        rules: [
          { field: "last_active_days", op: "within", value: 30 },
          { field: "campaigns_joined", op: "gte", value: 2 },
        ],
      },
      { match: "any", rules: [{ field: "last_active_days", op: "not_within", value: 7 }] },
    ];
    const profiles: CustomerProfile[] = [];
    for (const points of [0, 50, 120])
      for (const visits of [0, 3, 9])
        for (const tags of [[], ["vip"]])
          for (const consents of [[], ["marketing_email"]])
            for (const lastActiveAt of [
              null,
              "2026-12-07T10:00:00Z",
              "2026-11-20T10:00:00Z",
              "2026-06-01T10:00:00Z",
            ])
              profiles.push({
                pointsBalance: points,
                verifiedVisits: visits,
                campaignsJoined: visits % 4,
                tags,
                consents,
                lastActiveAt,
              });

    const { rows } = await admin.query<{ d: number; p: number; m: boolean }>(
      `select d.ord - 1 as d, p.ord - 1 as p,
              public.engage_segment_matches(d.value, p.value, $3::timestamptz) as m
         from jsonb_array_elements($1::jsonb) with ordinality d(value, ord),
              jsonb_array_elements($2::jsonb) with ordinality p(value, ord)`,
      [JSON.stringify(definitions), JSON.stringify(profiles), now.toISOString()],
    );
    expect(rows).toHaveLength(definitions.length * profiles.length);
    const mismatches = rows.filter(
      (r) => segmentMatches(definitions[r.d]!, profiles[r.p]!, now) !== r.m,
    );
    expect(mismatches).toEqual([]);

    // Fields or operators outside the closed list never match.
    const odd = await admin.query<{ m: boolean }>(
      `select public.engage_segment_matches(
         '{"match":"any","rules":[{"field":"sql","op":"is","value":"x"},{"field":"points_balance","op":"between","value":1}]}',
         '{"pointsBalance":5,"tags":[],"consents":[]}', now()) as m`,
    );
    expect(odd.rows[0]!.m).toBe(false);
  });

  it("lets only customer managers edit segments and keeps profiles private", async () => {
    const sponsor = await createUser("Sol Sponsor");
    await admin.query(
      "insert into public.org_members (organization_id, user_id, role) values ($1, $2, 'sponsor')",
      [org, sponsor],
    );
    const id = await createSegment(owner, `Regulars ${process.pid}`, {
      match: "all",
      rules: [{ field: "verified_visits", op: "gte", value: 1 }],
    });

    const seen = await inOrg(sponsor, (tx) =>
      tx.execute<{ n: number }>(sql`select count(*)::int as n from public.customer_segments`),
    );
    expect(seen.rows[0]).toEqual({ n: 0 });
    expect(
      await pgMessage(
        createSegment(sponsor, "Sneaky", {
          match: "all",
          rules: [{ field: "points_balance", op: "gte", value: 1 }],
        }),
      ),
    ).toMatch(/row-level security/);
    const preview = await inOrg(sponsor, (tx) =>
      tx.execute<{ r: unknown }>(
        sql`select public.engage_segment_preview(${org}::uuid, '{"match":"all","rules":[{"field":"points_balance","op":"gte","value":0}]}'::jsonb) as r`,
      ),
    );
    expect(preview.rows[0]!.r).toBeNull();

    const ownerPreview = await inOrg(owner, (tx) =>
      tx.execute<{ r: { matching: number; total: number } }>(
        sql`select public.engage_segment_preview(${org}::uuid, '{"match":"all","rules":[{"field":"points_balance","op":"gte","value":0}]}'::jsonb) as r`,
      ),
    );
    expect(ownerPreview.rows[0]!.r.matching).toBe(ownerPreview.rows[0]!.r.total);
    expect(ownerPreview.rows[0]!.r.total).toBeGreaterThan(0);
    const sizes = await inOrg(owner, (tx) =>
      tx.execute<{ s: Record<string, number> }>(
        sql`select public.engage_segment_sizes(${org}::uuid) as s`,
      ),
    );
    expect(typeof sizes.rows[0]!.s[id]).toBe("number");

    // Another organization sees nothing; profiles are never callable from the app.
    const outsider = await inOrg(
      otherOwner,
      (tx) =>
        tx.execute<{ n: number }>(sql`select count(*)::int as n from public.customer_segments`),
      otherOrg,
    );
    expect(outsider.rows[0]).toEqual({ n: 0 });
    expect(
      await pgMessage(
        inOrg(owner, (tx) =>
          tx.execute(sql`select public.engage_customer_profile(${org}::uuid, gen_random_uuid())`),
        ),
      ),
    ).toMatch(/permission denied/);
    // Bad definitions are refused by the table itself.
    expect(
      await pgMessage(
        inOrg(owner, (tx) =>
          tx.execute(sql`insert into public.customer_segments (organization_id, name, definition)
            values (${org}::uuid, 'Empty', '{"match":"all","rules":[]}'::jsonb)`),
        ),
      ),
    ).toMatch(/customer_segments_definition_check/);
  });

  it("stores recommendations for managers only and records each decision", async () => {
    const hunt = await createHunt("Recommendation hunt");
    const analyst = await createUser("Ana Sponsor");
    await admin.query(
      "insert into public.org_members (organization_id, user_id, role) values ($1, $2, 'sponsor')",
      [org, analyst],
    );
    const insert = (userId: string) =>
      inOrg(userId, (tx) =>
        tx.execute<{ id: string }>(sql`insert into public.flow_recommendations
          (organization_id, campaign_id, batch_id, kind, title, evidence, action, expected_benefit,
           confidence, period_end, metrics, created_by, model)
          values (${org}::uuid, ${hunt.campaignId}::uuid, gen_random_uuid(), 'drop_off',
            'Many journeys stop at the second shop', '[{"metric":"node.hunt.failed","value":12}]',
            'Shorten the deadline reminder', 'Possibly more completions', 'low', now(),
            '{"journeys":40}', ${userId}::uuid, 'test-model') returning id`),
      );
    const rec = (await insert(owner)).rows[0]!.id;
    expect(await pgMessage(insert(analyst))).toMatch(/row-level security/);
    const visible = await inOrg(analyst, (tx) =>
      tx.execute<{ n: number }>(sql`select count(*)::int as n from public.flow_recommendations`),
    );
    expect(visible.rows[0]).toEqual({ n: 0 });

    // A decision needs a time, and the content can't be rewritten afterwards.
    expect(
      await pgMessage(
        inOrg(owner, (tx) =>
          tx.execute(
            sql`update public.flow_recommendations set status = 'applied' where id = ${rec}::uuid`,
          ),
        ),
      ),
    ).toMatch(/flow_recommendations_decision_check/);
    await inOrg(owner, (tx) =>
      tx.execute(sql`update public.flow_recommendations
        set status = 'dismissed', decided_by = ${owner}::uuid, decided_at = now()
        where id = ${rec}::uuid`),
    );
    expect(
      await pgMessage(
        inOrg(owner, (tx) =>
          tx.execute(
            sql`update public.flow_recommendations set title = 'Edited' where id = ${rec}::uuid`,
          ),
        ),
      ),
    ).toMatch(/permission denied/);
  });
});

describe("phase 6: managed segments, push and AI steps", () => {
  const step = (id: string, type: string, config: Record<string, unknown> = {}) => ({
    id,
    type,
    typeVersion: 1,
    position: { x: 0, y: 0 },
    config,
  });
  const link = (source: string, target: string, sourcePort = "out") => ({
    id: `${source}-${sourcePort}-${target}`,
    source,
    sourcePort,
    target,
  });
  const managedSegment = (name: string) =>
    inOrg(owner, async (tx) => {
      const r = await tx.execute<{ id: string }>(
        sql`insert into public.customer_segments (organization_id, name, kind, definition, created_by)
            values (${org}::uuid, ${name}, 'managed', '{}'::jsonb, ${owner}::uuid) returning id`,
      );
      return r.rows[0]!.id;
    });
  async function joinFlow(name: string, campaignId: string) {
    const visitor = await createUser(name);
    const joined = await join(visitor, campaignId);
    await engine().handleEvent(await lastEvent("participation.created", joined.customer_id));
    return { visitor, ...joined };
  }
  const members = async (segmentId: string) =>
    (
      await admin.query<{ customer_id: string }>(
        "select customer_id from public.customer_segment_members where segment_id = $1 order by customer_id",
        [segmentId],
      )
    ).rows.map((r) => r.customer_id);

  it("moves customers between managed segments and routes on the change", async () => {
    const lapsed = await managedSegment(`Lapsed ${process.pid}`);
    const vip = await managedSegment(`VIP managed ${process.pid}`);
    const archived = await managedSegment(`Old ${process.pid}`);
    await admin.query("update public.customer_segments set status = 'archived' where id = $1", [
      archived,
    ]);
    const graph: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        step("join", "trigger.customer_registered"),
        step("old", "customer.segment", { segmentId: archived }),
        step("lapse", "customer.segment", { segmentId: lapsed }),
        step("move", "automation.change_segment", { removeFrom: lapsed, addTo: vip }),
        step("check", "condition.segment", { segmentId: vip }),
        step("yes", "end.completed"),
        step("no", "end.failed", { reason: "" }),
      ],
      edges: [
        link("join", "old"),
        link("old", "lapse"),
        link("lapse", "move"),
        link("move", "check"),
        link("check", "yes", "yes"),
        link("check", "no", "no"),
      ],
    };
    const hunt = await createHunt("Segment moves", graph);
    const ravi = await joinFlow("Ravi Managed", hunt.campaignId);
    expect(await runOf(ravi.participation_id)).toMatchObject({ status: "completed", node: "yes" });
    expect(await members(vip)).toEqual([ravi.customer_id]);
    expect(await members(lapsed)).toEqual([]);
    // Archived (and other organizations') segments are never written.
    expect(await members(archived)).toEqual([]);

    // The database sees the membership too: facts, sizes, results by segment.
    const run = await runOf(ravi.participation_id);
    const facts = await admin.query<{ s: string[] }>(
      "select public.engage_flow_run_json($1::uuid) -> 'facts' -> 'segments' as s",
      [run!.id],
    );
    expect(facts.rows[0]!.s).toContain(vip);
    const sizes = await inOrg(owner, async (tx) => {
      const r = await tx.execute<{ s: Record<string, number> }>(
        sql`select public.engage_segment_sizes(${org}::uuid) as s`,
      );
      return r.rows[0]!.s;
    });
    expect(sizes[vip]).toBe(1);
    expect(sizes[lapsed]).toBe(0);

    // Members are customer data: readable in the organization only.
    const seen = await inOrg(
      otherOwner,
      (tx) => tx.execute(sql`select * from public.customer_segment_members`),
      otherOrg,
    );
    expect(seen.rows).toEqual([]);
    expect(
      await pgMessage(
        inOrg(owner, (tx) =>
          tx.execute(
            sql`delete from public.customer_segment_members where segment_id = ${vip}::uuid`,
          ),
        ),
      ),
    ).toMatch(/permission denied/);
    // A managed segment has no rules, and a rule segment needs them.
    expect(
      await pgMessage(
        admin.query(
          `insert into public.customer_segments (organization_id, name, kind, definition)
           values ($1, 'Bad managed', 'managed', '{"match":"all","rules":[]}')`,
          [org],
        ),
      ),
    ).toMatch(/customer_segments_definition_check/);
  });

  const key = (n: number) => `B${String(n).padStart(2, "0")}${"x".repeat(84)}`;
  const subscribe = (userId: string, endpoint: string, n = 1, organizationId = org) =>
    asUser(userId, (tx) =>
      tx.execute(sql`select public.engage_push_subscribe(${organizationId}::uuid, ${endpoint},
        ${key(n)}, ${"auth" + "a".repeat(18)}, 'Test browser')`),
    );

  it("sends push only to subscribed customers, drops gone browsers and honours Turn off", async () => {
    const pushFlow: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        step("join", "trigger.customer_registered"),
        step("ping", "communication.push", { title: "{{campaign}}", body: "Hi {{name}}", url: "" }),
        step("done", "end.completed"),
      ],
      edges: [link("join", "ping"), link("ping", "done")],
    };
    const warmup = await createHunt("Push warm-up");
    const hunt = await createHunt("Push hunt", pushFlow);

    // Only customers of the organization can subscribe.
    const stranger = await createUser("Sam Stranger");
    expect(await pgMessage(subscribe(stranger, "https://push.example/s"))).toMatch(
      /PUSH_NOT_A_CUSTOMER/,
    );

    const priya = await createUser("Priya Push");
    await join(priya, warmup.campaignId);
    await subscribe(priya, "https://push.example/old", 1);
    await subscribe(priya, "https://push.example/new", 2);
    const mine = await asUser(priya, (tx) =>
      tx.execute<{ organization_id: string }>(
        sql`select * from public.engage_my_push_subscriptions('https://push.example/new')`,
      ),
    );
    expect(mine.rows.map((r) => r.organization_id)).toEqual([org]);

    const noPush = await joinFlow("Nina NoPush", hunt.campaignId);
    const joined = await join(priya, hunt.campaignId);
    await engine().handleEvent(await lastEvent("participation.created", joined.customer_id));
    const status = async (customerId: string) =>
      (
        await admin.query<{ status: string; skip_reason: string | null; provider: string | null }>(
          "select status, skip_reason, provider from public.flow_messages where customer_id = $1 and channel = 'push'",
          [customerId],
        )
      ).rows[0];
    expect(await status(noPush.customer_id)).toEqual({
      status: "skipped",
      skip_reason: "no_contact",
      provider: null,
    });
    expect(await status(joined.customer_id)).toMatchObject({ status: "queued" });

    await admin.query(
      `update public.flow_messages set next_attempt_at = now() + interval '1 day'
       where customer_id <> $1 and status = 'queued'`,
      [joined.customer_id],
    );
    const calls: { endpoint: string; payload: Record<string, string> }[] = [];
    const webPush = new WebPushSender(
      { publicKey: "p".repeat(87), privateKey: "k".repeat(43), subject: "mailto:t@engage.test" },
      async (id) => {
        await workerDb.query("select public.engage_push_gone($1::uuid)", [id]);
      },
      log,
      (sub, payload) => {
        calls.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
        if (sub.endpoint.endsWith("/old")) {
          return Promise.reject(Object.assign(new Error("Gone"), { statusCode: 410 }));
        }
        return Promise.resolve({});
      },
    );
    const sent = await new MessageDispatcher(
      workerDb,
      { name: "test", send: () => Promise.reject(new SendError("not this channel", true)) },
      log,
      { publicWebUrl: "https://app.engage.test", channels: { push: webPush } },
    ).dispatch(10);
    expect(sent).toEqual({ sent: 1, retry: 0, failed: 0 });
    expect(await status(joined.customer_id)).toMatchObject({ status: "sent", provider: "webpush" });
    expect(calls.map((c) => c.endpoint).sort()).toEqual([
      "https://push.example/new",
      "https://push.example/old",
    ]);
    expect(calls[0]!.payload).toMatchObject({
      title: "Push hunt",
      body: "Hi Priya",
      url: "https://app.engage.test/me",
    });
    const subs = await admin.query<{ endpoint: string; revoke_reason: string | null }>(
      "select endpoint, revoke_reason from public.push_subscriptions where customer_id = $1 order by endpoint",
      [joined.customer_id],
    );
    expect(subs.rows).toEqual([
      { endpoint: "https://push.example/new", revoke_reason: null },
      { endpoint: "https://push.example/old", revoke_reason: "gone" },
    ]);
    // Endpoints and keys stay out of the message log.
    const stored = await admin.query("select * from public.flow_messages where customer_id = $1", [
      joined.customer_id,
    ]);
    expect(JSON.stringify(stored.rows)).not.toContain("push.example");

    // "Turn off" on the notification ends the subscriptions for that organization.
    const token = calls[0]!.payload.unsubscribeUrl!.split("/u/")[1]!;
    const off = await asUser(priya, (tx) =>
      tx.execute<{ r: { channel: string; alreadyOptedOut: boolean } }>(
        sql`select public.engage_unsubscribe(${token}) as r`,
      ),
    );
    expect(off.rows[0]!.r).toMatchObject({ channel: "push", alreadyOptedOut: false });
    const block = await admin.query<{ b: string | null }>(
      "select public.engage_flow_message_block($1, $2, 'push') as b",
      [org, joined.customer_id],
    );
    expect(block.rows[0]!.b).toBe("no_contact");

    // Subscriptions are reachable through the functions only.
    expect(
      await pgMessage(
        inOrg(owner, (tx) => tx.execute(sql`select * from public.push_subscriptions`)),
      ),
    ).toMatch(/permission denied/);
  });

  const aiFlow: FlowGraph = {
    schemaVersion: 1,
    nodes: [
      step("join", "trigger.customer_registered"),
      step("pick", "ai.decision", {
        goal: "Bring the customer back for another visit.",
        options: [
          { label: "Bonus points", description: "Extra points on the next visit." },
          { label: "Reminder", description: "" },
        ],
        fallback: "b",
        waitMinutes: 5,
      }),
      step("bonus", "end.completed"),
      step("remind", "end.failed", { reason: "" }),
    ],
    edges: [link("join", "pick"), link("pick", "bonus", "a"), link("pick", "remind", "b")],
  };

  class FakeChooser implements AiChooser {
    readonly model = "test/model";
    prompts: { system: string; user: string }[] = [];
    constructor(private readonly answer: unknown) {}
    choose(prompt: { system: string; user: string }) {
      this.prompts.push(prompt);
      return Promise.resolve({ input: this.answer, model: "test/model-1" });
    }
  }
  const decision = async (customerId: string) =>
    (
      await admin.query<{
        status: string;
        choice: string | null;
        reason: string | null;
        fallback_reason: string | null;
        facts: Record<string, unknown> | null;
      }>(
        "select status, choice, reason, fallback_reason, facts from public.flow_ai_decisions where customer_id = $1",
        [customerId],
      )
    ).rows[0];
  const resume = async (customerId: string) =>
    engine().handleEvent(await lastEvent("flow.ai_decided", customerId));

  it("lets AI steps choose only approved options, without customer details", async () => {
    const hunt = await createHunt("AI decisions", aiFlow);
    const anu = await joinFlow("Anu Decides", hunt.campaignId);
    expect(await runOf(anu.participation_id)).toMatchObject({
      status: "waiting",
      node: "pick",
      waiting_for: ["flow.ai_decided"],
    });
    expect(await decision(anu.customer_id)).toMatchObject({ status: "queued", choice: null });

    const chooser = new FakeChooser({ choice: "a", reason: "Joined recently with no visits yet." });
    const runner = (c: AiChooser | null, perOrgHour = 100) =>
      new AiStepRunner(workerDb, c, log, { perOrgHour });
    expect(await runner(chooser).run()).toEqual({ decided: 1, fallback: 0, stale: 0 });
    const asked = chooser.prompts[0]!.user;
    expect(asked).toContain("Bonus points");
    expect(asked).toContain("Bring the customer back");
    // Nothing that identifies the customer reaches the model.
    for (const secret of ["Anu", "@flows.test", anu.customer_id, anu.participation_id]) {
      expect(asked).not.toContain(secret);
    }
    const stored = await decision(anu.customer_id);
    expect(stored).toMatchObject({
      status: "decided",
      choice: "a",
      reason: "Joined recently with no visits yet.",
    });
    expect(Object.keys(stored!.facts!).sort()).toEqual([
      "businessesVisited",
      "campaignVisits",
      "campaignsJoined",
      "checkpointsVisited",
      "daysSinceJoined",
      "daysSinceLastVisit",
      "pointsBalance",
      "reachableBy",
      "segments",
      "tags",
    ]);
    await resume(anu.customer_id);
    expect(await runOf(anu.participation_id)).toMatchObject({ status: "completed", node: "bonus" });
    const logged = await admin.query<{ detail: Record<string, unknown> }>(
      `select s.detail from public.flow_run_steps s join public.flow_runs r on r.id = s.run_id
       where r.participation_id = $1 and s.node_id = 'pick' and s.outcome = 'passed'`,
      [anu.participation_id],
    );
    expect(logged.rows[0]!.detail).toMatchObject({
      by: "ai",
      option: "a",
      choice: "Bonus points",
      model: "test/model-1",
    });

    // An answer outside the options is never used: the fallback path is.
    const ben = await joinFlow("Ben Invalid", hunt.campaignId);
    await runner(new FakeChooser({ choice: "d", reason: "Made up" })).run();
    expect(await decision(ben.customer_id)).toMatchObject({
      status: "fallback",
      fallback_reason: "invalid_answer",
    });
    await resume(ben.customer_id);
    expect(await runOf(ben.participation_id)).toMatchObject({ status: "failed", node: "remind" });

    // Over the hourly budget, or with no AI configured, the fallback is used without a call.
    const cara = await joinFlow("Cara Limited", hunt.campaignId);
    const limited = new FakeChooser({ choice: "a", reason: "x" });
    await runner(limited, 1).run();
    expect(limited.prompts).toHaveLength(0);
    expect(await decision(cara.customer_id)).toMatchObject({ fallback_reason: "rate_limited" });
    const dev = await joinFlow("Dev Unset", hunt.campaignId);
    await runner(null).run();
    expect(await decision(dev.customer_id)).toMatchObject({ fallback_reason: "not_configured" });
    for (const c of [cara, dev]) {
      await resume(c.customer_id);
      expect(await runOf(c.participation_id)).toMatchObject({ status: "failed", node: "remind" });
    }

    // When the step times out first, the late request is closed and changes nothing.
    const eli = await joinFlow("Eli Late", hunt.campaignId);
    await admin.query(
      "update public.flow_runs set wait_until = now() - interval '1 second' where participation_id = $1",
      [eli.participation_id],
    );
    const later = () => new Date(Date.now() + 10 * 60_000);
    expect(await engine(later).processDue(500)).toBeGreaterThanOrEqual(1);
    expect(await runOf(eli.participation_id)).toMatchObject({ status: "failed", node: "remind" });
    const late = new FakeChooser({ choice: "a", reason: "x" });
    await runner(late).run();
    expect(late.prompts).toHaveLength(0);
    expect(await decision(eli.customer_id)).toMatchObject({ status: "expired" });

    // Results count each option, and how many of those choices the AI made.
    const insights = await inOrg(owner, async (tx) => {
      const r = await tx.execute<{ i: { ai: Record<string, Record<string, unknown>> } }>(
        sql`select public.engage_flow_insights(${hunt.campaignId}::uuid) as i`,
      );
      return r.rows[0]!.i;
    });
    expect(insights.ai.pick).toEqual({
      a: { entered: 1, completed: 1, byAi: 1 },
      b: { entered: 4, completed: 0, byAi: 0 },
    });

    // The API role can't drive AI requests or forge answers.
    expect(
      await pgMessage(
        inOrg(owner, (tx) => tx.execute(sql`select * from public.engage_flow_claim_ai(1, 60, 10)`)),
      ),
    ).toMatch(/permission denied/);
  });

  it("phase 7: AI segmentation and recommendation choose only usable segments and campaigns", async () => {
    const runner = (c: AiChooser | null) => new AiStepRunner(workerDb, c, log, { perOrgHour: 100 });
    const engaged = await managedSegment(`Engaged ${process.pid}`);
    const casual = await managedSegment(`Casual ${process.pid}`);
    const retired = await managedSegment(`Retired ${process.pid}`);
    await admin.query("update public.customer_segments set status = 'archived' where id = $1", [
      retired,
    ]);
    const sortFlow: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        step("join", "trigger.customer_registered"),
        step("sort", "ai.segmentation", {
          goal: "Group customers by how engaged they are.",
          segmentIds: [engaged, casual, retired],
          exclusive: true,
          fallback: "b",
          waitMinutes: 5,
        }),
        step("check", "condition.segment", { segmentId: engaged }),
        step("yes", "end.completed"),
        step("no", "end.failed", { reason: "" }),
      ],
      edges: [
        link("join", "sort"),
        link("sort", "check"),
        link("check", "yes", "yes"),
        link("check", "no", "no"),
      ],
    };
    const sorting = await createHunt("AI sorting", sortFlow);

    // The archived segment is never offered, so picking it is an invalid answer: fallback.
    const mia = await joinFlow("Mia Sorted", sorting.campaignId);
    const offBook = new FakeChooser({ choice: "c", reason: "Retired fits." });
    expect(await runner(offBook).run()).toEqual({ decided: 0, fallback: 1, stale: 0 });
    const asked = offBook.prompts[0]!.user;
    expect(asked).toContain(`Engaged ${process.pid}`);
    expect(asked).toContain('"alreadyMember": false');
    expect(asked).not.toContain(`Retired ${process.pid}`);
    for (const secret of ["Mia", mia.customer_id, engaged]) expect(asked).not.toContain(secret);
    await resume(mia.customer_id);
    expect(await runOf(mia.participation_id)).toMatchObject({ status: "failed", node: "no" });
    expect(await members(casual)).toEqual([mia.customer_id]);

    const noor = await joinFlow("Noor Sorted", sorting.campaignId);
    await runner(new FakeChooser({ choice: "a", reason: "Visits often." })).run();
    await resume(noor.customer_id);
    expect(await runOf(noor.participation_id)).toMatchObject({ status: "completed", node: "yes" });
    expect(await members(engaged)).toEqual([noor.customer_id]);
    expect(await members(retired)).toEqual([]);

    // Recommendation: only live campaigns of this organization are offered.
    const market = await createHunt("Night market", aiFlow);
    const draft = (
      await admin.query<{ id: string }>(
        `insert into public.campaigns (organization_id, name, type, lifecycle, created_by)
         values ($1, 'Secret draft', 'treasure_hunt', 'draft', $2) returning id`,
        [org, owner],
      )
    ).rows[0]!.id;
    const nextFlow: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        step("join", "trigger.customer_registered"),
        step("next", "ai.recommendation", {
          goal: "Recommend the campaign this customer will enjoy next.",
          campaigns: [
            { campaignId: market.campaignId, label: "Market", note: "Evening stalls." },
            { campaignId: draft, label: "Draft", note: "" },
            { campaignId: sorting.campaignId, label: "Sorting", note: "" },
          ],
          fallback: "c",
          waitMinutes: 5,
        }),
        step("market", "end.completed"),
        step("draft", "end.completed"),
        step("sorting", "end.failed", { reason: "" }),
      ],
      edges: [
        link("join", "next"),
        link("next", "market", "a"),
        link("next", "draft", "b"),
        link("next", "sorting", "c"),
      ],
    };
    const recommending = await createHunt("AI recommending", nextFlow);
    // Noor already joined the sorting campaign; the AI is told so.
    const joined = await join(noor.visitor, recommending.campaignId);
    await engine().handleEvent(await lastEvent("participation.created", joined.customer_id));
    const chooser = new FakeChooser({ choice: "a", reason: "Hasn't tried the market." });
    expect(await runner(chooser).run()).toEqual({ decided: 1, fallback: 0, stale: 0 });
    const prompt = chooser.prompts[0]!.user;
    expect(prompt).toContain('Campaign \\"Night market\\": Evening stalls.');
    expect(prompt).not.toContain("Secret draft");
    expect(prompt).toMatch(/"label": "Sorting",[^}]*"alreadyJoined": true/);
    expect(prompt).toMatch(/"label": "Market",[^}]*"alreadyJoined": false/);
    await engine().handleEvent(await lastEvent("flow.ai_decided", joined.customer_id));
    expect(await runOf(joined.participation_id)).toMatchObject({
      status: "completed",
      node: "market",
    });

    // Results include the new steps.
    const insights = await inOrg(owner, async (tx) => {
      const r = await tx.execute<{ i: { ai: Record<string, Record<string, unknown>> } }>(
        sql`select public.engage_flow_insights(${sorting.campaignId}::uuid) as i`,
      );
      return r.rows[0]!.i;
    });
    expect(insights.ai.sort).toEqual({
      a: { entered: 1, completed: 1, byAi: 1 },
      b: { entered: 1, completed: 0, byAi: 0 },
    });

    // Only the worker may read option context.
    expect(
      await pgMessage(
        inOrg(owner, (tx) =>
          tx.execute(sql`select public.engage_flow_ai_option_context(gen_random_uuid())`),
        ),
      ),
    ).toMatch(/permission denied/);
  });
});

describe("phase 8: triggers", () => {
  const step = (id: string, type: string, config: Record<string, unknown> = {}) => ({
    id,
    type,
    typeVersion: 1,
    position: { x: 0, y: 0 },
    config,
  });
  const link = (source: string, target: string) => ({
    id: `${source}-out-${target}`,
    source,
    sourcePort: "out",
    target,
  });
  /** trigger → tag "started" → completed. */
  const startFlow = (type: string, config: Record<string, unknown> = {}): FlowGraph => ({
    schemaVersion: 1,
    nodes: [
      step("start", type, config),
      step("tag", "automation.add_tag", { tag: "started" }),
      step("done", "end.completed"),
    ],
    edges: [link("start", "tag"), link("tag", "done")],
  });
  async function joinOnly(name: string, campaignId: string) {
    const visitor = await createUser(name);
    const joined = await join(visitor, campaignId);
    // Joining starts nothing when the trigger is something else.
    await engine().handleEvent(await lastEvent("participation.created", joined.customer_id));
    expect(await runOf(joined.participation_id)).toBeUndefined();
    return { visitor, ...joined };
  }
  const startManually = (
    campaignId: string,
    segmentId: string | null,
    userId = owner,
    orgId = org,
  ) =>
    inOrg(
      userId,
      async (tx) => {
        const r = await tx.execute<{ n: number }>(
          sql`select public.engage_flow_start_manually(${campaignId}::uuid, ${segmentId}::uuid) as n`,
        );
        return r.rows[0]!.n;
      },
      orgId,
    );
  const KEY = "whk_test_key_0123456789abcdef";
  const keyHash = createHash("sha256").update(KEY, "utf8").digest("hex");
  const webhook = (
    campaignId: string,
    args: {
      key?: string;
      kind?: string;
      customer?: string;
      email?: string;
      amount?: number;
      order?: string;
    },
  ) =>
    inOrg(owner, async (tx) => {
      const hash = createHash("sha256")
        .update(args.key ?? KEY, "utf8")
        .digest("hex");
      const r = await tx.execute<{ r: { status: string } }>(
        sql`select public.engage_flow_webhook(${campaignId}::uuid, ${hash}, ${args.kind ?? "start"},
          ${args.customer ?? null}::uuid, ${args.email ?? null}, ${args.amount ?? null}::numeric,
          ${"eur"}, ${args.order ?? null}) as r`,
      );
      return r.rows[0]!.r.status;
    });

  it("check-in QR scan starts the journey at the chosen checkpoint only", async () => {
    const hunt = await createHunt("Scan to start");
    await publishFlow(
      hunt.campaignId,
      startFlow("trigger.qr_scan", { checkpointIds: [hunt.checkpoints[0]] }),
    );
    const p = await joinOnly("Sana Scan", hunt.campaignId);
    await verifyVisit(p.visitor, hunt.checkpoints[1]!);
    await engine().handleEvent(await lastEvent("visit.verified", p.customer_id));
    expect(await runOf(p.participation_id)).toBeUndefined();
    await verifyVisit(p.visitor, hunt.checkpoints[0]!);
    await engine().handleEvent(await lastEvent("visit.verified", p.customer_id));
    expect(await runOf(p.participation_id)).toMatchObject({ status: "completed", node: "done" });
  });

  it("manual start queues everyone who hasn't started, or one segment, once", async () => {
    const hunt = await createHunt("Start by hand");
    await publishFlow(hunt.campaignId, startFlow("trigger.manual"));
    const a = await joinOnly("Asha Manual", hunt.campaignId);
    const b = await joinOnly("Bilal Manual", hunt.campaignId);
    const vip = await inOrg(owner, async (tx) => {
      const r = await tx.execute<{ id: string }>(
        sql`insert into public.customer_segments (organization_id, name, kind, definition, created_by)
            values (${org}::uuid, ${`Manual VIPs ${process.pid}`}, 'managed', '{}'::jsonb, ${owner}::uuid)
            returning id`,
      );
      return r.rows[0]!.id;
    });
    await admin.query(
      "insert into public.customer_segment_members (organization_id, segment_id, customer_id) values ($1, $2, $3)",
      [org, vip, a.customer_id],
    );

    expect(await startManually(hunt.campaignId, vip)).toBe(1);
    // Asking again before the worker ran doesn't queue a second start.
    expect(await startManually(hunt.campaignId, vip)).toBe(0);
    await engine().handleEvent(await lastEvent("flow.manual_start", a.customer_id));
    expect(await runOf(a.participation_id)).toMatchObject({ status: "completed" });
    expect(await runOf(b.participation_id)).toBeUndefined();

    expect(await startManually(hunt.campaignId, null)).toBe(1);
    await engine().handleEvent(await lastEvent("flow.manual_start", b.customer_id));
    expect(await runOf(b.participation_id)).toMatchObject({ status: "completed" });
    expect(await startManually(hunt.campaignId, null)).toBe(0);

    // Only for flows that start by hand, and only in the caller's organization.
    const scan = await createHunt("Not manual");
    await publishFlow(scan.campaignId, startFlow("trigger.qr_scan", { checkpointIds: [] }));
    expect(await pgMessage(startManually(scan.campaignId, null))).toMatch(/FLOW_NOT_MANUAL/);
    expect(await pgMessage(startManually(hunt.campaignId, null, otherOwner, otherOrg))).toMatch(
      /FLOW_NOT_FOUND/,
    );
  });

  it("scheduled start fires once per published version when the time has come", async () => {
    const later = await createHunt("Starts next week");
    await publishFlow(
      later.campaignId,
      startFlow("trigger.scheduled", {
        startAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        segmentId: "",
      }),
    );
    const due = await createHunt("Started an hour ago");
    await publishFlow(
      due.campaignId,
      startFlow("trigger.scheduled", {
        startAt: new Date(Date.now() - 3_600_000).toISOString(),
        segmentId: "",
      }),
    );
    const early = await joinOnly("Chen Early", due.campaignId);
    const waiting = await joinOnly("Dana Waiting", later.campaignId);
    expect(await engine().fireSchedules()).toBe(1);
    expect(await engine().fireSchedules()).toBe(0);
    await engine().handleEvent(await lastEvent("flow.scheduled_start", early.customer_id));
    expect(await runOf(early.participation_id)).toMatchObject({ status: "completed" });
    expect(await runOf(waiting.participation_id)).toBeUndefined();
    const { rows } = await admin.query(
      "select 1 from public.domain_events where type = 'flow.scheduled_start' and customer_id = $1",
      [waiting.customer_id],
    );
    expect(rows).toHaveLength(0);
  });

  it("webhook starts a participant found by email; purchases start above the minimum", async () => {
    const hooked = await createHunt("Webhook start");
    await publishFlow(hooked.campaignId, startFlow("trigger.webhook"));
    const e = await joinOnly("Esi Webhook", hooked.campaignId);
    const email = (
      await admin.query<{ email: string }>("select email from public.customers where id = $1", [
        e.customer_id,
      ])
    ).rows[0]!.email;

    expect(await webhook(hooked.campaignId, { email })).toBe("invalid_key");
    await admin.query(
      "update public.campaign_flows set webhook_key_hash = $2, webhook_key_hint = 'cdef' where campaign_id = $1",
      [hooked.campaignId, keyHash],
    );
    expect(await webhook(hooked.campaignId, { key: "wrong", email })).toBe("invalid_key");
    expect(await webhook(hooked.campaignId, { email: "nobody@example.com" })).toBe(
      "not_participant",
    );
    // Purchases are recorded whatever the trigger (phase 9); they don't start this journey.
    expect(
      await webhook(hooked.campaignId, { kind: "purchase", email, amount: 5, order: "X1" }),
    ).toBe("recorded");
    expect(await webhook(hooked.campaignId, { email: email.toUpperCase() })).toBe("started");
    expect(await webhook(hooked.campaignId, { customer: e.customer_id })).toBe("already_started");
    await engine().handleEvent(await lastEvent("flow.webhook", e.customer_id));
    expect(await runOf(e.participation_id)).toMatchObject({ status: "completed" });

    const shop = await createHunt("Purchase start");
    await publishFlow(shop.campaignId, startFlow("trigger.purchase", { minAmount: 20 }));
    await admin.query(
      "update public.campaign_flows set webhook_key_hash = $2 where campaign_id = $1",
      [shop.campaignId, keyHash],
    );
    const f = await joinOnly("Femi Purchase", shop.campaignId);
    const buy = (amount: number, order: string) =>
      webhook(shop.campaignId, { kind: "purchase", customer: f.customer_id, amount, order });
    expect(await buy(12, "A-1")).toBe("recorded");
    expect(await buy(12, "A-1")).toBe("duplicate");
    await engine().handleEvent(await lastEvent("purchase.recorded", f.customer_id));
    expect(await runOf(f.participation_id)).toBeUndefined();
    expect(await buy(25, "A-2")).toBe("recorded");
    await engine().handleEvent(await lastEvent("purchase.recorded", f.customer_id));
    expect(await runOf(f.participation_id)).toMatchObject({ status: "completed" });
    // Later purchases are still recorded (phase 9), without starting it again.
    expect(await buy(40, "A-3")).toBe("recorded");
    expect(await pgMessage(buy(Number.NaN, ""))).toMatch(/FLOW_WEBHOOK_INVALID/);

    // The worker alone opens runs and fires schedules.
    expect(
      await pgMessage(
        inOrg(owner, (tx) => tx.execute(sql`select public.engage_flow_fire_schedules(10)`)),
      ),
    ).toMatch(/permission denied/);
  });
});

describe("phase 9: rewards and codes", () => {
  const step = (id: string, type: string, config: Record<string, unknown> = {}) => ({
    id,
    type,
    typeVersion: 1,
    position: { x: 0, y: 0 },
    config,
  });
  const link = (source: string, target: string, sourcePort = "out") => ({
    id: `${source}-${sourcePort}-${target}`,
    source,
    sourcePort,
    target,
  });
  async function createReward(name: string, extra: Record<string, unknown> = {}) {
    const cols = { type: "physical_gift", status: "active", per_customer_limit: 1, ...extra };
    const keys = Object.keys(cols);
    const { rows } = await admin.query<{ id: string }>(
      `insert into public.rewards (organization_id, name, ${keys.join(", ")})
       values ($1, $2, ${keys.map((_, i) => `$${i + 3}`).join(", ")}) returning id`,
      [org, name, ...Object.values(cols)],
    );
    return rows[0]!.id;
  }
  async function joinFlow(name: string, campaignId: string, consents: string[] = []) {
    const visitor = await createUser(name);
    const joined = await asUser(visitor, async (tx) => {
      const r = await tx.execute<{ participation_id: string; customer_id: string }>(
        sql`select * from public.engage_join_campaign(${campaignId}::uuid, ${`{${consents.join(",")}}`}::text[])`,
      );
      return r.rows[0]!;
    });
    await engine().handleEvent(await lastEvent("participation.created", joined.customer_id));
    return { visitor, ...joined };
  }
  const KEY = "whk_phase9_key_0123456789";
  async function setKey(campaignId: string) {
    await admin.query(
      "update public.campaign_flows set webhook_key_hash = $2 where campaign_id = $1",
      [campaignId, createHash("sha256").update(KEY, "utf8").digest("hex")],
    );
  }
  const purchase = (
    campaignId: string,
    customer: string,
    amount: number,
    order: string,
    coupon?: string,
  ) =>
    inOrg(owner, async (tx) => {
      const hash = createHash("sha256").update(KEY, "utf8").digest("hex");
      const r = await tx.execute<{ r: { status: string; coupon?: string } }>(
        sql`select public.engage_flow_webhook(${campaignId}::uuid, ${hash}, 'purchase',
          ${customer}::uuid, null, ${amount}::numeric, 'inr', ${order}, ${coupon ?? null}) as r`,
      );
      return r.rows[0]!.r;
    });
  /** Timers are picked by the database clock: move the deadline into the past. */
  const pastDue = (participationId: string) =>
    admin.query(
      "update public.flow_runs set wait_until = now() - interval '1 second' where participation_id = $1",
      [participationId],
    );
  const grantOf = async (participationId: string, nodeId: string) =>
    (
      await admin.query<{
        status: string;
        reason: string | null;
        code: string | null;
        claim: string | null;
      }>(
        `select g.status, g.reason, rc.staff_code as code, rc.status as claim
         from public.flow_reward_grants g
         join public.flow_runs r on r.id = g.run_id
         left join public.reward_claims rc on rc.id = g.claim_id
         where r.participation_id = $1 and g.node_id = $2`,
        [participationId, nodeId],
      )
    ).rows[0];

  it("typed reward steps give only rewards of their kind", async () => {
    const coupon = await createReward("10% off", {
      type: "discount_coupon",
      discount_kind: "percent",
      discount_value: 10,
      fulfilment: "digital",
    });
    const gift = await createReward("Tote bag");
    const hunt = await createHunt("Typed rewards", {
      schemaVersion: 1,
      nodes: [
        step("join", "trigger.customer_registered"),
        step("coupon", "reward.coupon", { rewardId: coupon }),
        // A gift step pointing at a coupon: recorded as the wrong type, the journey carries on.
        step("gift", "reward.gift", { rewardId: coupon }),
        step("tote", "reward.gift", { rewardId: gift }),
        step("done", "end.completed"),
      ],
      edges: [
        link("join", "coupon"),
        link("coupon", "gift"),
        link("gift", "tote"),
        link("tote", "done"),
      ],
    });
    const p = await joinFlow("Tara Typed", hunt.campaignId);
    expect(await runOf(p.participation_id)).toMatchObject({ status: "completed" });
    expect(await grantOf(p.participation_id, "coupon")).toMatchObject({
      status: "unlocked",
      claim: "claimed",
    });
    expect(await grantOf(p.participation_id, "gift")).toMatchObject({
      status: "unavailable",
      reason: "wrong_type",
    });
    expect(await grantOf(p.participation_id, "tote")).toMatchObject({ status: "unlocked" });
  });

  it("prize redemption carries on when the journey's reward is redeemed, by staff or a reported purchase", async () => {
    const prize = await createReward("Festival mug", { fulfilment: "digital" });
    const coupon = await createReward("Rs 50 off", {
      type: "discount_coupon",
      discount_kind: "amount",
      discount_value: 50,
      min_spend: 200,
      fulfilment: "digital",
    });
    const flow = (rewardType: string, rewardId: string): FlowGraph => ({
      schemaVersion: 1,
      nodes: [
        step("join", "trigger.customer_registered"),
        step("give", rewardType, { rewardId }),
        step("collect", "reward.prize_redemption", { rewardId, timeoutHours: 24 }),
        step("thanks", "end.completed"),
        step("missed", "end.failed", { reason: "not collected" }),
      ],
      edges: [
        link("join", "give"),
        link("give", "collect"),
        link("collect", "thanks", "redeemed"),
        link("collect", "missed", "not_redeemed"),
      ],
    });

    // Staff redeem the mug at the counter; the event has no campaign but finds the journey.
    const mugs = await createHunt("Collect your mug", flow("reward.gift", prize));
    const m = await joinFlow("Mira Mug", mugs.campaignId);
    expect(await runOf(m.participation_id)).toMatchObject({
      status: "waiting",
      node: "collect",
      waiting_for: ["reward.redeemed"],
    });
    const code = (await grantOf(m.participation_id, "give"))!.code!;
    await inOrg(owner, (tx) =>
      tx.execute(sql`select * from public.engage_redeem_reward(null, ${code}, null)`),
    );
    await engine().handleEvent(await lastEvent("reward.redeemed", m.customer_id));
    expect(await runOf(m.participation_id)).toMatchObject({ status: "completed", node: "thanks" });

    // A coupon redeemed by the till with a reported purchase, once it meets the minimum spend.
    const deals = await createHunt("Use your coupon", flow("reward.discount", coupon));
    await setKey(deals.campaignId);
    const d = await joinFlow("Dev Deal", deals.campaignId);
    const dealCode = (await grantOf(d.participation_id, "give"))!.code!;
    expect(
      await purchase(deals.campaignId, d.customer_id, 150, "T-1", dealCode.toLowerCase()),
    ).toEqual({
      status: "recorded",
      coupon: "below_min_spend",
    });
    expect(await purchase(deals.campaignId, d.customer_id, 250, "T-2", "ZZZZZZ")).toEqual({
      status: "recorded",
      coupon: "not_found",
    });
    expect(await purchase(deals.campaignId, d.customer_id, 250, "T-3", dealCode)).toEqual({
      status: "recorded",
      coupon: "redeemed",
    });
    expect(await grantOf(d.participation_id, "give")).toMatchObject({ claim: "redeemed" });
    await engine().handleEvent(await lastEvent("reward.redeemed", d.customer_id));
    expect(await runOf(d.participation_id)).toMatchObject({ status: "completed", node: "thanks" });
    // Used once only.
    expect(await purchase(deals.campaignId, d.customer_id, 250, "T-4", dealCode)).toEqual({
      status: "recorded",
      coupon: "not_found",
    });
    expect(await pgMessage(purchase(deals.campaignId, d.customer_id, 250, "T-5", "bad!"))).toMatch(
      /FLOW_WEBHOOK_INVALID/,
    );

    // Nobody redeems it: "Not redeemed" when the time runs out.
    const n = await joinFlow("Nell Never", mugs.campaignId);
    await pastDue(n.participation_id);
    await engine(() => new Date(Date.now() + 25 * 3_600_000)).processDue();
    expect(await runOf(n.participation_id)).toMatchObject({ status: "failed", node: "missed" });
  });

  it("generates a code once per journey and fills {{code}} in messages", async () => {
    const hunt = await createHunt("Codes", {
      schemaVersion: 1,
      nodes: [
        step("join", "trigger.customer_registered"),
        step("code", "automation.unique_code", { prefix: "FEST" }),
        step("mail", "communication.email", {
          subject: "Your code {{code}}",
          body: "Hi {{name}}, show {{ code }} at the stall.",
        }),
        step("done", "end.completed"),
      ],
      edges: [link("join", "code"), link("code", "mail"), link("mail", "done")],
    });
    const a = await joinFlow("Cody Code", hunt.campaignId, ["marketing_email"]);
    const b = await joinFlow("Cara Code", hunt.campaignId, ["marketing_email"]);
    const codes = await admin.query<{ customer_id: string; code: string }>(
      "select customer_id, code from public.flow_codes where campaign_id = $1",
      [hunt.campaignId],
    );
    expect(codes.rows).toHaveLength(2);
    for (const r of codes.rows) expect(r.code).toMatch(/^FEST-[A-HJ-NP-Z2-9]{8}$/);
    const mine = codes.rows.find((r) => r.customer_id === a.customer_id)!.code;
    expect(mine).not.toBe(codes.rows.find((r) => r.customer_id === b.customer_id)!.code);

    const msg = await admin.query<{ content: { subject: string; body: string } }>(
      `select m.content from public.flow_messages m join public.flow_runs r on r.id = m.run_id
       where r.participation_id = $1`,
      [a.participation_id],
    );
    expect(msg.rows[0]!.content.subject).toBe(`Your code ${mine}`);
    expect(msg.rows[0]!.content.body).toBe(`Hi {{name}}, show ${mine} at the stall.`);

    // The participant sees their code; the step never creates a second one.
    const journey = await asUser(a.visitor, (tx) =>
      tx.execute<{ j: { codes: unknown[] } }>(
        sql`select public.engage_my_flow_journey(${hunt.campaignId}::uuid) as j`,
      ),
    );
    expect(journey.rows[0]!.j.codes).toEqual([{ nodeId: "code", code: mine }]);
    const run = (await runOf(a.participation_id))!;
    await admin.query("select public.engage_flow_generate_code($1, $2, $3, $4, 'code', 'X')", [
      run.id,
      org,
      a.customer_id,
      hunt.campaignId,
    ]);
    const again = await admin.query("select 1 from public.flow_codes where run_id = $1", [run.id]);
    expect(again.rows).toHaveLength(1);
    expect(
      await pgMessage(
        inOrg(owner, (tx) =>
          tx.execute(sql`select public.engage_flow_generate_code(${run.id}::uuid, ${org}::uuid,
            ${a.customer_id}::uuid, ${hunt.campaignId}::uuid, 'other', '')`),
        ),
      ),
    ).toMatch(/permission denied/);
  });

  it("waits for a purchase, records its revenue and reports it in insights", async () => {
    const hunt = await createHunt("Buy something", {
      schemaVersion: 1,
      nodes: [
        step("join", "trigger.customer_registered"),
        step("buy", "condition.purchase_status", { minPurchases: 1, waitHours: 48 }),
        step("rev", "analytics.revenue", { source: "purchase", amount: 0, currency: "INR" }),
        step("bonus", "analytics.revenue", { source: "fixed", amount: 100, currency: "INR" }),
        step("done", "end.completed"),
        step("none", "end.failed", { reason: "no purchase" }),
      ],
      edges: [
        link("join", "buy"),
        link("buy", "rev", "yes"),
        link("buy", "none", "no"),
        link("rev", "bonus"),
        link("bonus", "done"),
      ],
    });
    await setKey(hunt.campaignId);
    const p = await joinFlow("Pooja Purchase", hunt.campaignId);
    expect(await runOf(p.participation_id)).toMatchObject({
      status: "waiting",
      node: "buy",
      waiting_for: ["purchase.recorded"],
    });
    expect(await purchase(hunt.campaignId, p.customer_id, 349.5, "R-1")).toEqual({
      status: "recorded",
    });
    await engine().handleEvent(await lastEvent("purchase.recorded", p.customer_id));
    expect(await runOf(p.participation_id)).toMatchObject({ status: "completed", node: "done" });

    const q = await joinFlow("Quinn Quiet", hunt.campaignId);
    await pastDue(q.participation_id);
    await engine(() => new Date(Date.now() + 49 * 3_600_000)).processDue();
    expect(await runOf(q.participation_id)).toMatchObject({ status: "failed", node: "none" });

    const insights = await inOrg(owner, (tx) =>
      tx.execute<{ i: { revenue: unknown[]; nodes: Record<string, unknown> } }>(
        sql`select public.engage_flow_insights(${hunt.campaignId}::uuid) as i`,
      ),
    );
    expect(insights.rows[0]!.i.revenue).toEqual([{ currency: "INR", amount: 449.5, journeys: 1 }]);
    // A replayed step never records the revenue twice.
    const revenue = await admin.query(
      "select metadata from public.domain_events where type = 'flow.revenue' and customer_id = $1",
      [p.customer_id],
    );
    expect(revenue.rows).toHaveLength(2);
    expect(
      revenue.rows.map((r) => (r.metadata as { orderId?: string }).orderId ?? null).sort(),
    ).toEqual(["R-1", null]);
  });
});

describe("phase 10: automation and outputs", () => {
  const step = (id: string, type: string, config: Record<string, unknown> = {}) => ({
    id,
    type,
    typeVersion: 1,
    position: { x: 0, y: 0 },
    config,
  });
  const link = (source: string, target: string, sourcePort = "out") => ({
    id: `${source}-${sourcePort}-${target}`,
    source,
    sourcePort,
    target,
  });
  async function joinFlow(name: string, campaignId: string) {
    const visitor = await createUser(name);
    const joined = await join(visitor, campaignId);
    await engine().handleEvent(await lastEvent("participation.created", joined.customer_id));
    return { visitor, ...joined };
  }
  const SECRET = `whsec_${"k".repeat(20)}${randomBytes(15).toString("hex")}`;
  const hookFlow: FlowGraph = {
    schemaVersion: 1,
    nodes: [
      step("start", "trigger.customer_registered"),
      step("hook", "automation.webhook_request", {
        url: "https://hooks.example.com/engage?src=fest",
        event: "journey.joined",
        includeContact: false,
        timeoutMinutes: 10,
      }),
      step("done", "end.completed"),
      step("other", "end.failed", { reason: "" }),
    ],
    edges: [
      link("start", "hook"),
      link("hook", "done", "delivered"),
      link("hook", "other", "failed"),
    ],
  };
  const requestOf = async (customerId: string) =>
    (
      await admin.query<{
        id: string;
        status: string;
        attempts: number;
        response_status: number | null;
        last_error: string | null;
      }>(
        "select id, status, attempts, response_status, last_error from public.flow_webhook_requests where customer_id = $1",
        [customerId],
      )
    ).rows[0];
  const resume = async (customerId: string) =>
    engine().handleEvent(await lastEvent("flow.webhook_done", customerId));

  it("sends signed webhook requests, retries failures and resumes the journey", async () => {
    const hunt = await createHunt("Outgoing webhooks", hookFlow);
    const sent: WebhookDelivery[] = [];
    let answer: WebhookOutcome = { ok: true, status: 204 };
    const runner = new WebhookRunner(
      workerDb,
      async (d) => {
        sent.push(d);
        return answer;
      },
      log,
      { timeoutMs: 1000 },
    );

    // Without a signing secret the call fails at once and the journey takes "Failed".
    const first = await joinFlow("Hari Hook", hunt.campaignId);
    expect(await runOf(first.participation_id)).toMatchObject({
      status: "waiting",
      node: "hook",
      waiting_for: ["flow.webhook_done"],
    });
    expect(await runner.run()).toEqual({ delivered: 0, failed: 0, retry: 0, stale: 0 });
    expect(sent).toHaveLength(0);
    expect(await requestOf(first.customer_id)).toMatchObject({
      status: "failed",
      last_error: "no_secret",
    });
    await resume(first.customer_id);
    expect(await runOf(first.participation_id)).toMatchObject({ status: "failed", node: "other" });

    // The secret is created through the API role and never readable again.
    const created = await inOrg(owner, (tx) =>
      tx.execute<{ s: { configured: boolean; hint: string } }>(
        sql`select public.engage_flow_rotate_signing_secret(${hunt.campaignId}::uuid, ${SECRET}) as s`,
      ),
    );
    expect(created.rows[0]!.s).toMatchObject({ configured: true, hint: SECRET.slice(-4) });
    const info = await inOrg(owner, (tx) =>
      tx.execute<{ s: Record<string, unknown> }>(
        sql`select public.engage_flow_signing_secret(${hunt.campaignId}::uuid) as s`,
      ),
    );
    expect(info.rows[0]!.s).toMatchObject({ configured: true, hint: SECRET.slice(-4) });
    expect(JSON.stringify(info.rows[0]!.s)).not.toContain(SECRET);
    expect(
      await pgMessage(
        inOrg(owner, (tx) => tx.execute(sql`select secret from public.flow_signing_secrets`)),
      ),
    ).toMatch(/permission denied/);
    // Other organizations can't see or replace it.
    const foreign = await inOrg(
      otherOwner,
      (tx) =>
        tx.execute<{ s: unknown }>(
          sql`select public.engage_flow_rotate_signing_secret(${hunt.campaignId}::uuid, ${SECRET}) as s`,
        ),
      otherOrg,
    );
    expect(foreign.rows[0]!.s).toBeNull();

    // A server error is retried later; the second attempt is delivered.
    const second = await joinFlow("Hema Hook", hunt.campaignId);
    answer = { ok: false, status: 503, reason: "http_error", retry: true };
    expect(await runner.run()).toEqual({ delivered: 0, failed: 0, retry: 1, stale: 0 });
    expect(await requestOf(second.customer_id)).toMatchObject({
      status: "queued",
      attempts: 1,
      response_status: 503,
      last_error: "http_error",
    });
    // Not due yet.
    expect(await runner.run()).toEqual({ delivered: 0, failed: 0, retry: 0, stale: 0 });
    await admin.query(
      "update public.flow_webhook_requests set next_attempt_at = now() where customer_id = $1",
      [second.customer_id],
    );
    answer = { ok: true, status: 204 };
    expect(await runner.run()).toEqual({ delivered: 1, failed: 0, retry: 0, stale: 0 });
    expect(await requestOf(second.customer_id)).toMatchObject({
      status: "delivered",
      attempts: 2,
      response_status: 204,
      last_error: null,
    });
    await resume(second.customer_id);
    expect(await runOf(second.participation_id)).toMatchObject({
      status: "completed",
      node: "done",
    });

    // Signed with the secret over "<timestamp>.<body>"; no contact details unless asked for.
    const d = sent.at(-1)!;
    expect(d.url).toBe("https://hooks.example.com/engage?src=fest");
    const sig = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(d.headers["engage-signature"]!);
    expect(sig).not.toBeNull();
    expect(sig![2]).toBe(createHmac("sha256", SECRET).update(`${sig![1]}.${d.body}`).digest("hex"));
    expect(d.headers).toMatchObject({
      "content-type": "application/json",
      "engage-event": "journey.joined",
    });
    const body = JSON.parse(d.body);
    expect(body).toMatchObject({
      event: "journey.joined",
      attempt: 2,
      campaign: { id: hunt.campaignId, name: "Outgoing webhooks" },
      journey: { step: "hook" },
      customer: { id: second.customer_id, attributes: {} },
    });
    expect(Object.keys(body.customer).sort()).toEqual(["attributes", "id"]);
    expect(d.headers["engage-delivery"]).toBe(body.id);

    const insights = await inOrg(owner, (tx) =>
      tx.execute<{ i: { webhooks: Record<string, unknown> } }>(
        sql`select public.engage_flow_insights(${hunt.campaignId}::uuid) as i`,
      ),
    );
    expect(insights.rows[0]!.i.webhooks.hook).toEqual({ delivered: 1, failed: 1, pending: 0 });

    // Only the worker drives requests.
    expect(
      await pgMessage(
        inOrg(owner, (tx) =>
          tx.execute(sql`select * from public.engage_flow_claim_webhooks(1, 60)`),
        ),
      ),
    ).toMatch(/permission denied/);
  });

  it("closes requests whose journey moved on, and sends contact details only when asked", async () => {
    const graph: FlowGraph = {
      ...hookFlow,
      nodes: hookFlow.nodes.map((n) =>
        n.id === "hook" ? { ...n, config: { ...n.config, includeContact: true } } : n,
      ),
    };
    const hunt = await createHunt("Webhook contact", graph);
    await inOrg(owner, (tx) =>
      tx.execute(
        sql`select public.engage_flow_rotate_signing_secret(${hunt.campaignId}::uuid, ${SECRET})`,
      ),
    );
    const sent: WebhookDelivery[] = [];
    const runner = new WebhookRunner(
      workerDb,
      async (d) => {
        sent.push(d);
        return { ok: true, status: 200 };
      },
      log,
      { timeoutMs: 1000 },
    );
    const late = await joinFlow("Lata Late", hunt.campaignId);
    // The step timed out before the worker got to it: the request is closed, nothing is sent.
    await admin.query(
      "update public.flow_runs set wait_until = now() - interval '1 second' where participation_id = $1",
      [late.participation_id],
    );
    await engine(() => new Date(Date.now() + 11 * 60_000)).processDue();
    expect(await runOf(late.participation_id)).toMatchObject({ status: "failed", node: "other" });
    const withContact = await joinFlow("Cyril Contact", hunt.campaignId);
    await runner.run();
    expect((await requestOf(late.customer_id))?.status).toBe("expired");
    expect(sent).toHaveLength(1);
    const body = JSON.parse(sent[0]!.body);
    expect(body.customer).toMatchObject({ id: withContact.customer_id, name: "Cyril Contact" });
    expect(body.customer.email).toMatch(/@flows\.test$/);
  });

  it("updates profile fields, routes on them and records engagement", async () => {
    const graph: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        step("start", "trigger.customer_registered"),
        step("tag", "automation.add_tag", { tag: "lapsed" }),
        step("update", "automation.update_customer", {
          set: [
            { key: "tier", value: "Gold" },
            { key: "shop", value: "" },
          ],
          removeTags: ["lapsed"],
        }),
        step("check", "condition.if_else", {
          match: "all",
          rules: [
            { fact: "attribute", key: "tier", op: "is", value: "gold" },
            { fact: "has_tag", op: "is_not", value: "lapsed" },
          ],
        }),
        step("eng", "analytics.engagement", { name: "Upgraded" }),
        step("done", "end.completed"),
        step("other", "end.failed", { reason: "" }),
      ],
      edges: [
        link("start", "tag"),
        link("tag", "update"),
        link("update", "check"),
        link("check", "eng", "yes"),
        link("check", "other", "no"),
        link("eng", "done"),
      ],
    };
    const hunt = await createHunt("Profile fields", graph);
    const p = await joinFlow("Gita Gold", hunt.campaignId);
    expect(await runOf(p.participation_id)).toMatchObject({ status: "completed", node: "done" });
    const attrs = await admin.query<{ key: string; value: string; source: string }>(
      "select key, value, source from public.customer_attributes where customer_id = $1",
      [p.customer_id],
    );
    expect(attrs.rows).toEqual([{ key: "tier", value: "Gold", source: `flow:${hunt.campaignId}` }]);
    const tags = await admin.query("select tag from public.customer_tags where customer_id = $1", [
      p.customer_id,
    ]);
    expect(tags.rows).toEqual([]);
    // The next journey reads the stored field.
    const facts = await admin.query<{ f: { attributes: Record<string, string> } }>(
      `select public.engage_flow_run_json(id) -> 'facts' as f from public.flow_runs where participation_id = $1`,
      [p.participation_id],
    );
    expect(facts.rows[0]!.f.attributes).toEqual({ tier: "Gold" });
    // Managers see profile fields; other organizations don't.
    const mine = await inOrg(owner, (tx) =>
      tx.execute(
        sql`select key from public.customer_attributes where customer_id = ${p.customer_id}::uuid`,
      ),
    );
    expect(mine.rows).toHaveLength(1);
    const theirs = await inOrg(
      otherOwner,
      (tx) =>
        tx.execute(
          sql`select key from public.customer_attributes where customer_id = ${p.customer_id}::uuid`,
        ),
      otherOrg,
    );
    expect(theirs.rows).toHaveLength(0);
    const insights = await inOrg(owner, (tx) =>
      tx.execute<{ i: { engagement: unknown } }>(
        sql`select public.engage_flow_insights(${hunt.campaignId}::uuid) as i`,
      ),
    );
    expect(insights.rows[0]!.i.engagement).toEqual([{ name: "Upgraded", journeys: 1 }]);
  });

  it("moves a journey on when the customer completes another campaign", async () => {
    const first = await createHunt("Warm-up walk", {
      schemaVersion: 1,
      nodes: [step("start", "trigger.customer_registered"), step("done", "end.completed")],
      edges: [link("start", "done")],
    });
    const second = await createHunt("Grand finale", {
      schemaVersion: 1,
      nodes: [
        step("start", "trigger.customer_registered"),
        step("cc", "condition.campaign_completion", {
          campaignId: first.campaignId,
          waitHours: 24,
        }),
        step("done", "end.completed"),
        step("other", "end.failed", { reason: "" }),
      ],
      edges: [link("start", "cc"), link("cc", "done", "yes"), link("cc", "other", "no")],
    });
    // Joined the finale first: it waits, then moves on when the warm-up journey completes.
    const visitor = await createUser("Wendy Wait");
    const fin = await join(visitor, second.campaignId);
    await engine().handleEvent(await lastEvent("participation.created", fin.customer_id));
    expect(await runOf(fin.participation_id)).toMatchObject({
      status: "waiting",
      node: "cc",
      waiting_for: ["flow_run.completed"],
    });
    const warm = await join(visitor, first.campaignId);
    await engine().handleEvent(await lastEvent("participation.created", warm.customer_id));
    expect(await runOf(warm.participation_id)).toMatchObject({ status: "completed" });
    await engine().handleEvent(await lastEvent("flow_run.completed", warm.customer_id));
    expect(await runOf(fin.participation_id)).toMatchObject({ status: "completed", node: "done" });

    // Already completed the warm-up: straight on.
    const early = await createUser("Esha Early");
    const w2 = await join(early, first.campaignId);
    await engine().handleEvent(await lastEvent("participation.created", w2.customer_id));
    const f2 = await join(early, second.campaignId);
    await engine().handleEvent(await lastEvent("participation.created", f2.customer_id));
    expect(await runOf(f2.participation_id)).toMatchObject({ status: "completed", node: "done" });
  });
});

describe("phase 13: WhatsApp OTP, contests and referrals", () => {
  const step = (id: string, type: string, config: Record<string, unknown> = {}) => ({
    id,
    type,
    typeVersion: 1,
    position: { x: 0, y: 0 },
    config,
  });
  const link = (source: string, target: string, sourcePort = "out") => ({
    id: `${source}-${sourcePort}-${target}`,
    source,
    sourcePort,
    target,
  });
  const contestFlow = (closesAt: string): FlowGraph => ({
    schemaVersion: 1,
    nodes: [
      step("start", "trigger.customer_registered"),
      step("otp", "customer.whatsapp_otp", {
        title: "Verify",
        intro: "",
        template: "verification_code",
        language: "en",
        expiryMinutes: 10,
        maxAttempts: 3,
        timeoutHours: 24,
      }),
      step("ct", "engagement.contest", {
        title: "Best memory",
        prompt: "One line.",
        maxLength: 200,
        closesAt,
        placings: ["Winner"],
        resultsDays: 7,
      }),
      step("ref", "engagement.referral", {
        title: "Invite",
        intro: "",
        target: 1,
        timeoutHours: 0,
      }),
      step("done", "end.completed"),
      step("other", "end.failed", { reason: "" }),
    ],
    edges: [
      link("start", "otp"),
      link("otp", "ct", "verified"),
      link("otp", "other", "failed"),
      link("otp", "other", "no_answer"),
      link("ct", "ref", "place1"),
      link("ct", "other", "not_placed"),
      link("ct", "other", "no_entry"),
      link("ref", "done", "reached"),
    ],
  });
  const as = <T>(userId: string, query: ReturnType<typeof sql>) =>
    asUser(userId, async (tx) => (await tx.execute<{ r: T }>(query)).rows[0]!.r);

  it("delivers each code once, then moves the journey on through contest results and referrals", async () => {
    const hunt = await createHunt(
      "Word of mouth",
      contestFlow(new Date(Date.now() + 3_600_000).toISOString()),
    );
    const id = hunt.campaignId;
    const visitor = await createUser("Otto Otp");
    const me = await join(visitor, id);
    await engine().handleEvent(await lastEvent("participation.created", me.customer_id));
    expect(await runOf(me.participation_id)).toMatchObject({
      status: "waiting",
      node: "otp",
      waiting_for: ["flow.otp_checked"],
    });

    // The code goes out once through the WhatsApp sender, never into the log.
    expect(
      await as<{ status: string }>(
        visitor,
        sql`select public.engage_flow_otp_request(${id}::uuid, 'otp', 1, '+919800000001', '424242') as r`,
      ),
    ).toMatchObject({ status: "queued", sendsLeft: 2 });
    const delivered: { to: string; message: RenderedMessage }[] = [];
    const sender: MessageSender = {
      name: "test",
      send: async (to, message) => {
        delivered.push({ to, message });
        return { providerMessageId: "wa-1" };
      },
    };
    const otp = new OtpDispatcher(workerDb, sender, log);
    expect(await otp.dispatch(10)).toEqual({ sent: 1, failed: 0 });
    expect(await otp.dispatch(10)).toEqual({ sent: 0, failed: 0 });
    expect(delivered).toEqual([
      {
        to: "+919800000001",
        message: {
          channel: "whatsapp",
          template: "verification_code",
          language: "en",
          variables: ["424242"],
        },
      },
    ]);
    const row = await admin.query(
      "select pending_code, delivery_status, provider from public.flow_otp_codes where customer_id = $1",
      [me.customer_id],
    );
    expect(row.rows).toEqual([{ pending_code: null, delivery_status: "sent", provider: "test" }]);
    // The worker can't read codes or hashes directly.
    expect(
      await pgMessage(workerDb.query("select code_hash from public.flow_otp_codes limit 1")),
    ).toMatch(/permission denied/);

    expect(
      await as(
        visitor,
        sql`select public.engage_flow_otp_verify(${id}::uuid, 'otp', 1, '424242') as r`,
      ),
    ).toEqual({ status: "verified" });
    await engine().handleEvent(await lastEvent("flow.otp_checked", me.customer_id));
    expect(await runOf(me.participation_id)).toMatchObject({
      node: "ct",
      waiting_for: ["flow.contest_entered"],
    });

    expect(
      await as(
        visitor,
        sql`select public.engage_flow_contest_enter(${id}::uuid, 'ct', 1, 'Lanterns on the lake') as r`,
      ),
    ).toEqual({ status: "recorded" });
    await engine().handleEvent(await lastEvent("flow.contest_entered", me.customer_id));
    expect(await runOf(me.participation_id)).toMatchObject({
      node: "ct",
      waiting_for: ["flow.contest_result"],
    });

    // Entries close (a new version), the organiser places the entry and announces.
    await publishFlow(id, contestFlow(new Date(Date.now() - 60_000).toISOString()));
    const entry = await admin.query<{ id: string }>(
      "select id from public.flow_contest_entries where participation_id = $1",
      [me.participation_id],
    );
    await inOrg(owner, (tx) =>
      tx.execute(
        sql`select public.engage_flow_contest_judge(${entry.rows[0]!.id}::uuid, true, 'place1')`,
      ),
    );
    const announced = await inOrg(
      owner,
      async (tx) =>
        (
          await tx.execute<{ a: unknown }>(
            sql`select public.engage_flow_contest_announce(${id}::uuid, 'ct') as a`,
          )
        ).rows[0]!.a,
    );
    expect(announced).toEqual({ entries: 1, placed: 1 });
    await engine().handleEvent(await lastEvent("flow.contest_result", me.customer_id));
    expect(await runOf(me.participation_id)).toMatchObject({
      node: "ref",
      waiting_for: ["flow.referral_joined"],
    });

    // A friend joins through the invite link: the journey completes.
    const invite = await as<{ code: string }>(
      visitor,
      sql`select public.engage_flow_referral_link(${id}::uuid, 'ref', 1) as r`,
    );
    const friend = await createUser("Fiona Friend");
    await join(friend, id);
    expect(
      await as(
        friend,
        sql`select public.engage_flow_referral_credit(${id}::uuid, ${invite.code}) as r`,
      ),
    ).toEqual({ status: "credited" });
    // The inviter can't credit themself.
    expect(
      await as(
        visitor,
        sql`select public.engage_flow_referral_credit(${id}::uuid, ${invite.code}) as r`,
      ),
    ).toEqual({ status: "ignored" });
    await engine().handleEvent(await lastEvent("flow.referral_joined", me.customer_id));
    expect(await runOf(me.participation_id)).toMatchObject({ status: "completed", node: "done" });
  });
});

describe("reliability", () => {
  it("never applies an event twice, even when delivered concurrently", async () => {
    const hunt = await createHunt("Duplicate delivery");
    const visitor = await createUser("Dev Duplicate");
    const joined = await join(visitor, hunt.campaignId);
    const eventId = await lastEvent("participation.created", joined.customer_id);

    const results = await Promise.all([1, 2, 3, 4].map(() => engine().handleEvent(eventId)));
    expect(results.filter((r) => r.applied)).toHaveLength(1);
    expect(await flowLedger(joined.customer_id)).toHaveLength(1);
    expect(await engine().handleEvent(eventId)).toEqual({ applied: false, runs: [] });

    // A redelivered visit doesn't count twice either.
    await verifyVisit(visitor, hunt.checkpoints[0]!);
    const visitEvent = await lastEvent("visit.verified", joined.customer_id);
    await Promise.all([engine().handleEvent(visitEvent), engine().handleEvent(visitEvent)]);
    const { rows } = await admin.query<{ seen: string[] }>(
      "select state -> 'memory' -> 'hunt' -> 'seen' as seen from public.flow_runs where participation_id = $1",
      [joined.participation_id],
    );
    expect(rows[0]!.seen).toEqual([hunt.checkpoints[0]]);
  });

  it("refuses stale revisions and unknown effects", async () => {
    const hunt = await createHunt("Stale writes");
    const visitor = await createUser("Sara Stale");
    const joined = await join(visitor, hunt.campaignId);
    await engine().handleEvent(await lastEvent("participation.created", joined.customer_id));
    const run = (await runOf(joined.participation_id))!;
    const state = JSON.stringify({
      status: "completed",
      nodeId: "complete",
      wait: null,
      memory: {},
      stepCount: 9,
    });
    const stale = await workerDb.query(
      "select public.engage_flow_apply($1, $2, null, $3, '[]', '[]') as o",
      [run.id, run.revision - 1, state],
    );
    expect(stale.rows[0].o).toBe("stale");
    await expect(
      workerDb.query("select public.engage_flow_apply($1, $2, null, $3, '[]', $4)", [
        run.id,
        run.revision,
        state,
        JSON.stringify([{ kind: "run_sql", nodeId: "x" }]),
      ]),
    ).rejects.toThrow(/FLOW_EFFECT_INVALID/);
    expect((await runOf(joined.participation_id))!.status).toBe("waiting");
  });

  it("keeps running journeys on their version when a new one is published", async () => {
    const hunt = await createHunt("Versioned hunt");
    const early = await createUser("Esha Early");
    const first = await join(early, hunt.campaignId);
    await engine().handleEvent(await lastEvent("participation.created", first.customer_id));

    const v2 = treasureHuntFlow();
    v2.nodes.find((n) => n.id === "welcome")!.config = { points: 25 };
    expect(await publishFlow(hunt.campaignId, v2)).toBe(2);

    const late = await createUser("Lalit Later");
    const second = await join(late, hunt.campaignId);
    await engine().handleEvent(await lastEvent("participation.created", second.customer_id));

    expect((await runOf(first.participation_id))!.flow_version).toBe(1);
    expect((await runOf(second.participation_id))!.flow_version).toBe(2);
    expect((await flowLedger(second.customer_id))[0]!.delta).toBe(25);
    await expect(
      admin.query("update public.campaign_flow_versions set graph = '{}' where campaign_id = $1", [
        hunt.campaignId,
      ]),
    ).rejects.toThrow(/FLOW_VERSION_IMMUTABLE/);
  });

  it("holds timers while the campaign is paused", async () => {
    const graph: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        {
          id: "t",
          type: "trigger.customer_registered",
          typeVersion: 1,
          position: { x: 0, y: 0 },
          config: {},
        },
        {
          id: "wait",
          type: "automation.delay",
          typeVersion: 1,
          position: { x: 0, y: 1 },
          config: { amount: 1, unit: "minutes" },
        },
        {
          id: "pts",
          type: "reward.loyalty_points",
          typeVersion: 1,
          position: { x: 0, y: 2 },
          config: { points: 7 },
        },
        { id: "end", type: "end.completed", typeVersion: 1, position: { x: 0, y: 3 }, config: {} },
      ],
      edges: [
        { id: "1", source: "t", sourcePort: "out", target: "wait" },
        { id: "2", source: "wait", sourcePort: "out", target: "pts" },
        { id: "3", source: "pts", sourcePort: "out", target: "end" },
      ],
    };
    const hunt = await createHunt("Paused delay", graph);
    const visitor = await createUser("Paula Pause");
    const joined = await join(visitor, hunt.campaignId);
    await engine().handleEvent(await lastEvent("participation.created", joined.customer_id));
    await admin.query(
      "update public.flow_runs set wait_until = now() - interval '1 second' where participation_id = $1",
      [joined.participation_id],
    );
    const later = () => new Date(Date.now() + 120_000);

    await admin.query("update public.campaigns set lifecycle = 'paused' where id = $1", [
      hunt.campaignId,
    ]);
    expect(await engine(later).processDue()).toBe(0);
    await admin.query("update public.campaigns set lifecycle = 'published' where id = $1", [
      hunt.campaignId,
    ]);
    expect(await engine(later).processDue()).toBe(1);
    expect((await runOf(joined.participation_id))!.status).toBe("completed");
    expect(await flowLedger(joined.customer_id)).toHaveLength(1);
  });

  it("only starts journeys for campaigns with a published flow", async () => {
    const { rows } = await admin.query<{ id: string }>(
      `insert into public.campaigns (organization_id, name, type, lifecycle, published_version,
         starts_at, ends_at, created_by, published_at)
       values ($1, 'No flow', 'treasure_hunt', 'published', 1, now() - interval '1 hour',
         now() + interval '1 day', $2, now()) returning id`,
      [org, owner],
    );
    await admin.query(
      `insert into public.campaign_versions (organization_id, campaign_id, version, config, created_by)
       values ($1, $2, 1, '{"rules":{"verification":"rotating_qr"},"audience":{}}', $3)`,
      [org, rows[0]!.id, owner],
    );
    const visitor = await createUser("Nina None");
    const joined = await join(visitor, rows[0]!.id);
    const r = await engine().handleEvent(
      await lastEvent("participation.created", joined.customer_id),
    );
    expect(r).toEqual({ applied: true, runs: [] });
    expect(await runOf(joined.participation_id)).toBeUndefined();
  });
});

describe("access", () => {
  it("keeps flows and journeys inside the organization", async () => {
    const hunt = await createHunt("Private hunt");
    const visitor = await createUser("Priya Private");
    const joined = await join(visitor, hunt.campaignId);
    await engine().handleEvent(await lastEvent("participation.created", joined.customer_id));

    const mine = await inOrg(owner, (tx) =>
      tx.execute(
        sql`select count(*)::int as n from public.flow_runs where campaign_id = ${hunt.campaignId}::uuid`,
      ),
    );
    expect(mine.rows[0]).toEqual({ n: 1 });
    for (const table of [
      "campaign_flows",
      "campaign_flow_versions",
      "flow_runs",
      "flow_run_steps",
      "customer_tags",
    ]) {
      const theirs = await inOrg(
        otherOwner,
        (tx) =>
          tx.execute(
            sql`select count(*)::int as n from ${sql.identifier(table)} where organization_id = ${org}::uuid`,
          ),
        otherOrg,
      );
      expect(theirs.rows[0], table).toEqual({ n: 0 });
    }
    // Writing another organization's flow is refused by RLS.
    await expect(
      inOrg(
        otherOwner,
        (tx) =>
          tx.execute(sql`insert into public.campaign_flows (organization_id, campaign_id, graph)
          values (${org}::uuid, ${hunt.campaignId}::uuid, '{}'::jsonb)`),
        otherOrg,
      ),
    ).rejects.toThrow();
  });

  it("doesn't let the API role write journeys, publish an unknown version or touch the worker functions", async () => {
    const hunt = await createHunt("Locked down");
    expect(
      await pgMessage(
        inOrg(owner, (tx) =>
          tx.execute(
            sql`update public.flow_runs set status = 'completed' where campaign_id = ${hunt.campaignId}::uuid`,
          ),
        ),
      ),
    ).toMatch(/permission denied/);
    expect(
      await pgMessage(
        inOrg(owner, (tx) =>
          tx.execute(
            sql`update public.campaign_flows set published_version = 99 where campaign_id = ${hunt.campaignId}::uuid`,
          ),
        ),
      ),
    ).toMatch(/FLOW_VERSION_INVALID/);
    expect(
      await pgMessage(
        inOrg(owner, (tx) => tx.execute(sql`select public.engage_flow_claim_due(10, 10)`)),
      ),
    ).toMatch(/permission denied/);
  });

  it("customers can't read other people's journeys", async () => {
    const hunt = await createHunt("Customer view");
    const visitor = await createUser("Cara Customer");
    await join(visitor, hunt.campaignId);
    const r = await inOrg(visitor, (tx) =>
      tx.execute(sql`select count(*)::int as n from public.flow_runs`),
    );
    expect(r.rows[0]).toEqual({ n: 0 });
  });
});

describe("worker wiring", () => {
  let app: WorkerApp | null = null;
  afterAll(async () => {
    await app?.stop();
  });

  it("the relay delivers join events to the flows consumer", async () => {
    expect(flowsConsumer.topics.has("participation.created")).toBe(true);
    expect(flowsConsumer.topics.has("visit.verified")).toBe(true);
    const hunt = await createHunt("Relayed hunt");
    // Only this test's events should be pending for the relay.
    await admin.query("update public.outbox set status = 'published' where status = 'pending'");
    app = createWorkerApp(
      loadEnv({
        NODE_ENV: "test",
        DATABASE_URL: inject("workerUrl"),
        REDIS_URL: inject("redisUrl"),
        QUEUE_PREFIX: `flows-${process.pid}`,
        HEALTH_PORT: "0",
        RELAY_INTERVAL_MS: "50",
        JOB_BACKOFF_MS: "10",
      }),
      log,
      [analyticsConsumer, flowsConsumer],
    );
    await app.start();
    const visitor = await createUser("Ravi Relay");
    const joined = await join(visitor, hunt.campaignId);
    const deadline = Date.now() + 15_000;
    for (;;) {
      const run = await runOf(joined.participation_id);
      if (run?.status === "waiting") break;
      if (Date.now() > deadline) throw new Error("flow run did not start");
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(await flowLedger(joined.customer_id)).toHaveLength(1);
  });
});
