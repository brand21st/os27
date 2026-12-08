import { describe, expect, it } from "vitest";
import {
  advanceRun,
  defaultRegistry,
  type FlowEvent,
  type FlowGraph,
  initialRunState,
  type ParticipantFacts,
  triggerAccepts,
  validateFlow,
} from "../src/index.js";

const NOW = new Date("2026-12-12T10:00:00Z");
const CAMPAIGN = "00000000-0000-4000-8000-0000000000c1";
const CUSTOMER = "00000000-0000-4000-8000-000000000001";
const SHOP_A = "6c1f0a3e-2b4d-4e8f-9a10-2c3d4e5f6a7b";
const SHOP_B = "7d2a1b4f-3c5e-4f90-8b21-3d4e5f6a7b8c";
const VIPS = "8e3b2c5a-4d6f-4a01-9c32-4e5f6a7b8c9d";

const facts: ParticipantFacts = {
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
  id: "00000000-0000-4000-8000-000000000101",
  type,
  occurredAt: NOW.toISOString(),
  campaignId: CAMPAIGN,
  customerId: CUSTOMER,
  locationId: null,
  metadata,
});
const flow = (type: string, config: Record<string, unknown> = {}): FlowGraph => ({
  schemaVersion: 1,
  nodes: [
    { id: "start", type, typeVersion: 1, position: { x: 0, y: 0 }, config },
    {
      id: "tag",
      type: "automation.add_tag",
      typeVersion: 1,
      position: { x: 0, y: 1 },
      config: { tag: "started" },
    },
    { id: "done", type: "end.completed", typeVersion: 1, position: { x: 0, y: 2 }, config: {} },
  ],
  edges: [
    { id: "e1", source: "start", sourcePort: "out", target: "tag" },
    { id: "e2", source: "tag", sourcePort: "out", target: "done" },
  ],
});
const start = (graph: FlowGraph, event: FlowEvent) =>
  advanceRun(graph, initialRunState(), { kind: "start", event }, facts, NOW);

describe("phase 8 triggers", () => {
  it("are live, and the rest of the roadmap moved to a later phase", () => {
    for (const type of [
      "trigger.qr_scan",
      "trigger.manual",
      "trigger.scheduled",
      "trigger.webhook",
      "trigger.purchase",
    ]) {
      expect(defaultRegistry.live(type)?.category).toBe("trigger");
    }
    const planned = defaultRegistry.all().filter((d) => d.availability === "planned");
    expect(planned.every((d) => d.availability === "planned" && d.phase === 13)).toBe(true);
    // Link and form triggers went live in phase 11.
    expect(defaultRegistry.live("trigger.link_click")).toBeTruthy();
    expect(defaultRegistry.live("trigger.form_submission")).toBeTruthy();
    const types = defaultRegistry.eventTypes();
    for (const t of [
      "flow.manual_start",
      "flow.scheduled_start",
      "flow.webhook",
      "purchase.recorded",
    ]) {
      expect(types.has(t)).toBe(true);
    }
  });

  it("start only on their own event", () => {
    const manual = flow("trigger.manual");
    expect(start(manual, ev("participation.created")).changed).toBe(false);
    const run = start(manual, ev("flow.manual_start"));
    expect(run.state.status).toBe("completed");
    expect(run.steps.map((s) => s.nodeId)).toEqual(["start", "tag", "done"]);
    expect(run.effects).toEqual([{ kind: "add_tag", nodeId: "tag", tag: "started" }]);
    expect(start(flow("trigger.webhook"), ev("flow.webhook")).changed).toBe(true);
    expect(start(flow("trigger.webhook"), ev("flow.manual_start")).changed).toBe(false);
    expect(start(flow("trigger.customer_registered"), ev("flow.webhook")).changed).toBe(false);
  });

  it("check-in QR scan starts only at the chosen checkpoints", () => {
    const anywhere = flow("trigger.qr_scan", { checkpointIds: [] });
    expect(triggerAccepts(anywhere, ev("visit.verified", { checkpointId: SHOP_B }))).toBe(true);
    const onlyA = flow("trigger.qr_scan", { checkpointIds: [SHOP_A] });
    expect(triggerAccepts(onlyA, ev("visit.verified", { checkpointId: SHOP_B }))).toBe(false);
    expect(start(onlyA, ev("visit.verified", { checkpointId: SHOP_B })).changed).toBe(false);
    const run = start(onlyA, ev("visit.verified", { checkpointId: SHOP_A }));
    expect(run.steps[0]).toMatchObject({ nodeId: "start", detail: { checkpointId: SHOP_A } });
  });

  it("purchase starts at or above the minimum amount", () => {
    const g = flow("trigger.purchase", { minAmount: 20 });
    expect(triggerAccepts(g, ev("purchase.recorded", { amount: 19.99 }))).toBe(false);
    expect(triggerAccepts(g, ev("purchase.recorded", { amount: "x" }))).toBe(false);
    const run = start(g, ev("purchase.recorded", { amount: 20, currency: "EUR", orderId: "A1" }));
    expect(run.steps[0]).toMatchObject({ detail: { amount: 20, currency: "EUR" } });
  });

  it("scheduled needs a start time; the segment is optional", () => {
    const empty = validateFlow(flow("trigger.scheduled", { startAt: "", segmentId: "" }), {
      forPublish: true,
    });
    expect(empty.issues.map((i) => i.message)).toContain("Choose when the journey starts.");
    expect(empty.ok).toBe(false);
    const set = validateFlow(
      flow("trigger.scheduled", { startAt: "2026-12-20T18:00:00.000Z", segmentId: VIPS }),
      { forPublish: true },
    );
    expect(set.ok).toBe(true);
    const bad = validateFlow(flow("trigger.scheduled", { startAt: "tomorrow", segmentId: "" }), {
      forPublish: true,
    });
    expect(bad.ok).toBe(false);
    const g = flow("trigger.scheduled", { startAt: "2026-12-20T18:00:00+01:00", segmentId: "" });
    expect(start(g, ev("flow.scheduled_start")).state.status).toBe("completed");
  });

  it("a flow still has exactly one trigger", () => {
    const g = flow("trigger.manual");
    g.nodes.push({
      id: "t2",
      type: "trigger.webhook",
      typeVersion: 1,
      position: { x: 1, y: 0 },
      config: {},
    });
    g.edges.push({ id: "e3", source: "t2", sourcePort: "out", target: "tag" });
    const r = validateFlow(g, { forPublish: true });
    expect(r.issues.map((i) => i.message)).toContain(
      "A flow has one trigger. Remove the extra one.",
    );
  });
});
