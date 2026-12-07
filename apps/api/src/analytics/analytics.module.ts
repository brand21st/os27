import { Module } from "@nestjs/common";
import { AnalyticsController, FailedJobsController } from "./analytics.controller.js";
import { AnalyticsService } from "./analytics.service.js";

@Module({
  controllers: [AnalyticsController, FailedJobsController],
  providers: [AnalyticsService],
})
export class AnalyticsModule {}
