import { describe, expect, it } from "vitest";
import {
  advanceRun,
  catalogue,
  createDefaultRegistry,
  defaultRegistry,
  type FlowEvent,
  type FlowGraph,
  initialRunState,
  localDayHour,
  type ParticipantFacts,
  type RunState,
  starterFlow,
  treasureHuntFlow,
  validateFlow,
} from "../src/index.js";

const facts = (over: Partial<ParticipantFacts> = {}): ParticipantFacts => ({
  pointsBalance: 0,
  verifiedVisits: 0,
  uniqueCheckpoints: 0,
  uniqueBusinesses: 0,
  tags: [],
  consents: [],
  ...over,
});

let seq = 0;
const event = (type: string, metadata: Record<string, unknown> = {}): FlowEvent => ({
  id: `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
  type,
  occurredAt: new Date().toISOString(),
  campaignId: null,
  customerId: null,
  locationId: null,
  metadata,
});
const visit = (checkpointId: string) => event("visit.verified", { checkpointId });
/** A registry with a step that is still "coming soon" (every spec step is live since phase 13). */
function withPlanned() {
  const registry = createDefaultRegistry();
  registry.register({
    type: "engagement.mystery",
    category: "engagement",
    title: "Mystery",
    description: "Not built yet.",
    icon: "Sparkles",
    availability: "planned",
    phase: 13,
  });
  return registry;
}

const CP = (n: number) => `00000000-0000-4000-8000-0000000000c${n}`;
const NOW = new Date("2027-01-15T10:00:00Z");

describe("registry", () => {
  it("lists live and planned nodes, with every brief category covered", () => {
    const entries = catalogue(defaultRegistry);
    expect(entries.filter((e) => e.availability === "live").length).toBe(65);
    expect(entries.filter((e) => e.availability === "planned")).toEqual([]);
    const categories = new Set(entries.map((e) => e.category));
    expect(categories.size).toBe(10);
    expect(entries.every((e) => e.availability === "live" || e.phase)).toBe(true);
  });

  it("knows which events the engine has to route", () => {
    expect([...defaultRegistry.eventTypes()].sort()).toEqual([
      "flow.ai_decided",
      "flow.contest_entered",
      "flow.contest_result",
      "flow.form_answered",
      "flow.form_submitted",
      "flow.game_played",
      "flow.link_clicked",
      "flow.location_checked",
      "flow.manual_start",
      "flow.otp_checked",
      "flow.referral_joined",
      "flow.scheduled_start",
      "flow.webhook",
      "flow.webhook_done",
      "flow_run.completed",
      "participation.created",
      "purchase.recorded",
      "reward.redeemed",
      "visit.verified",
    ]);
  });

  it("rejects duplicate registrations", () => {
    const def = defaultRegistry.get("end.completed")!;
    expect(() => defaultRegistry.register(def)).toThrow(/already registered/);
  });
});

describe("validateFlow", () => {
  it("accepts the starter and treasure hunt templates for publishing", () => {
    for (const g of [starterFlow(), treasureHuntFlow()]) {
      const r = validateFlow(g, { forPublish: true });
      expect(r.issues.filter((i) => i.level === "error")).toEqual([]);
      expect(r.ok).toBe(true);
    }
  });

  it("rejects malformed documents", () => {
    const r = validateFlow({ schemaVersion: 2, nodes: "x" });
    expect(r.ok).toBe(false);
    expect(r.issues[0]!.code).toBe("INVALID_GRAPH");
  });

  it("requires exactly one trigger", () => {
    const none: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        { id: "a", type: "end.completed", typeVersion: 1, position: { x: 0, y: 0 }, config: {} },
      ],
      edges: [],
    };
    expect(validateFlow(none).issues.map((i) => i.code)).toContain("NO_TRIGGER");
    const two = starterFlow();
    two.nodes.push({
      id: "t2",
      type: "trigger.customer_registered",
      typeVersion: 1,
      position: { x: 0, y: 0 },
      config: {},
    });
    expect(validateFlow(two).issues.map((i) => i.code)).toContain("MULTIPLE_TRIGGERS");
  });

  it("reports config errors on the node and field", () => {
    const g = starterFlow();
    g.nodes.push({
      id: "pts",
      type: "reward.loyalty_points",
      typeVersion: 1,
      position: { x: 0, y: 0 },
      config: { points: -5 },
    });
    const issue = validateFlow(g).issues.find((i) => i.code === "CONFIG_INVALID")!;
    expect(issue).toMatchObject({ nodeId: "pts", path: "points", level: "error" });
  });

  it("detects cycles, bad ports, edges into the trigger and out of endings", () => {
    const g: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        {
          id: "t",
          type: "trigger.customer_registered",
          typeVersion: 1,
          position: { x: 0, y: 0 },
          config: {},
        },
        {
          id: "a",
          type: "reward.loyalty_points",
          typeVersion: 1,
          position: { x: 0, y: 0 },
          config: { points: 1 },
        },
        {
          id: "b",
          type: "automation.add_tag",
          typeVersion: 1,
          position: { x: 0, y: 0 },
          config: { tag: "x" },
        },
        { id: "end", type: "end.completed", typeVersion: 1, position: { x: 0, y: 0 }, config: {} },
      ],
      edges: [
        { id: "1", source: "t", sourcePort: "out", target: "a" },
        { id: "2", source: "a", sourcePort: "out", target: "b" },
        { id: "3", source: "b", sourcePort: "out", target: "a" },
        { id: "4", source: "a", sourcePort: "yes", target: "end" },
        { id: "5", source: "end", sourcePort: "out", target: "b" },
        { id: "6", source: "b", sourcePort: "out", target: "t" },
      ],
    };
    const codes = validateFlow(g).issues.map((i) => i.code);
    expect(codes).toEqual(
      expect.arrayContaining(["CYCLE", "EDGE_UNKNOWN_PORT", "EDGE_FROM_END", "EDGE_INTO_TRIGGER"]),
    );
  });

  it("allows planned nodes in drafts but not when publishing", () => {
    const g = starterFlow();
    const registry = withPlanned();
    g.nodes.push({
      id: "wa",
      type: "engagement.mystery",
      typeVersion: 1,
      position: { x: 0, y: 0 },
      config: {},
    });
    g.edges = [{ id: "1", source: "start", sourcePort: "out", target: "wa" }];
    expect(validateFlow(g, { registry }).ok).toBe(true);
    const pub = validateFlow(g, { forPublish: true, registry });
    expect(pub.ok).toBe(false);
    expect(pub.issues.find((i) => i.code === "NODE_NOT_AVAILABLE")?.level).toBe("error");
  });

  it("warns about unreachable steps and open paths", () => {
    const g = starterFlow();
    g.nodes.push({
      id: "lonely",
      type: "automation.add_tag",
      typeVersion: 1,
      position: { x: 0, y: 0 },
      config: { tag: "x" },
    });
    const r = validateFlow(g);
    expect(r.ok).toBe(true);
    expect(r.issues.map((i) => i.code)).toEqual(
      expect.arrayContaining(["UNREACHABLE", "PORT_UNCONNECTED"]),
    );
  });

  it("refuses node versions newer than the server knows", () => {
    const g = starterFlow();
    g.nodes[1]!.typeVersion = 2;
    expect(validateFlow(g).issues.map((i) => i.code)).toContain("NODE_VERSION_UNSUPPORTED");
  });
});

describe("advanceRun — treasure hunt journey", () => {
  const graph = validateFlow(treasureHuntFlow(), { forPublish: true }).graph!;

  function run(state: RunState, input: Parameters<typeof advanceRun>[2], f = facts(), now = NOW) {
    return advanceRun(graph, state, input, f, now);
  }

  it("starts on join, pays the welcome bonus and waits for check-ins", () => {
    const r = run(initialRunState(), { kind: "start", event: event("participation.created") });
    expect(r.changed).toBe(true);
    expect(r.effects).toEqual([
      { kind: "award_points", nodeId: "welcome", points: 10, label: "Campaign reward" },
    ]);
    expect(r.state).toMatchObject({ status: "waiting", nodeId: "hunt" });
    expect(r.state.wait).toMatchObject({ kind: "event", eventTypes: ["visit.verified"] });
    expect(r.steps.map((s) => s.outcome)).toEqual(["passed", "passed", "waiting"]);
  });

  it("ignores events the run isn't waiting for, and a second start", () => {
    const started = run(initialRunState(), {
      kind: "start",
      event: event("participation.created"),
    }).state;
    expect(run(started, { kind: "event", event: event("reward.claimed") }).changed).toBe(false);
    expect(run(started, { kind: "start", event: event("participation.created") }).changed).toBe(
      false,
    );
  });

  it("counts each shop once and finishes on the third, with the explorer bonus when earned", () => {
    let s = run(initialRunState(), { kind: "start", event: event("participation.created") }).state;
    s = run(s, { kind: "event", event: visit(CP(1)) }).state;
    s = run(s, { kind: "event", event: visit(CP(1)) }).state; // same shop again
    expect(s.memory.hunt).toEqual({ seen: [CP(1)] });
    s = run(s, { kind: "event", event: visit(CP(2)) }).state;
    expect(s.status).toBe("waiting");
    const done = run(
      s,
      { kind: "event", event: visit(CP(3)) },
      facts({ uniqueBusinesses: 5, pointsBalance: 10 }),
    );
    expect(done.state.status).toBe("completed");
    expect(done.effects.map((e) => e.kind)).toEqual([
      "award_points",
      "add_tag",
      "goal_reached",
      "award_points",
    ]);
    expect(done.state.memory.hunt).toBeUndefined();
  });

  it("skips the explorer bonus below five shops", () => {
    let s = run(initialRunState(), { kind: "start", event: event("participation.created") }).state;
    for (const n of [1, 2]) s = run(s, { kind: "event", event: visit(CP(n)) }).state;
    const done = run(s, { kind: "event", event: visit(CP(3)) }, facts({ uniqueBusinesses: 3 }));
    expect(done.effects.filter((e) => e.kind === "award_points")).toHaveLength(1);
    expect(done.steps.find((x) => x.nodeId === "explorer")?.port).toBe("no");
  });

  it("takes the timeout path only once the deadline has passed", () => {
    const s = run(initialRunState(), {
      kind: "start",
      event: event("participation.created"),
    }).state;
    expect(run(s, { kind: "timer" }, facts(), new Date(NOW.getTime() + 3_600_000)).changed).toBe(
      false,
    );
    const late = run(s, { kind: "timer" }, facts(), new Date(NOW.getTime() + 73 * 3_600_000));
    expect(late.state).toMatchObject({ status: "failed", nodeId: "late" });
    expect(late.steps.at(-1)?.detail).toEqual({ reason: "Hunt not finished in time" });
  });

  it("does nothing once a run has ended", () => {
    const ended: RunState = { ...initialRunState(), status: "completed", nodeId: "complete" };
    expect(run(ended, { kind: "event", event: visit(CP(1)) }).changed).toBe(false);
  });
});

describe("advanceRun — other nodes", () => {
  const base = (middle: FlowGraph["nodes"], edges: FlowGraph["edges"]): FlowGraph =>
    validateFlow({
      schemaVersion: 1,
      nodes: [
        {
          id: "t",
          type: "trigger.customer_registered",
          typeVersion: 1,
          position: { x: 0, y: 0 },
          config: {},
        },
        ...middle,
        { id: "yes", type: "end.completed", typeVersion: 1, position: { x: 0, y: 0 }, config: {} },
        {
          id: "no",
          type: "end.failed",
          typeVersion: 1,
          position: { x: 0, y: 0 },
          config: { reason: "" },
        },
      ],
      edges,
    }).graph!;
  const pos = { x: 0, y: 0 };

  it("branches on If / Else rules including tags added earlier in the same pass", () => {
    const g = base(
      [
        {
          id: "tag",
          type: "automation.add_tag",
          typeVersion: 1,
          position: pos,
          config: { tag: "vip" },
        },
        {
          id: "c",
          type: "condition.if_else",
          typeVersion: 1,
          position: pos,
          config: {
            match: "all",
            rules: [
              { fact: "has_tag", op: "is", value: "vip" },
              { fact: "points_balance", op: "gte", value: 5 },
            ],
          },
        },
      ],
      [
        { id: "1", source: "t", sourcePort: "out", target: "tag" },
        { id: "2", source: "tag", sourcePort: "out", target: "c" },
        { id: "3", source: "c", sourcePort: "yes", target: "yes" },
        { id: "4", source: "c", sourcePort: "no", target: "no" },
      ],
    );
    const start = { kind: "start" as const, event: event("participation.created") };
    expect(
      advanceRun(g, initialRunState(), start, facts({ pointsBalance: 5 }), NOW).state.nodeId,
    ).toBe("yes");
    expect(
      advanceRun(g, initialRunState(), start, facts({ pointsBalance: 4 }), NOW).state.nodeId,
    ).toBe("no");
  });

  it("points awarded in a pass count toward a later threshold", () => {
    const g = base(
      [
        {
          id: "p",
          type: "reward.loyalty_points",
          typeVersion: 1,
          position: pos,
          config: { points: 60 },
        },
        {
          id: "c",
          type: "condition.points_threshold",
          typeVersion: 1,
          position: pos,
          config: { min: 100 },
        },
      ],
      [
        { id: "1", source: "t", sourcePort: "out", target: "p" },
        { id: "2", source: "p", sourcePort: "out", target: "c" },
        { id: "3", source: "c", sourcePort: "yes", target: "yes" },
        { id: "4", source: "c", sourcePort: "no", target: "no" },
      ],
    );
    const r = advanceRun(
      g,
      initialRunState(),
      { kind: "start", event: event("participation.created") },
      facts({ pointsBalance: 40 }),
      NOW,
    );
    expect(r.state.nodeId).toBe("yes");
  });

  it("waits for a delay and resumes on the timer", () => {
    const g = base(
      [
        {
          id: "d",
          type: "automation.delay",
          typeVersion: 1,
          position: pos,
          config: { amount: 2, unit: "hours" },
        },
      ],
      [
        { id: "1", source: "t", sourcePort: "out", target: "d" },
        { id: "2", source: "d", sourcePort: "out", target: "yes" },
      ],
    );
    const s = advanceRun(
      g,
      initialRunState(),
      { kind: "start", event: event("participation.created") },
      facts(),
      NOW,
    ).state;
    expect(s.wait).toEqual({ kind: "time", until: "2027-01-15T12:00:00.000Z" });
    expect(
      advanceRun(g, s, { kind: "timer" }, facts(), new Date("2027-01-15T11:59:00Z")).changed,
    ).toBe(false);
    expect(
      advanceRun(g, s, { kind: "timer" }, facts(), new Date("2027-01-15T12:00:00Z")).state.status,
    ).toBe("completed");
  });

  it("checks the day and hour in the configured time zone", () => {
    expect(localDayHour(new Date("2027-01-15T10:00:00Z"), "Asia/Kolkata")).toEqual({
      day: 5,
      hour: 15,
    });
    const g = base(
      [
        {
          id: "c",
          type: "condition.date_time",
          typeVersion: 1,
          position: pos,
          config: { timezone: "Asia/Kolkata", daysOfWeek: [5], startHour: 15, endHour: 16 },
        },
      ],
      [
        { id: "1", source: "t", sourcePort: "out", target: "c" },
        { id: "2", source: "c", sourcePort: "yes", target: "yes" },
        { id: "3", source: "c", sourcePort: "no", target: "no" },
      ],
    );
    const start = { kind: "start" as const, event: event("participation.created") };
    expect(advanceRun(g, initialRunState(), start, facts(), NOW).state.nodeId).toBe("yes");
    expect(
      advanceRun(g, initialRunState(), start, facts(), new Date("2027-01-15T11:00:00Z")).state
        .nodeId,
    ).toBe("no");
  });

  it("fails the run instead of executing a node that isn't available", () => {
    const g: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        { id: "t", type: "trigger.customer_registered", typeVersion: 1, position: pos, config: {} },
        { id: "wa", type: "engagement.mystery", typeVersion: 1, position: pos, config: {} },
      ],
      edges: [{ id: "1", source: "t", sourcePort: "out", target: "wa" }],
    };
    const r = advanceRun(
      g,
      initialRunState(),
      { kind: "start", event: event("participation.created") },
      facts(),
      NOW,
      { registry: withPlanned() },
    );
    expect(r.state.status).toBe("failed");
    expect(r.steps.at(-1)?.detail).toMatchObject({ reason: "node_not_available" });
    expect(r.effects).toEqual([]);
  });

  it("ends an unconnected path as completed", () => {
    const g: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        { id: "t", type: "trigger.customer_registered", typeVersion: 1, position: pos, config: {} },
        {
          id: "p",
          type: "reward.loyalty_points",
          typeVersion: 1,
          position: pos,
          config: { points: 5 },
        },
      ],
      edges: [{ id: "1", source: "t", sourcePort: "out", target: "p" }],
    };
    const r = advanceRun(
      g,
      initialRunState(),
      { kind: "start", event: event("participation.created") },
      facts(),
      NOW,
    );
    expect(r.state.status).toBe("completed");
    expect(r.effects).toHaveLength(1);
  });

  it("is deterministic: the same input gives the same result", () => {
    const g = validateFlow(treasureHuntFlow()).graph!;
    const ev = event("participation.created");
    const a = advanceRun(g, initialRunState(), { kind: "start", event: ev }, facts(), NOW);
    const b = advanceRun(g, initialRunState(), { kind: "start", event: ev }, facts(), NOW);
    expect(a).toEqual(b);
  });
});
