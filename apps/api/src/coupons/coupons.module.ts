import { Module } from "@nestjs/common";
import { CouponCounterController, CouponsController } from "./coupons.controller.js";
import { CouponsService } from "./coupons.service.js";

@Module({
  controllers: [CouponsController, CouponCounterController],
  providers: [CouponsService],
})
export class CouponsModule {}
