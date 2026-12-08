import { describe, expect, it } from "vitest";
import {
  advanceRun,
  type FlowEvent,
  type FlowGraph,
  initialRunState,
  journeyView,
  type ParticipantFacts,
  validateFlow,
} from "../src/index.js";

const NOW = new Date("2026-12-08T10:00:00Z");
const REWARD = "7c0f6f5e-4a0b-4d43-9d55-2a8b6f1c9e01";
const CP = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const facts = (over: Partial<ParticipantFacts> = {}): ParticipantFacts => ({
  pointsBalance: 0,
  verifiedVisits: 0,
  uniqueCheckpoints: 0,
  uniqueBusinesses: 0,
  tags: [],
  consents: [],
  ...over,
});
const node = (id: string, type: string, config: Record<string, unknown> = {}, label?: string) => ({
  id,
  type,
  typeVersion: 1,
  ...(label ? { label } : {}),
  position: { x: 0, y: 0 },
  config,
});
const edge = (source: string, target: string, sourcePort = "out") => ({
  id: `${source}-${sourcePort}-${target}`,
  source,
  sourcePort,
  target,
});

const graph: FlowGraph = {
  schemaVersion: 1,
  nodes: [
    node("join", "trigger.customer_registered"),
    node("consent", "customer.consent", { purpose: "marketing_whatsapp" }),
    node("hunt", "engagement.shop_checkin", {
      count: 2,
      distinct: true,
      checkpointIds: [],
      timeoutHours: 0,
    }),
    node("pts", "reward.loyalty_points", { points: 25 }),
    node("unlock", "reward.unlock", { rewardId: REWARD }, "Free chai"),
    node("thanks", "end.thank_you", { title: "Well done!", message: "Show this page at the stall." }),
    node("plain", "end.completed"),
  ],
  edges: [
    edge("join", "consent"),
    edge("consent", "hunt", "yes"),
    edge("consent", "plain", "no"),
    edge("hunt", "pts", "done"),
    edge("pts", "unlock"),
    edge("unlock", "thanks"),
  ],
};

const ids = { campaignId: null, customerId: null, locationId: null };
const visit = (cp: string, id: string): FlowEvent => ({
  id,
  type: "visit.verified",
  occurredAt: NOW.toISOString(),
  ...ids,
  metadata: { checkpointId: cp },
});
const joined: FlowEvent = {
  id: "e0",
  type: "participation.created",
  occurredAt: NOW.toISOString(),
  ...ids,
  metadata: {},
};

describe("phase 3 steps", () => {
  it("validates, and requires a reward for the unlock step", () => {
    expect(validateFlow(graph, { forPublish: true }).ok).toBe(true);
    const missing = structuredClone(graph);
    missing.nodes.find((n) => n.id === "unlock")!.config = { rewardId: "" };
    const result = validateFlow(missing, { forPublish: true });
    expect(result.ok).toBe(false);
    expect(result.issues.find((i) => i.nodeId === "unlock")?.code).toBe("CONFIG_INVALID");
  });

  it("branches on consent", () => {
    const no = advanceRun(graph, initialRunState(), { kind: "start", event: joined }, facts(), NOW);
    expect(no.state).toMatchObject({ status: "completed", nodeId: "plain" });
    const yes = advanceRun(
      graph,
      initialRunState(),
      { kind: "start", event: joined },
      facts({ consents: ["terms", "marketing_whatsapp"] }),
      NOW,
    );
    expect(yes.state).toMatchObject({ status: "waiting", nodeId: "hunt" });
  });

  it("unlocks the reward and ends on the thank-you message", () => {
    const f = facts({ consents: ["marketing_whatsapp"] });
    let s = advanceRun(graph, initialRunState(), { kind: "start", event: joined }, f, NOW).state;
    s = advanceRun(graph, s, { kind: "event", event: visit(CP(1), "e1") }, f, NOW).state;
    const done = advanceRun(graph, s, { kind: "event", event: visit(CP(2), "e2") }, f, NOW);
    expect(done.state).toMatchObject({ status: "completed", nodeId: "thanks" });
    expect(done.effects).toEqual([
      { kind: "award_points", nodeId: "pts", points: 25, label: "Campaign reward" },
      { kind: "unlock_reward", nodeId: "unlock", rewardId: REWARD },
    ]);
  });
});

describe("journeyView", () => {
  it("shows check-in progress while waiting", () => {
    const view = journeyView({
      graph,
      state: {
        status: "waiting",
        nodeId: "hunt",
        wait: { kind: "event", eventTypes: ["visit.verified"] },
        memory: { hunt: { seen: [CP(1)] } },
      },
      steps: [
        { nodeId: "join", outcome: "passed" },
        { nodeId: "consent", outcome: "passed" },
        { nodeId: "hunt", outcome: "waiting" },
      ],
      grants: [],
    });
    expect(view).toEqual({
      status: "in_progress",
      next: {
        title: "Check in at 1 more place",
        detail: "Scan the QR code at each participating place.",
        progress: { done: 1, needed: 2 },
      },
      milestones: [],
      thankYou: null,
      redirect: null,
    });
  });

  it("lists visible milestones and the thank-you message, hiding internal steps", () => {
    const view = journeyView({
      graph,
      state: { status: "completed", nodeId: "thanks", wait: null, memory: {} },
      steps: ["join", "consent", "hunt", "pts", "unlock"]
        .map((nodeId) => ({ nodeId, outcome: "passed" }))
        .concat({ nodeId: "thanks", outcome: "completed" }),
      grants: [{ nodeId: "unlock", rewardName: "Free chai", status: "unlocked" }],
    });
    expect(view.milestones.map((m) => m.title)).toEqual([
      "Visited 2 places",
      "You earned 25 points",
      "Reward unlocked: Free chai",
    ]);
    expect(view.thankYou).toEqual({ title: "Well done!", message: "Show this page at the stall." });
    expect(view.status).toBe("completed");
  });

  it("doesn't claim an unavailable reward was unlocked", () => {
    const view = journeyView({
      graph,
      state: { status: "completed", nodeId: "thanks", wait: null, memory: {} },
      steps: [{ nodeId: "unlock", outcome: "passed" }],
      grants: [{ nodeId: "unlock", rewardName: "Free chai", status: "unavailable" }],
    });
    expect(view.milestones).toEqual([]);
  });
});
