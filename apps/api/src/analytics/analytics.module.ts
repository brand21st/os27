import { Module } from "@nestjs/common";
import { CampaignsModule } from "../campaigns/campaigns.module.js";
import {
  AnalyticsController,
  DashboardController,
  FailedJobsController,
} from "./analytics.controller.js";
import { AnalyticsService } from "./analytics.service.js";
import { DashboardOverviewService } from "./dashboard-overview.service.js";

@Module({
  imports: [CampaignsModule],
  controllers: [AnalyticsController, DashboardController, FailedJobsController],
  providers: [AnalyticsService, DashboardOverviewService],
})
export class AnalyticsModule {}
