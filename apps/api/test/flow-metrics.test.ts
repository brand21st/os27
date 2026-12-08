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
