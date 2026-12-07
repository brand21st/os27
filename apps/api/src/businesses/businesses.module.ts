import { Module } from "@nestjs/common";
import { BusinessesController, LocationsController } from "./businesses.controller.js";
import { BusinessesService } from "./businesses.service.js";

@Module({
  controllers: [BusinessesController, LocationsController],
  providers: [BusinessesService],
})
export class BusinessesModule {}
