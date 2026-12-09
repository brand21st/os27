import { z } from "zod";

const booleanString = z
  .enum(["true", "false", "1", "0"])
  .transform((value) => value === "true" || value === "1");

const originList = z
  .string()
  .default("")
  .transform((value) =>
    value
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.url({ protocol: /^https?$/ })));

export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    HOST: z.string().min(1).default("0.0.0.0"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    CORS_ORIGINS: originList,
    TRUST_PROXY: booleanString.default(false),
    SWAGGER_ENABLED: booleanString.optional(),
    SHUTDOWN_DRAIN_MS: z.coerce.number().int().min(0).max(60_000).default(5_000),
    SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(25_000),
    /** Restricted `engage_api` role. Never the superuser or project_admin URL. */
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(40).default(10),
    /** InsForge project URL. Access tokens are verified against its JWKS. */
    INSFORGE_URL: z.url({ protocol: /^https?$/ }).transform((url) => url.replace(/\/+$/, "")),
    /** Public URL of the web app, used to build invitation links. */
    WEB_APP_URL: z
      .url({ protocol: /^https?$/ })
      .default("http://localhost:3002")
      .transform((url) => url.replace(/\/+$/, "")),
    /** Base of printed QR short links; `GET /q/:code` on this API serves them. */
    SHORT_LINK_BASE_URL: z
      .url({ protocol: /^https?$/ })
      .default("http://localhost:4000/q")
      .transform((url) => url.replace(/\/+$/, "")),
    /**
     * Secret mixed into the daily visitor hash for QR scan counts (no IPs are stored).
     * Optional: without it a random per-process secret is used, so unique-visitor counts
     * restart when the API restarts.
     */
    QR_VISITOR_SECRET: z.string().min(32).optional(),
    /** Requests per minute each API key may make (per API instance). */
    API_KEY_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(100_000).default(600),

    /** OpenRouter key provisioned by InsForge. Unset = AI features answer 503. */
    OPENROUTER_API_KEY: z
      .string()
      .optional()
      .transform((value) => value?.trim() || undefined),
    OPENROUTER_MODEL: z.string().min(1).default("anthropic/claude-opus-5.5"),

    /**
     * Which InsForge Razorpay environment bills organisations: "test" while trying it out,
     * "live" to charge real money. Unset = billing is shown but nothing can be bought.
     */
    RAZORPAY_ENVIRONMENT: z
      .string()
      .optional()
      .transform((value) => value?.trim() || undefined)
      .pipe(z.enum(["test", "live"]).optional()),
  })
  .transform((env) => ({
    ...env,
    SWAGGER_ENABLED: env.SWAGGER_ENABLED ?? env.NODE_ENV !== "production",
  }));

export type Env = z.output<typeof envSchema>;

/** Injection token for the validated environment. */
export const ENV = Symbol("ENV");

/** Parses and validates the environment. Throws a readable error listing every problem. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
