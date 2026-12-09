import { createServer, type Server } from "node:http";
import { type Job, Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import pg from "pg";
import type { Logger } from "pino";
import {
  type Consumer,
  consumerQueue,
  DEAD_LETTER_QUEUE,
  defaultConsumers,
  type EventJob,
  MAINTENANCE_QUEUE,
} from "./consumers.js";
import type { Env } from "./env.js";
import { AiStepRunner, OpenRouterChooser } from "./ai-steps.js";
import { FlowEngine } from "./flow-engine.js";
import { LogSender, MessageDispatcher } from "./messages.js";
import { OtpDispatcher } from "./otp.js";
import { WebPushSender } from "./push.js";
import { OutboxRelay } from "./relay.js";
import { httpsTransport, WebhookRunner } from "./flow-webhooks.js";
import { WebhookSender } from "./webhooks.js";

export interface WorkerApp {
  relay: OutboxRelay;
  webhooks: WebhookSender;
  db: pg.Pool;
  queues: Map<string, Queue>;
  deadLetters: Queue;
  /** Scheduled jobs: the stats roll-up, point expiry and the webhook delivery purge. */
  maintenance: Queue;
  /** Resolves once queues, workers, the scheduler and the health server are running. */
  start(): Promise<void>;
  stop(): Promise<void>;
  ready(): Promise<{ database: boolean; redis: boolean }>;
}

/**
 * Wires the worker: the outbox relay, one BullMQ queue and worker per consumer, a dead-letter
 * queue, the scheduled stats roll-up and a health server. `consumers` is injectable for tests.
 */
export function createWorkerApp(
  env: Env,
  log: Logger,
  consumers: readonly Consumer[] = defaultConsumers,
): WorkerApp {
  const db = new pg.Pool({
    connectionString: env.DATABASE_URL,
    max: env.DATABASE_POOL_MAX,
    application_name: "engage-worker",
  });
  db.on("error", (err) => log.error({ err }, "idle database connection failed"));

  // Producers fail fast when Redis is down (the relay then backs off the outbox row); workers
  // block and reconnect, as BullMQ requires.
  const producer = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectionName: "engage-worker-producer",
  });
  const blocking = () =>
    new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, connectionName: "engage-worker" });
  producer.on("error", (err) => log.warn({ err: err.message }, "redis producer error"));

  const prefix = env.QUEUE_PREFIX;
  const jobDefaults = {
    attempts: env.JOB_ATTEMPTS,
    backoff: { type: "exponential", delay: env.JOB_BACKOFF_MS },
    removeOnComplete: { age: 3600, count: 5000 },
    removeOnFail: { age: 7 * 86_400 },
  } as const;

  const queues = new Map<string, Queue>();
  for (const consumer of consumers) {
    queues.set(
      consumer.name,
      new Queue(consumerQueue(consumer), {
        connection: producer,
        prefix,
        defaultJobOptions: jobDefaults,
      }),
    );
  }
  const deadLetters = new Queue(DEAD_LETTER_QUEUE, {
    connection: producer,
    prefix,
    defaultJobOptions: { removeOnComplete: { age: 30 * 86_400 } },
  });
  const maintenance = new Queue(MAINTENANCE_QUEUE, { connection: producer, prefix });

  const relay = new OutboxRelay(
    db,
    consumers,
    async (consumer, job, jobId) => {
      await queues.get(consumer.name)!.add(consumer.name, job, { jobId });
    },
    {
      batchSize: env.RELAY_BATCH_SIZE,
      leaseSeconds: env.RELAY_LEASE_SECONDS,
      maxAttempts: env.RELAY_MAX_ATTEMPTS,
      intervalMs: env.RELAY_INTERVAL_MS,
    },
    log.child({ component: "relay" }),
  );

  const webhooks = new WebhookSender(
    db,
    {
      batchSize: env.WEBHOOK_BATCH_SIZE,
      leaseSeconds: env.WEBHOOK_LEASE_SECONDS,
      intervalMs: env.WEBHOOK_SENDER_INTERVAL_MS,
      timeoutMs: env.WEBHOOK_TIMEOUT_MS,
      maxAttempts: env.WEBHOOK_MAX_ATTEMPTS,
    },
    log.child({ component: "webhooks" }),
  );

  const flowEngine = new FlowEngine(db, log.child({ component: "flows" }));
  const messageLog = log.child({ component: "messages" });
  const webPush =
    env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
      ? new WebPushSender(
          {
            publicKey: env.VAPID_PUBLIC_KEY,
            privateKey: env.VAPID_PRIVATE_KEY,
            subject: env.VAPID_SUBJECT,
          },
          async (id) => {
            await db.query("select public.engage_push_gone($1::uuid)", [id]);
          },
          messageLog,
        )
      : null;
  const messageSender = new LogSender(messageLog);
  const messages =
    env.MESSAGE_SENDER === "off"
      ? null
      : new MessageDispatcher(db, messageSender, messageLog, {
          publicWebUrl: env.PUBLIC_WEB_URL,
          ...(webPush && { channels: { push: webPush } }),
        });
  // WhatsApp OTP codes (phase 13) go through the same WhatsApp sender as other messages.
  const otpCodes =
    env.MESSAGE_SENDER === "off"
      ? null
      : new OtpDispatcher(db, messageSender, log.child({ component: "otp" }));
  const aiLog = log.child({ component: "ai-steps" });
  const aiSteps = new AiStepRunner(
    db,
    env.OPENROUTER_API_KEY
      ? new OpenRouterChooser(
          env.OPENROUTER_API_KEY,
          env.AI_STEP_MODEL,
          env.AI_STEP_TIMEOUT_MS,
          env.PUBLIC_WEB_URL,
        )
      : null,
    aiLog,
    { perOrgHour: env.AI_STEP_PER_ORG_HOUR },
  );
  const flowWebhooks = new WebhookRunner(
    db,
    httpsTransport(),
    log.child({ component: "flow-webhooks" }),
    {
      timeoutMs: env.WEBHOOK_TIMEOUT_MS,
    },
  );
  const workers: Worker[] = [];
  let server: Server | null = null;

  async function deadLetter(consumer: string, job: Job<EventJob>, error: Error) {
    await db.query("select public.engage_record_failed_job($1, $2::uuid, $3::bigint, $4, $5)", [
      consumer,
      job.data.eventId ?? null,
      job.data.outboxId ?? null,
      error.message,
      job.attemptsMade,
    ]);
    await deadLetters.add(consumer, { ...job.data, consumer, error: error.message });
  }

  function startConsumer(consumer: Consumer) {
    const worker = new Worker<EventJob>(
      consumerQueue(consumer),
      async (job) => {
        const result = await consumer.handle(db, job.data);
        log.debug(
          { consumer: consumer.name, eventId: job.data.eventId, applied: result.applied },
          "event consumed",
        );
        return result;
      },
      { connection: blocking(), prefix, concurrency: env.CONSUMER_CONCURRENCY },
    );
    worker.on("failed", (job, error) => {
      if (!job) return;
      const final = job.attemptsMade >= (job.opts.attempts ?? 1);
      log[final ? "error" : "warn"](
        {
          consumer: consumer.name,
          eventId: job.data.eventId,
          attempt: job.attemptsMade,
          err: error.message,
        },
        final ? "job failed for good; dead-lettered" : "job failed; will retry",
      );
      if (final) {
        deadLetter(consumer.name, job, error).catch((err: unknown) =>
          log.error({ err, eventId: job.data.eventId }, "could not record dead letter"),
        );
      }
    });
    worker.on("error", (err) => log.error({ err: err.message }, "worker error"));
    workers.push(worker);
  }

  function startMaintenance() {
    const worker = new Worker(
      MAINTENANCE_QUEUE,
      async (job) => {
        if (job.name === "flow-messages") {
          if (!messages) return null;
          const codes = await otpCodes!.dispatch(env.MESSAGE_BATCH);
          return { ...(await messages.dispatch(env.MESSAGE_BATCH)), codes };
        }
        if (job.name === "flow-ai-steps") return await aiSteps.run(env.AI_STEP_BATCH);
        if (job.name === "flow-webhooks") return await flowWebhooks.run(env.WEBHOOK_BATCH);
        if (job.name === "flow-timers") {
          const scheduled = await flowEngine.fireSchedules();
          const moved = await flowEngine.processDue(env.FLOW_TIMER_BATCH);
          return { moved, scheduled };
        }
        if (job.name === "refresh-recent-stats") {
          const { rows } = await db.query<{ n: number }>(
            "select public.engage_refresh_recent_stats() as n",
          );
          return { refreshed: rows[0]?.n ?? 0 };
        }
        if (job.name === "expire-points") {
          // Empties wallets with no activity for the loyalty programme's expiry period.
          // Safe to run twice: each expiry has its own idempotency key.
          const { rows } = await db.query<{ n: number }>(
            "select public.engage_expire_points() as n",
          );
          return { expired: rows[0]?.n ?? 0 };
        }
        if (job.name === "run-automations") {
          // Resumes automation runs whose wait is over and starts runs for customers who've
          // gone quiet. Each run advances in its own subtransaction, so one failure stays put.
          const { rows } = await db.query<{ n: number }>(
            "select public.engage_automation_tick(500) as n",
          );
          return { advanced: rows[0]?.n ?? 0 };
        }
        if (job.name === "purge-webhook-deliveries") {
          const { rows } = await db.query<{ n: number }>(
            "select public.engage_webhook_purge($1) as n",
            [env.WEBHOOK_RETENTION_DAYS],
          );
          return { purged: rows[0]?.n ?? 0 };
        }
        return null;
      },
      { connection: blocking(), prefix, concurrency: 1 },
    );
    worker.on("error", (err) => log.error({ err: err.message }, "maintenance worker error"));
    workers.push(worker);
  }

  async function ready() {
    const database = await db
      .query("select 1")
      .then(() => true)
      .catch(() => false);
    const redis = await producer
      .ping()
      .then((r) => r === "PONG")
      .catch(() => false);
    return { database, redis };
  }

  function startHealth() {
    if (env.HEALTH_PORT === 0) return Promise.resolve();
    server = createServer((req, res) => {
      if (req.url === "/health/live") {
        res.writeHead(200, { "content-type": "application/json" }).end('{"status":"ok"}');
        return;
      }
      if (req.url === "/health/ready") {
        void ready().then((checks) => {
          const ok = checks.database && checks.redis;
          res
            .writeHead(ok ? 200 : 503, { "content-type": "application/json" })
            .end(JSON.stringify({ status: ok ? "ok" : "unavailable", checks }));
        });
        return;
      }
      res.writeHead(404).end();
    });
    return new Promise<void>((resolve) =>
      server!.listen(env.HEALTH_PORT, env.HEALTH_HOST, () => resolve()),
    );
  }

  return {
    relay,
    webhooks,
    db,
    queues,
    deadLetters,
    maintenance,
    ready,
    async start() {
      if (producer.status !== "ready") {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("Redis is not reachable")), 10_000);
          producer.once("ready", () => {
            clearTimeout(timer);
            resolve();
          });
        });
      }
      await producer.ping();
      for (const consumer of consumers) startConsumer(consumer);
      startMaintenance();
      await Promise.all(workers.map((w) => w.waitUntilReady()));
      await maintenance.upsertJobScheduler(
        "refresh-recent-stats",
        { every: env.STATS_REFRESH_MS },
        { name: "refresh-recent-stats", data: {} },
      );
      await maintenance.upsertJobScheduler(
        "expire-points",
        { pattern: env.POINTS_EXPIRY_CRON, tz: "UTC" },
        { name: "expire-points", data: {} },
      );
      await maintenance.upsertJobScheduler(
        "run-automations",
        { every: 60_000 },
        { name: "run-automations", data: {} },
      );
      await maintenance.upsertJobScheduler(
        "purge-webhook-deliveries",
        { pattern: "45 0 * * *", tz: "UTC" },
        { name: "purge-webhook-deliveries", data: {} },
      );
      await maintenance.upsertJobScheduler(
        "flow-timers",
        { every: env.FLOW_TIMER_MS },
        { name: "flow-timers", data: {} },
      );
      await maintenance.upsertJobScheduler(
        "flow-ai-steps",
        { every: env.AI_STEP_INTERVAL_MS },
        { name: "flow-ai-steps", data: {} },
      );
      await maintenance.upsertJobScheduler(
        "flow-webhooks",
        { every: env.WEBHOOK_INTERVAL_MS },
        { name: "flow-webhooks", data: {} },
      );
      if (messages) {
        await maintenance.upsertJobScheduler(
          "flow-messages",
          { every: env.MESSAGE_INTERVAL_MS },
          { name: "flow-messages", data: {} },
        );
      } else {
        await maintenance.removeJobScheduler("flow-messages");
      }
      relay.start();
      webhooks.start();
      await startHealth();
      log.info(
        {
          consumers: consumers.map((c) => c.name),
          prefix,
          healthPort: env.HEALTH_PORT || null,
          messageSender: env.MESSAGE_SENDER,
          webPush: !!webPush,
          aiSteps: !!env.OPENROUTER_API_KEY,
        },
        "worker started",
      );
    },
    async stop() {
      await relay.stop();
      await webhooks.stop();
      // Lets running jobs finish; unfinished ones are retried by another worker.
      await Promise.all(workers.map((w) => w.close()));
      await Promise.all([...queues.values(), deadLetters, maintenance].map((q) => q.close()));
      await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
      producer.disconnect();
      await db.end();
      log.info("worker stopped");
    },
  };
}
