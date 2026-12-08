import { describe, expect, it } from "vitest";
import {
  AI_DECIDED_EVENT,
  advanceRun,
  aiStepPrompt,
  type FlowEvent,
  type FlowGraph,
  initialRunState,
  type ParticipantFacts,
  parseAiChoice,
  pushTarget,
  renderMessage,
  type RunState,
  validateFlow,
} from "../src/index.js";

const NOW = new Date("2026-12-10T10:00:00Z");
const CAMPAIGN = "00000000-0000-4000-8000-0000000000c1";
const CUSTOMER = "00000000-0000-4000-8000-000000000001";
const VIP = "6c1f0a3e-2b4d-4e8f-9a10-2c3d4e5f6a7b";
const LAPSED = "7d2a1b4f-3c5e-4f90-8b21-3d4e5f6a7b8c";

const facts = (over: Partial<ParticipantFacts> = {}): ParticipantFacts => ({
  customerId: CUSTOMER,
  pointsBalance: 0,
  verifiedVisits: 0,
  uniqueCheckpoints: 0,
  uniqueBusinesses: 0,
  tags: [],
  consents: [],
  segments: [],
  ...over,
});
const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({
  id,
  type,
  typeVersion: 1,
  position: { x: 0, y: 0 },
  config,
});
const edge = (source: string, target: string, sourcePort = "out") => ({
  id: `${source}-${sourcePort}-${target}`,
  source,
  sourcePort,
  target,
});
const ev = (type: string, metadata: Record<string, unknown> = {}, n = 1): FlowEvent => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  type,
  occurredAt: NOW.toISOString(),
  campaignId: CAMPAIGN,
  customerId: CUSTOMER,
  locationId: null,
  metadata,
});
const start = (graph: FlowGraph, f = facts()) =>
  advanceRun(
    graph,
    initialRunState(),
    { kind: "start", event: ev("participation.created") },
    f,
    NOW,
  );

const decisionGraph = (): FlowGraph => ({
  schemaVersion: 1,
  nodes: [
    node("start", "trigger.customer_registered"),
    node("pick", "ai.decision", {
      goal: "Bring the customer back for another visit.",
      options: [
        { label: "Bonus points", description: "Extra points next visit." },
        { label: "Reminder", description: "" },
      ],
      fallback: "b",
      waitMinutes: 5,
    }),
    node("bonus", "end.completed"),
    node("remind", "end.failed", { reason: "" }),
  ],
  edges: [edge("start", "pick"), edge("pick", "bonus", "a"), edge("pick", "remind", "b")],
});

describe("push notifications", () => {
  it("queue a push message and renders it with a safe link and an opt-out action", () => {
    const g: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        node("start", "trigger.customer_registered"),
        node("push", "communication.push", {
          title: "{{campaign}}",
          body: "Hi {{name}}!",
          url: "/c/abc",
        }),
        node("end", "end.completed"),
      ],
      edges: [edge("start", "push"), edge("push", "end")],
    };
    expect(validateFlow(g, { forPublish: true }).ok).toBe(true);
    const r = start(g);
    expect(r.effects).toEqual([
      {
        kind: "send_message",
        nodeId: "push",
        message: { channel: "push", title: "{{campaign}}", body: "Hi {{name}}!", url: "/c/abc" },
      },
    ]);
    const rendered = renderMessage(
      r.effects[0]!.kind === "send_message" ? r.effects[0]!.message : (null as never),
      { name: "Asha", campaign: "Fest" },
      "https://app.example/u/tok",
    );
    expect(rendered).toEqual({
      channel: "push",
      title: "Fest",
      body: "Hi Asha!",
      url: "https://app.example/c/abc",
      unsubscribeUrl: "https://app.example/u/tok",
    });
  });

  it("only opens app pages or https links", () => {
    const base = "https://app.example";
    expect(pushTarget(undefined, base)).toBe("https://app.example/me");
    expect(pushTarget("https://shop.example/x", base)).toBe("https://shop.example/x");
    expect(pushTarget("//evil.example", base)).toBe("https://app.example/me");
    expect(pushTarget("javascript:alert(1)", base)).toBe("https://app.example/me");
    const bad: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        node("start", "trigger.customer_registered"),
        node("push", "communication.push", { title: "Hi", body: "x", url: "http://x.example" }),
      ],
      edges: [edge("start", "push")],
    };
    expect(validateFlow(bad, { forPublish: true }).ok).toBe(false);
  });
});

describe("segment changes", () => {
  it("move the customer between managed segments, and later steps see the change", () => {
    const g: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        node("start", "trigger.customer_registered"),
        node("move", "automation.change_segment", { removeFrom: LAPSED, addTo: VIP }),
        node("isVip", "condition.segment", { segmentId: VIP }),
        node("yes", "end.completed"),
        node("no", "end.failed", { reason: "" }),
      ],
      edges: [
        edge("start", "move"),
        edge("move", "isVip"),
        edge("isVip", "yes", "yes"),
        edge("isVip", "no", "no"),
      ],
    };
    expect(validateFlow(g, { forPublish: true }).ok).toBe(true);
    const r = start(g, facts({ segments: [LAPSED] }));
    expect(r.effects).toEqual([
      { kind: "change_segment", nodeId: "move", segmentId: LAPSED, action: "remove" },
      { kind: "change_segment", nodeId: "move", segmentId: VIP, action: "add" },
    ]);
    expect(r.steps.find((s) => s.nodeId === "isVip")?.port).toBe("yes");
    expect(r.state.status).toBe("completed");
  });

  it("add to segment emits one add; an empty change step can't be published", () => {
    const g: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        node("start", "trigger.customer_registered"),
        node("add", "customer.segment", { segmentId: VIP.toUpperCase() }),
        node("noop", "automation.change_segment", { removeFrom: "", addTo: "" }),
      ],
      edges: [edge("start", "add"), edge("add", "noop")],
    };
    const v = validateFlow(g, { forPublish: true });
    expect(v.ok).toBe(false);
    expect(v.issues.some((i) => i.nodeId === "noop" && i.level === "error")).toBe(true);
    const r = start({ ...g, nodes: g.nodes.slice(0, 2), edges: g.edges.slice(0, 1) });
    // Segment ids are normalised to lowercase by the schema.
    expect(r.effects).toEqual([
      { kind: "change_segment", nodeId: "add", segmentId: VIP, action: "add" },
    ]);
  });
});

describe("AI steps", () => {
  it("ask for a choice and wait, with the request in the same pass", () => {
    const r = start(decisionGraph());
    expect(r.state.status).toBe("waiting");
    expect(r.state.wait).toEqual({
      kind: "event",
      eventTypes: [AI_DECIDED_EVENT],
      timeoutAt: "2026-12-10T10:05:00.000Z",
    });
    expect(r.effects).toEqual([
      { kind: "request_ai", nodeId: "pick", step: "decision", options: ["a", "b"] },
    ]);
  });

  const waiting = (): RunState => start(decisionGraph()).state;
  const decide = (state: RunState, metadata: Record<string, unknown>) =>
    advanceRun(
      decisionGraph(),
      state,
      { kind: "event", event: ev(AI_DECIDED_EVENT, metadata, 2) },
      facts(),
      NOW,
    );

  it("take the AI's choice, with its reason in the log", () => {
    const r = decide(waiting(), {
      nodeId: "pick",
      choice: "a",
      reason: "Has 3 visits and no reward yet.",
      model: "test/model",
    });
    const step = r.steps.find((s) => s.nodeId === "pick")!;
    expect(step.port).toBe("a");
    expect(step.detail).toMatchObject({
      by: "ai",
      choice: "Bonus points",
      reason: "Has 3 visits and no reward yet.",
    });
    expect(r.state.status).toBe("completed");
  });

  it("use the fallback for an unknown choice, a fallback answer or a timeout", () => {
    for (const metadata of [
      { nodeId: "pick", choice: "d" },
      { nodeId: "pick", choice: null, fallbackReason: "rate_limited" },
    ]) {
      const step = decide(waiting(), metadata).steps.find((s) => s.nodeId === "pick")!;
      expect(step.port).toBe("b");
      expect(step.detail).toMatchObject({ by: "fallback" });
    }
    const late = new Date(NOW.getTime() + 6 * 60_000);
    const t = advanceRun(decisionGraph(), waiting(), { kind: "timer" }, facts(), late);
    expect(t.steps.find((s) => s.nodeId === "pick")).toMatchObject({
      port: "b",
      detail: { by: "fallback", fallbackReason: "timeout" },
    });
  });

  it("ignore answers meant for another step", () => {
    const r = decide(waiting(), { nodeId: "other", choice: "a" });
    expect(r.state.status).toBe("waiting");
    expect(r.effects).toEqual([]);
  });

  it("personalisation sends the chosen approved version unchanged", () => {
    const g: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        node("start", "trigger.customer_registered"),
        node("msg", "ai.personalization", {
          goal: "Get one more shop visit.",
          channel: "push",
          variants: [
            { label: "Points", subject: "Points", body: "Earn points" },
            { label: "Reward", subject: "Reward", body: "One more visit" },
          ],
          fallback: "a",
          waitMinutes: 2,
        }),
      ],
      edges: [edge("start", "msg")],
    };
    expect(validateFlow(g, { forPublish: true }).ok).toBe(true);
    const s = start(g).state;
    const r = advanceRun(
      g,
      s,
      { kind: "event", event: ev(AI_DECIDED_EVENT, { nodeId: "msg", choice: "b" }, 3) },
      facts(),
      NOW,
    );
    expect(r.effects).toEqual([
      {
        kind: "send_message",
        nodeId: "msg",
        message: { channel: "push", title: "Reward", body: "One more visit" },
      },
    ]);
  });

  it("validate options: distinct names, a real fallback, per-channel limits", () => {
    const g = decisionGraph();
    g.nodes[1]!.config.fallback = "c";
    expect(validateFlow(g, { forPublish: true }).ok).toBe(false);
    const p: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        node("start", "trigger.customer_registered"),
        node("msg", "ai.personalization", {
          goal: "Get one more shop visit.",
          channel: "email",
          variants: [
            { label: "Same", subject: "", body: "Hi {{first_name}}" },
            { label: "same", subject: "S", body: "x" },
          ],
          fallback: "a",
          waitMinutes: 2,
        }),
      ],
      edges: [edge("start", "msg")],
    };
    const messages = validateFlow(p, { forPublish: true }).issues.map((i) => i.message);
    expect(messages).toEqual(
      expect.arrayContaining([
        "Give each option a different name.",
        "Same: add a subject.",
        expect.stringContaining("Same: only"),
      ]),
    );
  });

  it("prompt the model with options and non-identifying facts, and check its answer", () => {
    const { system, user } = aiStepPrompt({
      step: "decision",
      goal: "Bring them back.",
      options: [
        { id: "a", label: "Bonus", description: "Extra points" },
        { id: "b", label: "Reminder" },
      ],
      facts: {
        pointsBalance: 40,
        campaignVisits: 2,
        checkpointsVisited: 2,
        businessesVisited: 1,
        campaignsJoined: 1,
        daysSinceJoined: 3,
        daysSinceLastVisit: 1,
        tags: ["vip"],
        segments: ["Regulars"],
        reachableBy: ["sms"],
      },
    });
    expect(system).toContain("only choose");
    expect(user).toContain('"label": "Bonus"');
    expect(user).toContain('"segments": [\n    "Regulars"\n  ]');
    const options = [{ id: "a" }, { id: "b" }];
    expect(parseAiChoice({ choice: "B", reason: "  Few   visits. " }, options)).toEqual({
      choice: "b",
      reason: "Few visits.",
    });
    expect(parseAiChoice({ choice: "c", reason: "x" }, options)).toBeNull();
    expect(parseAiChoice({ choice: "a" }, options)).toBeNull();
    expect(parseAiChoice("a", options)).toBeNull();
    expect(parseAiChoice({ choice: "a", reason: "y".repeat(500) }, options)?.reason).toHaveLength(
      200,
    );
  });
});
