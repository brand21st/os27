import { Module } from "@nestjs/common";
import { ExperimentsController, PlayerExperimentsController } from "./experiments.controller.js";
import { ExperimentsService } from "./experiments.service.js";

@Module({
  controllers: [ExperimentsController, PlayerExperimentsController],
  providers: [ExperimentsService],
})
export class ExperimentsModule {}
