import type { FlowGraph } from "@engage/flows";
import { describe, expect, it } from "vitest";
import { buildMetrics } from "../src/flows/flow-metrics.js";
import { cappedConfidence } from "../src/flows/flow-recommendations.service.js";

// What the recommendations AI is allowed to see and cite, and how far its confidence can go.

const node = (id: string, type: string, config: Record<string, unknown> = {}, label?: string) => ({
  id,
  type,
  typeVersion: 1,
  position: { x: 0, y: 0 },
  config,
  ...(label && { label }),
});

const graph: FlowGraph = {
  schemaVersion: 1,
  nodes: [
    node("join", "trigger.customer_registered"),
    node("ab", "analytics.ab_test", {
      name: "Welcome",
      variants: [
        { label: "Short", weight: 50 },
        { label: "Long", weight: 50 },
      ],
    }),
    node("hunt", "engagement.shop_checkin", { count: 3 }, "Visit 3 shops"),
    node("done", "end.completed"),
  ],
  edges: [],
};

const insights = (a: [number, number], b: [number, number]) => ({
  journeys: { total: a[0] + b[0], active: 0, completed: a[1] + b[1], failed: 0 },
  nodes: { hunt: { waiting: 4, passed: 10, completed: 0, failed: 6 } },
  messages: {},
  rewards: {},
  variants: {
    ab: { a: { entered: a[0], completed: a[1] }, b: { entered: b[0], completed: b[1] } },
  },
});

describe("recommendation metrics", () => {
  it("flattens aggregate results into labelled, citable metrics without suppressed groups", () => {
    const set = buildMetrics(
      graph,
      insights([400, 80], [400, 140]),
      [
        { segmentId: "s1", name: "Regulars", suppressed: false, journeys: 50, completed: 30 },
        { segmentId: "s2", name: "Tiny", suppressed: true, journeys: null, completed: null },
      ],
      [{ id: "l1", name: "Boat Cafe", visits: 3, visitors: 2 }],
    );
    const byKey = Object.fromEntries(set.metrics.map((m) => [m.key, m]));
    expect(byKey["journeys.completion_rate"]!.value).toBe(27.5);
    expect(byKey["step.hunt.reached"]).toMatchObject({
      label: '"Visit 3 shops": journeys that reached it',
      value: 20,
    });
    expect(byKey["step.hunt.stopped_share"]!.value).toBe(50);
    expect(byKey["ab.ab.b.completion_rate"]!.value).toBe(35);
    expect(byKey["ab.ab.confidence"]!.value).toBe("high");
    expect(byKey["segment.s1.completion_rate"]!.value).toBe(60);
    expect(Object.keys(byKey).some((k) => k.startsWith("segment.s2"))).toBe(false);
    expect(byKey["location.l1.visits"]!.value).toBe(3);
  });

  it("never lets confidence exceed what the data supports", () => {
    const rec = {
      kind: "ab_test" as const,
      title: "Long wins",
      evidence: ["ab.ab.b.completion_rate"],
      action: "Keep the long welcome.",
      expectedBenefit: "May lift completions.",
      confidence: "high" as const,
    };
    const clear = buildMetrics(graph, insights([400, 80], [400, 140]), [], []);
    expect(cappedConfidence(rec, clear)).toBe("high");
    const close = buildMetrics(graph, insights([100, 30], [100, 33]), [], []);
    expect(cappedConfidence(rec, close)).toBe("low");
    const tiny = buildMetrics(graph, insights([10, 2], [10, 8]), [], []);
    expect(cappedConfidence({ ...rec, evidence: ["journeys.total"] }, tiny)).toBe("low");
  });
});

describe("AI step metrics", () => {
  it("reports each approved option and how often the fallback was used", () => {
    const g: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        node("join", "trigger.customer_registered"),
        node(
          "pick",
          "ai.decision",
          {
            goal: "Bring them back.",
            options: [
              { label: "Bonus", description: "" },
              { label: "Reminder", description: "" },
            ],
            fallback: "b",
            waitMinutes: 5,
          },
          "Next offer",
        ),
      ],
      edges: [],
    };
    const set = buildMetrics(
      g,
      {
        journeys: { total: 40, active: 0, completed: 20, failed: 20 },
        nodes: {},
        messages: {},
        rewards: {},
        ai: {
          pick: {
            a: { entered: 30, completed: 18, byAi: 30 },
            b: { entered: 10, completed: 2, byAi: 4 },
          },
        },
      },
      [],
      [],
    );
    const byKey = Object.fromEntries(set.metrics.map((m) => [m.key, m]));
    expect(byKey["ai.pick.a.journeys"]).toMatchObject({
      label: 'AI step "Next offer", option "Bonus": journeys',
      value: 30,
    });
    expect(byKey["ai.pick.a.completion_rate"]!.value).toBe(60);
    expect(byKey["ai.pick.b.completion_rate"]!.value).toBe(20);
    expect(byKey["ai.pick.fallbacks"]!.value).toBe(6);
  });
});

describe("AI segmentation metrics", () => {
  it("names options after the segments they put customers in", () => {
    const seg = "6c1f0a3e-2b4d-4e8f-9a10-2c3d4e5f6a7b";
    const g: FlowGraph = {
      schemaVersion: 1,
      nodes: [
        node("join", "trigger.customer_registered"),
        node(
          "sort",
          "ai.segmentation",
          {
            goal: "Group customers by engagement.",
            segmentIds: [seg, "7d2a1b4f-3c5e-4f90-8b21-3d4e5f6a7b8c"],
            exclusive: true,
            fallback: "a",
            waitMinutes: 5,
          },
          "Sort",
        ),
      ],
      edges: [],
    };
    const set = buildMetrics(
      g,
      {
        journeys: { total: 10, active: 0, completed: 5, failed: 5 },
        nodes: {},
        messages: {},
        rewards: {},
        ai: {
          sort: {
            a: { entered: 6, completed: 4, byAi: 6 },
            b: { entered: 4, completed: 1, byAi: 2 },
          },
        },
      },
      [{ segmentId: seg, name: "Engaged", suppressed: false, journeys: 6, completed: 4 }],
      [],
    );
    const byKey = Object.fromEntries(set.metrics.map((m) => [m.key, m]));
    expect(byKey["ai.sort.a.journeys"]!.label).toBe('AI step "Sort", option "Engaged": journeys');
    expect(byKey["ai.sort.b.journeys"]!.label).toBe('AI step "Sort", option "Segment B": journeys');
    expect(byKey["ai.sort.fallbacks"]!.value).toBe(2);
  });
});
