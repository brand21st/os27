import { Injectable } from "@nestjs/common";
import { HealthIndicatorService } from "@nestjs/terminus";
import { ShutdownState } from "./shutdown-state.js";

/** Reports down while the process is draining for shutdown. */
@Injectable()
export class LifecycleHealthIndicator {
  constructor(
    private readonly indicators: HealthIndicatorService,
    private readonly shutdown: ShutdownState,
  ) {}

  check(key = "lifecycle") {
    const indicator = this.indicators.check(key);
    return this.shutdown.draining ? indicator.down({ draining: true }) : indicator.up();
  }
}
