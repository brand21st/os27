import {
  BadGatewayException,
  Body,
  Controller,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { AiProviderError } from "../ai/ai-provider.js";
import type { AuthUser } from "../auth/auth.types.js";
import { CurrentUser } from "../auth/decorators.js";
import { aiPlanRequestSchema, type AiPlan, type AiPlanRequest } from "./ai-plan.schema.js";
import { HuntPlannerService } from "./hunt-planner.service.js";
import { SlidingWindowLimiter } from "./rate-limit.js";

/** Each AI plan costs money: cap it per signed-in user. */
export const AI_PLAN_LIMIT = { max: 10, windowMs: 10 * 60_000 };

@ApiTags("treasure-hunts")
@Controller("treasure-hunts")
export class TreasureHuntsController {
  private readonly limiter = new SlidingWindowLimiter(AI_PLAN_LIMIT.max, AI_PLAN_LIMIT.windowMs);

  constructor(private readonly planner: HuntPlannerService) {}

  @Post("ai-plan")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Plan a treasure hunt with AI. Needs sign-in. Returns a draft plan; nothing is saved.",
  })
  async aiPlan(
    @Body({ schema: aiPlanRequestSchema }) body: AiPlanRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<AiPlan> {
    if (!this.limiter.take(user.id)) {
      throw new HttpException(
        "Too many AI plans in a short time. Try again in a few minutes.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    try {
      return await this.planner.plan(body);
    } catch (error) {
      if (!(error instanceof AiProviderError)) throw error;
      switch (error.failure) {
        case "not_configured":
          throw new ServiceUnavailableException("AI planning isn't set up on this server yet.");
        case "busy":
          throw new ServiceUnavailableException("The AI is busy. Try again in a minute.");
        case "refused":
          throw new UnprocessableEntityException("The AI declined this brief. Try rewording it.");
        default:
          throw new BadGatewayException("The AI couldn't produce a usable plan. Try again.");
      }
    }
  }
}
