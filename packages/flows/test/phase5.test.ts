import { describe, expect, it } from "vitest";
import {
  advanceRun,
  aiCatalogue,
  assignVariant,
  compareVariants,
  type CustomerProfile,
  describeSegment,
  type FlowEvent,
  type FlowGraph,
  initialRunState,
  type ParticipantFacts,
  SegmentDefinition,
  segmentMatches,
  validateFlow,
} from "../src/index.js";

const NOW = new Date("2026-12-08T10:00:00Z");
const SEG = "5b1e7c55-1d1c-4d8e-9a43-3c1a1f2b0e77";
const facts = (over: Partial<ParticipantFacts> = {}): ParticipantFacts => ({
  pointsBalance: 0,
  verifiedVisits: 0,
  uniqueCheckpoints: 0,
  uniqueBusinesses: 0,
  tags: [],
  consents: [],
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
const joined = (customerId: string): FlowEvent => ({
  id: `00000000-0000-4000-8000-${customerId.slice(-12)}`,
  type: "participation.created",
  occurredAt: NOW.toISOString(),
  campaignId: "00000000-0000-4000-8000-0000000000c1",
  customerId,
  locationId: null,
  metadata: {},
});
const customer = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const profile = (over: Partial<CustomerProfile> = {}): CustomerProfile => ({
  pointsBalance: 0,
  verifiedVisits: 0,
  campaignsJoined: 1,
  tags: [],
  consents: [],
  lastActiveAt: null,
  ...over,
});

describe("segments", () => {
  const regulars = SegmentDefinition.parse({
    match: "all",
    rules: [
      { field: "verified_visits", op: "gte", value: 3 },
      { field: "last_active_days", op: "within", value: 30 },
      { field: "consent", op: "is", value: "marketing_whatsapp" },
    ],
  });

  it("matches customers on the closed rule set", () => {
    const yes = profile({
      verifiedVisits: 4,
      lastActiveAt: "2026-12-01T00:00:00Z",
      consents: ["marketing_whatsapp"],
    });
    expect(segmentMatches(regulars, yes, NOW)).toBe(true);
    expect(segmentMatches(regulars, { ...yes, verifiedVisits: 2 }, NOW)).toBe(false);
    expect(segmentMatches(regulars, { ...yes, lastActiveAt: "2026-10-01T00:00:00Z" }, NOW)).toBe(
      false,
    );
    expect(segmentMatches(regulars, { ...yes, lastActiveAt: null }, NOW)).toBe(false);
    const lapsed = SegmentDefinition.parse({
      match: "any",
      rules: [
        { field: "last_active_days", op: "not_within", value: 60 },
        { field: "has_tag", op: "is", value: "vip" },
      ],
    });
    expect(segmentMatches(lapsed, profile(), NOW)).toBe(true);
    expect(segmentMatches(lapsed, profile({ lastActiveAt: NOW.toISOString() }), NOW)).toBe(false);
    expect(
      segmentMatches(lapsed, profile({ lastActiveAt: NOW.toISOString(), tags: ["vip"] }), NOW),
    ).toBe(true);
  });

  it("rejects rules outside the list and describes segments in plain language", () => {
    expect(
      SegmentDefinition.safeParse({ match: "all", rules: [{ field: "sql", op: "is", value: 1 }] })
        .success,
    ).toBe(false);
    expect(SegmentDefinition.safeParse({ match: "all", rules: [] }).success).toBe(false);
    expect(describeSegment(regulars)).toBe(
      "Customers who have at least 3 verified visits and were active in the last 30 days and allow WhatsApp marketing",
    );
  });
});

describe("A/B assignment and comparison", () => {
  it("assigns each customer a stable variant, close to the weights", () => {
    const a = assignVariant(customer(1), "test", [50, 50]);
    expect(assignVariant(customer(1), "test", [50, 50])).toEqual(a);
    const counts = [0, 0, 0];
    for (let i = 0; i < 3000; i++) counts[assignVariant(customer(i), "t", [60, 30, 10]).index]!++;
    expect(counts[0]! / 3000).toBeGreaterThan(0.55);
    expect(counts[0]! / 3000).toBeLessThan(0.65);
    expect(counts[2]! / 3000).toBeGreaterThan(0.07);
    expect(counts[2]! / 3000).toBeLessThan(0.13);
  });

  it("refuses to call a winner on too little data", () => {
    const c = compareVariants([
      { id: "a", label: "Short", entered: 12, converted: 3 },
      { id: "b", label: "Long", entered: 10, converted: 8 },
    ]);
    expect(c.confidence).toBe("insufficient");
    expect(c.leaderId).toBeNull();
    expect(c.message).toMatch(/Not enough data/);
  });

  it("reports a clear difference with high confidence, never as certain", () => {
    const c = compareVariants([
      { id: "a", label: "Short", entered: 400, converted: 80 },
      { id: "b", label: "Long", entered: 400, converted: 140 },
    ]);
    expect(c.leaderId).toBe("b");
    expect(c.differencePoints).toBe(15);
    expect(c.confidence).toBe("high");
    expect(c.pValue).toBeLessThan(0.01);
    expect(c.message).toMatch(/Long completes more often than Short \(35% vs 20%\)/);
    expect(c.message).not.toMatch(/guarantee/i);
  });

  it("treats a small difference as possibly chance", () => {
    const c = compareVariants([
      { id: "a", label: "A", entered: 100, converted: 30 },
      { id: "b", label: "B", entered: 100, converted: 33 },
    ]);
    expect(c.confidence).toBe("low");
    expect(c.message).toMatch(/could still be chance/);
  });
});

describe("segment and A/B steps", () => {
  const graph: FlowGraph = {
    schemaVersion: 1,
    nodes: [
      node("join", "trigger.customer_registered"),
      node("seg", "condition.segment", { segmentId: SEG }),
      node("ab", "analytics.ab_test", {
        name: "Welcome",
        variants: [
          { label: "Short", weight: 50 },
          { label: "Long", weight: 50 },
        ],
      }),
      node("short", "end.completed"),
      node("long", "end.completed"),
      node("other", "end.completed"),
    ],
    edges: [
      edge("join", "seg"),
      edge("seg", "ab", "yes"),
      edge("seg", "other", "no"),
      edge("ab", "short", "a"),
      edge("ab", "long", "b"),
    ],
  };

  it("validates: variant paths come from the settings", () => {
    expect(validateFlow(graph, { forPublish: true }).ok).toBe(true);
    const missing = structuredClone(graph);
    missing.edges = missing.edges.filter((e) => e.sourcePort !== "b");
    // An unconnected variant path is allowed but flagged: those journeys end there.
    expect(validateFlow(missing, { forPublish: true }).issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ nodeId: "ab", code: "PORT_UNCONNECTED", level: "warning" }),
      ]),
    );

    const dup = structuredClone(graph);
    (dup.nodes[2]!.config as { variants: { label: string }[] }).variants[1]!.label = "short";
    expect(validateFlow(dup, { forPublish: true }).issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ nodeId: "ab", message: "Give each variant a different name." }),
      ]),
    );
    const noSegment = structuredClone(graph);
    noSegment.nodes[1]!.config = { segmentId: "" };
    expect(validateFlow(noSegment, { forPublish: true }).ok).toBe(false);
  });

  it("routes by segment membership and a stable variant", () => {
    const out = advanceRun(
      graph,
      initialRunState(),
      { kind: "start", event: joined(customer(7)) },
      facts({ segments: [], customerId: customer(7) }),
      NOW,
    );
    expect(out.state.nodeId).toBe("other");

    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const r = advanceRun(
        graph,
        initialRunState(),
        { kind: "start", event: joined(customer(i)) },
        facts({ segments: [SEG], customerId: customer(i) }),
        NOW,
      );
      const ab = r.steps.find((s) => s.nodeId === "ab")!;
      expect(["a", "b"]).toContain(ab.port);
      expect(r.state.nodeId).toBe(ab.port === "a" ? "short" : "long");
      seen.add(ab.port!);
      const again = advanceRun(
        graph,
        initialRunState(),
        { kind: "start", event: joined(customer(i)) },
        facts({ segments: [SEG], customerId: customer(i) }),
        NOW,
      );
      expect(again.steps.find((s) => s.nodeId === "ab")!.port).toBe(ab.port);
    }
    expect(seen.size).toBe(2);
  });

  it("is in the AI catalogue with its variant paths", () => {
    const entry = aiCatalogue().find((n) => n.type === "analytics.ab_test")!;
    expect(entry).toMatchObject({ paths: ["a", "b"] });
    expect(aiCatalogue().some((n) => n.type === "condition.segment")).toBe(true);
  });
});
