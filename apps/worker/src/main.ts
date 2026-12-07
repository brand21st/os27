import { pino } from "pino";
import { createWorkerApp } from "./app.js";
import { loadEnv } from "./env.js";

const env = loadEnv();
const log = pino({
  level: env.LOG_LEVEL,
  base: { service: "engage-worker" },
  redact: { paths: ["*.DATABASE_URL", "*.REDIS_URL"], censor: "[redacted]" },
  ...(env.NODE_ENV === "development"
    ? { transport: { target: "pino-pretty", options: { singleLine: true } } }
    : {}),
});

const app = createWorkerApp(env, log);

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, "shutting down");
  const timer = setTimeout(() => {
    log.error("shutdown timed out");
    process.exit(1);
  }, env.SHUTDOWN_TIMEOUT_MS);
  timer.unref();
  try {
    await app.stop();
    process.exit(0);
  } catch (err) {
    log.error({ err }, "shutdown failed");
    process.exit(1);
  }
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("unhandledRejection", (err) => log.error({ err }, "unhandled rejection"));

app.start().catch((err: unknown) => {
  log.fatal({ err }, "worker failed to start");
  process.exit(1);
});
