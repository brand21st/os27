import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AiProvider,
  AiProviderError,
  OpenRouterAiProvider,
  stripCodeFence,
} from "../src/ai/ai-provider.js";
import { AppModule } from "../src/app.module.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";
import { DATABASE } from "../src/database/database.tokens.js";
import { TokenVerifier } from "../src/auth/token-verifier.js";
import { UnauthorizedException } from "@nestjs/common";
import type { AiPlan, AiPlanRequest } from "../src/treasure-hunts/ai-plan.schema.js";
import { AI_PLAN_JSON_SCHEMA } from "../src/treasure-hunts/ai-plan.schema.js";
import { buildPlannerPrompt, normalizePlan } from "../src/treasure-hunts/hunt-planner.service.js";
import { SlidingWindowLimiter } from "../src/treasure-hunts/rate-limit.js";

// The app requires a database URL; these tests never touch Postgres.
const TEST_DB_URL = "postgresql://engage_api:unused@localhost:5432/engage";
const INSFORGE_URL = "https://insforge.test";
// Accepts "user-<id>" as a token so tests can act as different users without real JWTs.
const fakeTokens = {
  async verify(token: string) {
    if (!token?.startsWith("user-")) throw new UnauthorizedException("Sign in to continue.");
    return { id: token.slice(5), email: null };
  },
};
const fakeDatabase = {
  pool: { query: async () => ({ rows: [{ name: "engage_api", privileged: false }] }) },
  async ping() {},
  async close() {},
};

const request: AiPlanRequest = {
  brief: "A Christmas hunt for families around the festival",
  audience: "families",
  durationMinutes: 90,
  prizeBudget: "₹5000",
  locations: [
    {
      id: "loc-a",
      name: "Corner Café",
      businessId: "b-a",
      businessName: "Corner Café",
      latitude: 11.66,
      longitude: 76.26,
    },
    {
      id: "loc-b",
      name: "Hilltop Books",
      businessId: "b-b",
      businessName: "Hilltop Books",
      latitude: 11.67,
      longitude: 76.27,
    },
  ],
};

const cp = (over: Partial<AiPlan["checkpoints"][number]>): AiPlan["checkpoints"][number] => ({
  kind: "physical",
  name: "Stop",
  clue: "Find it",
  points: 100,
  locationId: "loc-a",
  verification: "rotating_qr",
  question: "",
  answer: "",
  why: "Close by",
  ...over,
});

const plan: AiPlan = {
  name: "Festival Trail",
  description: "Fun for all",
  summary: "Two stops and a quiz",
  estimatedMinutes: 60,
  checkpoints: [
    cp({}),
    cp({ kind: "digital", verification: "quiz", locationId: "loc-a", question: "Q?", answer: "A" }),
    cp({ locationId: "loc-b", points: 99_999 }),
  ],
  rules: { order: "sequential", requireAll: true, required: 9, completionBonus: 100 },
  reward: { enabled: true, description: "Cookie", minCheckpoints: 0, limited: true, quantity: 0 },
  leaderboard: { enabled: true, rankBy: "points", visibility: "public", display: "nickname" },
  prizes: [{ name: "Hamper", forWhom: "Grand prize", estimatedCost: "₹2000" }],
  organiserTips: ["Brief staff"],
};

describe("normalizePlan", () => {
  it("drops unknown locations, clears digital locations and clamps numbers", () => {
    const out = normalizePlan(
      { ...plan, checkpoints: [...plan.checkpoints, cp({ locationId: "loc-unknown" })] },
      request,
    );
    expect(out.checkpoints.map((c) => c.locationId)).toEqual(["loc-a", "", "loc-b"]);
    expect(out.checkpoints[2]?.points).toBe(10_000);
    expect(out.rules.required).toBe(3);
    expect(out.reward.minCheckpoints).toBe(1);
    expect(out.reward.quantity).toBe(1);
  });

  it("rejects a plan with no usable in-person stop", () => {
    expect(() =>
      normalizePlan({ ...plan, checkpoints: [cp({ locationId: "nope" })] }, request),
    ).toThrow(AiProviderError);
  });
});

describe("buildPlannerPrompt", () => {
  it("fences organiser text and lists locations by id", () => {
    const p = buildPlannerPrompt(request);
    expect(p).toContain("<brief>\nA Christmas hunt for families around the festival\n</brief>");
    expect(p).toContain('"id":"loc-a"');
    expect(p).toContain("<duration>90 minutes</duration>");
  });
});

describe("AI_PLAN_JSON_SCHEMA", () => {
  it("requires every property and forbids extras (strict structured output)", () => {
    const s = AI_PLAN_JSON_SCHEMA as { required: string[]; additionalProperties: boolean };
    expect(s.additionalProperties).toBe(false);
    expect(s.required).toContain("checkpoints");
    expect(s.required).toContain("prizes");
  });
});

describe("SlidingWindowLimiter", () => {
  it("allows up to max per window, per key", () => {
    let t = 0;
    const l = new SlidingWindowLimiter(2, 1000, () => t);
    expect([l.take("a"), l.take("a"), l.take("a"), l.take("b")]).toEqual([true, true, false, true]);
    t = 1000;
    expect(l.take("a")).toBe(true);
  });
});

describe("OpenRouterAiProvider", () => {
  const env = loadEnv({ DATABASE_URL: TEST_DB_URL, INSFORGE_URL, OPENROUTER_API_KEY: "sk-test" });
  const reply = (content: string, finish_reason = "stop", status = 200) =>
    new Response(JSON.stringify({ choices: [{ finish_reason, message: { content } }] }), {
      status,
    });

  it("sends a strict json_schema request and parses the reply", async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply('```json\n{"ok":true}\n```'));
    const ai = new OpenRouterAiProvider(env).useFetch(fetchMock);
    await expect(
      ai.completeJson({ system: "s", user: "u", schemaName: "x", schema: {} }),
    ).resolves.toEqual({ ok: true });
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit & { headers: Record<string, string> };
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe("anthropic/claude-opus-5.5");
    expect(body.response_format.json_schema.strict).toBe(true);
    expect(init.headers.Authorization).toBe("Bearer sk-test");
  });

  it("maps failures", async () => {
    const run = (res: Response | Error) => {
      const f =
        res instanceof Error ? vi.fn().mockRejectedValue(res) : vi.fn().mockResolvedValue(res);
      return new OpenRouterAiProvider(env)
        .useFetch(f)
        .completeJson({ system: "s", user: "u", schemaName: "x", schema: {} })
        .catch((e: AiProviderError) => e.failure);
    };
    expect(await run(reply("", "stop", 429))).toBe("busy");
    expect(await run(new TypeError("fetch failed"))).toBe("busy");
    expect(await run(reply("{}", "content_filter"))).toBe("refused");
    expect(await run(reply("{", "length"))).toBe("failed");
    expect(await run(reply("not json"))).toBe("failed");
  });

  it("reports not_configured without a key", async () => {
    const ai = new OpenRouterAiProvider(loadEnv({ DATABASE_URL: TEST_DB_URL, INSFORGE_URL }));
    await expect(
      ai.completeJson({ system: "s", user: "u", schemaName: "x", schema: {} }),
    ).rejects.toMatchObject({
      failure: "not_configured",
    });
  });

  it("strips code fences only when present", () => {
    expect(stripCodeFence('{"a":1}')).toBe('{"a":1}');
    expect(stripCodeFence('```\n{"a":1}\n```')).toBe('{"a":1}');
  });
});

describe("POST /api/v1/treasure-hunts/ai-plan", () => {
  let app: NestFastifyApplication;
  const completeJson = vi.fn();

  beforeAll(async () => {
    const env = loadEnv({
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      DATABASE_URL: TEST_DB_URL,
      INSFORGE_URL,
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(env)] })
      .overrideProvider(AiProvider)
      .useValue({ completeJson })
      .overrideProvider(DATABASE)
      .useValue(fakeDatabase)
      .overrideProvider(TokenVerifier)
      .useValue(fakeTokens)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(env), {
      logger: false,
    });
    await configureApp(app, env);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });
  afterAll(() => app.close());
  beforeEach(() => completeJson.mockReset());

  const post = (payload: object, user: string | null = "u1") =>
    app.inject({
      method: "POST",
      url: "/api/v1/treasure-hunts/ai-plan",
      payload,
      headers: user ? { authorization: `Bearer user-${user}` } : {},
    });

  it("needs sign-in", async () => {
    const res = await post(request, null);
    expect(res.statusCode).toBe(401);
    expect(completeJson).not.toHaveBeenCalled();
  });

  it("returns the normalised plan", async () => {
    completeJson.mockResolvedValue(plan);
    const res = await post(request);
    expect(res.statusCode).toBe(200);
    expect(res.json().checkpoints).toHaveLength(3);
  });

  it("validates the request", async () => {
    const res = await post({ ...request, brief: "short" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_FAILED");
    expect(completeJson).not.toHaveBeenCalled();
  });

  it("answers 503 when AI isn't configured and 502 on an unusable plan", async () => {
    completeJson.mockRejectedValueOnce(new AiProviderError("not_configured", "x"));
    expect((await post(request, "u2")).statusCode).toBe(503);
    completeJson.mockResolvedValueOnce({ nonsense: true });
    expect((await post(request, "u2")).statusCode).toBe(502);
  });

  it("rate limits per user", async () => {
    completeJson.mockResolvedValue(plan);
    const codes = [];
    for (let i = 0; i < 11; i++) codes.push((await post(request, "u9")).statusCode);
    expect(codes.slice(0, 10).every((c) => c === 200)).toBe(true);
    expect(codes[10]).toBe(429);
    expect((await post(request, "u10")).statusCode).toBe(200);
  });
});
