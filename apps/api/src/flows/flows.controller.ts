import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  UseInterceptors,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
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
import { FlowAiService } from "./flow-ai.service.js";
import { FlowRecommendationsService } from "./flow-recommendations.service.js";
import {
  AnswerFormBody,
  CheckLocationBody,
  ContestEntryBody,
  JudgeEntryBody,
  NodeIdParam,
  PlayGameBody,
  SendOtpBody,
  VerifyOtpBody,
  DraftContentBody,
  EditFlowBody,
  GenerateFlowBody,
  JourneyWebhookBody,
  ListFlowRunsQuery,
  ManualStartBody,
  PublishFlowBody,
  RecommendationDecisionBody,
  SaveFlowBody,
  UnsubscribeBody,
  ValidateFlowBody,
  VersionParam,
} from "./flows.schemas.js";
import { FlowsService } from "./flows.service.js";

/** Opt-out links in flow messages. No sign-in: the link's token is the proof. */
@ApiTags("flows")
@Controller("public/unsubscribe")
export class UnsubscribeController {
  constructor(private readonly flows: FlowsService) {}

  @Post()
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Withdraw consent for the channel a message came on. Idempotent.",
  })
  unsubscribe(@Body({ schema: UnsubscribeBody }) body: UnsubscribeBody) {
    return this.flows.unsubscribe(body.token);
  }
}

/**
 * Journey webhooks: the organization's own systems start journeys (trigger.webhook) or report
 * purchases (trigger.purchase). No sign-in: the campaign's webhook key is the proof.
 */
@ApiTags("flows")
@Controller("public/journeys/:id/webhook")
export class JourneyWebhookController {
  constructor(private readonly flows: FlowsService) {}

  @Post()
  @Public()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary:
      "Start a participant's journey or report a purchase. Send the key as Authorization: Bearer.",
  })
  receive(
    @UuidParam("id") id: string,
    @Headers("authorization") authorization: string | undefined,
    @Body({ schema: JourneyWebhookBody }) body: JourneyWebhookBody,
  ) {
    return this.flows.receiveWebhook(id, authorization, body);
  }
}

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
    summary:
      "The caller's progress in a campaign's journey: next step, milestones, closing message.",
  })
  get(@CurrentUser() user: AuthUser, @UuidParam("id") id: string) {
    return this.flows.myJourney(user, id);
  }

  @Post("answers")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Answer the form the journey waits at, or the start form (phase 11). Checked and scored on the server.",
  })
  answer(
    @CurrentUser() user: AuthUser,
    @UuidParam("id") id: string,
    @Body({ schema: AnswerFormBody }) body: AnswerFormBody,
  ) {
    return this.flows.answer(user, id, body.nodeId, body.answers);
  }

  @Post("play")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Play the spin-the-wheel or scratch card the journey waits at (phase 12). The prize is drawn on the server.",
  })
  play(
    @CurrentUser() user: AuthUser,
    @UuidParam("id") id: string,
    @Body({ schema: PlayGameBody }) body: PlayGameBody,
  ) {
    return this.flows.play(user, id, body.nodeId);
  }

  @Post("location")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Share a position once for the location check the journey waits at (phase 12). Only the result is kept.",
  })
  location(
    @CurrentUser() user: AuthUser,
    @UuidParam("id") id: string,
    @Body({ schema: CheckLocationBody }) body: CheckLocationBody,
  ) {
    return this.flows.checkLocation(user, id, body);
  }

  @Post("otp/send")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Send a WhatsApp code for the OTP step the journey waits at (phase 13). At most 3, a minute apart.",
  })
  sendOtp(
    @CurrentUser() user: AuthUser,
    @UuidParam("id") id: string,
    @Body({ schema: SendOtpBody }) body: SendOtpBody,
  ) {
    return this.flows.sendOtp(user, id, body);
  }

  @Post("otp/verify")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Check the WhatsApp code (phase 13): verified, wrong (attempts left), failed, expired or no_code.",
  })
  verifyOtp(
    @CurrentUser() user: AuthUser,
    @UuidParam("id") id: string,
    @Body({ schema: VerifyOtpBody }) body: VerifyOtpBody,
  ) {
    return this.flows.verifyOtp(user, id, body);
  }

  @Post("contest")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Send a written entry to the contest the journey waits at (phase 13). Once.",
  })
  enterContest(
    @CurrentUser() user: AuthUser,
    @UuidParam("id") id: string,
    @Body({ schema: ContestEntryBody }) body: ContestEntryBody,
  ) {
    return this.flows.enterContest(user, id, body);
  }

  @Post("referral")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "The caller's invite code for the referral step the journey waits at, and friends who joined (phase 13).",
  })
  referral(
    @CurrentUser() user: AuthUser,
    @UuidParam("id") id: string,
    @Body({ schema: PlayGameBody }) body: PlayGameBody,
  ) {
    return this.flows.referralLink(user, id, body.nodeId);
  }

  @Post("link")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "The caller opened the campaign's tracked link: starts a Link click journey (phase 11).",
  })
  link(@CurrentUser() user: AuthUser, @UuidParam("id") id: string) {
    return this.flows.linkClick(user, id);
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
    private readonly recommendations: FlowRecommendationsService,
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

  @Post("start")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary:
      "Start the live journey (Manual start trigger) for everyone who joined and hasn't started it, or one segment.",
  })
  startManually(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: ManualStartBody }) body: ManualStartBody,
  ) {
    return this.flows.startManually(user, tenant, meta, id, body.segmentId);
  }

  @Get("webhook")
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Whether the journey has a webhook key (the key itself is never shown again).",
  })
  webhookKey(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.flows.webhookKey(user, tenant, id);
  }

  @Get("signing-secret")
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary:
      "Whether the campaign has a signing secret for Webhook request steps (the secret itself is never shown again).",
  })
  signingSecret(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.flows.signingSecret(user, tenant, id);
  }

  @Post("signing-secret")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary:
      "Create a new signing secret for Webhook request steps, replacing the old one. Shown only in this response.",
  })
  rotateSigningSecret(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.flows.rotateSigningSecret(user, tenant, meta, id);
  }

  @Post("webhook/key")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary:
      "Create a new webhook key, replacing the old one. The key is shown only in this response.",
  })
  rotateWebhookKey(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.flows.rotateWebhookKey(user, tenant, meta, id);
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
  @ApiOperation({
    summary:
      "Aggregate journey results: by status, per step, messages and rewards per step. Counts only (sponsors included).",
  })
  stats(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.flows.stats(user, tenant, id);
  }

  @Get("segments")
  @RequirePermissions("campaigns.read")
  @ApiOperation({
    summary:
      "Journeys and completions per customer segment. Counts only; groups under 5 are suppressed.",
  })
  segmentStats(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.flows.segmentStats(user, tenant, id);
  }

  @Get("runs")
  @RequirePermissions("campaigns.read")
  @ApiOperation({
    summary:
      "Individual journeys, latest activity first. Needs campaigns.manage or analytics.read.",
  })
  runs(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
    @Query({ schema: ListFlowRunsQuery }) query: ListFlowRunsQuery,
  ) {
    return this.flows.runs(user, tenant, id, query);
  }

  @Get("runs/:runId")
  @RequirePermissions("campaigns.read")
  @ApiOperation({ summary: "One journey: step log, messages (no addresses or text) and rewards." })
  run(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
    @UuidParam("runId") runId: string,
  ) {
    return this.flows.run(user, tenant, id, runId);
  }

  @Get("contests/:nodeId")
  @RequirePermissions("campaigns.read")
  @ApiOperation({
    summary:
      "A contest step and its entries for judging (phase 13). Needs campaigns.manage or analytics.read; entries need customers.read.",
  })
  contest(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
    @Param("nodeId", { schema: NodeIdParam }) nodeId: string,
  ) {
    return this.flows.contest(user, tenant, id, nodeId);
  }

  @Put("contests/:nodeId/entries/:entryId")
  @RequirePermissions("campaigns.manage", "customers.read")
  @ApiOperation({
    summary:
      "Shortlist or place a contest entry (phase 13). A placing also shortlists it. Not after results are announced.",
  })
  judgeEntry(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Param("nodeId", { schema: NodeIdParam }) nodeId: string,
    @UuidParam("entryId") entryId: string,
    @Body({ schema: JudgeEntryBody }) body: JudgeEntryBody,
  ) {
    return this.flows.judgeEntry(user, tenant, meta, id, nodeId, entryId, body);
  }

  @Post("contests/:nodeId/announce")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary:
      "Announce a contest's results after entries close (phase 13): each entrant takes their placing's path, or Not placed. Once.",
  })
  announceContest(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Param("nodeId", { schema: NodeIdParam }) nodeId: string,
  ) {
    return this.flows.announceContest(user, tenant, meta, id, nodeId);
  }

  @Get("recommendations")
  @RequirePermissions("campaigns.read")
  @ApiOperation({
    summary:
      "Current AI recommendations and recent decisions. Needs campaigns.manage or analytics.read.",
  })
  listRecommendations(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.recommendations.list(user, tenant, id);
  }

  @Post("recommendations")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary:
      "Ask AI for recommendations from the live flow's aggregate results. Replaces open ones; changes nothing else.",
  })
  generateRecommendations(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.recommendations.generate(user, tenant, meta, id);
  }

  @Post("recommendations/:recommendationId/decision")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "Record that a recommendation was applied (as a draft) or dismissed." })
  decideRecommendation(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @UuidParam("recommendationId") recommendationId: string,
    @Body({ schema: RecommendationDecisionBody }) body: RecommendationDecisionBody,
  ) {
    return this.recommendations.decide(user, tenant, meta, id, recommendationId, body.decision);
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

  @Post("ai/content")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary:
      "Ask AI to draft an AI content step's message. Returns a draft to review; nothing is saved or sent.",
  })
  draftContent(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
    @Body({ schema: DraftContentBody }) body: DraftContentBody,
  ) {
    return this.ai.draftContent(user, tenant, id, body);
  }
}
