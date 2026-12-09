import { Module } from "@nestjs/common";
import { BillingController } from "./billing.controller.js";
import { BillingService } from "./billing.service.js";
import { InsforgePaymentsGateway, PaymentsGateway } from "./payments.gateway.js";

@Module({
  controllers: [BillingController],
  providers: [BillingService, { provide: PaymentsGateway, useClass: InsforgePaymentsGateway }],
})
export class BillingModule {}
