import {
  Body,
  Controller,
  Delete,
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
import { AchievementBody, GameSettingsBody } from "./gamification.schemas.js";
import { GamificationService } from "./gamification.service.js";

@ApiTags("gamification")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller()
@UseInterceptors(IdempotencyInterceptor)
export class GamificationController {
  constructor(private readonly game: GamificationService) {}

  @Get("gamification/overview")
  @RequirePermissions("campaigns.read")
  @ApiOperation({
    summary: "Players with XP, people per level, achievements earned and the games running.",
    description: "`hunts`, `checkpoints` and `contests` are null until those modules record play.",
  })
  overview(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.game.overview(user, tenant);
  }

  @Get("gamification/settings")
  @RequirePermissions("campaigns.read")
  @ApiOperation({
    summary: "The levels, XP per activity and daily cap. `updatedAt` is null until first saved.",
  })
  settings(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.game.settings(user, tenant);
  }

  @Put("gamification/settings")
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Save the levels and XP rules, and re-level everyone from their XP.",
    description:
      "Hunt checkpoints, finished hunts and contest entries must earn 0 XP until those modules " +
      "ship (`XP_SOURCE_NOT_AVAILABLE`). Reaching a level with a perk issues the reward once.",
  })
  saveSettings(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: GameSettingsBody }) body: GameSettingsBody,
  ) {
    return this.game.saveSettings(user, tenant, meta, body);
  }

  @Get("achievements")
  @RequirePermissions("campaigns.read")
  @ApiOperation({ summary: "Achievements with how many people earned each." })
  achievements(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.game.achievements(user, tenant);
  }

  @Post("achievements")
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Create an achievement. Everyone who already qualifies earns it straight away.",
  })
  create(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: AchievementBody }) body: AchievementBody,
  ) {
    return this.game.createAchievement(user, tenant, meta, body);
  }

  @Patch("achievements/:id")
  @RequirePermissions("campaigns.manage")
  @ApiOperation({
    summary: "Change an active achievement.",
    description:
      "What it takes can't change once anyone has earned it (`ACHIEVEMENT_LOCKED`); retired " +
      "ones must be restored first (`ACHIEVEMENT_RETIRED`).",
  })
  update(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: AchievementBody }) body: AchievementBody,
  ) {
    return this.game.updateAchievement(user, tenant, meta, id, body);
  }

  @Post("achievements/:id/retire")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "Stop awarding an achievement. People keep it on their profile." })
  retire(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.game.actAchievement(user, tenant, meta, id, "retire");
  }

  @Post("achievements/:id/restore")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "Award a retired achievement again, including to people who qualify." })
  restore(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.game.actAchievement(user, tenant, meta, id, "restore");
  }

  @Delete("achievements/:id")
  @RequirePermissions("campaigns.manage")
  @ApiOperation({ summary: "Delete an achievement nobody has earned (`ACHIEVEMENT_EARNED`)." })
  remove(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.game.deleteAchievement(user, tenant, meta, id);
  }
}

/** Player route: signed in, no organization header. */
@ApiTags("gamification")
@ApiBearerAuth()
@Controller()
export class PlayerGamificationController {
  constructor(private readonly game: GamificationService) {}

  @Get("me/organizations/:orgId/game")
  @ApiOperation({
    summary: "The caller's XP, level, next level and achievements.",
    description: "Secret achievements appear once earned; retired ones only if earned.",
  })
  mine(@CurrentUser() user: AuthUser, @UuidParam("orgId") orgId: string) {
    return this.game.mine(user, orgId);
  }
}
