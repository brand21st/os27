import { Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AuthUser, TenantAccess } from "../auth/auth.types.js";
import { CurrentUser, OrgScoped, RequirePermissions, Tenant } from "../auth/decorators.js";
import { UuidParam } from "../common/uuid-param.js";
import { OrgHeader } from "../organizations/organizations.controller.js";
import { FailedJobsQuery, RangeQuery } from "./analytics.schemas.js";
import { AnalyticsService } from "./analytics.service.js";
import { DashboardOverviewService } from "./dashboard-overview.service.js";

@ApiTags("analytics")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller()
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get("campaigns/:id/analytics")
  @RequirePermissions("analytics.read")
  @ApiOperation({ summary: "Daily joined/engagements/verified and verified visits by location." })
  campaign(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.analytics.campaign(user, tenant, id);
  }

  @Get("analytics/overview")
  @RequirePermissions("analytics.read")
  @ApiOperation({
    summary: "Organization totals, daily series and top campaigns. `?range=7d|30d|90d`.",
  })
  overview(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Query({ schema: RangeQuery }) query: RangeQuery,
  ) {
    return this.analytics.overview(user, tenant, query);
  }

  @Get("analytics/sponsor-report")
  @ApiOperation({
    summary: "Aggregate-only report for sponsors; counts under 5 are null. `?range=7d|30d|90d`.",
  })
  sponsorReport(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Query({ schema: RangeQuery }) query: RangeQuery,
  ) {
    return this.analytics.sponsorReport(user, tenant, query);
  }

  @Get("analytics/live")
  @RequirePermissions("analytics.read")
  @ApiOperation({ summary: "Realtime channel name for live `stats_updated` messages." })
  live(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.analytics.live(user, tenant);
  }
}

/** The dashboard home (`OverviewResponse` in the web app's contracts). */
@ApiTags("analytics")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("dashboard")
export class DashboardController {
  constructor(private readonly overview: DashboardOverviewService) {}

  @Get("overview")
  @RequirePermissions("analytics.read")
  @ApiOperation({ summary: "KPIs vs the previous period, growth, funnel and recent activity." })
  get(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Query({ schema: RangeQuery }) query: RangeQuery,
  ) {
    return this.overview.overview(user, tenant, query);
  }
}

/** Platform-admin tools for the event pipeline. Not organization-scoped. */
@ApiTags("admin")
@ApiBearerAuth()
@Controller("admin/failed-jobs")
export class FailedJobsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get()
  @ApiOperation({ summary: "Dead-lettered jobs, newest first. `?includeReplayed&limit`." })
  list(@CurrentUser() user: AuthUser, @Query({ schema: FailedJobsQuery }) query: FailedJobsQuery) {
    return this.analytics.failedJobs(user, query);
  }

  @Post(":id/replay")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Requeue the job's event; consumers skip work they already did." })
  replay(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.analytics.replay(user, id);
  }
}
