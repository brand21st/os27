import { Body, ConflictException, Controller, Get, Module, Post } from "@nestjs/common";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { AppModule } from "../src/app.module.js";
import { Public } from "../src/auth/decorators.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";
import { DATABASE } from "../src/database/database.tokens.js";
import { ShutdownState } from "../src/health/shutdown-state.js";

const createThingSchema = z.object({
  name: z.string().min(2),
  quantity: z.number().int().positive(),
});

// Test-only routes that exercise validation and the error envelope.
// Public: these routes test HTTP plumbing, not auth.
@Public()
@Controller("fixtures")
class FixturesController {
  @Post()
  create(@Body({ schema: createThingSchema }) body: z.infer<typeof createThingSchema>) {
    return { data: body };
  }

  @Get("conflict")
  conflict() {
    throw new ConflictException("That code is already used.", { errorCode: "DUPLICATE_CODE" });
  }

  @Get("boom")
  boom() {
    throw new Error("database password is hunter2");
  }
}

@Module({ controllers: [FixturesController] })
class FixturesModule {}

/** Stands in for the Postgres pool; `healthy` toggles the readiness ping. */
const fakeDatabase = {
  healthy: true,
  closed: false,
  pool: { query: async () => ({ rows: [{ name: "engage_api", privileged: false }] }) },
  async ping() {
    if (!this.healthy) throw new Error("connect ECONNREFUSED 10.0.0.5:5432");
  },
  async close() {
    this.closed = true;
  },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe("API foundation", () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    const env = loadEnv({
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      CORS_ORIGINS: "http://localhost:3002",
      DATABASE_URL: "postgresql://engage_api:unused@localhost:5432/engage",
      INSFORGE_URL: "https://insforge.test",
    });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register(env), FixturesModule],
    })
      .overrideProvider(DATABASE)
      .useValue(fakeDatabase)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(env), {
      logger: false,
    });
    await configureApp(app, env);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
  });

  describe("health", () => {
    it("reports liveness at /health/live (no /api prefix)", async () => {
      const res = await app.inject({ method: "GET", url: "/health/live" });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ status: "ok" });
    });

    it("reports readiness at /health/ready", async () => {
      const res = await app.inject({ method: "GET", url: "/health/ready" });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        status: "ok",
        info: { lifecycle: { status: "up" }, database: { status: "up" } },
      });
    });

    it("reports not-ready when the database is unreachable, without leaking driver details", async () => {
      fakeDatabase.healthy = false;
      try {
        const res = await app.inject({ method: "GET", url: "/health/ready" });
        expect(res.statusCode).toBe(503);
        expect(res.json()).toMatchObject({
          status: "error",
          error: { database: { status: "down", reason: "unreachable" } },
        });
        expect(res.body).not.toContain("10.0.0.5");
      } finally {
        fakeDatabase.healthy = true;
      }
    });
  });

  describe("routing", () => {
    it("serves business routes under /api/v1", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/fixtures",
        payload: { name: "Lamp", quantity: 2 },
      });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toEqual({ data: { name: "Lamp", quantity: 2 } });
    });

    it("does not serve business routes without the version prefix", async () => {
      const res = await app.inject({ method: "POST", url: "/fixtures", payload: {} });
      expect(res.statusCode).toBe(404);
    });
  });

  describe("request IDs", () => {
    it("generates a UUID and returns it in x-request-id", async () => {
      const res = await app.inject({ method: "GET", url: "/health/live" });
      expect(res.headers["x-request-id"]).toMatch(UUID);
    });

    it("reuses a valid incoming x-request-id", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/health/live",
        headers: { "x-request-id": "client-trace-12345" },
      });
      expect(res.headers["x-request-id"]).toBe("client-trace-12345");
    });

    it("replaces an unsafe incoming x-request-id", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/health/live",
        headers: { "x-request-id": "bad id with spaces" },
      });
      expect(res.headers["x-request-id"]).toMatch(UUID);
    });
  });

  describe("error envelope", () => {
    it("returns field-level validation issues", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/fixtures",
        payload: { name: "x", quantity: -1 },
      });
      expect(res.statusCode).toBe(400);
      const body = res.json();
      expect(body.error.code).toBe("VALIDATION_FAILED");
      expect(body.error.requestId).toBe(res.headers["x-request-id"]);
      const paths = body.error.details.issues.map((issue: { path: string }) => issue.path);
      expect(paths.sort()).toEqual(["name", "quantity"]);
    });

    it("rejects malformed JSON with BAD_REQUEST", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/fixtures",
        headers: { "content-type": "application/json" },
        payload: "{not json",
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe("BAD_REQUEST");
    });

    it("uses NOT_FOUND for unknown routes", async () => {
      const res = await app.inject({ method: "GET", url: "/api/v1/nope" });
      expect(res.statusCode).toBe(404);
      expect(res.json().error).toMatchObject({
        code: "NOT_FOUND",
        requestId: res.headers["x-request-id"],
      });
    });

    it("passes through an explicit machine-readable error code", async () => {
      const res = await app.inject({ method: "GET", url: "/api/v1/fixtures/conflict" });
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toMatchObject({
        code: "DUPLICATE_CODE",
        message: "That code is already used.",
      });
    });

    it("hides internal error details from clients", async () => {
      const res = await app.inject({ method: "GET", url: "/api/v1/fixtures/boom" });
      expect(res.statusCode).toBe(500);
      expect(res.body).not.toContain("hunter2");
      expect(res.json().error.code).toBe("INTERNAL_ERROR");
    });
  });

  describe("security headers and CORS", () => {
    it("sets helmet headers", async () => {
      const res = await app.inject({ method: "GET", url: "/health/live" });
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
    });

    it("allows the configured origin and exposes x-request-id", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/health/live",
        headers: { origin: "http://localhost:3002" },
      });
      expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:3002");
      expect(res.headers["access-control-expose-headers"]).toContain("x-request-id");
    });

    it("allows the dashboard's PATCH and DELETE calls with auth and org headers", async () => {
      const res = await app.inject({
        method: "OPTIONS",
        url: "/api/v1/locations/x",
        headers: {
          origin: "http://localhost:3002",
          "access-control-request-method": "PATCH",
          "access-control-request-headers": "authorization,x-organization-id,content-type",
        },
      });
      expect(res.statusCode).toBe(204);
      expect(res.headers["access-control-allow-methods"]).toContain("PATCH");
      expect(res.headers["access-control-allow-methods"]).toContain("DELETE");
      expect(res.headers["access-control-allow-headers"]).toContain("x-organization-id");
    });

    it("does not allow other origins", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/health/live",
        headers: { origin: "https://evil.example" },
      });
      expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    });
  });

  describe("OpenAPI", () => {
    it("serves the document with zod-derived request schemas", async () => {
      const res = await app.inject({ method: "GET", url: "/docs/json" });
      expect(res.statusCode).toBe(200);
      const doc = res.json();
      expect(Object.keys(doc.paths)).toEqual(
        expect.arrayContaining(["/health/live", "/health/ready", "/api/v1/fixtures"]),
      );
      const schema =
        doc.paths["/api/v1/fixtures"].post.requestBody.content["application/json"].schema;
      const resolved = schema.$ref ? doc.components.schemas[schema.$ref.split("/").pop()] : schema;
      expect(resolved.properties).toHaveProperty("quantity");
    });
  });

  describe("graceful shutdown", () => {
    it("reports not-ready once draining has started", async () => {
      await app.get(ShutdownState).beforeApplicationShutdown();
      const res = await app.inject({ method: "GET", url: "/health/ready" });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({
        status: "error",
        error: { lifecycle: { status: "down" } },
      });
    });

    it("closes the database pool on shutdown", async () => {
      await app.close();
      expect(fakeDatabase.closed).toBe(true);
    });
  });
});
