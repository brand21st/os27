import { Module } from "@nestjs/common";
import {
  CampaignsController,
  CheckpointsController,
  ParticipationController,
  StaffClaimsController,
} from "./campaigns.controller.js";
import { CampaignsService } from "./campaigns.service.js";
import { EnginesService } from "./engines.service.js";
import { VisitsService } from "./visits.service.js";

@Module({
  // ParticipationController first: its static `campaigns/:id/join` route must not be read as
  // the dashboard's `campaigns/:id/:action`.
  controllers: [
    ParticipationController,
    CampaignsController,
    CheckpointsController,
    StaffClaimsController,
  ],
  providers: [CampaignsService, VisitsService, EnginesService],
  exports: [CampaignsService],
})
export class CampaignsModule {}
