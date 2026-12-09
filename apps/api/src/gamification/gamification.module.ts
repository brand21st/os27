import { Module } from "@nestjs/common";
import { GamificationController, PlayerGamificationController } from "./gamification.controller.js";
import { GamificationService } from "./gamification.service.js";

@Module({
  controllers: [GamificationController, PlayerGamificationController],
  providers: [GamificationService],
})
export class GamificationModule {}
