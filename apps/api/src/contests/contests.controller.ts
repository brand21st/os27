import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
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
import { ContestBody, EntryBody, ModerationBody, ScoreBody } from "./contests.schemas.js";
import { ContestsService } from "./contests.service.js";

@ApiTags("contests")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("contests")
@UseInterceptors(IdempotencyInterceptor)
export class ContestsController {
  constructor(private readonly contests: ContestsService) {}

  @Get()
  @RequirePermissions("campaigns.read")
  @ApiOperation({ summary: "Contests, newest first, with judges, prizes and entry counts." })
  list(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.contests.list(user, tenant);
  }

  @Get(":id")
  @RequirePermissions("campaigns.read")
  @ApiOperation({ summary: "One contest." })
  get(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess, @UuidParam("id") id: string) {
    return this.contests.get(user, tenant, id);
  }

  @Post()
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Create a draft contest.",
    description:
      "Photo contests are refused until uploads exist (`PHOTO_UPLOADS_NOT_AVAILABLE`). Judges " +
      "must be active members (`UNKNOWN_JUDGE`); prizes may link this organisation's rewards.",
  })
  create(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: ContestBody }) body: ContestBody,
  ) {
    return this.contests.create(user, tenant, meta, body);
  }

  @Patch(":id")
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Change a contest while it's a draft or scheduled (`CONTEST_LOCKED` after).",
  })
  update(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: ContestBody }) body: ContestBody,
  ) {
    return this.contests.update(user, tenant, meta, id, body);
  }

  @Post(":id/publish")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Publish a draft. It's scheduled until entries open, then open.",
    description: "Refused when entries would already be closed (`CONTEST_ENDED`).",
  })
  publish(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.contests.act(user, tenant, meta, id, "publish");
  }

  @Post(":id/close-entries")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "Stop taking entries and start judging." })
  closeEntries(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.contests.act(user, tenant, meta, id, "close_entries");
  }

  @Post(":id/publish-results")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Rank the entries and award the prizes, in one transaction. Final.",
    description:
      "Needs every entry moderated (`ENTRIES_PENDING`), at least one approved " +
      "(`NO_APPROVED_ENTRIES`) and every approved entry scored by every judge " +
      "(`SCORING_INCOMPLETE`). Linked rewards are issued as free claims.",
  })
  publishResults(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.contests.act(user, tenant, meta, id, "publish_results");
  }

  @Get(":id/entries")
  @RequirePermissions("campaigns.read")
  @ApiOperation({
    summary: "Entries with scores, totals (out of 100) and ranks.",
    description:
      "`customer` is returned only to staff with customers.read, so judges see entries anonymously.",
  })
  entries(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.contests.entries(user, tenant, id);
  }

  @Post(":id/entries/:entryId/moderate")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Approve or reject a pending entry. Approval earns the contest-entry XP.",
  })
  moderate(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @UuidParam("entryId") entryId: string,
    @Body({ schema: ModerationBody }) body: ModerationBody,
  ) {
    return this.contests.moderate(user, tenant, meta, id, entryId, body);
  }

  @Put(":id/entries/:entryId/score")
  @RequirePermissions("campaigns.read")
  @ApiOperation({
    summary: "Score an approved entry 0–10 on every criterion. Assigned judges only.",
    description: "Scoring again replaces the judge's earlier score (`NOT_A_JUDGE` otherwise).",
  })
  score(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @UuidParam("entryId") entryId: string,
    @Body({ schema: ScoreBody }) body: ScoreBody,
  ) {
    return this.contests.score(user, tenant, meta, id, entryId, body);
  }
}

/** Player routes: signed in, no organization header. */
@ApiTags("contests")
@ApiBearerAuth()
@Controller()
@UseInterceptors(IdempotencyInterceptor)
export class PlayerContestsController {
  constructor(private readonly contests: ContestsService) {}

  @Get("me/organizations/:orgId/contests")
  @ApiOperation({
    summary: "Contests taking entries or with results, with the caller's entries and the winners.",
  })
  mine(@CurrentUser() user: AuthUser, @UuidParam("orgId") orgId: string) {
    return this.contests.mine(user, orgId);
  }

  @Post("me/contests/:id/entries")
  @ApiOperation({
    summary: "Send a text entry while entries are open.",
    description:
      "Up to the contest's limit per person (`ENTRY_LIMIT`). Photo contests wait for uploads " +
      "(`PHOTO_UPLOADS_NOT_AVAILABLE`).",
  })
  enter(
    @CurrentUser() user: AuthUser,
    @UuidParam("id") id: string,
    @Body({ schema: EntryBody }) body: EntryBody,
  ) {
    return this.contests.enter(user, id, body);
  }
}
