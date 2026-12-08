import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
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
import { FlowAiService } from "./flow-ai.service.js";
import {
  EditFlowBody,
  GenerateFlowBody,
  PublishFlowBody,
  SaveFlowBody,
  ValidateFlowBody,
  VersionParam,
} from "./flows.schemas.js";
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

/** Participant route: signed in, no organization header. */
@ApiTags("flows")
@ApiBearerAuth()
@Controller("me/campaigns/:id/journey")
export class MyJourneyController {
  constructor(private readonly flows: FlowsService) {}

  @Get()
  @ApiOperation({
    summary: "The caller's progress in a campaign's journey: next step, milestones, closing message.",
  })
  get(@CurrentUser() user: AuthUser, @UuidParam("id") id: string) {
    return this.flows.myJourney(user, id);
  }
}

@ApiTags("flows")
@ApiBearerAuth()
@Controller("flow-ai")
export class FlowAiStatusController {
  constructor(private readonly ai: FlowAiService) {}

  @Get()
  @ApiOperation({ summary: "Whether AI flow design is available, and the configured model." })
  status() {
    return this.ai.status();
  }
}

@ApiTags("flows")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("campaigns/:id/flow")
@UseInterceptors(IdempotencyInterceptor)
export class CampaignFlowController {
  constructor(
    private readonly flows: FlowsService,
    private readonly ai: FlowAiService,
  ) {}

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
  versions(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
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
  stats(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.flows.stats(user, tenant, id);
  }

  @Post("ai/generate")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Ask AI for a flow (or clarifying questions). Returns a proposal; nothing is saved.",
  })
  generate(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
    @Body({ schema: GenerateFlowBody }) body: GenerateFlowBody,
  ) {
    return this.ai.generate(user, tenant, id, body);
  }

  @Post("ai/edit")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Ask AI to change the given flow. Returns the proposal and a diff; nothing is saved.",
  })
  edit(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
    @Body({ schema: EditFlowBody }) body: EditFlowBody,
  ) {
    return this.ai.edit(user, tenant, id, body);
  }
}
