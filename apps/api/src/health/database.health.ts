import { Inject, Injectable } from "@nestjs/common";
import { HealthIndicatorService } from "@nestjs/terminus";
import type { DatabaseHandle } from "@engage/database";
import { DATABASE } from "../database/database.tokens.js";

const TIMEOUT_MS = 2_000;

/** Reports down when Postgres does not answer a trivial query within the timeout. */
@Injectable()
export class DatabaseHealthIndicator {
  constructor(
    private readonly indicators: HealthIndicatorService,
    @Inject(DATABASE) private readonly database: DatabaseHandle,
  ) {}

  async check(key = "database") {
    const indicator = this.indicators.check(key);
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.database.ping(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("timed out")), TIMEOUT_MS);
        }),
      ]);
      return indicator.up();
    } catch (error) {
      // Never echo driver errors: they can contain hostnames or connection details.
      return indicator.down({
        reason: (error as Error).message === "timed out" ? "timeout" : "unreachable",
      });
    } finally {
      clearTimeout(timer);
    }
  }
}
