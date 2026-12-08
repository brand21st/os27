import type { FlowGraph } from "./graph.js";
import { defaultRegistry } from "./nodes.js";
import type { NodeRegistry } from "./registry.js";
import type { RunState } from "./runtime.js";

// What a participant sees of their own journey on the campaign page. Internal steps
// (conditions, tags, analytics) are never shown; wording is plain and second person.

export interface JourneyRewardGrant {
  nodeId: string;
  rewardName: string;
  status: "unlocked" | "unavailable";
}

export interface JourneyInput {
  graph: FlowGraph;
  state: Pick<RunState, "nodeId" | "wait" | "memory"> & {
    /** The stored run status (`cancelled` exists only in the database). */
    status: RunState["status"] | "cancelled";
  };
  /** Step log in order, as stored in `flow_run_steps`. */
  steps: { nodeId: string; outcome: string }[];
  grants: JourneyRewardGrant[];
}

export interface JourneyView {
  status: "in_progress" | "completed" | "ended";
  /** What the participant should do or wait for now. */
  next: {
    title: string;
    detail?: string;
    progress?: { done: number; needed: number };
    /** ISO time the current step must be finished by. */
    deadline?: string;
    /** ISO time the next step opens (after a delay). */
    opensAt?: string;
  } | null;
  /** Visible milestones so far, oldest first. */
  milestones: { nodeId: string; kind: "visits" | "points" | "reward" | "goal"; title: string }[];
  thankYou: { title: string; message: string } | null;
}

const VISIBLE = new Set([
  "engagement.shop_checkin",
  "reward.loyalty_points",
  "reward.unlock",
  "analytics.goal",
]);

export function journeyView(
  input: JourneyInput,
  registry: NodeRegistry = defaultRegistry,
): JourneyView {
  const nodes = new Map(input.graph.nodes.map((n) => [n.id, n]));
  const grants = new Map(input.grants.map((g) => [g.nodeId, g]));
  const title = (id: string) => {
    const n = nodes.get(id);
    return n?.label || (n ? (registry.get(n.type)?.title ?? n.type) : id);
  };

  const milestones: JourneyView["milestones"] = [];
  const seen = new Set<string>();
  for (const s of input.steps) {
    if (s.outcome !== "passed" || seen.has(s.nodeId)) continue;
    const n = nodes.get(s.nodeId);
    if (!n || !VISIBLE.has(n.type)) continue;
    seen.add(s.nodeId);
    const c = n.config;
    if (n.type === "reward.loyalty_points") {
      milestones.push({
        nodeId: n.id,
        kind: "points",
        title: `You earned ${Number(c.points)} points`,
      });
    } else if (n.type === "reward.unlock") {
      const g = grants.get(n.id);
      if (g?.status === "unlocked") {
        milestones.push({
          nodeId: n.id,
          kind: "reward",
          title: `Reward unlocked: ${g.rewardName}`,
        });
      }
    } else if (n.type === "engagement.shop_checkin") {
      const count = Number(c.count) || 1;
      milestones.push({
        nodeId: n.id,
        kind: "visits",
        title: n.label || `Visited ${count} ${count === 1 ? "place" : "places"}`,
      });
    } else {
      milestones.push({
        nodeId: n.id,
        kind: "goal",
        title: n.label || String(c.name ?? title(n.id)),
      });
    }
  }

  const { state } = input;
  if (state.status === "completed") {
    const end = state.nodeId ? nodes.get(state.nodeId) : undefined;
    return {
      status: "completed",
      next: null,
      milestones,
      thankYou:
        end?.type === "end.thank_you"
          ? { title: String(end.config.title ?? ""), message: String(end.config.message ?? "") }
          : null,
    };
  }
  if (state.status === "failed" || state.status === "cancelled") {
    return { status: "ended", next: null, milestones, thankYou: null };
  }

  let next: JourneyView["next"] = null;
  const at = state.nodeId ? nodes.get(state.nodeId) : undefined;
  if (state.status === "waiting" && at) {
    if (at.type === "engagement.shop_checkin") {
      const needed = Number(at.config.count) || 1;
      const memory = state.memory[at.id] ?? {};
      const done = Array.isArray(memory.seen) ? memory.seen.length : 0;
      const left = Math.max(needed - done, 0);
      const deadline =
        state.wait?.kind === "event" && state.wait.timeoutAt ? state.wait.timeoutAt : undefined;
      next = {
        title: at.label || `Check in at ${left} more ${left === 1 ? "place" : "places"}`,
        detail: "Scan the QR code at each participating place.",
        progress: { done, needed },
        ...(deadline ? { deadline } : {}),
      };
    } else if (at.type === "automation.delay" && state.wait?.kind === "time") {
      next = { title: "Your next step unlocks soon", opensAt: state.wait.until };
    } else {
      next = { title: title(at.id) };
    }
  }
  return { status: "in_progress", next, milestones, thankYou: null };
}
