/** A Postgres error as raised by node-postgres (Drizzle wraps it in `cause`). */
export interface PgError {
  code: string;
  message: string;
  constraint?: string;
}

export function asPgError(error: unknown): PgError | null {
  for (let e = error, depth = 0; e && depth < 4; depth++) {
    const candidate = e as Partial<PgError> & { cause?: unknown };
    if (typeof candidate.code === "string" && /^[0-9A-Z]{5}$/.test(candidate.code)) {
      return candidate as PgError;
    }
    e = candidate.cause;
  }
  return null;
}

export const PgCode = {
  UNIQUE_VIOLATION: "23505",
  FOREIGN_KEY_VIOLATION: "23503",
  CHECK_VIOLATION: "23514",
  NOT_NULL_VIOLATION: "23502",
  INVALID_TEXT: "22P02",
  NUMERIC_OUT_OF_RANGE: "22003",
  INSUFFICIENT_PRIVILEGE: "42501",
  RAISE_EXCEPTION: "P0001",
  NO_DATA_FOUND: "P0002",
} as const;

/**
 * Business-rule errors raised by Engage's database functions as `CODE: message` (errcode P0001),
 * with the HTTP status each one maps to. Unlisted codes map to 409.
 */
export const DOMAIN_ERROR_STATUS: Record<string, number> = {
  CAMPAIGN_NOT_FOUND: 404,
  CHECKPOINT_NOT_FOUND: 404,
  CLAIM_NOT_FOUND: 404,
  CUSTOMER_BLOCKED: 403,
  CONSENT_REQUIRED: 422,
  TOKEN_INVALID: 410,
  CAMPAIGN_ENDED: 409,
  CAMPAIGN_NOT_LIVE: 409,
  CHECKPOINT_INACTIVE: 409,
  NOT_JOINED: 409,
  VISIT_LIMIT: 409,
  ALREADY_VERIFIED_TODAY: 409,
  WRONG_VERIFICATION_METHOD: 409,
  CLAIM_NOT_PENDING: 409,
  // M5: rewards and points
  REWARD_NOT_FOUND: 404,
  CUSTOMER_NOT_FOUND: 404,
  REWARD_NOT_AVAILABLE: 409,
  NOT_ELIGIBLE: 409,
  INSUFFICIENT_POINTS: 409,
  CLAIM_LIMIT: 409,
  OUT_OF_STOCK: 409,
  ALREADY_REDEEMED: 409,
  CLAIM_CANCELLED: 409,
  CLAIM_NOT_CANCELLABLE: 409,
  CLAIM_EXPIRED: 410,
  LOCATION_NOT_ALLOWED: 403,
  INVALID_ADJUSTMENT: 422,
  // M6: event pipeline
  FORBIDDEN: 403,
  FAILED_JOB_NOT_FOUND: 404,
  ALREADY_REPLAYED: 409,
  EVENT_GONE: 410,
  INVALID_RANGE: 422,
  // Organisation settings
  DOMAIN_NOT_ALLOWED: 422,
  // Counter
  MEMBER_NOT_FOUND: 404,
  ALREADY_CHECKED_IN: 409,
  // Coupons
  COUPON_NOT_FOUND: 404,
  COUPON_NOT_SINGLE_USE: 409,
  COUPON_ENDED: 409,
  COUPON_PAUSED: 409,
  COUPON_NOT_STARTED: 409,
  COUPON_EXPIRED: 410,
  COUPON_LIMIT: 409,
  COUPON_CUSTOMER_LIMIT: 409,
  MEMBER_REQUIRED: 422,
  INVALID_QUANTITY: 422,
  CODE_SPACE_EXHAUSTED: 409,
  // Leaderboards
  LEADERBOARD_NOT_FOUND: 404,
  LEADERBOARD_NOT_LIVE: 409,
  // Challenges
  NOT_A_PLAYER: 403,
  INVALID_ANSWERS: 422,
  TOO_MANY_GUESSES: 429,
  NO_ATTEMPTS_LEFT: 409,
  CHALLENGE_NOT_OPEN: 409,
  ALREADY_COMPLETED: 409,
  // Gamification
  XP_SOURCE_NOT_AVAILABLE: 422,
  CRITERION_NOT_AVAILABLE: 422,
  INVALID_XP_RULES: 422,
  INVALID_LEVELS: 422,
  UNKNOWN_REWARD: 422,
  // Contests
  CONTEST_NOT_FOUND: 404,
  ENTRY_NOT_FOUND: 404,
  PHOTO_UPLOADS_NOT_AVAILABLE: 422,
  INVALID_DECISION: 422,
  REASON_REQUIRED: 422,
  INVALID_SCORES: 422,
  INVALID_ENTRY: 422,
  NOT_A_JUDGE: 403,
  ENTRY_LIMIT: 409,
  ENTRIES_CLOSED: 409,
  // Campaign engines
  WRONG_CAMPAIGN_TYPE: 409,
  NO_PLAYS_LEFT: 409,
  // Experiments
  EXPERIMENT_LOCKED: 409,
  EXPERIMENT_STATUS: 409,
  // Campaign flows, phase 6
  PUSH_NOT_A_CUSTOMER: 403,
  // Campaign flows, phase 8
  FLOW_NOT_FOUND: 404,
  FLOW_SEGMENT_NOT_FOUND: 404,
  FLOW_NOT_MANUAL: 409,
  FLOW_WEBHOOK_INVALID: 422,
  // Campaign flows, phase 13
  OTP_INVALID: 422,
  CONTEST_INVALID: 422,
  CONTEST_OPEN: 409,
  CONTEST_ANNOUNCED: 409,
};

/** Splits `CODE: message`. Returns null for other messages. */
export function parseDomainError(message: string): { code: string; message: string } | null {
  const match = /^([A-Z][A-Z0-9_]{2,63}): (.+)$/s.exec(message);
  return match ? { code: match[1]!, message: match[2]! } : null;
}

/**
 * Messages raised by Engage's own triggers and functions are written for users and are
 * safe to return. Postgres's built-in messages (row-level security, permission denied,
 * constraint names) reveal schema details and are replaced with generic text.
 */
export function isEngageMessage(error: PgError): boolean {
  return !/row-level security|permission denied|violates|constraint|relation|column/i.test(
    error.message,
  );
}
