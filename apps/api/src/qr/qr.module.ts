import { Module } from "@nestjs/common";
import { CampaignsModule } from "../campaigns/campaigns.module.js";
import { QrCodesController, ShortLinkController } from "./qr.controller.js";
import { QrService } from "./qr.service.js";

@Module({
  imports: [CampaignsModule],
  controllers: [QrCodesController, ShortLinkController],
  providers: [QrService],
})
export class QrModule {}
