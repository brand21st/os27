import { describe, expect, it } from "vitest";
import {
  advanceRun,
  defaultRegistry,
  distanceMeters,
  drawPrize,
  type FlowEvent,
  type FlowGraph,
  type FlowNode,
  GAME_PLAYED_EVENT,
  initialRunState,
  journeyView,
  LOCATION_CHECKED_EVENT,
  loseChance,
  type ParticipantFacts,
  prizeList,
  publicGame,
  publicLocation,
  type RunState,
  validateFlow,
} from "../src/index.js";

const NOW = new Date("2026-12-16T10:00:00Z");
const LATER = new Date("2027-04-30T10:00:00Z");
const CAMPAIGN = "00000000-0000-4000-8000-0000000000c1";
const CUSTOMER = "00000000-0000-4000-8000-000000000001";
const CP1 = "00000000-0000-4000-8000-0000000000a1";
const CP2 = "00000000-0000-4000-8000-0000000000a2";
const CP3 = "00000000-0000-4000-8000-0000000000a3";

const facts: ParticipantFacts = {
  customerId: CUSTOMER,
  pointsBalance: 0,
  verifiedVisits: 0,
  uniqueCheckpoints: 0,
  uniqueBusinesses: 0,
  tags: [],
  consents: [],
};
let seq = 0;
const ev = (type: string, metadata: Record<string, unknown> = {}): FlowEvent => ({
  id: `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
  type,
  occurredAt: NOW.toISOString(),
  campaignId: CAMPAIGN,
  customerId: CUSTOMER,
  locationId: null,
  metadata,
});

const node = (id: string, type: string, config: Record<string, unknown> = {}): FlowNode => ({
  id,
  type,
  typeVersion: 1,
  position: { x: 0, y: 0 },
  config: {
    ...(structuredClone(defaultRegistry.live(type)!.defaults) as Record<string, unknown>),
    ...config,
  },
});

/** trigger → step; the step's first port → done, the others → other. */
function graph(step: FlowNode): FlowGraph {
  const def = defaultRegistry.live(step.type)!;
  const ports = def.ports(def.schema.parse(step.config) as never);
  return {
    schemaVersion: 1,
    nodes: [
      node("start", "trigger.customer_registered"),
      { ...step, position: { x: 0, y: 1 } },
      { ...node("done", "end.completed"), position: { x: 0, y: 2 } },
      { ...node("other", "end.failed", { reason: "" }), position: { x: 0, y: 3 } },
    ],
    edges: [
      { id: "e0", source: "start", sourcePort: "out", target: step.id },
      ...ports.map((p, i) => ({
        id: `e${i + 1}`,
        source: step.id,
        sourcePort: p.id,
        target: i === 0 ? "done" : "other",
      })),
    ],
  };
}

const start = (g: FlowGraph) =>
  advanceRun(
    g,
    initialRunState(),
    { kind: "start", event: ev("participation.created") },
    facts,
    NOW,
  );
const send = (g: FlowGraph, state: RunState, e: FlowEvent) =>
  advanceRun(g, state, { kind: "event", event: e }, facts, NOW);

const PRIZES = [
  { id: "pa1", label: "Free coffee", chance: 20, stock: 100 },
  { id: "pb2", label: "10% off", chance: 30, stock: 0 },
];

describe("phase 12: games and location", () => {
  it("makes the five steps live and keeps the rest planned for phase 13", () => {
    for (const t of [
      "engagement.spin_win",
      "engagement.scratch_card",
      "engagement.treasure_hunt",
      "engagement.challenge",
      "condition.location",
    ]) {
      expect(defaultRegistry.live(t), t).toBeTruthy();
    }
    const planned = defaultRegistry.all().filter((d) => d.availability === "planned");
    expect(planned.map((d) => d.type).sort()).toEqual([
      "customer.whatsapp_otp",
      "engagement.contest",
      "engagement.referral",
    ]);
    expect(planned.every((d) => d.phase === 13)).toBe(true);
  });

  it("publishes games, challenges and location checks with their default settings", () => {
    for (const t of [
      "engagement.spin_win",
      "engagement.scratch_card",
      "engagement.challenge",
      "condition.location",
    ]) {
      const r = validateFlow(graph(node("s", t)), { forPublish: true });
      expect(
        r.issues.filter((i) => i.level === "error"),
        t,
      ).toEqual([]);
    }
  });

  it("checks prizes: chances add up to 100% at most, names differ", () => {
    expect(prizeList.safeParse(PRIZES).success).toBe(true);
    expect(
      prizeList.safeParse([...PRIZES, { id: "pc3", label: "Gift", chance: 60, stock: 0 }]).success,
    ).toBe(false);
    expect(prizeList.safeParse([PRIZES[0], { ...PRIZES[1], label: "free COFFEE" }]).success).toBe(
      false,
    );
    expect(loseChance(PRIZES)).toBe(50);
  });

  it("draws prizes by chance from a roll in [0, 100)", () => {
    expect(drawPrize(PRIZES, 0)?.id).toBe("pa1");
    expect(drawPrize(PRIZES, 19)?.id).toBe("pa1");
    expect(drawPrize(PRIZES, 20)?.id).toBe("pb2");
    expect(drawPrize(PRIZES, 49)?.id).toBe("pb2");
    expect(drawPrize(PRIZES, 50)).toBeNull();
    expect(drawPrize(PRIZES, 99)).toBeNull();
  });

  it("shows participants prize names only, never chances or stock", () => {
    const g = publicGame(node("s", "engagement.scratch_card", { prizes: PRIZES }))!;
    expect(g.kind).toBe("scratch");
    expect(g.prizes).toEqual(["Free coffee", "10% off"]);
    expect(JSON.stringify(g)).not.toMatch(/chance|stock/);
  });

  it("waits for the game to be played and takes the prize's path", () => {
    const g = graph(node("s", "engagement.spin_win", { prizes: PRIZES }));
    const r = start(g);
    expect(r.state.status).toBe("waiting");
    expect(r.state.wait).toMatchObject({ kind: "event", eventTypes: [GAME_PLAYED_EVENT] });
    // Another step's play is ignored.
    const other = send(g, r.state, ev(GAME_PLAYED_EVENT, { nodeId: "x", port: "pa1" }));
    expect(other.state.status).toBe("waiting");
    // A port the step doesn't have is ignored.
    const bad = send(g, r.state, ev(GAME_PLAYED_EVENT, { nodeId: "s", port: "pz9" }));
    expect(bad.state.status).toBe("waiting");
    const won = send(g, r.state, ev(GAME_PLAYED_EVENT, { nodeId: "s", port: "pa1" }));
    expect(won.steps.find((s) => s.nodeId === "s")?.port).toBe("pa1");
    expect(won.state.status).toBe("completed");
    const lost = send(g, r.state, ev(GAME_PLAYED_EVENT, { nodeId: "s", port: "lost" }));
    expect(lost.steps.find((s) => s.nodeId === "s")?.port).toBe("lost");
    const late = advanceRun(g, r.state, { kind: "timer" }, facts, LATER);
    expect(late.steps.find((s) => s.nodeId === "s")?.port).toBe("no_answer");
  });

  it("solves a treasure hunt in order and shows only the next clue", () => {
    const clues = [
      { id: "ca1", checkpointId: CP1, clue: "Where the coffee is fresh" },
      { id: "cb2", checkpointId: CP2, clue: "Under the big clock" },
    ];
    const step = node("s", "engagement.treasure_hunt", { clues, timeoutHours: 48 });
    const g = graph(step);
    let r = start(g);
    const view = (state: RunState) => journeyView({ graph: g, state, steps: [], grants: [] }).next;
    expect(view(r.state)?.clues).toEqual([{ text: "Where the coffee is fresh", solved: false }]);
    expect(view(r.state)?.progress).toEqual({ done: 0, needed: 2 });
    // The second checkpoint first: not yet.
    r = send(g, r.state, ev("visit.verified", { checkpointId: CP2 }));
    expect(r.state.memory.s?.found).toEqual([]);
    r = send(g, r.state, ev("visit.verified", { checkpointId: CP3 }));
    r = send(g, r.state, ev("visit.verified", { checkpointId: CP1 }));
    expect(view(r.state)?.clues).toEqual([
      { text: "Where the coffee is fresh", solved: true },
      { text: "Under the big clock", solved: false },
    ]);
    r = send(g, r.state, ev("visit.verified", { checkpointId: CP2 }));
    expect(r.state.status).toBe("completed");
  });

  it("accepts clues in any order when asked, and times out", () => {
    const clues = [
      { id: "ca1", checkpointId: CP1, clue: "One" },
      { id: "cb2", checkpointId: CP2, clue: "Two" },
    ];
    const g = graph(
      node("s", "engagement.treasure_hunt", { clues, inOrder: false, timeoutHours: 24 }),
    );
    let r = start(g);
    expect(
      journeyView({ graph: g, state: r.state, steps: [], grants: [] }).next?.clues,
    ).toHaveLength(2);
    r = send(g, r.state, ev("visit.verified", { checkpointId: CP2 }));
    expect(r.state.memory.s?.found).toEqual(["cb2"]);
    const late = advanceRun(g, r.state, { kind: "timer" }, facts, LATER);
    expect(late.steps.find((s) => s.nodeId === "s")?.port).toBe("timeout");
  });

  it("needs a checkpoint per clue, each different", () => {
    const step = node("s", "engagement.treasure_hunt", {
      clues: [
        { id: "ca1", checkpointId: CP1, clue: "One" },
        { id: "cb2", checkpointId: CP1, clue: "Two" },
      ],
    });
    expect(defaultRegistry.live(step.type)!.schema.safeParse(step.config).success).toBe(false);
  });

  it("counts spend in the challenge's currency once per purchase, until the deadline", () => {
    const step = node("s", "engagement.challenge", {
      measure: "spend",
      target: 1000,
      currency: "INR",
      hours: 48,
    });
    const g = graph(step);
    let r = start(g);
    expect(r.state.wait).toMatchObject({ eventTypes: ["purchase.recorded"] });
    const buy = ev("purchase.recorded", { amount: 600, currency: "INR" });
    r = send(g, r.state, buy);
    r = send(g, r.state, buy); // the same purchase again
    r = send(g, r.state, ev("purchase.recorded", { amount: 900, currency: "USD" }));
    expect(r.state.memory.s?.done).toBe(600);
    const view = journeyView({ graph: g, state: r.state, steps: [], grants: [] }).next;
    expect(view?.progress).toEqual({ done: 600, needed: 1000 });
    expect(view?.deadline).toBeTruthy();
    const late = advanceRun(g, r.state, { kind: "timer" }, facts, LATER);
    expect(late.steps.find((s) => s.nodeId === "s")?.port).toBe("expired");
    r = send(g, r.state, ev("purchase.recorded", { amount: 400, currency: "inr" }));
    expect(r.steps.find((s) => s.nodeId === "s")?.port).toBe("completed");
  });

  it("counts different checkpoints for a checkpoints challenge", () => {
    const g = graph(node("s", "engagement.challenge", { measure: "checkpoints", target: 2 }));
    let r = start(g);
    r = send(g, r.state, ev("visit.verified", { checkpointId: CP1 }));
    r = send(g, r.state, ev("visit.verified", { checkpointId: CP1 }));
    expect(r.state.status).toBe("waiting");
    r = send(g, r.state, ev("visit.verified", { checkpointId: CP2 }));
    expect(r.state.status).toBe("completed");
  });

  it("needs a currency to count spend", () => {
    const def = defaultRegistry.live("engagement.challenge")!;
    expect(
      def.schema.safeParse({ ...(def.defaults as object), measure: "spend", currency: "" }).success,
    ).toBe(false);
  });

  it("waits for a location check; 'Not nearby' only when people can't try again", () => {
    const def = defaultRegistry.live("condition.location")!;
    const ports = (c: Record<string, unknown>) =>
      def.ports(def.schema.parse({ ...(def.defaults as object), ...c }) as never).map((p) => p.id);
    expect(ports({ untilNear: true })).toEqual(["near", "no_answer"]);
    expect(ports({ untilNear: false })).toEqual(["near", "far", "no_answer"]);
    const g = graph(node("s", "condition.location", { checkpointIds: [CP1] }));
    const r = start(g);
    expect(r.state.wait).toMatchObject({ eventTypes: [LOCATION_CHECKED_EVENT] });
    const next = journeyView({ graph: g, state: r.state, steps: [], grants: [] }).next;
    expect(next?.location).toMatchObject({ nodeId: "s", radiusMeters: 200 });
    expect(JSON.stringify(next)).not.toContain(CP1);
    const near = send(g, r.state, ev(LOCATION_CHECKED_EVENT, { nodeId: "s", port: "near" }));
    expect(near.state.status).toBe("completed");
    // "far" isn't a port while people may try again.
    const far = send(g, r.state, ev(LOCATION_CHECKED_EVENT, { nodeId: "s", port: "far" }));
    expect(far.state.status).toBe("waiting");
    expect(publicLocation(node("x", "engagement.quiz"))).toBeNull();
  });

  it("shows prizes won, hunts solved and challenges done as milestones", () => {
    const game = node("g", "engagement.spin_win", { prizes: PRIZES });
    const hunt = node("h", "engagement.treasure_hunt", {
      title: "Old town hunt",
      clues: [{ id: "ca1", checkpointId: CP1, clue: "One" }],
    });
    const ch = node("c", "engagement.challenge", { title: "Three shops" });
    const g: FlowGraph = { schemaVersion: 1, nodes: [game, hunt, ch], edges: [] };
    const v = journeyView({
      graph: g,
      state: { status: "completed", nodeId: null, wait: null, memory: {} },
      steps: [
        { nodeId: "g", outcome: "passed", port: "pb2" },
        { nodeId: "h", outcome: "passed", port: "done" },
        { nodeId: "c", outcome: "passed", port: "expired" },
      ],
      grants: [],
    });
    expect(v.milestones.map((m) => [m.kind, m.title])).toEqual([
      ["prize", "You won: 10% off"],
      ["hunt", "Old town hunt: solved"],
    ]);
  });

  it("measures distance like the database", () => {
    const a = { latitude: 12.9716, longitude: 77.5946 };
    const b = { latitude: 12.9726, longitude: 77.5946 };
    expect(Math.round(distanceMeters(a, b))).toBe(111);
  });
});
