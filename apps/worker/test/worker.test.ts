import pg from "pg";
import { pino } from "pino";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from "vitest";
import { type WorkerApp, createWorkerApp } from "../src/app.js";
import { analyticsConsumer, type Consumer } from "../src/consumers.js";
import { loadEnv } from "../src/env.js";
import { OutboxRelay } from "../src/relay.js";

const log = pino({ level: "silent" });
let admin: pg.Pool;
let workerDb: pg.Pool;
let org: string;
let prefixSeq = 0;

function env(overrides: Record<string, string> = {}) {
  prefixSeq += 1;
  return loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: inject("workerUrl"),
    REDIS_URL: inject("redisUrl"),
    QUEUE_PREFIX: `test-${process.pid}-${prefixSeq}`,
    HEALTH_PORT: "0",
    RELAY_INTERVAL_MS: "50",
    JOB_BACKOFF_MS: "10",
    ...overrides,
  });
}

async function emit(type: string): Promise<{ eventId: string; outboxId: string }> {
  await admin.query(
    `select public.engage_emit_event($1::uuid, $2, 'reward_claim', gen_random_uuid(), null, null, null, '{}'::jsonb)`,
    [org, type],
  );
  const { rows } = await admin.query<{ event_id: string; id: string }>(
    "select event_id, id::text from public.outbox where organization_id = $1 order by id desc limit 1",
    [org],
  );
  return { eventId: rows[0]!.event_id, outboxId: rows[0]!.id };
}

async function waitFor<T>(
  fn: () => Promise<T | null | undefined | false>,
  ms = 15_000,
): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 50));
  }
}

const outboxRow = async (id: string) =>
  (
    await admin.query<{
      status: string;
      attempts: number;
      last_error: string | null;
      future: boolean;
    }>(
      "select status, attempts, last_error, available_at > now() as future from public.outbox where id = $1",
      [id],
    )
  ).rows[0]!;

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 3 });
  workerDb = new pg.Pool({ connectionString: inject("workerUrl"), max: 3 });
  const { rows } = await admin.query<{ id: string }>(
    "insert into public.organizations (slug, name) values ('worker-test', 'Worker test') returning id",
  );
  org = rows[0]!.id;
});

afterAll(async () => {
  await workerDb.end();
  await admin.end();
});

describe("env", () => {
  it("rejects a non-postgres database URL and a bad prefix", () => {
    expect(() =>
      loadEnv({ DATABASE_URL: "mysql://x/y", REDIS_URL: "redis://localhost", QUEUE_PREFIX: "a:b" }),
    ).toThrow(/DATABASE_URL[\s\S]*QUEUE_PREFIX/);
  });
});

describe("outbox relay", () => {
  it("backs a row off when the queue refuses it, and publishes it once the queue accepts", async () => {
    const { outboxId } = await emit("reward.claimed");
    let fail = true;
    const seen: string[] = [];
    const relay = new OutboxRelay(
      workerDb,
      [analyticsConsumer],
      async (_c, _job, jobId) => {
        if (fail) throw new Error("redis down");
        seen.push(jobId);
      },
      { batchSize: 10, leaseSeconds: 30, maxAttempts: 10, intervalMs: 50 },
      log,
    );

    expect(await relay.tick()).toBe(1);
    let row = await outboxRow(outboxId);
    expect(row).toMatchObject({
      status: "pending",
      attempts: 1,
      last_error: "redis down",
      future: true,
    });

    // Backed off: not claimable until available_at passes.
    expect(await relay.tick()).toBe(0);
    await admin.query("update public.outbox set available_at = now() where id = $1", [outboxId]);

    fail = false;
    expect(await relay.tick()).toBe(1);
    row = await outboxRow(outboxId);
    expect(row.status).toBe("published");
    expect(seen).toEqual([`analytics-${outboxId}-2`]);
  });

  it("dead-letters a row after the last attempt", async () => {
    const { outboxId } = await emit("reward.claimed");
    const relay = new OutboxRelay(
      workerDb,
      [analyticsConsumer],
      async () => {
        throw new Error("nope");
      },
      { batchSize: 10, leaseSeconds: 30, maxAttempts: 1, intervalMs: 50 },
      log,
    );
    await relay.tick();
    expect((await outboxRow(outboxId)).status).toBe("dead");
    const { rows } = await admin.query(
      "select consumer, error from public.failed_jobs where outbox_id = $1",
      [outboxId],
    );
    expect(rows).toEqual([{ consumer: "relay", error: "nope" }]);
  });

  it("publishes rows no consumer listens to without enqueueing anything", async () => {
    const { outboxId } = await emit("something.else");
    const relay = new OutboxRelay(
      workerDb,
      [analyticsConsumer],
      async () => {
        throw new Error("should not be called");
      },
      { batchSize: 10, leaseSeconds: 30, maxAttempts: 10, intervalMs: 50 },
      log,
    );
    await relay.tick();
    expect((await outboxRow(outboxId)).status).toBe("published");
  });
});

describe("worker app", () => {
  let app: WorkerApp | null = null;
  afterEach(async () => {
    await app?.stop();
    app = null;
  });

  it("drains the outbox through BullMQ into the analytics and webhooks consumers", async () => {
    app = createWorkerApp(env(), log);
    await app.start();
    expect(await app.ready()).toEqual({ database: true, redis: true });

    const { eventId, outboxId } = await emit("reward.claimed");
    await waitFor(async () => (await outboxRow(outboxId)).status === "published");
    const processed = await waitFor(async () => {
      const { rows } = await admin.query(
        "select consumer from public.processed_events where event_id = $1 order by consumer",
        [eventId],
      );
      return rows.length > 1 ? rows : null;
    });
    expect(processed).toEqual([{ consumer: "analytics" }, { consumer: "webhooks" }]);

    const { rows: stats } = await admin.query<{ rewards_claimed: number }>(
      "select rewards_claimed from public.org_daily_stats where organization_id = $1",
      [org],
    );
    expect(stats).toHaveLength(1);

    const { rows: messages } = await admin.query<{ channel: string; event: string }>(
      "select channel_name as channel, event_name as event from realtime.messages where channel_name like $1",
      [`analytics:${org}:%`],
    );
    expect(messages.length).toBeGreaterThan(0);
    expect(messages[0]!.event).toBe("stats_updated");
    expect(messages[0]!.channel).toMatch(/^analytics:[0-9a-f-]{36}:[0-9a-f]{64}$/);
  });

  it("retries a failing consumer, then records a failed job and a dead letter", async () => {
    const failing: Consumer = {
      name: "failing",
      topics: new Set(["reward.redeemed"]),
      async handle() {
        throw new Error("consumer broke");
      },
    };
    app = createWorkerApp(env({ JOB_ATTEMPTS: "2" }), log, [failing]);
    await app.start();
    const { eventId, outboxId } = await emit("reward.redeemed");

    const failed = await waitFor(async () => {
      const { rows } = await admin.query(
        "select consumer, outbox_id::text, error, attempts from public.failed_jobs where event_id = $1",
        [eventId],
      );
      return rows.length > 0 ? rows : null;
    });
    expect(failed).toEqual([
      { consumer: "failing", outbox_id: outboxId, error: "consumer broke", attempts: 2 },
    ]);
    // The relay's part succeeded; the failure belongs to the consumer.
    expect((await outboxRow(outboxId)).status).toBe("published");
    const dead = await waitFor(async () => {
      const jobs = await app!.deadLetters.getJobs(["waiting", "completed"]);
      return jobs.length > 0 ? jobs : null;
    });
    expect(dead[0]!.data).toMatchObject({ eventId, consumer: "failing", error: "consumer broke" });
  });

  it("schedules daily point expiry and runs it through the maintenance queue", async () => {
    app = createWorkerApp(env(), log);
    await app.start();
    const schedulers = await app.maintenance.getJobSchedulers();
    expect(schedulers.map((s) => s.key).sort()).toEqual([
      "expire-points",
      "flow-ai-steps",
      "flow-messages",
      "flow-timers",
      "flow-webhooks",
      "purge-webhook-deliveries",
      "refresh-recent-stats",
      "run-automations",
    ]);
    expect(schedulers.find((s) => s.key === "expire-points")).toMatchObject({
      pattern: "30 0 * * *",
    });

    const job = await app.maintenance.add("expire-points", {});
    const result = await waitFor(async () => {
      const done = await app!.maintenance.getJob(job.id!);
      return done?.returnvalue ?? null;
    });
    expect(result).toEqual({ expired: expect.any(Number) });

    const tick = await app.maintenance.add("run-automations", {});
    const advanced = await waitFor(async () => {
      const done = await app!.maintenance.getJob(tick.id!);
      return done?.returnvalue ?? null;
    });
    expect(advanced).toEqual({ advanced: expect.any(Number) });
  });
});
