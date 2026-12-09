import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { AiProvider, AiProviderError, type JsonCompletionRequest } from "../src/ai/ai-provider.js";
import { AppModule } from "../src/app.module.js";
import { TOKEN_KEYS } from "../src/auth/token-verifier.js";
import { configureApp, createFastifyAdapter } from "../src/bootstrap.js";
import { loadEnv } from "../src/config/env.js";
import { grounded, matchTopic } from "../src/intelligence/intelligence.rules.js";

// AI Intelligence: answers and recommendations come from aggregate counts. A model may word an
// answer, but anything citing a figure it wasn't given is replaced by the fixed wording, and
// the assistant works without AI at all. Recommendations are decided once by organisers.

type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

/** Replies from a queue; throws "not configured" when the queue is empty. */
class FakeAi extends AiProvider {
  replies: unknown[] = [];
  calls: JsonCompletionRequest[] = [];
  async completeJson(req: JsonCompletionRequest) {
    this.calls.push(req);
    if (this.replies.length === 0) {
      throw new AiProviderError("not_configured", "AI is not configured on this server.");
    }
    const r = this.replies.shift();
    if (r instanceof Error) throw r;
    return r;
  }
}

let app: NestFastifyApplication;
let admin: pg.Pool;
let signingKey: Key;
let ai: FakeAi;
const KID = "test-key";
const users: Record<string, { id: string; email: string }> = {};
let org: string;

async function createUser(name: string, displayName = name) {
  const email = `${name}@intel.test`;
  const { rows } = await admin.query<{ id: string }>(
    `insert into auth.users (email, email_verified, profile)
     values ($1, true, jsonb_build_object('name', $2::text)) returning id`,
    [email, displayName],
  );
  users[name] = { id: rows[0]!.id, email };
}

async function call(
  method: "GET" | "POST",
  url: string,
  o: { as: string; org?: string; body?: unknown },
) {
  const user = users[o.as]!;
  const token = await new SignJWT({ email: user.email, role: "authenticated" })
    .setProtectedHeader({ alg: "RS256", kid: KID })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(signingKey);
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (o.org) headers["x-organization-id"] = o.org;
  const res = await app.inject({
    method,
    url: `/api/v1${url}`,
    headers,
    ...(o.body !== undefined && { payload: o.body as object }),
  });
  return { status: res.statusCode, json: (res.body ? res.json() : {}) as Record<string, any> };
}

const ask = (question: string, as = "owner") =>
  call("POST", "/intelligence/ask", { as, org, body: { question } });

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  const pair = await generateKeyPair("RS256", { extractable: true });
  signingKey = pair.privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256", use: "sig" };
  await createUser("owner", "Olivia Owner");
  await createUser("organiser", "Faye Festival");
  await createUser("sponsor");
  await createUser("rival");

  const env = loadEnv({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DATABASE_URL: inject("apiUrl"),
    INSFORGE_URL: "https://insforge.test",
    WEB_APP_URL: "https://app.engage.test",
    SHORT_LINK_BASE_URL: "https://go.engage.test/q",
  });
  ai = new FakeAi();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(env)] })
    .overrideProvider(TOKEN_KEYS)
    .useValue(createLocalJWKSet({ keys: [jwk] }))
    .overrideProvider(AiProvider)
    .useValue(ai)
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(env), {
    logger: false,
  });
  await configureApp(app, env);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  org = (
    await call("POST", "/organizations", {
      as: "owner",
      body: { name: "Lantern Insights", slug: "lantern-insights" },
    })
  ).json.id;
  await admin.query(
    `insert into public.org_members (organization_id, user_id, role)
     values ($1, $2, 'festival_admin'), ($1, $3, 'sponsor')`,
    [org, users.organiser!.id, users.sponsor!.id],
  );
  // Twelve customers who haven't been back for a month; all agreed to WhatsApp.
  await admin.query(
    `with c as (
       insert into public.customers (organization_id, display_name, created_at, updated_at)
       select $1, 'Guest ' || g, now() - interval '45 days', now() - interval '45 days'
       from generate_series(1, 12) g returning id)
     insert into public.consents (organization_id, customer_id, purpose, status, source, recorded_at)
     select $1, id, 'marketing_whatsapp', 'granted', 'test', now() - interval '45 days' from c`,
    [org],
  );
});

afterAll(async () => {
  await app?.close();
  await admin?.end();
});

describe("intelligence rules", () => {
  it("routes questions by keyword and rejects invented figures", () => {
    expect(matchTopic("Which campaign is performing best?")).toBe("campaigns");
    expect(matchTopic("What were sales last week?")).toBe("revenue");
    expect(matchTopic("Tell me something interesting")).toBe("none");
    expect(grounded(["12 people have lapsed, 1,200 in total."], ["12 lapsed", "1200"])).toBe(true);
    expect(grounded(["About 40% will come back."], ["12 lapsed"])).toBe(false);
  });
});

describe("intelligence access", () => {
  it("needs analytics.read and membership", async () => {
    expect((await call("GET", "/intelligence/summary", { as: "sponsor", org })).status).toBe(403);
    expect((await call("GET", "/intelligence/summary", { as: "rival", org })).status).toBe(404);
    const s = await call("GET", "/intelligence/summary", { as: "organiser", org });
    expect(s.status, JSON.stringify(s.json)).toBe(200);
    expect(s.json).toMatchObject({
      scope: "Last 30 days · Whole organisation",
      headline: expect.stringMatching(/No campaign had new participants/),
      campaignTips: [],
    });
    expect(s.json.highlights).toHaveLength(4);
  });
});

describe("assistant", () => {
  it("answers from the figures without AI and offers a campaign to send for approval", async () => {
    const a = await ask("Which customers should receive a new offer?");
    expect(a.status, JSON.stringify(a.json)).toBe(201);
    expect(a.json).toMatchObject({
      wording: "rules",
      unanswered: false,
      recommendationId: null,
      alreadyOpen: false,
      proposal: { kind: "reengage_inactive", priority: "medium" },
    });
    expect(a.json.paragraphs[0]).toMatch(/12 people/);
    expect(JSON.stringify(a.json)).not.toMatch(/Guest/);

    const sent = await call("POST", `/intelligence/answers/${a.json.id}/proposal`, {
      as: "owner",
      org,
    });
    expect(sent.status, JSON.stringify(sent.json)).toBe(201);
    expect(sent.json).toMatchObject({
      kind: "reengage_inactive",
      origin: "assistant",
      approval: "pending",
      isExample: false,
      evidence: [
        { label: "Lapsed customers", value: "12" },
        { label: "Lapsed and agreed to WhatsApp", value: "12" },
      ],
    });
    // Sending again returns the same recommendation.
    const again = await call("POST", `/intelligence/answers/${a.json.id}/proposal`, {
      as: "owner",
      org,
    });
    expect(again.json.id).toBe(sent.json.id);

    const list = await call("GET", "/intelligence/answers", { as: "organiser", org });
    expect(list.json.items[0]).toMatchObject({ id: a.json.id, recommendationId: sent.json.id });
  });

  it("points at the open recommendation instead of proposing it twice", async () => {
    const a = await ask("Who should we win back?");
    expect(a.json).toMatchObject({ alreadyOpen: true, recommendationId: expect.any(String) });
  });

  it("uses the model's wording only when every figure it cites was given", async () => {
    ai.replies.push({
      paragraphs: ["You have 12 lapsed customers, and all 12 agreed to WhatsApp messages."],
    });
    const good = await ask("Which lapsed customers can I message?");
    expect(good.json).toMatchObject({
      wording: "ai",
      paragraphs: ["You have 12 lapsed customers, and all 12 agreed to WhatsApp messages."],
    });
    expect(ai.calls.at(-1)!.schemaName).toBe("answer");
    expect(ai.calls.at(-1)!.user).not.toMatch(/Guest|@intel\.test/);

    ai.replies.push({ paragraphs: ["Expect about 35% of them to come back next week."] });
    const bad = await ask("Which lapsed customers can I message?");
    expect(bad.json.wording).toBe("rules");
    expect(bad.json.paragraphs[0]).toMatch(/12 people/);

    ai.replies.push(new AiProviderError("busy", "busy"));
    expect((await ask("Which lapsed customers can I message?")).json.wording).toBe("rules");
  });

  it("asks the model for the topic when keywords don't match, and won't guess revenue", async () => {
    ai.replies.push({ topic: "timing" });
    const t = await ask("Tell me something about footfall patterns");
    expect(ai.calls.at(-1)!.schemaName).toBe("topic");
    expect(t.json).toMatchObject({ unanswered: true, wording: "rules" });
    expect(t.json.paragraphs[0]).toMatch(/no verified visits/);

    const r = await ask("What was our revenue this month?");
    expect(r.json).toMatchObject({ unanswered: true, proposal: null });
    expect(r.json.references[0]).toMatchObject({ availability: "unavailable" });
  });

  it("rejects empty questions", async () => {
    expect((await ask(" ")).status).toBe(400);
  });
});

describe("recommendations", () => {
  it("runs the analysis once a day without duplicating what's open", async () => {
    const first = await call("GET", "/intelligence/recommendations", { as: "organiser", org });
    expect(first.status, JSON.stringify(first.json)).toBe(200);
    expect(first.json.items).toHaveLength(1);
    expect(first.json.items[0]).toMatchObject({ kind: "reengage_inactive", origin: "assistant" });

    await admin.query(
      "update public.intelligence_analyses set analysed_at = now() - interval '2 days' where organization_id = $1",
      [org],
    );
    const second = await call("GET", "/intelligence/recommendations", { as: "owner", org });
    expect(second.json.items).toHaveLength(1);
  });

  it("is approved or dismissed once, by organisers, and audited", async () => {
    const [rec] = (await call("GET", "/intelligence/recommendations", { as: "owner", org })).json
      .items;
    expect(
      (
        await call("POST", `/intelligence/recommendations/${rec.id}/decision`, {
          as: "sponsor",
          org,
          body: { decision: "approved" },
        })
      ).status,
    ).toBe(403);
    const ok = await call("POST", `/intelligence/recommendations/${rec.id}/decision`, {
      as: "organiser",
      org,
      body: { decision: "approved" },
    });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(ok.json).toMatchObject({
      approval: "approved",
      decision: { by: "Faye Festival", at: expect.any(String) },
    });
    const twice = await call("POST", `/intelligence/recommendations/${rec.id}/decision`, {
      as: "owner",
      org,
      body: { decision: "dismissed" },
    });
    expect(twice.status).toBe(409);
    expect(twice.json.error.code).toBe("ALREADY_DECIDED");

    const { rows } = await admin.query(
      "select action from public.audit_logs where organization_id = $1 and target_type = 'recommendation' order by created_at",
      [org],
    );
    expect(rows.map((r) => r.action)).toEqual([
      "recommendation.requested",
      "recommendation.approved",
    ]);
  });

  it("builds the growth plan from what wasn't dismissed", async () => {
    const plan = await call("GET", "/intelligence/growth-plan", { as: "owner", org });
    expect(plan.status).toBe(200);
    expect(plan.json.items).toEqual([
      expect.objectContaining({
        horizon: "30",
        metric: "Lapsed customers",
        baseline: "12",
        target: "10",
      }),
    ]);
  });
});
