import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Put,
  UseInterceptors,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { CurrentUser, Meta, OrgScoped, RequirePermissions, Tenant } from "../auth/decorators.js";
import { IdempotencyInterceptor } from "../common/idempotency.interceptor.js";
import { UuidParam } from "../common/uuid-param.js";
import { OrgHeader } from "../organizations/organizations.controller.js";
import { ExperimentBody, ExposuresBody, StopBody } from "./experiments.schemas.js";
import { ExperimentsService } from "./experiments.service.js";

@ApiTags("experiments")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("experiments")
@UseInterceptors(IdempotencyInterceptor)
export class ExperimentsController {
  constructor(private readonly experiments: ExperimentsService) {}

  @Get()
  @RequirePermissions("campaigns.read")
  @ApiOperation({ summary: "Experiments, newest first, with results so far." })
  list(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.experiments.list(user, tenant);
  }

  @Get("options")
  @RequirePermissions("campaigns.read")
  @ApiOperation({ summary: "Campaigns, rewards and locations an experiment can use." })
  options(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.experiments.options(user, tenant);
  }

  @Get(":id")
  @RequirePermissions("campaigns.read")
  @ApiOperation({
    summary: "One experiment.",
    description:
      "`results` counts people assigned a variant and those who converted after that, before " +
      "it ended. `daily` holds cumulative conversion rates (%). A running experiment past its " +
      "end date shows as `completed`.",
  })
  get(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess, @UuidParam("id") id: string) {
    return this.experiments.get(user, tenant, id);
  }

  @Post()
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "Create a draft experiment. The planned sample is computed here." })
  create(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: ExperimentBody }) body: ExperimentBody,
  ) {
    return this.experiments.create(user, tenant, meta, body);
  }

  @Put(":id")
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "Replace a draft (`EXPERIMENT_LOCKED` once started)." })
  update(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: ExperimentBody }) body: ExperimentBody,
  ) {
    return this.experiments.update(user, tenant, meta, id, body);
  }

  @Post(":id/start")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Start a draft. It runs for its planned number of days.",
    description:
      "Refused while its campaigns aren't running or scheduled, or an offer's rewards " +
      "aren't active (`EXPERIMENT_NOT_READY`).",
  })
  start(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.experiments.start(user, tenant, meta, id);
  }

  @Post(":id/stop")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "Stop a running experiment early, with a reason. Final." })
  stop(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: StopBody }) body: StopBody,
  ) {
    return this.experiments.stop(user, tenant, meta, id, body);
  }
}

/** Player route: signed in, no organization header. */
@ApiTags("experiments")
@ApiBearerAuth()
@Controller()
export class PlayerExperimentsController {
  constructor(private readonly experiments: ExperimentsService) {}

  @Post("me/organizations/:orgId/experiments/exposures")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Which variant to show the caller, for experiments running in a campaign.",
    description:
      "Pass `campaignId` for message and offer experiments shown in that campaign, or null " +
      "for campaign experiments. The first call assigns the caller (sticky) if they're in the " +
      "audience; that is their exposure.",
  })
  exposures(
    @CurrentUser() user: AuthUser,
    @UuidParam("orgId") orgId: string,
    @Body({ schema: ExposuresBody }) body: ExposuresBody,
  ) {
    return this.experiments.exposures(user, orgId, body.campaignId);
  }
}
