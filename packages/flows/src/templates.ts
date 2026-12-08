import type { FlowGraph } from "./graph.js";

export interface FlowTemplate {
  id: string;
  name: string;
  description: string;
  graph: FlowGraph;
}

const at = (col: number, row: number) => ({ x: col * 280, y: row * 140 });

/** The smallest valid flow: join, then complete. */
export const starterFlow = (): FlowGraph => ({
  schemaVersion: 1,
  nodes: [
    {
      id: "start",
      type: "trigger.customer_registered",
      typeVersion: 1,
      position: at(0, 0),
      config: {},
    },
    { id: "done", type: "end.completed", typeVersion: 1, position: at(0, 1), config: {} },
  ],
  edges: [{ id: "e-start", source: "start", sourcePort: "out", target: "done" }],
});

/**
 * Bathery Fest treasure hunt, using only the steps that run today: a welcome bonus, three
 * verified shop check-ins within three days, a finisher reward and tag, and a bonus for
 * visitors who explored five or more shops.
 */
export const treasureHuntFlow = (): FlowGraph => ({
  schemaVersion: 1,
  nodes: [
    {
      id: "join",
      type: "trigger.customer_registered",
      typeVersion: 1,
      label: "Visitor joins the hunt",
      position: at(1, 0),
      config: {},
    },
    {
      id: "welcome",
      type: "reward.loyalty_points",
      typeVersion: 1,
      label: "Welcome bonus",
      position: at(1, 1),
      config: { points: 10 },
    },
    {
      id: "hunt",
      type: "engagement.shop_checkin",
      typeVersion: 1,
      label: "Visit 3 shops",
      position: at(1, 2),
      config: { count: 3, distinct: true, checkpointIds: [], timeoutHours: 72 },
    },
    {
      id: "prize",
      type: "reward.loyalty_points",
      typeVersion: 1,
      label: "Finisher reward",
      position: at(0, 3),
      config: { points: 100 },
    },
    {
      id: "tag",
      type: "automation.add_tag",
      typeVersion: 1,
      position: at(0, 4),
      config: { tag: "festival-finisher" },
    },
    {
      id: "goal",
      type: "analytics.goal",
      typeVersion: 1,
      position: at(0, 5),
      config: { name: "Completed hunt" },
    },
    {
      id: "explorer",
      type: "condition.visit_count",
      typeVersion: 1,
      label: "Explored 5+ shops?",
      position: at(0, 6),
      config: { min: 5, measure: "businesses" },
    },
    {
      id: "bonus",
      type: "reward.loyalty_points",
      typeVersion: 1,
      label: "Explorer bonus",
      position: at(-1, 7),
      config: { points: 50 },
    },
    { id: "complete", type: "end.completed", typeVersion: 1, position: at(0, 8), config: {} },
    {
      id: "late",
      type: "end.failed",
      typeVersion: 1,
      label: "Ran out of time",
      position: at(2, 3),
      config: { reason: "Hunt not finished in time" },
    },
  ],
  edges: [
    { id: "e1", source: "join", sourcePort: "out", target: "welcome" },
    { id: "e2", source: "welcome", sourcePort: "out", target: "hunt" },
    { id: "e3", source: "hunt", sourcePort: "done", target: "prize" },
    { id: "e4", source: "hunt", sourcePort: "timeout", target: "late" },
    { id: "e5", source: "prize", sourcePort: "out", target: "tag" },
    { id: "e6", source: "tag", sourcePort: "out", target: "goal" },
    { id: "e7", source: "goal", sourcePort: "out", target: "explorer" },
    { id: "e8", source: "explorer", sourcePort: "yes", target: "bonus" },
    { id: "e9", source: "explorer", sourcePort: "no", target: "complete" },
    { id: "e10", source: "bonus", sourcePort: "out", target: "complete" },
  ],
});

export const flowTemplates: FlowTemplate[] = [
  {
    id: "blank",
    name: "Start from scratch",
    description: "A trigger and an ending.",
    graph: starterFlow(),
  },
  {
    id: "treasure_hunt",
    name: "Festival treasure hunt",
    description:
      "Welcome points, three verified shop check-ins, a finisher reward and an explorer bonus.",
    graph: treasureHuntFlow(),
  },
];
