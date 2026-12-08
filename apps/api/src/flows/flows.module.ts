import { Module } from "@nestjs/common";
import { AI_PROVIDER, createAiProvider } from "../ai/ai.provider.js";
import { ENV, type Env } from "../config/env.js";
import { FlowAiService } from "./flow-ai.service.js";
import {
  CampaignFlowController,
  FlowAiStatusController,
  FlowNodesController,
  MyJourneyController,
  UnsubscribeController,
} from "./flows.controller.js";
import { FlowsService } from "./flows.service.js";

@Module({
  controllers: [
    FlowNodesController,
    FlowAiStatusController,
    MyJourneyController,
    UnsubscribeController,
    CampaignFlowController,
  ],
  providers: [
    FlowsService,
    FlowAiService,
    { provide: AI_PROVIDER, useFactory: (env: Env) => createAiProvider(env), inject: [ENV] },
  ],
})
export class FlowsModule {}
