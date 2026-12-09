import { Module } from "@nestjs/common";
import { ContestsController, PlayerContestsController } from "./contests.controller.js";
import { ContestsService } from "./contests.service.js";

@Module({
  controllers: [ContestsController, PlayerContestsController],
  providers: [ContestsService],
})
export class ContestsModule {}
