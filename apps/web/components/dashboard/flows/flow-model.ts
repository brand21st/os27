import {
  defaultRegistry,
  type FlowGraph,
  type FlowIssue,
  type NodeCategory,
  defaultPorts,
  type NodeDefinition,
  nodePorts,
  type PortDefinition,
} from "@engage/flows";
import type { Edge, Node } from "@xyflow/react";
import type { MessageCounts, RewardCounts, StepCounts } from "@/lib/dashboard/flow-queries";

/** What each canvas node carries. The graph document is rebuilt from these on save. */
export type StepData = {
  type: string;
  typeVersion: number;
  label?: string;
  config: Record<string, unknown>;
  issues: FlowIssue[];
  stats?: StepCounts;
  messages?: MessageCounts;
  rewards?: RewardCounts;
};
export type StepNode = Node<StepData, "step">;

export const CATEGORY_STYLE: Record<NodeCategory, { dot: string; ring: string; chip: string }> = {
  trigger: { dot: "bg-violet", ring: "ring-violet/40", chip: "bg-violet-soft text-violet-deep" },
  customer: { dot: "bg-sky-500", ring: "ring-sky-500/40", chip: "bg-sky-500/10 text-sky-700" },
  engagement: {
    dot: "bg-turmeric",
    ring: "ring-turmeric/40",
    chip: "bg-turmeric/10 text-turmeric-deep",
  },
  condition: {
    dot: "bg-slate-500",
    ring: "ring-slate-500/40",
    chip: "bg-slate-500/10 text-slate-700",
  },
  reward: { dot: "bg-moss", ring: "ring-moss/40", chip: "bg-mist text-moss" },
  communication: {
    dot: "bg-emerald-500",
    ring: "ring-emerald-500/40",
    chip: "bg-emerald-500/10 text-emerald-700",
  },
  automation: {
    dot: "bg-indigo-500",
    ring: "ring-indigo-500/40",
    chip: "bg-indigo-500/10 text-indigo-700",
  },
  ai: {
    dot: "bg-fuchsia-500",
    ring: "ring-fuchsia-500/40",
    chip: "bg-fuchsia-500/10 text-fuchsia-700",
  },
  analytics: { dot: "bg-cyan-600", ring: "ring-cyan-600/40", chip: "bg-cyan-600/10 text-cyan-700" },
  end: { dot: "bg-ink", ring: "ring-ink/30", chip: "bg-ink/5 text-ink" },
};

export const def = (type: string): NodeDefinition | undefined => defaultRegistry.get(type);

/** Output ports for a step; planned steps get one so a draft can sketch past them. */
export function portsOf(data: Pick<StepData, "type" | "config">): PortDefinition[] {
  const d = def(data.type);
  if (!d) return [];
  if (d.availability === "planned") return [{ id: "out", label: "Next" }];
  const ports = nodePorts(defaultRegistry, data);
  if (ports) return ports;
  // Config is invalid right now: fall back to the defaults' ports.
  return defaultPorts(d);
}

export function isTrigger(type: string) {
  return def(type)?.category === "trigger";
}

export function toCanvas(
  graph: FlowGraph,
  issues: FlowIssue[],
): { nodes: StepNode[]; edges: Edge[] } {
  return {
    nodes: graph.nodes.map((n) => ({
      id: n.id,
      type: "step",
      position: n.position,
      data: {
        type: n.type,
        typeVersion: n.typeVersion,
        label: n.label,
        config: n.config,
        issues: issues.filter((i) => i.nodeId === n.id),
      },
    })),
    edges: graph.edges.map((e) => ({
      id: e.id,
      source: e.source,
      sourceHandle: e.sourcePort,
      target: e.target,
      ...edgeStyle,
    })),
  };
}

export const edgeStyle = {
  type: "smoothstep" as const,
  animated: false,
  style: { strokeWidth: 1.5 },
};

export function toGraph(nodes: StepNode[], edges: Edge[]): FlowGraph {
  return {
    schemaVersion: 1,
    nodes: nodes.map((n) => ({
      id: n.id,
      type: n.data.type,
      typeVersion: n.data.typeVersion,
      ...(n.data.label ? { label: n.data.label } : {}),
      position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
      config: n.data.config,
    })),
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      sourcePort: e.sourceHandle ?? "out",
      target: e.target,
    })),
  };
}

export function newId(prefix: string, taken: Set<string>): string {
  const base = prefix.replace(/[^a-z0-9]+/gi, "_").slice(0, 24) || "step";
  for (let i = 1; ; i++) {
    const id = `${base}_${i}`;
    if (!taken.has(id)) return id;
  }
}

const COL = 280;
const ROW = 150;

/**
 * Layered top-to-bottom layout: each step goes one row below its deepest parent, and steps in
 * a row are spread around the row's centre. Steps the trigger can't reach go to the right.
 */
export function autoLayout(nodes: StepNode[], edges: Edge[]): StepNode[] {
  const children = new Map<string, string[]>();
  const indegree = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  for (const e of edges) {
    children.set(e.source, [...(children.get(e.source) ?? []), e.target]);
    indegree.set(e.target, (indegree.get(e.target) ?? 0) + 1);
  }
  const depth = new Map<string, number>();
  const queue = nodes
    .filter((n) => (indegree.get(n.id) ?? 0) === 0 && isTrigger(n.data.type))
    .map((n) => n.id);
  queue.forEach((id) => depth.set(id, 0));
  const remaining = new Map(indegree);
  while (queue.length) {
    const id = queue.shift()!;
    for (const c of children.get(id) ?? []) {
      depth.set(c, Math.max(depth.get(c) ?? 0, (depth.get(id) ?? 0) + 1));
      remaining.set(c, (remaining.get(c) ?? 1) - 1);
      if (remaining.get(c) === 0) queue.push(c);
    }
  }
  const rows = new Map<number, string[]>();
  const orphans: string[] = [];
  for (const n of nodes) {
    const d = depth.get(n.id);
    if (d === undefined) orphans.push(n.id);
    else rows.set(d, [...(rows.get(d) ?? []), n.id]);
  }
  const pos = new Map<string, { x: number; y: number }>();
  let widest = 1;
  for (const [d, ids] of rows) {
    widest = Math.max(widest, ids.length);
    ids.forEach((id, i) => pos.set(id, { x: (i - (ids.length - 1) / 2) * COL, y: d * ROW }));
  }
  orphans.forEach((id, i) => pos.set(id, { x: ((widest + 1) / 2) * COL + COL, y: i * ROW }));
  return nodes.map((n) => ({ ...n, position: pos.get(n.id) ?? n.position }));
}
