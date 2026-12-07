import {
  Controller,
  Get,
  HttpStatus,
  Res,
  ServiceUnavailableException,
  VERSION_NEUTRAL,
} from "@nestjs/common";
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from "@nestjs/swagger";
import { HealthCheckService } from "@nestjs/terminus";
import type { FastifyReply } from "fastify";
import { Public } from "../auth/decorators.js";
import { DatabaseHealthIndicator } from "./database.health.js";
import { LifecycleHealthIndicator } from "./lifecycle.health.js";

@ApiTags("health")
@Public()
@Controller({ path: "health", version: VERSION_NEUTRAL })
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly lifecycle: LifecycleHealthIndicator,
    private readonly database: DatabaseHealthIndicator,
  ) {}

  @Get("live")
  @ApiOperation({ summary: "Liveness: the process is up and serving requests." })
  @ApiOkResponse({ description: "Process is alive." })
  live() {
    return { status: "ok" as const };
  }

  @Get("ready")
  @ApiOperation({
    summary: "Readiness: the API can take traffic (dependencies reachable, not shutting down).",
  })
  @ApiOkResponse({ description: "Ready to serve traffic." })
  @ApiServiceUnavailableResponse({ description: "Not ready; the body lists failing checks." })
  async ready(@Res({ passthrough: true }) reply: FastifyReply) {
    try {
      return await this.health.check([() => this.lifecycle.check(), () => this.database.check()]);
    } catch (error) {
      if (error instanceof ServiceUnavailableException) {
        void reply.status(HttpStatus.SERVICE_UNAVAILABLE);
        return error.getResponse();
      }
      throw error;
    }
  }
}
