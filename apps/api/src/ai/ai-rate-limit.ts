import { HttpException, HttpStatus, Inject, Injectable } from "@nestjs/common";
import { ENV, type Env } from "../config/env.js";

const HOUR = 3_600_000;

/**
 * Per-organization budget for AI requests: a sliding one-hour window, per API instance. Flow
 * design and recommendations share it.
 */
@Injectable()
export class AiRateLimiter {
  readonly #hits = new Map<string, number[]>();

  constructor(@Inject(ENV) private readonly env: Env) {}

  take(organizationId: string) {
    const now = Date.now();
    const recent = (this.#hits.get(organizationId) ?? []).filter((t) => now - t < HOUR);
    if (recent.length >= this.env.AI_REQUESTS_PER_HOUR) {
      throw new HttpException(
        {
          message: "Your workspace has used its AI requests for this hour. Try again later.",
          errorCode: "AI_RATE_LIMITED",
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    recent.push(now);
    this.#hits.set(organizationId, recent);
  }
}
