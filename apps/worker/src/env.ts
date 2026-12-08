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
  SHUTDOWN_TIMEOUT_MS: int(1000, 120_000, 25_000),

  /** How often the webhook sender looks for due deliveries when it is idle. */
  WEBHOOK_INTERVAL_MS: int(100, 60_000, 1000),
  WEBHOOK_BATCH_SIZE: int(1, 100, 20),
  /** How long one POST may take. */
  WEBHOOK_TIMEOUT_MS: int(1000, 30_000, 10_000),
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
