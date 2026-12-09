import { z } from "zod";

const int = (min: number, max: number, fallback: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  /** Restricted `engage_worker` role: EXECUTE on the worker functions, no table access. */
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DATABASE_POOL_MAX: int(1, 20, 5),
  /** Redis for BullMQ (`redis://` or `rediss://`). Upstash or any Redis 6.2+. */
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  /** Key prefix for every queue, so environments can share one Redis. */
  QUEUE_PREFIX: z
    .string()
    .regex(/^[a-z0-9-]{1,32}$/)
    .default("engage"),
  HEALTH_HOST: z.string().min(1).default("0.0.0.0"),
  /** 0 turns the health server off. */
  HEALTH_PORT: int(0, 65535, 4100),

  /** How often the relay polls the outbox when it is idle. */
  RELAY_INTERVAL_MS: int(50, 60_000, 1000),
  RELAY_BATCH_SIZE: int(1, 500, 100),
  /** How long a leased outbox row stays hidden from other relays. */
  RELAY_LEASE_SECONDS: int(5, 600, 30),
  /** Failed enqueue attempts before an outbox row is dead-lettered. */
  RELAY_MAX_ATTEMPTS: int(1, 50, 10),

  /** Attempts per consumer job before it goes to the dead-letter queue. */
  JOB_ATTEMPTS: int(1, 50, 5),
  /** First retry delay; doubles each time. */
  JOB_BACKOFF_MS: int(10, 600_000, 2000),
  CONSUMER_CONCURRENCY: int(1, 50, 5),
  /** Scheduled roll-up of today's and yesterday's aggregates (QR scans have no events). */
  STATS_REFRESH_MS: int(10_000, 86_400_000, 300_000),
  /** When loyalty points expire (cron, UTC). Daily at 00:30 by default. */
  POINTS_EXPIRY_CRON: z
    .string()
    .regex(/^\S+( \S+){4,5}$/, "Must be a cron pattern")
    .default("30 0 * * *"),
  /** How often due flow timers (delays, check-in deadlines) are fired. */
  FLOW_TIMER_MS: int(1000, 3_600_000, 15_000),
  FLOW_TIMER_BATCH: int(1, 500, 100),
  /**
   * Who delivers flow messages. "log" writes a line per message and delivers nothing (the only
   * sender until a provider is configured; WhatsApp OTP codes use it too); "off" leaves messages
   * and codes queued.
   */
  MESSAGE_SENDER: z.enum(["log", "off"]).default("log"),
  MESSAGE_INTERVAL_MS: int(1000, 3_600_000, 10_000),
  MESSAGE_BATCH: int(1, 200, 50),
  /** Base URL of the web app, for unsubscribe links in messages. */
  PUBLIC_WEB_URL: z.url({ protocol: /^https?$/ }).default("http://localhost:3000"),

  /**
   * Web push (VAPID). With both keys set, push messages are delivered to browsers; without
   * them they go to MESSAGE_SENDER like other channels. The public key is also served to the
   * web app by the API (VAPID_PUBLIC_KEY there).
   */
  VAPID_PUBLIC_KEY: z
    .string()
    .regex(/^[A-Za-z0-9_-]{80,100}$/)
    .optional(),
  VAPID_PRIVATE_KEY: z
    .string()
    .regex(/^[A-Za-z0-9_-]{40,50}$/)
    .optional(),
  /** Contact for push services: a mailto: address or https URL. */
  VAPID_SUBJECT: z
    .string()
    .regex(/^(mailto:\S+@\S+|https:\/\/\S+)$/)
    .default("mailto:support@engage.local"),

  /**
   * OpenRouter key for AI steps in journeys (server-side only). Without it every AI step takes
   * its fallback straight away.
   */
  OPENROUTER_API_KEY: z.string().min(20).optional(),
  /** Model for AI steps (`provider/model`, must support tool calling). A small, fast one suits. */
  AI_STEP_MODEL: z
    .string()
    .regex(/^[a-z0-9-]+\/[A-Za-z0-9._:-]+$/)
    .default("anthropic/claude-haiku-5.5"),
  AI_STEP_TIMEOUT_MS: int(2000, 120_000, 20_000),
  /** AI choices per organization per hour (all workers); beyond it steps use their fallback. */
  AI_STEP_PER_ORG_HOUR: int(1, 100_000, 500),
  AI_STEP_INTERVAL_MS: int(1000, 600_000, 5000),
  AI_STEP_BATCH: int(1, 100, 10),
  /** Outgoing "Webhook request" calls (phase 10): how often, how many at once, time limit. */
  WEBHOOK_INTERVAL_MS: int(1000, 600_000, 5000),
  WEBHOOK_BATCH: int(1, 100, 20),
  WEBHOOK_TIMEOUT_MS: int(1000, 30_000, 10_000),
  SHUTDOWN_TIMEOUT_MS: int(1000, 120_000, 25_000),

  /**
   * Integration webhooks (signed deliveries to organisations' endpoints): how often the sender
   * looks for due deliveries when it is idle, and how many it leases at once. Each POST uses
   * WEBHOOK_TIMEOUT_MS, like flow webhook requests.
   */
  WEBHOOK_SENDER_INTERVAL_MS: int(100, 60_000, 1000),
  WEBHOOK_BATCH_SIZE: int(1, 100, 20),
  /** How long a leased delivery stays hidden from other senders; must exceed the timeout. */
  WEBHOOK_LEASE_SECONDS: int(15, 600, 60),
  /** Attempts per delivery before it is marked failed (tests are tried once). */
  WEBHOOK_MAX_ATTEMPTS: int(1, 20, 6),
  /** Settled deliveries older than this are deleted daily. */
  WEBHOOK_RETENTION_DAYS: int(1, 365, 30),
});

export type Env = z.output<typeof envSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid worker environment:\n${issues}`);
  }
  return parsed.data;
}
