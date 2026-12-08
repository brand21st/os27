import type { IncomingMessage } from "node:http";
import helmet from "@fastify/helmet";
import { RequestMethod, StandardSchemaValidationPipe, VersioningType } from "@nestjs/common";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { Logger } from "nestjs-pino";
import { AllExceptionsFilter } from "./common/all-exceptions.filter.js";
import { RequestValidationException } from "./common/errors.js";
import { REQUEST_ID_HEADER, resolveRequestId } from "./common/request-id.js";
import type { Env } from "./config/env.js";

export function createFastifyAdapter(env: Env): FastifyAdapter {
  return new FastifyAdapter({
    genReqId: (req: IncomingMessage) => resolveRequestId(req),
    trustProxy: env.TRUST_PROXY,
    bodyLimit: 1_048_576,
    return503OnClosing: true,
  });
}

/** Applies all cross-cutting HTTP setup. Shared by `main.ts` and the tests. */
export async function configureApp(app: NestFastifyApplication, env: Env): Promise<void> {
  app.useLogger(app.get(Logger));

  // Business routes live under /api/v1/...; health checks stay at /health/* and printed QR
  // short links at /q/:code.
  app.setGlobalPrefix("api", {
    exclude: [
      { path: "health/*path", method: RequestMethod.ALL },
      { path: "q/:code", method: RequestMethod.GET },
    ],
  });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });

  // JSON API: CSP is not meaningful for its responses and would block the Swagger UI.
  await app.register(helmet, { contentSecurityPolicy: false });
  app.enableCors({
    origin: env.CORS_ORIGINS.length > 0 ? env.CORS_ORIGINS : false,
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
    exposedHeaders: [REQUEST_ID_HEADER],
  });

  app
    .getHttpAdapter()
    .getInstance()
    .addHook("onRequest", async (request, reply) => {
      void reply.header(REQUEST_ID_HEADER, request.id);
    });

  app.useGlobalPipes(
    new StandardSchemaValidationPipe({
      exceptionFactory: (issues) => RequestValidationException.fromStandardSchema(issues),
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());

  if (env.SWAGGER_ENABLED) {
    const config = new DocumentBuilder()
      .setTitle("Engage OS API")
      .setDescription(
        "Business API for Engage OS. Errors use the envelope " +
          "`{ error: { code, message, details?, requestId } }`; every response carries `x-request-id`.",
      )
      .setVersion("1")
      .addBearerAuth()
      .build();
    SwaggerModule.setup("docs", app, () => SwaggerModule.createDocument(app, config), {
      jsonDocumentUrl: "docs/json",
    });
  }
}
