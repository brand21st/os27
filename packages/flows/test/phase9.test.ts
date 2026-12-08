import { describe, expect, it } from "vitest";
import {
  advanceRun,
  defaultRegistry,
  type FlowEvent,
  type FlowGraph,
  initialRunState,
  journeyView,
  type ParticipantFacts,
  type RunState,
  validateFlow,
} from "../src/index.js";
import { REWARD_STEP_TYPES } from "../src/nodes.js";

const NOW = new Date("2026-12-12T10:00:00Z");
const CAMPAIGN = "00000000-0000-4000-8000-0000000000c1";
const CUSTOMER = "00000000-0000-4000-8000-000000000001";
const PRIZE = "6c1f0a3e-2b4d-4e8f-9a10-2c3d4e5f6a7b";
const OTHER = "7d2a1b4f-3c5e-4f90-8b21-3d4e5f6a7b8c";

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
const ev = (type: string, metadata: Record<string, unknown> = {}): FlowEvent => ({
  id: `00000000-0000-4000-8000-${String(Math.floor(Math.random() * 1e12)).padStart(12, "0")}`,
  type,
  occurredAt: NOW.toISOString(),
  campaignId: CAMPAIGN,
  customerId: CUSTOMER,
  locationId: null,
  metadata,
});

/** trigger → step under test → (first port) done / (second port) "other" end. */
function flow(type: string, config: Record<string, unknown>, ports: string[] = ["out"]): FlowGraph {
  const nodes: FlowGraph["nodes"] = [
    {
      id: "start",
      type: "trigger.customer_registered",
      typeVersion: 1,
      position: { x: 0, y: 0 },
      config: {},
    },
    { id: "step", type, typeVersion: 1, position: { x: 0, y: 1 }, config },
    { id: "done", type: "end.completed", typeVersion: 1, position: { x: 0, y: 2 }, config: {} },
  ];
  const edges: FlowGraph["edges"] = [
    { id: "e1", source: "start", sourcePort: "out", target: "step" },
    { id: "e2", source: "step", sourcePort: ports[0]!, target: "done" },
  ];
  if (ports[1]) {
    nodes.push({
      id: "other",
      type: "end.failed",
      typeVersion: 1,
      position: { x: 1, y: 2 },
      config: { reason: "" },
    });
    edges.push({ id: "e3", source: "step", sourcePort: ports[1], target: "other" });
  }
  return { schemaVersion: 1, nodes, edges };
}

const start = (graph: FlowGraph, facts: ParticipantFacts = baseFacts, now = NOW) =>
  advanceRun(
    graph,
    initialRunState(),
    { kind: "start", event: ev("participation.created") },
    facts,
    now,
  );
const onEvent = (graph: FlowGraph, state: RunState, event: FlowEvent, facts = baseFacts) =>
  advanceRun(graph, state, { kind: "event", event }, facts, NOW);
const LATER = new Date("2027-06-01T00:00:00Z");
const onTimer = (graph: FlowGraph, state: RunState, facts = baseFacts) =>
  advanceRun(graph, state, { kind: "timer" }, facts, LATER);
const endedAt = (s: RunState) => [s.status, s.nodeId];

describe("phase 9: rewards and codes", () => {
  it("are live, and the rest of the roadmap moved to a later phase", () => {
    for (const type of [
      "reward.coupon",
      "reward.discount",
      "reward.gift",
      "reward.voucher",
      "reward.prize_redemption",
      "automation.unique_code",
      "automation.schedule",
      "condition.purchase_status",
      "analytics.revenue",
    ]) {
      expect(defaultRegistry.live(type), type).toBeTruthy();
    }
    const planned = defaultRegistry.all().filter((d) => d.availability === "planned");
    expect(planned).toHaveLength(17);
    expect(planned.every((d) => d.availability === "planned" && d.phase === 11)).toBe(true);
  });

  it("typed reward steps unlock a reward of their kind only", () => {
    for (const [type, kinds] of Object.entries(REWARD_STEP_TYPES)) {
      const r = start(flow(type, { rewardId: PRIZE }));
      expect(r.state.status).toBe("completed");
      expect(r.effects).toEqual([
        { kind: "unlock_reward", nodeId: "step", rewardId: PRIZE, rewardTypes: [...kinds] },
      ]);
      const field = defaultRegistry.live(type)!.fields[0]!;
      expect(field).toMatchObject({ kind: "reward", rewardTypes: [...kinds] });
    }
    const missing = validateFlow(flow("reward.gift", { rewardId: "" }), { forPublish: true });
    expect(missing.ok).toBe(false);
    expect(missing.issues.map((i) => i.message)).toContain("Choose a reward.");
  });

  it("prize redemption waits for the journey's reward to be redeemed", () => {
    const g = flow("reward.prize_redemption", { rewardId: PRIZE, timeoutHours: 24 }, [
      "redeemed",
      "not_redeemed",
    ]);
    // Nothing given out by this journey: straight to "Not redeemed".
    const none = start(g);
    expect(endedAt(none.state)).toEqual(["failed", "other"]);
    expect(none.steps.find((s) => s.nodeId === "step")?.detail).toEqual({ reason: "not_given" });
    // Already redeemed: straight on.
    const done = start(g, {
      ...baseFacts,
      rewardClaims: [{ rewardId: PRIZE, status: "redeemed" }],
    });
    expect(endedAt(done.state)).toEqual(["completed", "done"]);
    // Open claim: waits, ignores other rewards, carries on when this one is redeemed.
    const open = { ...baseFacts, rewardClaims: [{ rewardId: PRIZE, status: "claimed" }] };
    const waiting = start(g, open);
    expect(waiting.state.status).toBe("waiting");
    expect(waiting.state.wait).toEqual({
      kind: "event",
      eventTypes: ["reward.redeemed"],
      timeoutAt: "2026-12-13T10:00:00.000Z",
    });
    const other = onEvent(g, waiting.state, ev("reward.redeemed", { rewardId: OTHER }), open);
    expect(other.state.status).toBe("waiting");
    const redeemed = onEvent(g, other.state, ev("reward.redeemed", { rewardId: PRIZE }), open);
    expect(endedAt(redeemed.state)).toEqual(["completed", "done"]);
    // Time runs out.
    expect(endedAt(onTimer(g, waiting.state, open).state)).toEqual(["failed", "other"]);
    // Given out by a step earlier in the same pass: waits for the database to issue it.
    const chained: FlowGraph = {
      ...g,
      nodes: [
        ...g.nodes,
        {
          id: "gift",
          type: "reward.gift",
          typeVersion: 1,
          position: { x: 0, y: 0.5 },
          config: { rewardId: PRIZE },
        },
      ],
      edges: [
        { id: "e0", source: "start", sourcePort: "out", target: "gift" },
        { id: "e1", source: "gift", sourcePort: "out", target: "step" },
        ...g.edges.filter((e) => e.id !== "e1"),
      ],
    };
    const pending = start(chained);
    expect(pending.state.status).toBe("waiting");
    expect(pending.state.nodeId).toBe("step");
    // A claim that expired or was cancelled.
    const closed = start(g, {
      ...baseFacts,
      rewardClaims: [{ rewardId: PRIZE, status: "expired" }],
    });
    expect(endedAt(closed.state)).toEqual(["failed", "other"]);
  });

  it("generate code asks the database for a code, with an optional prefix", () => {
    const r = start(flow("automation.unique_code", { prefix: "fest" }));
    expect(r.effects).toEqual([{ kind: "generate_code", nodeId: "step", prefix: "FEST" }]);
    const bad = validateFlow(flow("automation.unique_code", { prefix: "TOO-LONG-PREFIX" }), {
      forPublish: true,
    });
    expect(bad.ok).toBe(false);
  });

  it("messages may use {{code}}", () => {
    const g = flow("communication.sms", { body: "Your code: {{code}}" });
    expect(validateFlow(g, { forPublish: true }).issues.filter((i) => i.level === "error")).toEqual(
      [],
    );
    const bad = flow("communication.sms", { body: "Hi {{coupon}}" });
    expect(validateFlow(bad, { forPublish: true }).ok).toBe(false);
  });

  it("wait until pauses until the time, or goes straight on once it has passed", () => {
    const g = flow("automation.schedule", { until: "2026-12-20T18:30:00+05:30" });
    const r = start(g);
    expect(r.state.wait).toEqual({ kind: "time", until: "2026-12-20T13:00:00.000Z" });
    expect(endedAt(onTimer(g, r.state).state)).toEqual(["completed", "done"]);
    const late = start(g, baseFacts, new Date("2026-12-21T00:00:00Z"));
    expect(endedAt(late.state)).toEqual(["completed", "done"]);
    const empty = validateFlow(flow("automation.schedule", { until: "" }), { forPublish: true });
    expect(empty.issues.map((i) => i.message)).toContain("Choose when to carry on.");
  });

  it("purchase status decides now, or waits for a purchase", () => {
    const now = flow("condition.purchase_status", { minPurchases: 1, waitHours: 0 }, ["yes", "no"]);
    expect(endedAt(start(now).state)).toEqual(["failed", "other"]);
    expect(endedAt(start(now, { ...baseFacts, purchases: 2 }).state)).toEqual([
      "completed",
      "done",
    ]);

    const wait = flow("condition.purchase_status", { minPurchases: 2, waitHours: 48 }, [
      "yes",
      "no",
    ]);
    const r = start(wait, { ...baseFacts, purchases: 1 });
    expect(r.state.wait).toEqual({
      kind: "event",
      eventTypes: ["purchase.recorded"],
      timeoutAt: "2026-12-14T10:00:00.000Z",
    });
    // Facts are re-read with each event: still one short, then enough.
    const one = onEvent(wait, r.state, ev("purchase.recorded"), { ...baseFacts, purchases: 1 });
    expect(one.state.status).toBe("waiting");
    const two = onEvent(wait, one.state, ev("purchase.recorded"), { ...baseFacts, purchases: 2 });
    expect(endedAt(two.state)).toEqual(["completed", "done"]);
    expect(endedAt(onTimer(wait, r.state).state)).toEqual(["failed", "other"]);
  });

  it("track revenue records the purchase that moved the journey, or a fixed amount", () => {
    const fixed = start(
      flow("analytics.revenue", { source: "fixed", amount: 250, currency: "inr" }),
    );
    expect(fixed.effects).toEqual([
      { kind: "track_revenue", nodeId: "step", amount: 250, currency: "INR" },
    ]);
    const noAmount = validateFlow(
      flow("analytics.revenue", { source: "fixed", amount: 0, currency: "INR" }),
      { forPublish: true },
    );
    expect(noAmount.issues.map((i) => i.message)).toContain("Enter the amount to record.");

    // After a purchase status step that waited for the purchase.
    const g: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        {
          id: "start",
          type: "trigger.customer_registered",
          typeVersion: 1,
          position: { x: 0, y: 0 },
          config: {},
        },
        {
          id: "buy",
          type: "condition.purchase_status",
          typeVersion: 1,
          position: { x: 0, y: 1 },
          config: { minPurchases: 1, waitHours: 24 },
        },
        {
          id: "rev",
          type: "analytics.revenue",
          typeVersion: 1,
          position: { x: 0, y: 2 },
          config: { source: "purchase", amount: 0, currency: "INR" },
        },
        { id: "done", type: "end.completed", typeVersion: 1, position: { x: 0, y: 3 }, config: {} },
        { id: "no", type: "end.completed", typeVersion: 1, position: { x: 1, y: 3 }, config: {} },
      ],
      edges: [
        { id: "e1", source: "start", sourcePort: "out", target: "buy" },
        { id: "e2", source: "buy", sourcePort: "yes", target: "rev" },
        { id: "e3", source: "buy", sourcePort: "no", target: "no" },
        { id: "e4", source: "rev", sourcePort: "out", target: "done" },
      ],
    };
    const waiting = start(g);
    const bought = onEvent(
      g,
      waiting.state,
      ev("purchase.recorded", { amount: 499.5, currency: "EUR", orderId: "A-1" }),
      { ...baseFacts, purchases: 1 },
    );
    expect(bought.state.status).toBe("completed");
    expect(bought.effects).toEqual([
      { kind: "track_revenue", nodeId: "rev", amount: 499.5, currency: "EUR", orderId: "A-1" },
    ]);
    // Reached without a purchase event: nothing recorded.
    const skipped = start(
      flow("analytics.revenue", { source: "purchase", amount: 0, currency: "INR" }),
    );
    expect(skipped.effects).toEqual([]);
    expect(skipped.steps.find((s) => s.nodeId === "step")?.detail).toEqual({
      skipped: "no_purchase",
    });
  });

  it("shows participants their rewards, codes and the prize to collect", () => {
    const g: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        {
          id: "start",
          type: "trigger.customer_registered",
          typeVersion: 1,
          position: { x: 0, y: 0 },
          config: {},
        },
        {
          id: "gift",
          type: "reward.gift",
          typeVersion: 1,
          position: { x: 0, y: 1 },
          config: { rewardId: PRIZE },
        },
        {
          id: "code",
          type: "automation.unique_code",
          typeVersion: 1,
          position: { x: 0, y: 2 },
          config: { prefix: "" },
        },
        {
          id: "collect",
          type: "reward.prize_redemption",
          typeVersion: 1,
          position: { x: 0, y: 3 },
          config: { rewardId: PRIZE, timeoutHours: 24 },
        },
      ],
      edges: [],
    };
    const view = journeyView({
      graph: g,
      state: {
        status: "waiting",
        nodeId: "collect",
        wait: {
          kind: "event",
          eventTypes: ["reward.redeemed"],
          timeoutAt: "2026-12-13T10:00:00.000Z",
        },
        memory: {},
      },
      steps: [
        { nodeId: "gift", outcome: "passed" },
        { nodeId: "code", outcome: "passed" },
        { nodeId: "collect", outcome: "waiting" },
      ],
      grants: [{ nodeId: "gift", rewardName: "Festival mug", status: "unlocked" }],
      codes: [{ nodeId: "code", code: "7K2M9QXA" }],
    });
    expect(view.milestones).toEqual([
      { nodeId: "gift", kind: "reward", title: "Reward unlocked: Festival mug" },
      { nodeId: "code", kind: "code", title: "Your code", code: "7K2M9QXA" },
    ]);
    expect(view.next).toEqual({
      title: "Collect your reward",
      detail: "Show your reward code at a participating shop.",
      deadline: "2026-12-13T10:00:00.000Z",
    });
  });
});
