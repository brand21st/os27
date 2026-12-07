import { Module } from "@nestjs/common";
import { TerminusModule } from "@nestjs/terminus";
import { HealthController } from "./health.controller.js";
import { LifecycleHealthIndicator } from "./lifecycle.health.js";
import { ShutdownState } from "./shutdown-state.js";

@Module({
  imports: [TerminusModule],
  controllers: [HealthController],
  providers: [ShutdownState, LifecycleHealthIndicator],
  exports: [ShutdownState],
})
export class HealthModule {}
