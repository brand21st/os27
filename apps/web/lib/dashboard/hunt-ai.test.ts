import { describe, expect, it } from "vitest";
import {
  indexesAfterInsert,
  indexesAfterRemove,
  journeyLayout,
  orderAfterConnect,
  remapPositions,
} from "@/components/dashboard/hunts/journey-flow-layout";
import { HuntAiPlan, HuntInput, type HuntAiCheckpoint } from "./contracts";
import { demoHuntPlan } from "./demo-hunt-ai";
import { nearestNeighbourRoute, planToInput, toAiLocations } from "./hunt-ai";
import { huntToInput } from "./hunt-queries";

const loc = (
  id: string,
  businessId: string,
  latitude: number | null,
  longitude: number | null,
) => ({
  id,
  name: `Place ${id}`,
  businessId,
  businessName: `Business ${businessId}`,
  latitude,
  longitude,
});

const locations = [
  loc("a", "b1", 0, 0),
  loc("b", "b2", 0, 0.02),
  loc("c", "b3", 0, 0.01),
  loc("d", "b4", null, null),
];

const cp = (over: Partial<HuntAiCheckpoint>): HuntAiCheckpoint => ({
  kind: "physical",
  name: "Stop",
  clue: "Clue",
  points: 100,
  locationId: "a",
  verification: "rotating_qr",
  question: "",
  answer: "",
  why: "",
  ...over,
});

const plan: HuntAiPlan = {
  name: "Trail",
  description: "Fun",
  summary: "",
  estimatedMinutes: 60,
  checkpoints: [
    cp({}),
    cp({ kind: "digital", verification: "quiz", locationId: "a", question: "Q?", answer: "A" }),
    cp({ locationId: "zzz" }),
    cp({ locationId: "c", points: 50_000, clue: "x".repeat(300) }),
  ],
  rules: { order: "sequential", requireAll: false, required: 99, completionBonus: 100 },
  reward: { enabled: true, description: "Treat", minCheckpoints: 0, limited: true, quantity: 50 },
  leaderboard: { enabled: true, rankBy: "points", visibility: "public", display: "nickname" },
  prizes: [],
  organiserTips: [],
};

describe("planToInput", () => {
  const current = { ...huntToInput(null), startsAt: "2026-12-20", endsAt: "2026-12-31" };

  it("produces values that pass the builder's own validation", () => {
    const { input, dropped } = planToInput(plan, current, locations);
    expect(dropped).toBe(1);
    const parsed = HuntInput.safeParse(input);
    expect(parsed.success).toBe(true);
  });

  it("keeps dates, picks businesses from used stops, and clamps values", () => {
    const { input } = planToInput(plan, current, locations);
    expect(input.startsAt).toBe("2026-12-20");
    expect(input.businessIds).toEqual(["b1", "b3"]);
    expect(input.checkpoints.map((c) => c.locationId)).toEqual(["a", "", "c"]);
    expect(input.checkpoints[2]?.points).toBe(10_000);
    expect(input.checkpoints[2]?.clue).toHaveLength(200);
    expect(input.rules.required).toBe(3);
    expect(input.reward.minCheckpoints).toBe(1);
  });

  it("falls back to a valid name and fixes wrong verification kinds", () => {
    const { input } = planToInput(
      {
        ...plan,
        name: "x",
        checkpoints: [
          cp({ verification: "quiz" }),
          cp({ kind: "digital", verification: "rotating_qr", answer: "CODE" }),
        ],
      },
      current,
      locations,
    );
    expect(input.name).toBe("AI treasure hunt");
    expect(input.checkpoints[0]?.verification).toBe("rotating_qr");
    expect(input.checkpoints[1]?.verification).toBe("quiz");
  });
});

describe("nearestNeighbourRoute", () => {
  it("walks to the nearest unvisited point and puts unlocated ones last", () => {
    expect(nearestNeighbourRoute(locations).map((l) => l.id)).toEqual(["a", "c", "b", "d"]);
  });
});

describe("demoHuntPlan", () => {
  it("routes through one location per business and passes the AI plan contract", () => {
    const p = demoHuntPlan({
      brief: "A family hunt",
      audience: "",
      durationMinutes: 60,
      prizeBudget: "",
      locations: toAiLocations([...locations, loc("e", "b1", 0, 0.001)]),
    });
    expect(HuntAiPlan.safeParse(p).success).toBe(true);
    const physical = p.checkpoints.filter((c) => c.kind === "physical").map((c) => c.locationId);
    expect(physical).toEqual(["a", "c", "b", "d"]);
    expect(p.checkpoints.some((c) => c.kind === "digital")).toBe(true);
  });
});

describe("journey flow layout", () => {
  it("places start above and finish below every checkpoint", () => {
    const l = journeyLayout(3);
    expect(l.start.y).toBeLessThan(l.checkpoints[0]!.y);
    expect(l.finish.y).toBeGreaterThan(l.checkpoints[2]!.y);
  });
});

describe("journey flow connectors", () => {
  it("moves the target straight after the source", () => {
    expect(orderAfterConnect(4, "cp-0", "cp-3")).toEqual([0, 3, 1, 2]);
    expect(orderAfterConnect(4, "cp-3", "cp-1")).toEqual([0, 2, 3, 1]);
  });

  it("start and finish pin a stop to the ends", () => {
    expect(orderAfterConnect(3, "start", "cp-2")).toEqual([2, 0, 1]);
    expect(orderAfterConnect(3, "cp-0", "finish")).toEqual([1, 2, 0]);
  });

  it("rejects connectors that change nothing or make no sense", () => {
    expect(orderAfterConnect(3, "cp-0", "cp-1")).toBeNull();
    expect(orderAfterConnect(3, "cp-1", "cp-1")).toBeNull();
    expect(orderAfterConnect(3, "cp-1", "start")).toBeNull();
    expect(orderAfterConnect(3, "finish", "cp-1")).toBeNull();
    expect(orderAfterConnect(3, "start", "finish")).toBeNull();
    expect(orderAfterConnect(3, "cp-0", "cp-9")).toBeNull();
  });

  it("keeps hand-placed positions with their checkpoints", () => {
    const placed = { 0: { x: 1, y: 1 }, 2: { x: 3, y: 3 } };
    expect(remapPositions(placed, [2, 0, 1])).toEqual({ 0: { x: 3, y: 3 }, 1: { x: 1, y: 1 } });
    expect(remapPositions(placed, indexesAfterInsert(3, 1))).toEqual({
      0: { x: 1, y: 1 },
      3: { x: 3, y: 3 },
    });
    expect(remapPositions(placed, indexesAfterRemove(3, new Set([0])))).toEqual({
      1: { x: 3, y: 3 },
    });
  });
});
