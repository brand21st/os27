import { Module } from "@nestjs/common";
import { ApiKeysController, WebhooksController } from "./integrations.controller.js";
import { IntegrationsService } from "./integrations.service.js";

@Module({
  controllers: [ApiKeysController, WebhooksController],
  providers: [IntegrationsService],
})
export class IntegrationsModule {}
