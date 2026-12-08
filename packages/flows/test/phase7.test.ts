import { describe, expect, it } from "vitest";
import {
  AI_DECIDED_EVENT,
  AI_STEP_KINDS,
  AI_STEP_TYPES,
  advanceRun,
  aiStepPrompt,
  defaultRegistry,
  type FlowEvent,
  type FlowGraph,
  initialRunState,
  type ParticipantFacts,
  type RunState,
  validateFlow,
} from "../src/index.js";

const NOW = new Date("2026-12-11T10:00:00Z");
const CAMPAIGN = "00000000-0000-4000-8000-0000000000c1";
const CUSTOMER = "00000000-0000-4000-8000-000000000001";
const ENGAGED = "6c1f0a3e-2b4d-4e8f-9a10-2c3d4e5f6a7b";
const CASUAL = "7d2a1b4f-3c5e-4f90-8b21-3d4e5f6a7b8c";
const DORMANT = "8e3b2c5a-4d6f-4a01-9c32-4e5f6a7b8c9d";
const FOOD_WALK = "9f4c3d6b-5e7a-4b12-8d43-5f6a7b8c9d0e";
const NIGHT_MARKET = "a05d4e7c-6f8b-4c23-9e54-6a7b8c9d0e1f";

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

const segmentationGraph = (over: Record<string, unknown> = {}): FlowGraph => ({
  schemaVersion: 1,
  nodes: [
    node("start", "trigger.customer_registered"),
    node("sort", "ai.segmentation", {
      goal: "Group customers by how engaged they are.",
      segmentIds: [ENGAGED, CASUAL, DORMANT],
      exclusive: true,
      fallback: "b",
      waitMinutes: 5,
      ...over,
    }),
    node("check", "condition.segment", { segmentId: ENGAGED }),
    node("yes", "end.completed"),
    node("no", "end.failed", { reason: "" }),
  ],
  edges: [
    edge("start", "sort"),
    edge("sort", "check"),
    edge("check", "yes", "yes"),
    edge("check", "no", "no"),
  ],
});

const recommendationGraph = (): FlowGraph => ({
  schemaVersion: 1,
  nodes: [
    node("start", "trigger.customer_registered"),
    node("next", "ai.recommendation", {
      goal: "Recommend the campaign this customer will enjoy next.",
      campaigns: [
        { campaignId: FOOD_WALK, label: "Food walk", note: "For foodies." },
        { campaignId: NIGHT_MARKET, label: "Night market", note: "" },
      ],
      fallback: "a",
      waitMinutes: 10,
    }),
    node("food", "end.completed"),
    node("night", "end.completed"),
  ],
  edges: [edge("start", "next"), edge("next", "food", "a"), edge("next", "night", "b")],
});

const run = (graph: FlowGraph, f = facts()) => {
  const started = advanceRun(
    graph,
    initialRunState(),
    { kind: "start", event: ev("participation.created") },
    f,
    NOW,
  );
  const answer = (state: RunState, metadata: Record<string, unknown>) =>
    advanceRun(graph, state, { kind: "event", event: ev(AI_DECIDED_EVENT, metadata, 2) }, f, NOW);
  return { started, answer };
};

describe("AI segmentation", () => {
  it("is live, validates and asks the AI to pick one of the listed segments", () => {
    expect(defaultRegistry.get("ai.segmentation")?.availability).toBe("live");
    expect(validateFlow(segmentationGraph(), { forPublish: true }).ok).toBe(true);
    const { started } = run(segmentationGraph());
    expect(started.state.status).toBe("waiting");
    expect(started.effects).toEqual([
      { kind: "request_ai", nodeId: "sort", step: "segmentation", options: ["a", "b", "c"] },
    ]);
  });

  it("moves the customer into the chosen segment and out of the others; later steps see it", () => {
    const { started, answer } = run(segmentationGraph(), facts({ segments: [CASUAL] }));
    const r = answer(started.state, { nodeId: "sort", choice: "a", reason: "Visits often." });
    expect(r.effects).toEqual([
      { kind: "change_segment", nodeId: "sort", segmentId: CASUAL, action: "remove" },
      { kind: "change_segment", nodeId: "sort", segmentId: DORMANT, action: "remove" },
      { kind: "change_segment", nodeId: "sort", segmentId: ENGAGED, action: "add" },
    ]);
    expect(r.steps.find((s) => s.nodeId === "sort")?.detail).toMatchObject({
      option: "a",
      by: "ai",
      segmentId: ENGAGED,
    });
    // The segment condition right after it already sees the new membership.
    expect(r.state.status).toBe("completed");
  });

  it("only adds when not exclusive, and uses the fallback segment on a timeout", () => {
    const g = segmentationGraph({ exclusive: false });
    const { started, answer } = run(g);
    expect(answer(started.state, { nodeId: "sort", choice: "c" }).effects).toEqual([
      { kind: "change_segment", nodeId: "sort", segmentId: DORMANT, action: "add" },
    ]);
    const timedOut = advanceRun(
      g,
      started.state,
      { kind: "timer" },
      facts(),
      new Date("2026-12-11T10:06:00Z"),
    );
    expect(timedOut.effects).toEqual([
      { kind: "change_segment", nodeId: "sort", segmentId: CASUAL, action: "add" },
    ]);
    expect(timedOut.steps.find((s) => s.nodeId === "sort")?.detail).toMatchObject({
      by: "fallback",
      fallbackReason: "timeout",
    });
  });

  it("refuses empty or repeated segments and a fallback outside the list", () => {
    const issues = (over: Record<string, unknown>) =>
      validateFlow(segmentationGraph(over), { forPublish: true }).issues.map((i) => i.message);
    expect(issues({ segmentIds: [ENGAGED, ""] })).toContain("Choose a segment in every row.");
    expect(issues({ segmentIds: [ENGAGED, ENGAGED] })).toContain("List each segment only once.");
    expect(issues({ segmentIds: [ENGAGED, CASUAL], fallback: "c" })).toContain(
      "The fallback must be one of the segments.",
    );
    expect(validateFlow(segmentationGraph({ segmentIds: [ENGAGED] })).ok).toBe(false);
  });
});

describe("AI campaign recommendation", () => {
  it("has one path per listed campaign and takes the AI's pick", () => {
    expect(validateFlow(recommendationGraph(), { forPublish: true }).ok).toBe(true);
    const ports = defaultRegistry.get("ai.recommendation");
    expect(ports?.availability).toBe("live");
    const { started, answer } = run(recommendationGraph());
    expect(started.effects).toEqual([
      { kind: "request_ai", nodeId: "next", step: "recommendation", options: ["a", "b"] },
    ]);
    const r = answer(started.state, { nodeId: "next", choice: "b", reason: "Likes evenings." });
    const step = r.steps.find((s) => s.nodeId === "next")!;
    expect(step.port).toBe("b");
    expect(step.detail).toMatchObject({
      choice: "Night market",
      campaignId: NIGHT_MARKET,
      by: "ai",
    });
    expect(r.state.status).toBe("completed");
  });

  it("falls back on an answer that isn't one of the campaigns", () => {
    const { started, answer } = run(recommendationGraph());
    const r = answer(started.state, { nodeId: "next", choice: "z" });
    expect(r.steps.find((s) => s.nodeId === "next")).toMatchObject({
      port: "a",
      detail: { by: "fallback", fallbackReason: "invalid_answer" },
    });
  });

  it("needs a campaign in every row and no campaign twice", () => {
    const g = recommendationGraph();
    const bad = {
      ...g,
      nodes: g.nodes.map((n) =>
        n.id === "next"
          ? {
              ...n,
              config: {
                ...n.config,
                campaigns: [
                  { campaignId: FOOD_WALK, label: "Food walk", note: "" },
                  { campaignId: FOOD_WALK, label: "Again", note: "" },
                  { campaignId: "", label: "Third", note: "" },
                ],
              },
            }
          : n,
      ),
    };
    const messages = validateFlow(bad).issues.map((i) => i.message);
    expect(messages).toContain("Choose a campaign in every row.");
    expect(messages).toContain("List each campaign only once.");
  });
});

describe("AI step prompts", () => {
  it("cover every step kind and pass per-option context, never ids of people", () => {
    expect(AI_STEP_KINDS).toEqual([
      "decision",
      "personalization",
      "segmentation",
      "recommendation",
    ]);
    expect(AI_STEP_TYPES).toContain("ai.recommendation");
    const p = aiStepPrompt({
      step: "recommendation",
      goal: "Recommend the next campaign.",
      options: [
        { id: "a", label: "Food walk", description: "For foodies.", alreadyJoined: true },
        { id: "b", label: "Night market", alreadyJoined: false },
      ],
      facts: {
        pointsBalance: 40,
        campaignVisits: 3,
        checkpointsVisited: 3,
        businessesVisited: 2,
        campaignsJoined: 2,
        daysSinceJoined: 4,
        daysSinceLastVisit: 1,
        tags: [],
        segments: [],
        reachableBy: ["sms"],
      },
    });
    expect(p.user).toContain("Which of these campaigns should be recommended");
    expect(p.user).toContain('"alreadyJoined": true');
    expect(p.system).toContain("You only choose.");
  });
});
