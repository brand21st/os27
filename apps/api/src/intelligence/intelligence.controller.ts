import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseInterceptors } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { CurrentUser, Meta, OrgScoped, RequirePermissions, Tenant } from "../auth/decorators.js";
import { IdempotencyInterceptor } from "../common/idempotency.interceptor.js";
import { UuidParam } from "../common/uuid-param.js";
import { OrgHeader } from "../organizations/organizations.controller.js";
import { AskBody, DecisionBody } from "./intelligence.schemas.js";
import { IntelligenceService } from "./intelligence.service.js";

@ApiTags("intelligence")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("intelligence")
@UseInterceptors(IdempotencyInterceptor)
export class IntelligenceController {
  constructor(private readonly intelligence: IntelligenceService) {}

  @Get("summary")
  @RequirePermissions("analytics.read")
  @ApiOperation({
    summary: "How the last 30 days went, across the whole organisation.",
    description: "Built from aggregate counts only. Every highlight links to where it's shown.",
  })
  summary(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.intelligence.summary(user, tenant);
  }

  @Get("recommendations")
  @RequirePermissions("analytics.read")
  @ApiOperation({
    summary: "Recommendations, newest first.",
    description:
      "The analysis re-runs at most once a day and opens at most one pending recommendation " +
      "per kind. Approving one runs nothing.",
  })
  recommendations(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.intelligence.recommendations(user, tenant);
  }

  @Post("recommendations/:id/decision")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "Approve or dismiss a pending recommendation (`ALREADY_DECIDED`)." })
  decide(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: DecisionBody }) body: DecisionBody,
  ) {
    return this.intelligence.decide(user, tenant, meta, id, body);
  }

  @Get("growth-plan")
  @RequirePermissions("analytics.read")
  @ApiOperation({
    summary: "A 30/60/90-day plan from the recommendations that weren't dismissed.",
    description: "Targets are suggestions, not forecasts.",
  })
  growthPlan(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.intelligence.growthPlan(user, tenant);
  }

  @Get("answers")
  @RequirePermissions("analytics.read")
  @ApiOperation({ summary: "The organisation's questions and answers, newest first (50)." })
  answers(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.intelligence.answers(user, tenant);
  }

  @Post("ask")
  @RequirePermissions("analytics.read")
  @ApiOperation({
    summary: "Ask a question about the business.",
    description:
      "Answers come from aggregate figures. With OPENROUTER_API_KEY set, a model words the " +
      "answer; any wording that cites a figure it wasn't given is discarded for the fixed " +
      "wording (`wording: rules`).",
  })
  ask(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Body({ schema: AskBody }) body: AskBody,
  ) {
    return this.intelligence.ask(user, tenant, body);
  }

  @Post("answers/:id/proposal")
  @RequirePermissions("analytics.read")
  @ApiOperation({
    summary: "Send an answer's suggested campaign for approval.",
    description:
      "Creates a pending recommendation, or links the answer to the one already open for the " +
      "same kind.",
  })
  sendProposal(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.intelligence.sendProposal(user, tenant, meta, id);
  }
}
