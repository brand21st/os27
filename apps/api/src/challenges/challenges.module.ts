import { Module } from "@nestjs/common";
import { ChallengesController, PlayerChallengesController } from "./challenges.controller.js";
import { ChallengesService } from "./challenges.service.js";

@Module({
  controllers: [ChallengesController, PlayerChallengesController],
  providers: [ChallengesService],
})
export class ChallengesModule {}
