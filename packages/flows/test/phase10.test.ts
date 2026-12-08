import { describe, expect, it } from "vitest";
import {
  advanceRun,
  defaultRegistry,
  evaluateRule,
  type FlowEvent,
  type FlowGraph,
  initialRunState,
  isPrivateAddress,
  journeyView,
  type ParticipantFacts,
  type RunState,
  validateFlow,
  webhookUrlProblem,
} from "../src/index.js";

const NOW = new Date("2026-12-14T10:00:00Z");
const LATER = new Date("2026-12-20T10:00:00Z");
const CAMPAIGN = "00000000-0000-4000-8000-0000000000c1";
const OTHER_CAMPAIGN = "00000000-0000-4000-8000-0000000000c2";
const CUSTOMER = "00000000-0000-4000-8000-000000000001";

const baseFacts: ParticipantFacts = {
  customerId: CUSTOMER,
  pointsBalance: 0,
  verifiedVisits: 0,
  uniqueCheckpoints: 0,
  uniqueBusinesses: 0,
  tags: [],
  consents: [],
  segments: [],
};
let seq = 0;
const ev = (
  type: string,
  metadata: Record<string, unknown> = {},
  campaignId = CAMPAIGN,
): FlowEvent => ({
  id: `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
  type,
  occurredAt: NOW.toISOString(),
  campaignId,
  customerId: CUSTOMER,
  locationId: null,
  metadata,
});

type NodeSpec = { id: string; type: string; config: Record<string, unknown> };
/** A chain of steps from a "Customer joins" trigger; `branches` adds extra port → node edges. */
function graph(chain: NodeSpec[], branches: [string, string, string][] = []): FlowGraph {
  const all: NodeSpec[] = [
    { id: "start", type: "trigger.customer_registered", config: {} },
    ...chain,
  ];
  const nodes = all.map((n, i) => ({
    id: n.id,
    type: n.type,
    typeVersion: 1,
    position: { x: 0, y: i },
    config: n.config,
  }));
  // Each step leads to the next through "out", unless it branches or ends the journey.
  const edges: FlowGraph["edges"] = [];
  for (let i = 0; i < all.length - 1; i++) {
    const n = all[i]!;
    if (n.type.startsWith("end.") || branches.some(([from]) => from === n.id)) continue;
    edges.push({ id: `e${i}`, source: n.id, sourcePort: "out", target: all[i + 1]!.id });
  }
  for (const [from, port, to] of branches) {
    edges.push({ id: `b-${from}-${port}`, source: from, sourcePort: port, target: to });
  }
  return { schemaVersion: 1, nodes, edges };
}
const end = (id = "done"): NodeSpec => ({ id, type: "end.completed", config: {} });
const fail = (id = "other"): NodeSpec => ({ id, type: "end.failed", config: { reason: "" } });

const start = (g: FlowGraph, facts: ParticipantFacts = baseFacts) =>
  advanceRun(
    g,
    initialRunState(),
    { kind: "start", event: ev("participation.created") },
    facts,
    NOW,
  );
const onEvent = (g: FlowGraph, state: RunState, event: FlowEvent, facts = baseFacts) =>
  advanceRun(g, state, { kind: "event", event }, facts, NOW);
const onTimer = (g: FlowGraph, state: RunState, facts = baseFacts) =>
  advanceRun(g, state, { kind: "timer" }, facts, LATER);
const endedAt = (s: RunState) => [s.status, s.nodeId];
const messages = (g: FlowGraph, forPublish = true) =>
  validateFlow(g, { forPublish }).issues.map((i) => i.message);

const HOOK = {
  url: "https://hooks.example.com/engage",
  event: "journey.vip",
  includeContact: false,
  timeoutMinutes: 10,
};

describe("phase 10: automation and outputs", () => {
  it("are live, and the rest of the roadmap moved to phase 11", () => {
    for (const type of [
      "automation.webhook_request",
      "automation.update_customer",
      "condition.campaign_completion",
      "analytics.engagement",
      "end.redirect",
      "ai.content",
    ]) {
      expect(defaultRegistry.live(type), type).toBeTruthy();
    }
    const planned = defaultRegistry.all().filter((d) => d.availability === "planned");
    expect(planned).toHaveLength(17);
    expect(planned.every((d) => d.availability === "planned" && d.phase === 11)).toBe(true);
    const types = defaultRegistry.eventTypes();
    expect(types.has("flow.webhook_done")).toBe(true);
    expect(types.has("flow_run.completed")).toBe(true);
  });

  it("webhook request queues a signed call and waits for its result", () => {
    const g = graph(
      [{ id: "hook", type: "automation.webhook_request", config: HOOK }, end(), fail()],
      [
        ["hook", "delivered", "done"],
        ["hook", "failed", "other"],
      ],
    );
    expect(messages(g).filter((m) => !m.includes("isn't connected"))).toEqual([]);
    const r = start(g);
    expect(r.state.status).toBe("waiting");
    expect(r.effects).toEqual([
      {
        kind: "call_webhook",
        nodeId: "hook",
        url: HOOK.url,
        event: "journey.vip",
        includeContact: false,
      },
    ]);
    expect(r.state.wait).toEqual({
      kind: "event",
      eventTypes: ["flow.webhook_done"],
      timeoutAt: new Date(NOW.getTime() + 10 * 60_000).toISOString(),
    });
    // Another step's result is ignored.
    const ignored = onEvent(g, r.state, ev("flow.webhook_done", { nodeId: "x", ok: true }));
    expect(ignored.state.status).toBe("waiting");
    const ok = onEvent(
      g,
      r.state,
      ev("flow.webhook_done", { nodeId: "hook", ok: true, status: 204 }),
    );
    expect(endedAt(ok.state)).toEqual(["completed", "done"]);
    expect(ok.steps.find((s) => s.nodeId === "hook")).toMatchObject({
      port: "delivered",
      detail: { status: 204 },
    });
    const bad = onEvent(
      g,
      r.state,
      ev("flow.webhook_done", { nodeId: "hook", ok: false, status: 500, reason: "http_error" }),
    );
    expect(endedAt(bad.state)).toEqual(["failed", "other"]);
    expect(bad.steps.find((s) => s.nodeId === "hook")?.detail).toEqual({
      status: 500,
      reason: "http_error",
    });
    const late = onTimer(g, r.state);
    expect(endedAt(late.state)).toEqual(["failed", "other"]);
    expect(late.steps.find((s) => s.nodeId === "hook")?.detail).toEqual({ reason: "timed_out" });
  });

  it("webhook addresses must be public https", () => {
    for (const url of [
      "http://hooks.example.com/x",
      "https://localhost/x",
      "https://printer.local/x",
      "https://intranet/x",
      "https://10.0.0.5/x",
      "https://169.254.169.254/latest",
      "https://[::1]/x",
      "https://user:pw@hooks.example.com/x",
      "https://hooks.example.com:8443/x",
      "not a url",
    ]) {
      expect(webhookUrlProblem(url), url).not.toBeNull();
    }
    expect(webhookUrlProblem("https://hooks.example.com/x?a=1")).toBeNull();
    expect(webhookUrlProblem("https://93.184.216.34/x")).toBeNull();
    const g = graph([
      { id: "hook", type: "automation.webhook_request", config: { ...HOOK, url: "http://x.com" } },
    ]);
    expect(messages(g)).toContain("Use an https:// address.");
  });

  it("recognises private and reserved addresses", () => {
    for (const ip of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "100.64.0.1",
      "169.254.169.254",
      "0.0.0.0",
      "224.0.0.1",
      "::1",
      "::",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "::ffff:10.0.0.1",
      "64:ff9b::a00:1",
      "nonsense",
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ["8.8.8.8", "93.184.216.34", "172.32.0.1", "2606:4700:4700::1111"]) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
  });

  it("update customer sets profile fields that later steps see in the same pass", () => {
    const g = graph(
      [
        {
          id: "update",
          type: "automation.update_customer",
          config: { set: [{ key: "tier", value: "Gold" }], removeTags: ["lapsed"] },
        },
        {
          id: "check",
          type: "condition.if_else",
          config: {
            match: "all",
            rules: [
              { fact: "attribute", key: "tier", op: "is", value: "gold" },
              { fact: "has_tag", op: "is_not", value: "lapsed" },
            ],
          },
        },
        end(),
        fail(),
      ],
      [
        ["check", "yes", "done"],
        ["check", "no", "other"],
      ],
    );
    const r = start(g, { ...baseFacts, tags: ["lapsed"] });
    expect(endedAt(r.state)).toEqual(["completed", "done"]);
    expect(r.effects).toEqual([
      {
        kind: "update_customer",
        nodeId: "update",
        set: [{ key: "tier", value: "Gold" }],
        removeTags: ["lapsed"],
      },
    ]);
    // An empty value clears the field.
    const cleared = start(
      graph(
        [
          {
            id: "update",
            type: "automation.update_customer",
            config: { set: [{ key: "tier", value: "" }], removeTags: [] },
          },
          {
            id: "check",
            type: "condition.if_else",
            config: {
              match: "all",
              rules: [{ fact: "attribute", key: "tier", op: "not_set", value: "" }],
            },
          },
          end(),
          fail(),
        ],
        [
          ["check", "yes", "done"],
          ["check", "no", "other"],
        ],
      ),
      { ...baseFacts, attributes: { tier: "gold" } },
    );
    expect(endedAt(cleared.state)).toEqual(["completed", "done"]);
  });

  it("update customer rejects bad or repeated fields", () => {
    const bad = (config: Record<string, unknown>) =>
      messages(graph([{ id: "u", type: "automation.update_customer", config }, end()]));
    expect(bad({ set: [], removeTags: [] })).toContain("Set a profile field or remove a tag.");
    expect(
      bad({
        set: [
          { key: "tier", value: "a" },
          { key: "tier", value: "b" },
        ],
        removeTags: [],
      }),
    ).toContain("Each profile field can be set once.");
    expect(bad({ set: [{ key: "Tier!", value: "a" }], removeTags: [] })).toContain(
      "Field names use a-z, 0-9 and '_', starting with a letter.",
    );
    expect(bad({ set: [{ key: "tier", value: "a\nb" }], removeTags: [] })).toContain(
      "Use a single line of text.",
    );
  });

  it("profile field rules compare without regard to case", () => {
    const facts = { ...baseFacts, attributes: { tier: "Gold" } };
    expect(evaluateRule({ fact: "attribute", key: "tier", op: "is", value: " gold " }, facts)).toBe(
      true,
    );
    expect(
      evaluateRule({ fact: "attribute", key: "tier", op: "is_not", value: "gold" }, facts),
    ).toBe(false);
    expect(evaluateRule({ fact: "attribute", key: "tier", op: "set", value: "" }, facts)).toBe(
      true,
    );
    expect(evaluateRule({ fact: "attribute", key: "shop", op: "not_set", value: "" }, facts)).toBe(
      true,
    );
    const g = graph([
      {
        id: "check",
        type: "condition.if_else",
        config: { match: "all", rules: [{ fact: "attribute", key: "tier", op: "is", value: "" }] },
      },
    ]);
    expect(messages(g)).toContain("Enter the value to compare with.");
  });

  it("campaign completed decides on facts, or waits for the other journey", () => {
    const step = (waitHours: number): NodeSpec => ({
      id: "cc",
      type: "condition.campaign_completion",
      config: { campaignId: OTHER_CAMPAIGN, waitHours },
    });
    const g = (w: number) =>
      graph(
        [step(w), end(), fail()],
        [
          ["cc", "yes", "done"],
          ["cc", "no", "other"],
        ],
      );
    expect(
      endedAt(start(g(0), { ...baseFacts, completedCampaigns: [OTHER_CAMPAIGN] }).state),
    ).toEqual(["completed", "done"]);
    expect(endedAt(start(g(0)).state)).toEqual(["failed", "other"]);
    const waiting = start(g(48));
    expect(waiting.state.wait).toEqual({
      kind: "event",
      eventTypes: ["flow_run.completed"],
      timeoutAt: new Date(NOW.getTime() + 48 * 3_600_000).toISOString(),
    });
    // A journey completing in another campaign doesn't count.
    const third = onEvent(g(48), waiting.state, ev("flow_run.completed", {}, CAMPAIGN));
    expect(third.state.status).toBe("waiting");
    const done = onEvent(g(48), waiting.state, ev("flow_run.completed", {}, OTHER_CAMPAIGN));
    expect(endedAt(done.state)).toEqual(["completed", "done"]);
    expect(endedAt(onTimer(g(48), waiting.state).state)).toEqual(["failed", "other"]);
    expect(messages(graph([{ ...step(0), config: { campaignId: "", waitHours: 0 } }]))).toContain(
      "Choose a campaign.",
    );
  });

  it("track engagement records a named event", () => {
    const r = start(
      graph([
        { id: "eng", type: "analytics.engagement", config: { name: "Opened the map" } },
        end(),
      ]),
    );
    expect(r.effects).toEqual([
      { kind: "track_engagement", nodeId: "eng", name: "Opened the map" },
    ]);
    expect(r.state.status).toBe("completed");
  });

  it("redirect completes the journey and shows the participant a link", () => {
    const config = { url: "https://shop.example.com/thanks", label: "Visit our shop" };
    const g = graph([{ id: "go", type: "end.redirect", config }]);
    expect(messages(g)).toEqual([]);
    const r = start(g);
    expect(endedAt(r.state)).toEqual(["completed", "go"]);
    const view = journeyView({ graph: g, state: r.state, steps: r.steps, grants: [] });
    expect(view.redirect).toEqual(config);
    expect(
      messages(
        graph([{ id: "go", type: "end.redirect", config: { url: "http://x.com", label: "Go" } }]),
      ),
    ).toContain("Use a full https:// address.");
  });

  it("AI content sends only an approved message", () => {
    const step = (config: Record<string, unknown>) =>
      graph([
        {
          id: "ai",
          type: "ai.content",
          config: { channel: "sms", brief: "", subject: "", body: "", approved: false, ...config },
        },
        end(),
      ]);
    expect(messages(step({}))).toContain("Write the message or draft it with AI.");
    expect(messages(step({ body: "Hi {{name}}, your code is {{code}}." }))).toContain(
      "Review the message and approve it before publishing.",
    );
    expect(messages(step({ channel: "email", body: "Hi", approved: true }))).toContain(
      "Add a subject.",
    );
    expect(messages(step({ body: "Hi {{first_name}}", approved: true }))).toContain(
      "Only {{name}}, {{campaign}} and {{code}} can be used.",
    );
    expect(messages(step({ body: "x".repeat(301), approved: true }))).toContain(
      "Keep it to 300 characters.",
    );

    const sms = start(step({ body: "Hi {{name}}!", approved: true }));
    expect(sms.effects).toEqual([
      { kind: "send_message", nodeId: "ai", message: { channel: "sms", body: "Hi {{name}}!" } },
    ]);
    const push = start(
      step({ channel: "push", subject: "{{campaign}}", body: "Hi", approved: true }),
    );
    expect(push.effects[0]).toMatchObject({
      message: { channel: "push", title: "{{campaign}}", body: "Hi" },
    });
    // Never sends unapproved text, even if a draft slipped past publishing checks.
    const unapproved = start(step({ body: "Draft", approved: false }));
    expect(unapproved.effects).toEqual([]);
    expect(unapproved.steps.find((s) => s.nodeId === "ai")?.detail).toEqual({
      skipped: "not_approved",
    });
  });

  it("participants see plain words while an internal step waits", () => {
    const g = graph([{ id: "hook", type: "automation.webhook_request", config: HOOK }]);
    const r = start(g);
    const view = journeyView({ graph: g, state: r.state, steps: r.steps, grants: [] });
    expect(view.next?.title).toBe("Getting your next step ready");
    expect(JSON.stringify(view)).not.toContain("hooks.example.com");
  });
});
