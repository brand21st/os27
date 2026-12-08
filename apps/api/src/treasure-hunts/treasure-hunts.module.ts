import { Module } from "@nestjs/common";
import { AiProvider, OpenRouterAiProvider } from "../ai/ai-provider.js";
import { HuntPlannerService } from "./hunt-planner.service.js";
import { TreasureHuntsController } from "./treasure-hunts.controller.js";

@Module({
  controllers: [TreasureHuntsController],
  providers: [HuntPlannerService, { provide: AiProvider, useClass: OpenRouterAiProvider }],
})
export class TreasureHuntsModule {}
