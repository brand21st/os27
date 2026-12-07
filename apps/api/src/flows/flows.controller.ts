import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put, UseInterceptors } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { CurrentUser, Meta, OrgScoped, RequirePermissions, Tenant } from "../auth/decorators.js";
import { IdempotencyInterceptor } from "../common/idempotency.interceptor.js";
import { UuidParam } from "../common/uuid-param.js";
import { OrgHeader } from "../organizations/organizations.controller.js";
import { PublishFlowBody, SaveFlowBody, ValidateFlowBody, VersionParam } from "./flows.schemas.js";
import { FlowsService } from "./flows.service.js";

@ApiTags("flows")
@ApiBearerAuth()
@Controller("flow-nodes")
export class FlowNodesController {
  constructor(private readonly flows: FlowsService) {}

  @Get()
  @ApiOperation({ summary: "Node library (live and planned steps) and flow templates." })
  list() {
    return this.flows.catalogue();
  }
}

@ApiTags("flows")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("campaigns/:id/flow")
@UseInterceptors(IdempotencyInterceptor)
export class CampaignFlowController {
  constructor(private readonly flows: FlowsService) {}

  @Get()
  @RequirePermissions("campaigns.read")
  @ApiOperation({ summary: "The flow draft, its validation issues and the live version number." })
  get(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess, @UuidParam("id") id: string) {
    return this.flows.get(user, tenant, id);
  }

  @Put()
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "Save the draft. Send the revision you loaded; a newer one gives 409." })
  save(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: SaveFlowBody }) body: SaveFlowBody,
  ) {
    return this.flows.save(user, tenant, meta, id, body.revision, body.graph);
  }

  @Post("validate")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.read")
  @ApiOperation({ summary: "Check a graph without saving it." })
  validate(@Body({ schema: ValidateFlowBody }) body: ValidateFlowBody) {
    return this.flows.validate(body.graph, body.forPublish);
  }

  @Post("publish")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Publish the draft as a new immutable version. Journeys already running keep theirs.",
  })
  publish(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: PublishFlowBody }) body: PublishFlowBody,
  ) {
    return this.flows.publish(user, tenant, meta, id, body.revision);
  }

  @Get("versions")
  @RequirePermissions("campaigns.read")
  versions(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess, @UuidParam("id") id: string) {
    return this.flows.versions(user, tenant, id);
  }

  @Get("versions/:version")
  @RequirePermissions("campaigns.read")
  version(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
    @Param("version", { schema: VersionParam }) version: number,
  ) {
    return this.flows.version(user, tenant, id, version);
  }

  @Get("stats")
  @RequirePermissions("campaigns.read")
  @ApiOperation({ summary: "Measured journey counts per status and per step." })
  stats(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess, @UuidParam("id") id: string) {
    return this.flows.stats(user, tenant, id);
  }
}
