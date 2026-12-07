import { describe, expect, it } from "vitest";
import { loadEnv as parseEnv } from "../src/config/env.js";

const DATABASE_URL = "postgresql://engage_api:secret@localhost:5432/engage";
const INSFORGE_URL = "https://example.insforge.app";
const loadEnv = (source: Record<string, string>) =>
  parseEnv({ DATABASE_URL, INSFORGE_URL, ...source });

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
      DATABASE_POOL_MAX: 10,
    });
  });

  it("requires a Postgres DATABASE_URL", () => {
    expect(() => parseEnv({ INSFORGE_URL })).toThrow(/DATABASE_URL/);
    expect(() => parseEnv({ INSFORGE_URL, DATABASE_URL: "https://example.com/db" })).toThrow(
      /DATABASE_URL/,
    );
    expect(parseEnv({ INSFORGE_URL, DATABASE_URL }).DATABASE_URL).toBe(DATABASE_URL);
  });

  it("requires the InsForge URL and trims trailing slashes", () => {
    expect(() => parseEnv({ DATABASE_URL })).toThrow(/INSFORGE_URL/);
    expect(loadEnv({ INSFORGE_URL: "https://x.insforge.app/" }).INSFORGE_URL).toBe(
      "https://x.insforge.app",
    );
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
