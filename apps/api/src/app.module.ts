import { type DynamicModule, Module } from "@nestjs/common";
import type { IncomingMessage } from "node:http";
import { LoggerModule } from "nestjs-pino";
import { REQUEST_ID_HEADER, resolveRequestId } from "./common/request-id.js";
import { ConfigModule } from "./config/config.module.js";
import type { Env } from "./config/env.js";
import { AuthModule } from "./auth/auth.module.js";
import { BusinessesModule } from "./businesses/businesses.module.js";
import { CampaignsModule } from "./campaigns/campaigns.module.js";
import { DatabaseModule } from "./database/database.module.js";
import { FlowsModule } from "./flows/flows.module.js";
import { HealthModule } from "./health/health.module.js";
import { OrganizationsModule } from "./organizations/organizations.module.js";
import { QrModule } from "./qr/qr.module.js";
import { AnalyticsModule } from "./analytics/analytics.module.js";
import { RewardsModule } from "./rewards/rewards.module.js";
import { PushModule } from "./push/push.module.js";
import { SegmentsModule } from "./segments/segments.module.js";
import { SessionsModule } from "./sessions/sessions.module.js";
import { TreasureHuntsModule } from "./treasure-hunts/treasure-hunts.module.js";

@Module({})
export class AppModule {
  static register(env: Env): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(env),
        LoggerModule.forRoot({
          pinoHttp: {
            level: env.LOG_LEVEL,
            // Fastify already resolved the ID onto the header; reuse it so logs match responses.
            genReqId: (req: IncomingMessage) =>
              (req.headers[REQUEST_ID_HEADER] as string | undefined) ?? resolveRequestId(req),
            redact: {
              paths: [
                "req.headers.authorization",
                "req.headers.cookie",
                'req.headers["x-api-key"]',
                'res.headers["set-cookie"]',
              ],
              censor: "[redacted]",
            },
            // Middleware may see a rewritten `url`; `originalUrl` is the path the client requested.
            autoLogging: {
              ignore: (req) =>
                (
                  (req as IncomingMessage & { originalUrl?: string }).originalUrl ??
                  req.url ??
                  ""
                ).startsWith("/health/"),
            },
            // Keep request logs compact: identity, route and outcome only.
            serializers: {
              req: (req: { id: string; method: string; url: string; remoteAddress?: string }) => ({
                id: req.id,
                method: req.method,
                url: req.url,
                remoteAddress: req.remoteAddress,
              }),
              res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
            },
            ...(env.NODE_ENV === "development"
              ? { transport: { target: "pino-pretty", options: { singleLine: true } } }
              : {}),
          },
        }),
        DatabaseModule,
        AuthModule,
        SessionsModule,
        HealthModule,
        OrganizationsModule,
        BusinessesModule,
        CampaignsModule,
        FlowsModule,
        SegmentsModule,
        PushModule,
        QrModule,
        RewardsModule,
        AnalyticsModule,
        TreasureHuntsModule,
      ],
    };
  }
}
