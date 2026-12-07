import { type DynamicModule, Module } from "@nestjs/common";
import { ENV, type Env } from "./env.js";

/** Makes the validated environment injectable everywhere via `@Inject(ENV)`. */
@Module({})
export class ConfigModule {
  static forRoot(env: Env): DynamicModule {
    return {
      module: ConfigModule,
      global: true,
      providers: [{ provide: ENV, useValue: env }],
      exports: [ENV],
    };
  }
}
