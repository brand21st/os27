import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { AppModule } from "./app.module.js";
import { configureApp, createFastifyAdapter } from "./bootstrap.js";
import { loadEnv } from "./config/env.js";

// Local convenience: read apps/api/.env outside production. Production gets real env vars.
if (process.env.NODE_ENV !== "production") {
  try {
    process.loadEnvFile(".env");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

const env = loadEnv();

const app = await NestFactory.create<NestFastifyApplication>(
  AppModule.register(env),
  createFastifyAdapter(env),
  { bufferLogs: true },
);
await configureApp(app, env);
app.enableShutdownHooks();

// Guarantee exit if a graceful shutdown hangs.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    setTimeout(() => {
      console.error(`Shutdown exceeded ${env.SHUTDOWN_TIMEOUT_MS}ms; forcing exit.`);
      process.exit(1);
    }, env.SHUTDOWN_TIMEOUT_MS).unref();
  });
}

await app.listen({ port: env.PORT, host: env.HOST });
