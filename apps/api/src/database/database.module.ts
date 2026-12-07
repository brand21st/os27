import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from "@nestjs/common";
import { createDatabase, type DatabaseHandle } from "@engage/database";
import { ENV, type Env } from "../config/env.js";
import { DATABASE } from "./database.tokens.js";

/**
 * Closes the pool after the HTTP server has drained, and refuses to run in
 * production with a role that could bypass row-level security.
 */
@Injectable()
export class DatabaseLifecycle implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger("Database");

  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async onApplicationBootstrap() {
    let role: { name: string; privileged: boolean };
    try {
      const { rows } = await this.database.pool.query<{ name: string; privileged: boolean }>(
        `select current_user as name, (rolsuper or rolbypassrls) as privileged
           from pg_roles where rolname = current_user`,
      );
      role = rows[0]!;
    } catch (error) {
      // Connectivity is reported by /health/ready; do not crash-loop on a transient outage.
      this.logger.warn(`Could not verify the database role: ${(error as Error).message}`);
      return;
    }
    if (!role.privileged) return;
    const message = `DATABASE_URL connects as "${role.name}", which bypasses row-level security. Use the engage_api role.`;
    if (this.env.NODE_ENV === "production") throw new Error(message);
    this.logger.warn(message);
  }

  async onApplicationShutdown() {
    await this.database.close();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: DATABASE,
      inject: [ENV],
      useFactory: (env: Env): DatabaseHandle =>
        createDatabase({
          url: env.DATABASE_URL,
          max: env.DATABASE_POOL_MAX,
          applicationName: "engage-api",
        }),
    },
    DatabaseLifecycle,
  ],
  exports: [DATABASE],
})
export class DatabaseModule {}
