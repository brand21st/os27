import { describe, expect, it } from "vitest";
import { loadEnv } from "../src/config/env.js";

describe("loadEnv", () => {
  it("applies safe defaults", () => {
    const env = loadEnv({});
    expect(env).toMatchObject({
      NODE_ENV: "development",
      PORT: 4000,
      LOG_LEVEL: "info",
      CORS_ORIGINS: [],
      TRUST_PROXY: false,
      SWAGGER_ENABLED: true,
    });
  });

  it("turns Swagger off by default in production", () => {
    expect(loadEnv({ NODE_ENV: "production" }).SWAGGER_ENABLED).toBe(false);
    expect(loadEnv({ NODE_ENV: "production", SWAGGER_ENABLED: "true" }).SWAGGER_ENABLED).toBe(true);
  });

  it("parses a comma-separated origin list", () => {
    expect(
      loadEnv({ CORS_ORIGINS: "http://localhost:3002, https://engage.example" }).CORS_ORIGINS,
    ).toEqual(["http://localhost:3002", "https://engage.example"]);
  });

  it("rejects invalid values with a readable message naming each field", () => {
    let message = "";
    try {
      loadEnv({ PORT: "99999", CORS_ORIGINS: "not-a-url", TRUST_PROXY: "yes" });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/^Invalid environment configuration/);
    for (const field of ["PORT", "CORS_ORIGINS", "TRUST_PROXY"]) {
      expect(message).toContain(field);
    }
  });
});
