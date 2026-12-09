import { Module } from "@nestjs/common";
import { SponsorPackagesController, SponsorsController } from "./sponsors.controller.js";
import { SponsorsService } from "./sponsors.service.js";

@Module({
  controllers: [SponsorsController, SponsorPackagesController],
  providers: [SponsorsService],
})
export class SponsorsModule {}
