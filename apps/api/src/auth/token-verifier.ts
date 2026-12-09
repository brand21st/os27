import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { createRemoteJWKSet, errors, type JWTVerifyGetKey, jwtVerify } from "jose";
import { ENV, type Env } from "../config/env.js";
import type { AuthUser } from "./auth.types.js";

/** Resolves the public key for a token. Real JWKS in production, a local key set in tests. */
export const TOKEN_KEYS = Symbol("TOKEN_KEYS");

export function remoteTokenKeys(env: Env): JWTVerifyGetKey {
  return createRemoteJWKSet(new URL(`${env.INSFORGE_URL}/.well-known/jwks.json`), {
    cooldownDuration: 30_000,
    cacheMaxAge: 10 * 60_000,
    timeoutDuration: 5_000,
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Verifies InsForge access tokens.
 *
 * InsForge signs user access tokens with RS256 (key id in the JWKS) and the claims
 * `{ sub, email, role: "authenticated" }`, valid for 15 minutes. Only those are accepted:
 * the HS256 anon key, admin tokens and refresh tokens are all rejected.
 */
@Injectable()
export class TokenVerifier {
  constructor(@Inject(TOKEN_KEYS) private readonly keys: JWTVerifyGetKey) {}

  async verify(token: string): Promise<AuthUser> {
    let payload: Record<string, unknown>;
    try {
      ({ payload } = await jwtVerify(token, this.keys, {
        algorithms: ["RS256"],
        requiredClaims: ["sub", "exp"],
        clockTolerance: 30,
      }));
    } catch (error) {
      if (error instanceof errors.JWTExpired) {
        throw new UnauthorizedException("Your session has expired. Sign in again.", {
          errorCode: "SESSION_EXPIRED",
        });
      }
      throw new UnauthorizedException("Sign in to continue.");
    }
    if (
      payload.role !== "authenticated" ||
      typeof payload.sub !== "string" ||
      !UUID.test(payload.sub)
    ) {
      throw new UnauthorizedException("Sign in to continue.");
    }
    return {
      id: payload.sub.toLowerCase(),
      email: typeof payload.email === "string" ? payload.email.toLowerCase() : null,
      ...(typeof payload.iat === "number" ? { issuedAt: payload.iat } : {}),
    };
  }
}

export function tokenKeysProvider() {
  return { provide: TOKEN_KEYS, inject: [ENV], useFactory: remoteTokenKeys };
}
