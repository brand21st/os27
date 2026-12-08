import { Module } from "@nestjs/common";
import { AiRateLimiter } from "../ai/ai-rate-limit.js";
import { AI_PROVIDER, createAiProvider } from "../ai/ai.provider.js";
import { ENV, type Env } from "../config/env.js";
import { FlowAiService } from "./flow-ai.service.js";
import { FlowRecommendationsService } from "./flow-recommendations.service.js";
import {
  CampaignFlowController,
  FlowAiStatusController,
  FlowNodesController,
  JourneyWebhookController,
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
    JourneyWebhookController,
    CampaignFlowController,
  ],
  providers: [
    FlowsService,
    FlowAiService,
    FlowRecommendationsService,
    AiRateLimiter,
    { provide: AI_PROVIDER, useFactory: (env: Env) => createAiProvider(env), inject: [ENV] },
  ],
})
export class FlowsModule {}
