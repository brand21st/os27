import { Module } from "@nestjs/common";
import {
  PointsController,
  RedemptionsController,
  RewardsController,
  WalletController,
} from "./rewards.controller.js";
import { RewardsService } from "./rewards.service.js";
import { WalletService } from "./wallet.service.js";

@Module({
  // WalletController first: its `rewards/:id/claim` is a customer route without the
  // organization header, unlike the dashboard's `rewards/:id/*` routes.
  controllers: [WalletController, RewardsController, PointsController, RedemptionsController],
  providers: [RewardsService, WalletService],
})
export class RewardsModule {}
