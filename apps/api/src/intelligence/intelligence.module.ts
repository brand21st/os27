import { Module } from "@nestjs/common";
import { AiProvider, OpenRouterAiProvider } from "../ai/ai-provider.js";
import { IntelligenceController } from "./intelligence.controller.js";
import { IntelligenceService } from "./intelligence.service.js";

@Module({
  controllers: [IntelligenceController],
  providers: [IntelligenceService, { provide: AiProvider, useClass: OpenRouterAiProvider }],
})
export class IntelligenceModule {}
