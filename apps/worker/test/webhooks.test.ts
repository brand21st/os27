import { createHmac } from "node:crypto";
import pg from "pg";
import { pino } from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import {
  isPrivateAddress,
  type Post,
  resolveTarget,
  signature,
  type Target,
  WebhookSender,
  webhooksConsumer,
} from "../src/webhooks.js";

const log = pino({ level: "silent" });
const SECRET = `whsec_${"A".repeat(32)}`;
let admin: pg.Pool;
let workerDb: pg.Pool;
let org: string;
let endpoint: string;

const publicTarget = async (url: string): Promise<Target> => ({
  url: new URL(url),
  address: "93.184.216.34",
  family: 4,
});

const options = {
  batchSize: 20,
  leaseSeconds: 60,
  intervalMs: 50,
  timeoutMs: 2000,
  maxAttempts: 3,
};

async function emitVisit(): Promise<string> {
  await admin.query(
    `select public.engage_emit_event($1::uuid, 'visit.verified', 'visit', gen_random_uuid(),
       gen_random_uuid(), gen_random_uuid(), null,
       jsonb_build_object('method', 'qr', 'points', 5, 'verifiedBy', gen_random_uuid()))`,
    [org],
  );
  const { rows } = await admin.query<{ id: string }>(
    `select id from public.domain_events where organization_id = $1
     order by recorded_at desc limit 1`,
    [org],
  );
  return rows[0]!.id;
}

async function queueVisit(): Promise<string> {
  const eventId = await emitVisit();
  const result = await webhooksConsumer.handle(workerDb, {
    eventId,
    outboxId: "0",
    organizationId: org,
    topic: "visit.verified",
  });
  expect(result.applied).toBe(true);
  const { rows } = await admin.query<{ id: string }>(
    "select id from public.webhook_deliveries where event_id = $1",
    [eventId],
  );
  return rows[0]!.id;
}

const delivery = async (id: string) =>
  (
    await admin.query<{
      status: string;
      attempt: number;
      response_code: number | null;
      duration_ms: number | null;
      error: string | null;
      later: boolean;
    }>(
      `select status, attempt, response_code, duration_ms, error, next_attempt_at > now() as later
       from public.webhook_deliveries where id = $1`,
      [id],
    )
  ).rows[0]!;

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 3 });
  workerDb = new pg.Pool({ connectionString: inject("workerUrl"), max: 3 });
  const { rows } = await admin.query<{ id: string }>(
    "insert into public.organizations (slug, name) values ('webhook-test', 'Webhook test') returning id",
  );
  org = rows[0]!.id;
  const ep = await admin.query<{ id: string }>(
    `insert into public.webhook_endpoints
       (organization_id, url, events, secret, secret_prefix, created_by)
     values ($1, 'https://hooks.example.com/in', array['checkpoint.verified'], $2, left($2, 10),
             gen_random_uuid())
     returning id`,
    [org, SECRET],
  );
  endpoint = ep.rows[0]!.id;
});

beforeEach(async () => {
  // Each test starts with an empty queue and a healthy endpoint.
  await admin.query("delete from public.webhook_deliveries where organization_id = $1", [org]);
  await admin.query(
    "update public.webhook_endpoints set status = 'active', auto_disabled = false, failure_streak = 0 where id = $1",
    [endpoint],
  );
});

afterAll(async () => {
  await workerDb.end();
  await admin.end();
});

describe("addresses", () => {
  it("treats loopback, private, link-local and mapped addresses as private", () => {
    for (const a of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.0.10",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "fd00::1",
      "fe80::1",
      "::ffff:10.0.0.1",
      "not-an-ip",
    ]) {
      expect(isPrivateAddress(a), a).toBe(true);
    }
    for (const a of ["93.184.216.34", "8.8.8.8", "2606:4700::1111", "::ffff:8.8.8.8"]) {
      expect(isPrivateAddress(a), a).toBe(false);
    }
  });

  it("refuses http, credentials and hosts that resolve to private addresses", async () => {
    expect(await resolveTarget("http://93.184.216.34/x")).toEqual({
      error: "The endpoint must use https.",
    });
    expect(await resolveTarget("https://u:p@93.184.216.34/x")).toHaveProperty("error");
    expect(await resolveTarget("https://127.0.0.1/x")).toHaveProperty("error");
    expect(await resolveTarget("https://[::1]/x")).toHaveProperty("error");
    expect(await resolveTarget("https://localhost/x")).toHaveProperty("error");
    expect(await resolveTarget("https://93.184.216.34/x")).toMatchObject({
      address: "93.184.216.34",
      family: 4,
    });
  });
});

describe("webhook delivery", () => {
  it("signs the body with the endpoint secret", () => {
    const sig = signature(SECRET, '{"a":1}', 1_700_000_000);
    const expected = createHmac("sha256", SECRET).update('1700000000.{"a":1}').digest("hex");
    expect(sig).toBe(`t=1700000000,v1=${expected}`);
  });

  it("queues each event once per subscribed endpoint, as the worker role", async () => {
    const eventId = await emitVisit();
    const job = { eventId, outboxId: "0", organizationId: org, topic: "visit.verified" };
    expect((await webhooksConsumer.handle(workerDb, job)).applied).toBe(true);
    expect((await webhooksConsumer.handle(workerDb, job)).applied).toBe(false);
    const { rows } = await admin.query<{ n: number }>(
      "select count(*)::int as n from public.webhook_deliveries where event_id = $1",
      [eventId],
    );
    expect(rows[0]!.n).toBe(1);
  });

  it("posts the signed payload and records success", async () => {
    const id = await queueVisit();
    const sent: { headers: Record<string, string>; body: string; target: Target }[] = [];
    const post: Post = async (target, headers, body) => {
      sent.push({ target, headers, body });
      return { status: 204 };
    };
    const sender = new WebhookSender(workerDb, options, log, post, publicTarget);
    expect(await sender.tick()).toBe(1);

    expect(sent).toHaveLength(1);
    const { headers, body, target } = sent[0]!;
    expect(target.url.href).toBe("https://hooks.example.com/in");
    expect(headers["engage-event"]).toBe("checkpoint.verified");
    expect(headers["engage-delivery"]).toBe(id);
    const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(headers["engage-signature"]!)!;
    expect(Math.abs(Number(t) - Date.now() / 1000)).toBeLessThan(60);
    expect(v1).toBe(createHmac("sha256", SECRET).update(`${t}.${body}`).digest("hex"));
    expect(JSON.parse(body)).toMatchObject({ type: "checkpoint.verified", data: { points: 5 } });
    expect(body).not.toContain("verifiedBy");

    expect(await delivery(id)).toMatchObject({
      status: "succeeded",
      attempt: 1,
      response_code: 204,
      error: null,
    });
    expect(await sender.tick()).toBe(0);
  });

  it("retries failures with backoff, then gives up", async () => {
    const id = await queueVisit();
    let calls = 0;
    const post: Post = async () => {
      calls += 1;
      if (calls === 2) throw new Error("socket hang up");
      return { status: 503 };
    };
    const sender = new WebhookSender(workerDb, options, log, post, publicTarget);

    await sender.tick();
    expect(await delivery(id)).toMatchObject({
      status: "pending",
      attempt: 1,
      response_code: 503,
      error: "The endpoint answered HTTP 503.",
      later: true,
    });
    for (const expected of [
      { status: "pending", attempt: 2, response_code: null, error: "socket hang up" },
      { status: "failed", attempt: 3, response_code: 503 },
    ]) {
      await admin.query(
        "update public.webhook_deliveries set next_attempt_at = now() where id = $1",
        [id],
      );
      await sender.tick();
      expect(await delivery(id)).toMatchObject(expected);
    }
    const { rows } = await admin.query<{ failure_streak: number; status: string }>(
      "select failure_streak, status from public.webhook_endpoints where id = $1",
      [endpoint],
    );
    expect(rows[0]).toEqual({ failure_streak: 3, status: "active" });
  });

  it("doesn't send to addresses that resolve privately", async () => {
    const id = await queueVisit();
    let posted = false;
    const sender = new WebhookSender(
      workerDb,
      options,
      log,
      async () => {
        posted = true;
        return { status: 200 };
      },
      async () => ({ error: "hooks.example.com points to a private network address." }),
    );
    await sender.tick();
    expect(posted).toBe(false);
    expect(await delivery(id)).toMatchObject({
      status: "pending",
      attempt: 1,
      duration_ms: null,
      error: "hooks.example.com points to a private network address.",
    });
  });

  it("skips disabled endpoints and lets the worker purge old deliveries", async () => {
    const id = await queueVisit();
    await admin.query("update public.webhook_endpoints set status = 'disabled' where id = $1", [
      endpoint,
    ]);
    expect((await delivery(id)).status).toBe("not_sent");
    const sender = new WebhookSender(
      workerDb,
      options,
      log,
      async () => ({ status: 200 }),
      publicTarget,
    );
    expect(await sender.tick()).toBe(0);

    await admin.query(
      "update public.webhook_deliveries set created_at = now() - interval '40 days' where id = $1",
      [id],
    );
    const { rows } = await workerDb.query<{ n: number }>(
      "select public.engage_webhook_purge(30) as n",
    );
    expect(rows[0]!.n).toBe(1);
  });

  it("gives the worker role no direct table access", async () => {
    await expect(workerDb.query("select secret from public.webhook_endpoints")).rejects.toThrow(
      /permission denied/,
    );
  });
});
