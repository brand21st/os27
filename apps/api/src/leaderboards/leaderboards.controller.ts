import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  UseInterceptors,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { CurrentUser, Meta, OrgScoped, RequirePermissions, Tenant } from "../auth/decorators.js";
import { IdempotencyInterceptor } from "../common/idempotency.interceptor.js";
import { UuidParam } from "../common/uuid-param.js";
import { OrgHeader } from "../organizations/organizations.controller.js";
import { LeaderboardBody } from "./leaderboards.schemas.js";
import { LeaderboardsService } from "./leaderboards.service.js";

@ApiTags("leaderboards")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("leaderboards")
@UseInterceptors(IdempotencyInterceptor)
export class LeaderboardsController {
  constructor(private readonly boards: LeaderboardsService) {}

  @Get()
  @RequirePermissions("campaigns.read")
  @ApiOperation({ summary: "Leaderboards, live first, with how many players each ranks." })
  list(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.boards.list(user, tenant);
  }

  @Post()
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Create a draft leaderboard.",
    description:
      "Only `source: loyalty` is served; hunts and challenges return `SOURCE_NOT_AVAILABLE` (422).",
  })
  create(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: LeaderboardBody }) body: LeaderboardBody,
  ) {
    return this.boards.create(user, tenant, meta, body);
  }

  @Get(":id")
  @RequirePermissions("campaigns.read")
  @ApiOperation({ summary: "One leaderboard." })
  get(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess, @UuidParam("id") id: string) {
    return this.boards.get(user, tenant, id);
  }

  @Patch(":id")
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Edit a draft or live board.",
    description: "A live board's period and dates are locked (`LEADERBOARD_LOCKED`).",
  })
  update(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: LeaderboardBody }) body: LeaderboardBody,
  ) {
    return this.boards.update(user, tenant, meta, id, body);
  }

  @Delete(":id")
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "Delete a draft." })
  remove(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.boards.remove(user, tenant, meta, id);
  }

  @Post(":id/publish")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "Make a draft live." })
  publish(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.boards.publish(user, tenant, meta, id);
  }

  @Post(":id/close")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "Close a live board, freezing its standings and prize winners." })
  close(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.boards.close(user, tenant, meta, id);
  }

  @Get(":id/standings")
  @RequirePermissions("campaigns.read")
  @ApiOperation({
    summary: "Ranked players: frozen for a closed board, otherwise ranked now.",
    description: "`customer` is returned only to staff with customers.read.",
  })
  standings(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.boards.standings(user, tenant, id);
  }
}
