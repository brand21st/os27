import type { FlowGraph } from "./graph.js";
import { defaultRegistry } from "./nodes.js";
import type { NodeRegistry } from "./registry.js";
import type {
  ExecContext,
  FlowEffect,
  FlowEvent,
  FlowStep,
  ParticipantFacts,
  RunState,
} from "./runtime.js";

export type AdvanceInput =
  { kind: "start"; event: FlowEvent } | { kind: "event"; event: FlowEvent } | { kind: "timer" };

export interface AdvanceResult {
  /** False when the input didn't apply to this run (nothing to store). */
  changed: boolean;
  state: RunState;
  steps: FlowStep[];
  effects: FlowEffect[];
}

export interface AdvanceOptions {
  registry?: NodeRegistry;
  /** Nodes executed per call before the run is failed. Graphs are acyclic, so this is a backstop. */
  maxSteps?: number;
}

const unchanged = (state: RunState): AdvanceResult => ({
  changed: false,
  state,
  steps: [],
  effects: [],
});

/** The trigger node and the events that start it, or null. */
export function findTrigger(graph: FlowGraph, registry: NodeRegistry = defaultRegistry) {
  for (const node of graph.nodes) {
    const def = registry.live(node.type);
    if (def?.trigger) return { node, eventTypes: def.trigger.eventTypes };
  }
  return null;
}

/**
 * Whether `event` starts a journey on this flow: its type is one the trigger starts on and the
 * trigger's settings accept it. The worker asks this before it opens a run for a participant.
 */
export function triggerAccepts(
  graph: FlowGraph,
  event: FlowEvent,
  registry: NodeRegistry = defaultRegistry,
): boolean {
  const trigger = findTrigger(graph, registry);
  if (!trigger || !trigger.eventTypes.includes(event.type)) return false;
  const def = registry.live(trigger.node.type)!;
  if (!def.acceptsStart) return true;
  const config = def.schema.safeParse(trigger.node.config);
  return config.success && def.acceptsStart(config.data, event);
}

/** Whether `input` would do anything for a run in `state` (cheap pre-check, no execution). */
export function inputApplies(state: RunState, input: AdvanceInput, now: Date): boolean {
  if (state.status === "completed" || state.status === "failed") return false;
  if (input.kind === "start") return state.nodeId === null;
  if (state.status !== "waiting" || !state.wait) return false;
  if (input.kind === "event") {
    return state.wait.kind === "event" && state.wait.eventTypes.includes(input.event.type);
  }
  const due = state.wait.kind === "time" ? state.wait.until : state.wait.timeoutAt;
  return !!due && Date.parse(due) <= now.getTime();
}

/**
 * Moves one participant's journey forward. Pure: the caller loads `state` and `facts`, and
 * stores the returned state, steps and effects atomically (see `engage_flow_apply`).
 */
export function advanceRun(
  graph: FlowGraph,
  current: RunState,
  input: AdvanceInput,
  facts: ParticipantFacts,
  now: Date,
  options: AdvanceOptions = {},
): AdvanceResult {
  const registry = options.registry ?? defaultRegistry;
  const maxSteps = options.maxSteps ?? 50;
  if (!inputApplies(current, input, now)) return unchanged(current);

  const state: RunState = structuredClone(current);
  const localFacts: ParticipantFacts = {
    ...facts,
    tags: [...facts.tags],
    ...(facts.segments && { segments: [...facts.segments] }),
    ...(facts.attributes && { attributes: { ...facts.attributes } }),
  };
  const steps: FlowStep[] = [];
  const effects: FlowEffect[] = [];
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const event = input.kind === "timer" ? null : input.event;

  let nodeId: string;
  let nodeInput: ExecContext<unknown>["input"];
  if (input.kind === "start") {
    const trigger = findTrigger(graph, registry);
    if (!trigger || !triggerAccepts(graph, input.event, registry)) return unchanged(current);
    nodeId = trigger.node.id;
    nodeInput = { kind: "enter" };
  } else {
    nodeId = state.nodeId!;
    nodeInput = input.kind === "event" ? { kind: "event", event: input.event } : { kind: "timer" };
  }

  const fail = (id: string, type: string, reason: string, extra?: Record<string, unknown>) => {
    state.status = "failed";
    state.nodeId = id;
    state.wait = null;
    steps.push({ nodeId: id, nodeType: type, outcome: "failed", detail: { reason, ...extra } });
  };

  // Effects also update the facts later steps see in this same pass.
  const applyEffect = (e: FlowEffect) => {
    effects.push(e);
    if (e.kind === "award_points") localFacts.pointsBalance += e.points;
    if (e.kind === "add_tag" && !localFacts.tags.includes(e.tag)) localFacts.tags.push(e.tag);
    // The database decides whether the reward can be issued; until then later steps in this
    // pass see it as pending (prize redemption waits for it).
    if (e.kind === "unlock_reward") {
      localFacts.rewardClaims = [
        ...(localFacts.rewardClaims ?? []),
        { rewardId: e.rewardId, status: "pending" },
      ];
    }
    if (e.kind === "update_customer") {
      const attributes = { ...localFacts.attributes };
      for (const { key, value } of e.set) {
        if (value) attributes[key] = value;
        else delete attributes[key];
      }
      localFacts.attributes = attributes;
      localFacts.tags = localFacts.tags.filter((t) => !e.removeTags.includes(t));
    }
    if (e.kind === "change_segment") {
      const current = (localFacts.segments ?? []).filter((id) => id !== e.segmentId);
      localFacts.segments = e.action === "add" ? [...current, e.segmentId] : current;
    }
  };

  for (let executed = 0; ; executed++) {
    const node = nodes.get(nodeId);
    if (!node) {
      fail(nodeId, "unknown", "missing_node");
      break;
    }
    if (executed >= maxSteps) {
      fail(node.id, node.type, "step_limit");
      break;
    }
    const def = registry.live(node.type);
    if (!def) {
      fail(node.id, node.type, "node_not_available");
      break;
    }
    const config = def.schema.safeParse(node.config);
    if (!config.success) {
      fail(node.id, node.type, "config_invalid");
      break;
    }

    let result;
    try {
      result = def.execute({
        nodeId: node.id,
        config: config.data,
        facts: localFacts,
        memory: structuredClone(state.memory[node.id] ?? {}),
        input: nodeInput,
        event,
        now,
        wait: nodeInput.kind === "enter" ? null : state.wait,
      });
    } catch (error) {
      fail(node.id, node.type, "node_error", {
        message: String((error as Error)?.message ?? error),
      });
      break;
    }
    state.stepCount += 1;

    if (result.kind === "wait") {
      for (const e of result.effects ?? []) applyEffect(e);
      state.status = "waiting";
      state.nodeId = node.id;
      state.wait = result.wait;
      if (result.memory) state.memory[node.id] = result.memory;
      steps.push({
        nodeId: node.id,
        nodeType: node.type,
        outcome: "waiting",
        detail: result.detail,
      });
      break;
    }

    delete state.memory[node.id];
    if (result.kind === "end") {
      state.status = result.status;
      state.nodeId = node.id;
      state.wait = null;
      steps.push({
        nodeId: node.id,
        nodeType: node.type,
        outcome: result.status,
        detail: result.detail,
      });
      break;
    }

    for (const e of result.effects ?? []) applyEffect(e);
    steps.push({
      nodeId: node.id,
      nodeType: node.type,
      outcome: "passed",
      port: result.port,
      detail: result.detail,
    });

    const edge = graph.edges.find((e) => e.source === node.id && e.sourcePort === result.port);
    if (!edge) {
      // An unconnected path ends the journey (validation warns about it).
      state.status = "completed";
      state.nodeId = node.id;
      state.wait = null;
      steps.push({
        nodeId: node.id,
        nodeType: node.type,
        outcome: "completed",
        detail: { reason: "path_ends" },
      });
      break;
    }
    nodeId = edge.target;
    nodeInput = { kind: "enter" };
    state.status = "active";
    state.wait = null;
  }

  return { changed: true, state, steps, effects };
}
