import { FlowGraph } from "./graph.js";
import { defaultRegistry } from "./nodes.js";
import type { LiveNodeDefinition, NodeRegistry, PortDefinition } from "./registry.js";

export type IssueCode =
  | "INVALID_GRAPH"
  | "DUPLICATE_ID"
  | "UNKNOWN_NODE"
  | "NODE_NOT_AVAILABLE"
  | "NODE_VERSION_UNSUPPORTED"
  | "CONFIG_INVALID"
  | "NO_TRIGGER"
  | "MULTIPLE_TRIGGERS"
  | "EDGE_UNKNOWN_NODE"
  | "EDGE_UNKNOWN_PORT"
  | "EDGE_INTO_TRIGGER"
  | "EDGE_FROM_END"
  | "PORT_ALREADY_CONNECTED"
  | "PORT_UNCONNECTED"
  | "CYCLE"
  | "UNREACHABLE"
  | "NODE_CHECK";

export interface FlowIssue {
  level: "error" | "warning";
  code: IssueCode;
  message: string;
  nodeId?: string;
  edgeId?: string;
  /** Config field path, for highlighting a field in the settings panel. */
  path?: string;
}

export interface ValidationResult {
  /** No errors (warnings are allowed). */
  ok: boolean;
  issues: FlowIssue[];
  /** The parsed graph with each live node's config normalised by its schema. */
  graph: FlowGraph | null;
}

export interface ValidateOptions {
  /** Publishing also refuses nodes that aren't executable yet. */
  forPublish?: boolean;
  registry?: NodeRegistry;
}

/** Output ports of a node, or null if its type or config isn't usable. */
export function nodePorts(
  registry: NodeRegistry,
  node: { type: string; config: Record<string, unknown> },
): PortDefinition[] | null {
  const def = registry.live(node.type);
  if (!def) return null;
  const parsed = def.schema.safeParse(node.config);
  return parsed.success ? def.ports(parsed.data) : null;
}

/**
 * Ports a step has with its default settings. Defaults may be deliberately incomplete (e.g. no
 * reward chosen yet), so they are used as they are when they don't pass the schema.
 */
export function defaultPorts(def: LiveNodeDefinition): PortDefinition[] {
  const parsed = def.schema.safeParse(def.defaults);
  return def.ports((parsed.success ? parsed.data : def.defaults) as never);
}

export function validateFlow(input: unknown, options: ValidateOptions = {}): ValidationResult {
  const registry = options.registry ?? defaultRegistry;
  const issues: FlowIssue[] = [];
  const parsed = FlowGraph.safeParse(input);
  if (!parsed.success) {
    for (const i of parsed.error.issues.slice(0, 20)) {
      issues.push({
        level: "error",
        code: "INVALID_GRAPH",
        message: i.message,
        path: i.path.join("."),
      });
    }
    return { ok: false, issues, graph: null };
  }

  const graph: FlowGraph = structuredClone(parsed.data);
  const nodes = new Map<string, (typeof graph.nodes)[number]>();
  const ports = new Map<string, PortDefinition[]>();
  const liveDefs = new Map<string, LiveNodeDefinition>();
  const triggers: string[] = [];

  for (const node of graph.nodes) {
    if (nodes.has(node.id)) {
      issues.push({
        level: "error",
        code: "DUPLICATE_ID",
        message: "Two steps share an id.",
        nodeId: node.id,
      });
      continue;
    }
    nodes.set(node.id, node);
    const def = registry.get(node.type);
    if (!def) {
      issues.push({
        level: "error",
        code: "UNKNOWN_NODE",
        message: `Unknown step type "${node.type}".`,
        nodeId: node.id,
      });
      continue;
    }
    if (def.category === "trigger") triggers.push(node.id);
    if (def.availability === "planned") {
      issues.push({
        level: options.forPublish ? "error" : "warning",
        code: "NODE_NOT_AVAILABLE",
        message: `"${def.title}" is coming in phase ${def.phase} and can't run yet.`,
        nodeId: node.id,
      });
      continue;
    }
    liveDefs.set(node.id, def);
    if (node.typeVersion > def.version) {
      issues.push({
        level: "error",
        code: "NODE_VERSION_UNSUPPORTED",
        message: `This step was saved by a newer version (${node.typeVersion}) than this server supports (${def.version}).`,
        nodeId: node.id,
      });
      continue;
    }
    const config = def.schema.safeParse(node.config);
    if (!config.success) {
      for (const i of config.error.issues) {
        issues.push({
          level: "error",
          code: "CONFIG_INVALID",
          message: i.message,
          nodeId: node.id,
          path: i.path.join("."),
        });
      }
      continue;
    }
    node.config = config.data as Record<string, unknown>;
    ports.set(node.id, def.ports(config.data));
    for (const c of def.check?.(config.data) ?? []) {
      issues.push({ level: c.level, code: "NODE_CHECK", message: c.message, nodeId: node.id });
    }
  }

  if (triggers.length === 0) {
    issues.push({
      level: "error",
      code: "NO_TRIGGER",
      message: "Add a trigger to say how customers start.",
    });
  } else if (triggers.length > 1) {
    for (const id of triggers.slice(1)) {
      issues.push({
        level: "error",
        code: "MULTIPLE_TRIGGERS",
        message: "A flow has one trigger. Remove the extra one.",
        nodeId: id,
      });
    }
  }

  const edgeIds = new Set<string>();
  const usedPorts = new Set<string>();
  const outgoing = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (edgeIds.has(edge.id)) {
      issues.push({
        level: "error",
        code: "DUPLICATE_ID",
        message: "Two connections share an id.",
        edgeId: edge.id,
      });
      continue;
    }
    edgeIds.add(edge.id);
    const source = nodes.get(edge.source);
    const target = nodes.get(edge.target);
    if (!source || !target) {
      issues.push({
        level: "error",
        code: "EDGE_UNKNOWN_NODE",
        message: "A connection points at a missing step.",
        edgeId: edge.id,
      });
      continue;
    }
    if (triggers.includes(target.id) || edge.source === edge.target) {
      issues.push({
        level: "error",
        code: "EDGE_INTO_TRIGGER",
        message:
          edge.source === edge.target
            ? "A step can't connect to itself."
            : "Nothing can lead into the trigger.",
        edgeId: edge.id,
        nodeId: target.id,
      });
      continue;
    }
    const sourceDef = liveDefs.get(source.id);
    if (sourceDef?.terminal) {
      issues.push({
        level: "error",
        code: "EDGE_FROM_END",
        message: "An ending can't lead anywhere.",
        edgeId: edge.id,
        nodeId: source.id,
      });
      continue;
    }
    const sourcePorts = ports.get(source.id);
    if (sourcePorts && !sourcePorts.some((p) => p.id === edge.sourcePort)) {
      issues.push({
        level: "error",
        code: "EDGE_UNKNOWN_PORT",
        message: `This step has no "${edge.sourcePort}" path.`,
        edgeId: edge.id,
        nodeId: source.id,
      });
      continue;
    }
    const portKey = `${edge.source}\u0000${edge.sourcePort}`;
    if (usedPorts.has(portKey)) {
      issues.push({
        level: "error",
        code: "PORT_ALREADY_CONNECTED",
        message: "Each path can lead to one step only.",
        edgeId: edge.id,
        nodeId: source.id,
      });
      continue;
    }
    usedPorts.add(portKey);
    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge.target]);
  }

  for (const [id, list] of ports) {
    for (const port of list) {
      if (!usedPorts.has(`${id}\u0000${port.id}`)) {
        issues.push({
          level: "warning",
          code: "PORT_UNCONNECTED",
          message: `The "${port.label}" path isn't connected, so the journey ends there.`,
          nodeId: id,
        });
      }
    }
  }

  // Cycles (iterative DFS, white/grey/black).
  const colour = new Map<string, 0 | 1 | 2>();
  for (const start of nodes.keys()) {
    if (colour.get(start)) continue;
    const stack: [string, number][] = [[start, 0]];
    colour.set(start, 1);
    while (stack.length) {
      const top = stack[stack.length - 1]!;
      const next = outgoing.get(top[0]) ?? [];
      if (top[1] < next.length) {
        const child = next[top[1]++]!;
        const c = colour.get(child) ?? 0;
        if (c === 1) {
          issues.push({
            level: "error",
            code: "CYCLE",
            message: "The journey loops back on itself. Loops aren't supported yet.",
            nodeId: child,
          });
        } else if (c === 0) {
          colour.set(child, 1);
          stack.push([child, 0]);
        }
      } else {
        colour.set(top[0], 2);
        stack.pop();
      }
    }
  }

  if (triggers.length === 1) {
    const seen = new Set<string>([triggers[0]!]);
    const queue = [triggers[0]!];
    while (queue.length) {
      for (const n of outgoing.get(queue.shift()!) ?? []) {
        if (!seen.has(n)) {
          seen.add(n);
          queue.push(n);
        }
      }
    }
    for (const id of nodes.keys()) {
      if (!seen.has(id)) {
        issues.push({
          level: "warning",
          code: "UNREACHABLE",
          message: "No path from the trigger reaches this step.",
          nodeId: id,
        });
      }
    }
  }

  return { ok: !issues.some((i) => i.level === "error"), issues, graph };
}
