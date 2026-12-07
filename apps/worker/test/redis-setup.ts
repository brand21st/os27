import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    redisUrl: string;
  }
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, () => {
      const address = server.address();
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0));
    });
  });
}

/** A Redis-compatible server binary: redis-server on PATH, or Memurai on Windows. */
function findServer(): string | null {
  const memurai = "C:\\Program Files\\Memurai\\memurai.exe";
  if (process.platform === "win32" && existsSync(memurai)) return memurai;
  const probe = spawnSync("redis-server", ["--version"], { stdio: "ignore" });
  return probe.status === 0 ? "redis-server" : null;
}

/**
 * Uses REDIS_URL when set (CI service container); otherwise starts a throwaway, non-persistent
 * Redis on a free port for the run.
 */
export default async function setup(project: TestProject) {
  if (process.env.REDIS_URL) {
    project.provide("redisUrl", process.env.REDIS_URL);
    return;
  }
  const binary = findServer();
  if (!binary) {
    throw new Error("Worker tests need Redis: set REDIS_URL or install redis-server (or Memurai).");
  }
  const port = await freePort();
  const child: ChildProcess = spawn(
    binary,
    ["--port", String(port), "--bind", "127.0.0.1", "--save", "", "--appendonly", "no"],
    { stdio: "ignore" },
  );
  const { Redis } = await import("ioredis");
  const url = `redis://127.0.0.1:${port}`;
  const deadline = Date.now() + 15_000;
  for (;;) {
    const client = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 0,
      retryStrategy: () => null,
    });
    client.on("error", () => {});
    try {
      await client.connect();
      await client.ping();
      client.disconnect();
      break;
    } catch {
      client.disconnect();
      if (Date.now() > deadline) {
        child.kill();
        throw new Error(`Redis did not start on port ${port}`);
      }
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  project.provide("redisUrl", url);

  return async () => {
    const { Redis: R } = await import("ioredis");
    const client = new R(url, { maxRetriesPerRequest: 0, retryStrategy: () => null });
    client.on("error", () => {});
    await client.call("shutdown", "nosave").catch(() => {});
    client.disconnect();
    child.kill();
  };
}
