import { createHash, randomInt } from "node:crypto";
import { Inject, Injectable, SetMetadata } from "@nestjs/common";
import { type DatabaseHandle, type ApiScope, apiScopes } from "@engage/database";
import { sql } from "drizzle-orm";
import { DATABASE } from "../database/database.tokens.js";

export { apiScopes, type ApiScope };

/** Every key starts with this, so the guard can tell keys from InsForge access tokens. */
export const API_KEY_PREFIX = "eos_live_";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** `length` characters from [A-Za-z0-9], uniformly from a CSPRNG. */
export function randomToken(length: number): string {
  let out = "";
  for (let i = 0; i < length; i += 1) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

/** A new key: shown once, stored as a SHA-256 hash plus the first 13 characters. */
export function generateApiKey(): { secret: string; prefix: string; hash: string } {
  const secret = `${API_KEY_PREFIX}${randomToken(40)}`;
  return { secret, prefix: secret.slice(0, API_KEY_PREFIX.length + 4), hash: hashApiKey(secret) };
}

export function hashApiKey(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

/**
 * Organisation permissions each scope can use. A key gets the intersection of these and its
 * creator's current permissions. Scopes with no permission of their own (qr:read,
 * coupons:redeem) open only the routes marked with `@ApiKeyScope`.
 */
export const SCOPE_PERMISSIONS: Readonly<Record<ApiScope, readonly string[]>> = {
  "campaigns:read": ["campaigns.read"],
  "campaigns:write": ["campaigns.read", "campaigns.manage"],
  "customers:read": ["customers.read"],
  "qr:read": [],
  "rewards:read": ["rewards.read"],
  "coupons:redeem": ["redemptions.verify"],
  "analytics:read": ["analytics.read"],
};

export const API_KEY_SCOPES = "engage:api-key-scopes";

/**
 * Lets API keys with any of these scopes call a route that has no `@RequirePermissions`.
 * Without it such routes refuse keys: the database would otherwise apply the creator's full
 * rights, not the key's scopes.
 */
export const ApiKeyScope = (...scopes: ApiScope[]) => SetMetadata(API_KEY_SCOPES, scopes);

export interface ResolvedApiKey {
  id: string;
  organizationId: string;
  userId: string;
  prefix: string;
  scopes: ApiScope[];
}

@Injectable()
export class ApiKeyAuthenticator {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  /** Null for unknown, revoked or expired keys and keys whose creator has left. */
  async resolve(secret: string): Promise<ResolvedApiKey | null> {
    if (!/^eos_live_[A-Za-z0-9]{40}$/.test(secret)) return null;
    const { rows } = await this.database.db.execute<{
      key_id: string;
      organization_id: string;
      user_id: string;
      prefix: string;
      scopes: ApiScope[];
    }>(sql`select * from public.engage_api_key_authenticate(${hashApiKey(secret)})`);
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.key_id,
      organizationId: row.organization_id,
      userId: row.user_id,
      prefix: row.prefix,
      scopes: row.scopes,
    };
  }
}

/**
 * Fixed one-minute window per key, in this process. With several API instances the effective
 * limit is per instance; a shared store can replace it without changing callers.
 */
export class ApiKeyRateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();

  constructor(private readonly perMinute: number) {}

  /** Seconds to wait, or 0 when the request may go ahead. */
  take(keyId: string, now = Date.now()): number {
    const minute = now - (now % 60_000);
    const window = this.windows.get(keyId);
    if (!window || window.start !== minute) {
      if (this.windows.size > 10_000) this.prune(minute);
      this.windows.set(keyId, { start: minute, count: 1 });
      return 0;
    }
    if (window.count >= this.perMinute) return Math.ceil((minute + 60_000 - now) / 1000);
    window.count += 1;
    return 0;
  }

  private prune(minute: number) {
    for (const [key, w] of this.windows) if (w.start !== minute) this.windows.delete(key);
  }
}
