import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Query,
  UseInterceptors,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { CurrentUser, Meta, OrgScoped, RequirePermissions, Tenant } from "../auth/decorators.js";
import { IdempotencyInterceptor } from "../common/idempotency.interceptor.js";
import { UuidParam } from "../common/uuid-param.js";
import { OrgHeader } from "../organizations/organizations.controller.js";
import {
  ChallengeBody,
  CodeAttemptBody,
  MyChallengesQuery,
  QuizAttemptBody,
} from "./challenges.schemas.js";
import { type ChallengeAction, ChallengesService } from "./challenges.service.js";

@ApiTags("challenges")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("challenges")
@UseInterceptors(IdempotencyInterceptor)
export class ChallengesController {
  constructor(private readonly challenges: ChallengesService) {}

  @Get()
  @RequirePermissions("campaigns.read")
  @ApiOperation({ summary: "Challenges with their completion stats. Running ones first." })
  list(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.challenges.list(user, tenant);
  }

  @Post()
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "Create a challenge as a draft." })
  create(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: ChallengeBody }) body: ChallengeBody,
  ) {
    return this.challenges.create(user, tenant, meta, body);
  }

  @Get(":id")
  @RequirePermissions("campaigns.read")
  @ApiOperation({ summary: "One challenge, including quiz answers and the secret code." })
  get(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess, @UuidParam("id") id: string) {
    return this.challenges.get(user, tenant, id);
  }

  @Patch(":id")
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Change a draft, scheduled or paused challenge.",
    description:
      "Running challenges must be paused first (`CHALLENGE_LIVE`). The goal can't change once " +
      "anyone has completed it (`CHALLENGE_GOAL_LOCKED`).",
  })
  update(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: ChallengeBody }) body: ChallengeBody,
  ) {
    return this.challenges.update(user, tenant, meta, id, body);
  }

  @Get(":id/results")
  @RequirePermissions("campaigns.read")
  @ApiOperation({
    summary: "Per-question scores, visit progress, wrong guesses and recent winners.",
  })
  results(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.challenges.results(user, tenant, id);
  }

  @Post(":id/activate")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "Start a draft. It shows as scheduled until its start date." })
  activate(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.act(user, tenant, meta, id, "activate");
  }

  @Post(":id/pause")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "Stop accepting attempts and visits until resumed." })
  pause(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.act(user, tenant, meta, id, "pause");
  }

  @Post(":id/resume")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "Resume a paused challenge." })
  resume(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.act(user, tenant, meta, id, "resume");
  }

  @Post(":id/end")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "End a challenge for good. Completions and results are kept." })
  end(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.act(user, tenant, meta, id, "end");
  }

  private act(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    action: ChallengeAction,
  ) {
    return this.challenges.act(user, tenant, meta, id, action);
  }
}

/** Player routes: signed in, no organization header. */
@ApiTags("challenges")
@ApiBearerAuth()
@Controller()
@UseInterceptors(IdempotencyInterceptor)
export class PlayerChallengesController {
  constructor(private readonly challenges: ChallengesService) {}

  @Get("me/organizations/:orgId/challenges")
  @ApiOperation({
    summary:
      "Challenges running today, with the caller's progress. Never includes answers or codes.",
    description: "Pass `businessId` for the ones shown at that business.",
  })
  mine(
    @CurrentUser() user: AuthUser,
    @UuidParam("orgId") orgId: string,
    @Query({ schema: MyChallengesQuery }) query: MyChallengesQuery,
  ) {
    return this.challenges.mine(user, orgId, query.businessId ?? null);
  }

  @Post("me/challenges/:id/quiz")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Answer a quiz: one option index per question, in order. Three tries per period.",
  })
  quiz(
    @CurrentUser() user: AuthUser,
    @UuidParam("id") id: string,
    @Body({ schema: QuizAttemptBody }) body: QuizAttemptBody,
  ) {
    return this.challenges.answerQuiz(user, id, body.answers);
  }

  @Post("me/challenges/:id/code")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Enter a secret code. Five wrong guesses a day." })
  code(
    @CurrentUser() user: AuthUser,
    @UuidParam("id") id: string,
    @Body({ schema: CodeAttemptBody }) body: CodeAttemptBody,
  ) {
    return this.challenges.enterCode(user, id, body.code);
  }
}
