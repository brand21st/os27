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
 * Messages raised by Engage's own triggers and functions are written for users and are
 * safe to return. Postgres's built-in messages (row-level security, permission denied,
 * constraint names) reveal schema details and are replaced with generic text.
 */
export function isEngageMessage(error: PgError): boolean {
  return !/row-level security|permission denied|violates|constraint|relation|column/i.test(
    error.message,
  );
}
