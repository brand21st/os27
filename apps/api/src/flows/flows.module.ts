import { Module } from "@nestjs/common";
import { CampaignFlowController, FlowNodesController } from "./flows.controller.js";
import { FlowsService } from "./flows.service.js";

@Module({
  controllers: [FlowNodesController, CampaignFlowController],
  providers: [FlowsService],
})
export class FlowsModule {}
