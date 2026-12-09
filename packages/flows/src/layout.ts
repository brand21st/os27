import type { FlowGraph } from "./graph.js";
import { defaultRegistry } from "./nodes.js";
import type { NodeRegistry } from "./registry.js";

export const LAYOUT_COLUMN = 280;
export const LAYOUT_ROW = 150;

/**
 * Layered top-down layout: each step sits one row below its deepest parent, siblings are
 * centred side by side, and steps the trigger can't reach go in a column on the right.
 * Deterministic, so the same graph always gets the same positions.
 */
export function layoutPositions(
  graph: Pick<FlowGraph, "nodes" | "edges">,
  registry: NodeRegistry = defaultRegistry,
): Map<string, { x: number; y: number }> {
  const ids = graph.nodes.map((n) => n.id);
  const children = new Map<string, string[]>();
  const remaining = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const e of graph.edges) {
    if (!remaining.has(e.source) || !remaining.has(e.target)) continue;
    children.set(e.source, [...(children.get(e.source) ?? []), e.target]);
    remaining.set(e.target, (remaining.get(e.target) ?? 0) + 1);
  }
  const isTrigger = (type: string) => !!registry.live(type)?.trigger || type.startsWith("trigger.");
  const depth = new Map<string, number>();
  const queue = graph.nodes
    .filter((n) => (remaining.get(n.id) ?? 0) === 0 && isTrigger(n.type))
    .map((n) => n.id);
  for (const id of queue) depth.set(id, 0);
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
  for (const id of ids) {
    const d = depth.get(id);
    if (d === undefined) orphans.push(id);
    else rows.set(d, [...(rows.get(d) ?? []), id]);
  }
  const pos = new Map<string, { x: number; y: number }>();
  let widest = 1;
  for (const [d, row] of rows) {
    widest = Math.max(widest, row.length);
    row.forEach((id, i) =>
      pos.set(id, { x: (i - (row.length - 1) / 2) * LAYOUT_COLUMN, y: d * LAYOUT_ROW }),
    );
  }
  orphans.forEach((id, i) =>
    pos.set(id, { x: ((widest + 1) / 2) * LAYOUT_COLUMN + LAYOUT_COLUMN, y: i * LAYOUT_ROW }),
  );
  return pos;
}

/** The graph with every step moved to its laid-out position. */
export function layoutGraph(graph: FlowGraph, registry: NodeRegistry = defaultRegistry): FlowGraph {
  const pos = layoutPositions(graph, registry);
  return {
    ...graph,
    nodes: graph.nodes.map((n) => ({ ...n, position: pos.get(n.id) ?? n.position })),
  };
}
