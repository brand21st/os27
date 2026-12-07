import { type BeforeApplicationShutdown, Inject, Injectable, Logger } from "@nestjs/common";
import { setTimeout as sleep } from "node:timers/promises";
import { ENV, type Env } from "../config/env.js";

/**
 * Tracks whether the process is shutting down. On a termination signal it
 * flips readiness to "draining" and waits SHUTDOWN_DRAIN_MS so load balancers
 * stop routing new traffic before Fastify stops accepting connections.
 */
@Injectable()
export class ShutdownState implements BeforeApplicationShutdown {
  private readonly logger = new Logger(ShutdownState.name);
  private isDraining = false;

  constructor(@Inject(ENV) private readonly env: Env) {}

  get draining(): boolean {
    return this.isDraining;
  }

  async beforeApplicationShutdown(signal?: string): Promise<void> {
    this.isDraining = true;
    if (!signal) return;
    this.logger.log(`Received ${signal}; draining for ${this.env.SHUTDOWN_DRAIN_MS}ms`);
    if (this.env.SHUTDOWN_DRAIN_MS > 0) await sleep(this.env.SHUTDOWN_DRAIN_MS);
  }
}
