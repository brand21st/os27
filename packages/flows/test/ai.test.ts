import { describe, expect, it } from "vitest";
import {
  AiAnswer,
  aiCatalogue,
  defaultRegistry,
  diffGraphs,
  draftToGraph,
  graphForAi,
  keepPositions,
  layoutGraph,
  treasureHuntFlow,
  validateFlow,
} from "../src/index.js";

describe("aiCatalogue", () => {
  it("offers only live steps, with their paths and settings", () => {
    const cat = aiCatalogue();
    // Every live step except "AI content", which needs a person to approve its text.
    expect(cat.length).toBe(
      defaultRegistry.all().filter((d) => d.availability === "live").length - 1,
    );
    expect(cat.every((c) => defaultRegistry.live(c.type))).toBe(true);
    const ifElse = cat.find((c) => c.type === "condition.if_else")!;
    expect(ifElse).toMatchObject({ paths: ["yes", "no"] });
    expect(cat.find((c) => c.type === "end.completed")).toMatchObject({ terminal: true });
    expect(cat.find((c) => c.type === "trigger.customer_registered")).toMatchObject({
      trigger: true,
    });
    expect(cat.find((c) => c.type === "reward.loyalty_points")!.settings[0]).toMatchObject({
      key: "points",
      kind: "number",
      min: 1,
    });
  });
});

describe("AiAnswer", () => {
  it("accepts questions or a flow, and nothing else", () => {
    expect(
      AiAnswer.safeParse({
        kind: "questions",
        questions: [{ id: "shops", question: "How many shops?" }],
      }).success,
    ).toBe(true);
    expect(AiAnswer.safeParse({ kind: "flow", summary: "x", nodes: [], edges: [] }).success).toBe(
      false,
    );
    expect(AiAnswer.safeParse({ kind: "sql", query: "drop table" }).success).toBe(false);
    expect(
      AiAnswer.safeParse({
        kind: "questions",
        questions: Array.from({ length: 4 }, (_, i) => ({ id: `q${i}`, question: "?" })),
      }).success,
    ).toBe(false);
  });
});

describe("draftToGraph", () => {
  const draft = {
    kind: "flow" as const,
    summary: "Join, visit two shops, get points.",
    nodes: [
      { id: "join", type: "trigger.customer_registered", config: {} },
      { id: "visit", type: "engagement.shop_checkin", config: { count: 2 } },
      { id: "pts", type: "reward.loyalty_points", label: "Prize", config: { points: 50 } },
      { id: "done", type: "end.completed", config: {} },
    ],
    edges: [
      { source: "join", target: "visit" },
      { source: "visit", sourcePort: "done", target: "pts" },
      { source: "pts", target: "done" },
    ],
  };

  it("fills defaults, versions, edge ids and a layout, and validates for publishing", () => {
    const graph = draftToGraph(draft);
    expect(graph.nodes.find((n) => n.id === "visit")!.config).toEqual({
      count: 2,
      distinct: true,
      checkpointIds: [],
      timeoutHours: 0,
    });
    expect(graph.edges.map((e) => e.id)).toEqual(["e1", "e2", "e3"]);
    expect(graph.edges[0]!.sourcePort).toBe("out");
    const ys = graph.nodes.map((n) => n.position.y);
    expect(ys).toEqual([0, 150, 300, 450]);
    expect(validateFlow(graph, { forPublish: true }).ok).toBe(true);
  });

  it("keeps planned or unknown steps so validation reports them", () => {
    const graph = draftToGraph({
      ...draft,
      nodes: [...draft.nodes, { id: "wa", type: "engagement.spin_win", config: {} }],
      edges: [...draft.edges],
    });
    const result = validateFlow(graph, { forPublish: true });
    expect(result.ok).toBe(false);
    expect(result.issues.map((i) => i.code)).toContain("NODE_NOT_AVAILABLE");
  });
});

describe("diffGraphs and positions", () => {
  it("lists added, removed and changed steps and ignores positions", () => {
    const before = treasureHuntFlow();
    const moved = layoutGraph({
      ...before,
      nodes: before.nodes.map((n) => ({ ...n, position: { x: 1, y: 1 } })),
    });
    expect(diffGraphs(before, moved).empty).toBe(true);

    const after = structuredClone(before);
    after.nodes = after.nodes.filter((n) => n.id !== "bonus");
    after.edges = after.edges.filter((e) => e.source !== "bonus" && e.target !== "bonus");
    after.nodes.find((n) => n.id === "welcome")!.config = { points: 20 };
    after.nodes.push({
      id: "extra",
      type: "automation.add_tag",
      typeVersion: 1,
      position: { x: 0, y: 0 },
      config: { tag: "vip" },
    });
    const diff = diffGraphs(before, after);
    expect(diff.added.map((s) => s.id)).toEqual(["extra"]);
    expect(diff.removed.map((s) => s.id)).toEqual(["bonus"]);
    expect(diff.changed).toEqual([
      { id: "welcome", type: "reward.loyalty_points", label: "Welcome bonus", fields: ["points"] },
    ]);
    expect(diff.connectionsRemoved).toBeGreaterThan(0);
    expect(diff.empty).toBe(false);
  });

  it("keeps existing positions on edits and hides positions from the model", () => {
    const current = treasureHuntFlow();
    const proposed = layoutGraph({ ...current, nodes: [...current.nodes] });
    const kept = keepPositions(current, proposed);
    expect(kept.nodes.map((n) => n.position)).toEqual(current.nodes.map((n) => n.position));
    expect(JSON.stringify(graphForAi(current))).not.toContain("position");
  });
});
