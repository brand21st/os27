import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseInterceptors,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import {
  CurrentUser,
  Meta,
  OrgScoped,
  Public,
  RequirePermissions,
  Tenant,
} from "../auth/decorators.js";
import { IdempotencyInterceptor } from "../common/idempotency.interceptor.js";
import { UuidParam } from "../common/uuid-param.js";
import { OrgHeader } from "../organizations/organizations.controller.js";
import {
  CampaignAction,
  ClaimAction,
  CreateCampaignBody,
  CreateCheckpointBody,
  CreateClaimBody,
  DecideClaimBody,
  IssueTokenBody,
  JoinCampaignBody,
  ListCampaignsQuery,
  SearchCheckpointsQuery,
  SetPrizesBody,
  UpdateCheckpointBody,
  UpdateConfigBody,
  VerifyVisitBody,
} from "./campaigns.schemas.js";
import { CampaignsService } from "./campaigns.service.js";
import { EnginesService } from "./engines.service.js";
import { VisitsService } from "./visits.service.js";

@ApiTags("campaigns")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("campaigns")
@UseInterceptors(IdempotencyInterceptor)
export class CampaignsController {
  constructor(
    private readonly campaigns: CampaignsService,
    private readonly engines: EnginesService,
  ) {}

  @Get()
  @RequirePermissions("campaigns.read")
  @ApiOperation({ summary: "Campaigns with status, counts and window (CampaignSummary)." })
  list(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Query({ schema: ListCampaignsQuery }) query: ListCampaignsQuery,
  ) {
    return this.campaigns.list(user, tenant, query);
  }

  @Get(":id")
  @RequirePermissions("campaigns.read")
  @ApiOperation({ summary: "Campaign summary plus its current configuration." })
  get(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess, @UuidParam("id") id: string) {
    return this.campaigns.get(user, tenant, id);
  }

  @Post()
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Create a campaign from the wizard's config; `publish: true` publishes it at once.",
  })
  create(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: CreateCampaignBody }) body: CreateCampaignBody,
  ) {
    return this.campaigns.create(user, tenant, meta, body);
  }

  @Put(":id/config")
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Save a new configuration version. Live campaigns pick it up on the next publish.",
  })
  updateConfig(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: UpdateConfigBody }) body: UpdateConfigBody,
  ) {
    return this.campaigns.updateConfig(user, tenant, meta, id, body.config);
  }

  @Get(":id/links")
  @RequirePermissions("campaigns.read")
  @ApiOperation({ summary: "QR codes, rewards, hunts and coupons that depend on the campaign." })
  links(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.campaigns.links(user, tenant, id);
  }

  @Get(":id/versions")
  @RequirePermissions("campaigns.read")
  versions(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.campaigns.versions(user, tenant, id);
  }

  @Get(":id/checkpoints")
  @ApiOperation({ summary: "Checkpoints with their location and verified visit count." })
  checkpoints(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.campaigns.listCheckpoints(user, tenant, id);
  }

  @Post(":id/checkpoints")
  @RequirePermissions("campaigns.manage")
  createCheckpoint(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: CreateCheckpointBody }) body: CreateCheckpointBody,
  ) {
    return this.campaigns.createCheckpoint(user, tenant, meta, id, body);
  }

  @Get(":id/prizes")
  @RequirePermissions("campaigns.read")
  @ApiOperation({ summary: "Scan & win / spin & win: the prize table with chances and stock." })
  prizes(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.engines.prizes(user, tenant, id);
  }

  @Put(":id/prizes")
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Scan & win / spin & win: replace the prize table. Applies to the next play.",
    description:
      "Send existing prizes with their `id` to keep their awarded count; prizes left out are " +
      "taken off. Chances are per play and may add up to 100% at most; the rest is a loss.",
  })
  setPrizes(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: SetPrizesBody }) body: SetPrizesBody,
  ) {
    return this.engines.setPrizes(user, tenant, meta, id, body);
  }

  @Post(":id/:action")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiParam({ name: "action", enum: CampaignAction.options })
  @ApiOperation({
    summary: "Publish, pause, resume, archive or duplicate. Publishing again applies saved edits.",
  })
  transition(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Param("action") action: string,
  ) {
    const parsed = CampaignAction.safeParse(action);
    if (!parsed.success) throw new NotFoundException("Not found.");
    return this.campaigns.transition(user, tenant, meta, id, parsed.data);
  }
}

@ApiTags("checkpoints")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("checkpoints")
@UseInterceptors(IdempotencyInterceptor)
export class CheckpointsController {
  constructor(
    private readonly campaigns: CampaignsService,
    private readonly visits: VisitsService,
  ) {}

  @Get()
  @ApiOperation({
    summary: "Checkpoints in non-archived campaigns, by location or campaign (staff screens).",
  })
  search(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Query({ schema: SearchCheckpointsQuery }) query: SearchCheckpointsQuery,
  ) {
    return this.campaigns.searchCheckpoints(user, tenant, query);
  }

  @Patch(":id")
  @RequirePermissions("campaigns.manage")
  update(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: UpdateCheckpointBody }) body: UpdateCheckpointBody,
  ) {
    return this.campaigns.updateCheckpoint(user, tenant, meta, id, body);
  }

  @Post(":id/tokens")
  @ApiOperation({
    summary: "Staff: a single-use token for the rotating verification code (rotating_qr).",
    description:
      "Allowed for `visits.verify` holders and anyone working at the checkpoint's business. " +
      "Show `verifyUrl` as a QR code and fetch a new token before `expiresAt`.",
  })
  issueToken(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
    @Body({ schema: IssueTokenBody }) body: IssueTokenBody,
  ) {
    return this.visits.issueToken(user, tenant, id, body.ttlSeconds);
  }

  @Get(":id/claims")
  @ApiOperation({ summary: "Staff: pending visit requests (merchant_confirm), names masked." })
  claims(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.visits.pendingClaims(user, tenant, id);
  }
}

@ApiTags("visits")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("visit-claims")
@UseInterceptors(IdempotencyInterceptor)
export class StaffClaimsController {
  constructor(private readonly visits: VisitsService) {}

  @Post(":id/:action")
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: "action", enum: ClaimAction.options })
  @ApiOperation({
    summary: "Staff: confirm (records the visit) or reject a visit request.",
    description: "When rejecting, `reason` is shown to the customer.",
  })
  decide(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
    @Param("action") action: string,
    @Body({ schema: DecideClaimBody }) body: DecideClaimBody,
  ) {
    const parsed = ClaimAction.safeParse(action);
    if (!parsed.success) throw new NotFoundException("Not found.");
    return this.visits.decideClaim(
      user,
      tenant,
      id,
      parsed.data === "confirm",
      body?.reason ?? null,
    );
  }
}

/** Customer routes: signed in, no organization header. */
@ApiTags("participation")
@ApiBearerAuth()
@Controller()
@UseInterceptors(IdempotencyInterceptor)
export class ParticipationController {
  constructor(
    private readonly visits: VisitsService,
    private readonly engines: EnginesService,
  ) {}

  @Get("public/campaigns/:id")
  @Public()
  @ApiOperation({ summary: "A published campaign as customers see it. No sign-in needed." })
  publicCampaign(@UuidParam("id") id: string) {
    return this.visits.publicCampaign(null, id);
  }

  @Get("me/campaigns/:id")
  @ApiOperation({ summary: "The public campaign plus the caller's progress (`me`)." })
  myCampaign(@CurrentUser() user: AuthUser, @UuidParam("id") id: string) {
    return this.visits.publicCampaign(user, id);
  }

  @Post("campaigns/:id/join")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Join a published campaign. Records terms consent and any marketing consents given.",
  })
  join(
    @CurrentUser() user: AuthUser,
    @UuidParam("id") id: string,
    @Body({ schema: JoinCampaignBody }) body: JoinCampaignBody,
  ) {
    return this.visits.join(user, id, body);
  }

  @Post("me/campaigns/:id/coupons")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Coupon campaigns: your codes for the campaign's coupons.",
    description:
      "Hands out a code per active coupon on the first call (an unused single-use code, or the " +
      "shared code) and returns the same codes after that. Show the code at the counter.",
  })
  myCoupons(@CurrentUser() user: AuthUser, @UuidParam("id") id: string) {
    return this.engines.myCoupons(user, id);
  }

  @Get("me/campaigns/:id/instant-win")
  @ApiOperation({
    summary: "Scan & win / spin & win: plays left, the prizes on offer and your recent plays.",
  })
  myInstantWin(@CurrentUser() user: AuthUser, @UuidParam("id") id: string) {
    return this.engines.myInstantWin(user, id);
  }

  @Post("me/campaigns/:id/plays")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Scan & win / spin & win: spend a play and draw. Each verified visit earns one play.",
    description:
      "The draw happens on the server. A win returns a reward claim to show at the counter.",
  })
  play(@CurrentUser() user: AuthUser, @UuidParam("id") id: string) {
    return this.engines.play(user, id);
  }

  @Post("visits/verify")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Verify a visit with the token from the staff screen (rotating_qr)." })
  verify(@CurrentUser() user: AuthUser, @Body({ schema: VerifyVisitBody }) body: VerifyVisitBody) {
    return this.visits.verifyWithToken(user, body.token);
  }

  @Post("visit-claims")
  @ApiOperation({
    summary: "Ask staff to confirm a visit after scanning a checkpoint code (merchant_confirm).",
    description: "Scanning again while a request is pending returns the same request.",
  })
  createClaim(
    @CurrentUser() user: AuthUser,
    @Body({ schema: CreateClaimBody }) body: CreateClaimBody,
  ) {
    return this.visits.createClaim(user, body.qrCode);
  }

  @Get("visit-claims/:id")
  @ApiOperation({ summary: "Status of your visit request; poll until confirmed or rejected." })
  getClaim(@CurrentUser() user: AuthUser, @UuidParam("id") id: string) {
    return this.visits.getClaim(user, id);
  }
}
