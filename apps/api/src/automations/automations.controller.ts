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
import { CreateWorkflowBody, SaveWorkflowBody, TestWorkflowBody } from "./automations.schemas.js";
import { AutomationsService } from "./automations.service.js";

@ApiTags("automations")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("automations")
@UseInterceptors(IdempotencyInterceptor)
export class AutomationsController {
  constructor(private readonly automations: AutomationsService) {}

  @Get("options")
  @RequirePermissions("campaigns.read")
  @ApiOperation({
    summary: "What a workflow can refer to, and which actions the engine can't run yet.",
  })
  options(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.automations.options(user, tenant);
  }

  @Get("workflows")
  @RequirePermissions("campaigns.read")
  @ApiOperation({ summary: "Workflows, most recently changed first, with 30-day run counts." })
  list(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.automations.list(user, tenant);
  }

  @Post("workflows")
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "Create a draft workflow with a trigger and no steps." })
  create(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: CreateWorkflowBody }) body: CreateWorkflowBody,
  ) {
    return this.automations.create(user, tenant, meta, body);
  }

  @Get("workflows/:id")
  @RequirePermissions("campaigns.read")
  @ApiOperation({ summary: "One workflow." })
  get(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess, @UuidParam("id") id: string) {
    return this.automations.get(user, tenant, id);
  }

  @Put("workflows/:id")
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Save a draft or paused workflow as a new version.",
    description:
      "Send the `version` you loaded; a newer saved version gives `VERSION_CONFLICT`. Active " +
      "workflows can't be edited (`WORKFLOW_ACTIVE`). Runs already started keep the steps they " +
      "started with.",
  })
  save(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: SaveWorkflowBody }) body: SaveWorkflowBody,
  ) {
    return this.automations.save(user, tenant, meta, id, body);
  }

  @Post("workflows/:id/activate")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Switch a draft on. It reacts to events from now on.",
    description:
      "Runs the builder's checks first (`WORKFLOW_NOT_READY`), including actions that aren't " +
      "available yet (WhatsApp, coupon codes, entering a campaign) and purchase triggers.",
  })
  activate(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.automations.command(user, tenant, meta, id, "activate");
  }

  @Post("workflows/:id/pause")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "Pause: no new runs start and waiting runs hold until resumed." })
  pause(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.automations.command(user, tenant, meta, id, "pause");
  }

  @Post("workflows/:id/resume")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "Switch a paused workflow back on, after the same checks." })
  resume(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.automations.command(user, tenant, meta, id, "resume");
  }

  @Get("workflows/:id/runs")
  @RequirePermissions("campaigns.read")
  @ApiOperation({
    summary: "The latest 100 runs with each step's outcome. Customers are shown masked.",
  })
  runs(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess, @UuidParam("id") id: string) {
    return this.automations.runs(user, tenant, id);
  }

  @Post("workflows/:id/test")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.read")
  @ApiOperation({
    summary: "Walk the given steps for a made-up customer. Nothing is sent or saved.",
  })
  test(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
    @Body({ schema: TestWorkflowBody }) body: TestWorkflowBody,
  ) {
    return this.automations.test(user, tenant, id, body);
  }
}
