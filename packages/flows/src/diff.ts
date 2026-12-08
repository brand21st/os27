import type { FlowGraph } from "./graph.js";

export interface StepRef {
  id: string;
  type: string;
  label?: string;
}

export interface FlowDiff {
  added: StepRef[];
  removed: StepRef[];
  /** Steps whose label or settings changed, with the setting keys that differ. */
  changed: (StepRef & { fields: string[] })[];
  connectionsAdded: number;
  connectionsRemoved: number;
  /** True when nothing a participant would notice changed (positions are ignored). */
  empty: boolean;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const edgeKey = (e: FlowGraph["edges"][number]) =>
  `${e.source}:${e.sourcePort ?? "out"}->${e.target}`;
const ref = (n: FlowGraph["nodes"][number]): StepRef => ({
  id: n.id,
  type: n.type,
  ...(n.label ? { label: n.label } : {}),
});

/** What a proposed graph changes compared with the current one, for review before applying. */
export function diffGraphs(before: FlowGraph, after: FlowGraph): FlowDiff {
  const old = new Map(before.nodes.map((n) => [n.id, n]));
  const next = new Map(after.nodes.map((n) => [n.id, n]));
  const added = after.nodes.filter((n) => !old.has(n.id)).map(ref);
  const removed = before.nodes.filter((n) => !next.has(n.id)).map(ref);
  const changed: FlowDiff["changed"] = [];
  for (const n of after.nodes) {
    const o = old.get(n.id);
    if (!o) continue;
    if (o.type !== n.type) {
      // A different step under the same id is a replacement.
      removed.push(ref(o));
      added.push(ref(n));
      continue;
    }
    const keys = new Set([...Object.keys(o.config), ...Object.keys(n.config)]);
    const fields = [...keys].filter((k) => !same(o.config[k], n.config[k]));
    if ((o.label ?? "") !== (n.label ?? "")) fields.unshift("label");
    if (fields.length) changed.push({ ...ref(n), fields });
  }
  const oldEdges = new Set(before.edges.map(edgeKey));
  const newEdges = new Set(after.edges.map(edgeKey));
  const connectionsAdded = [...newEdges].filter((k) => !oldEdges.has(k)).length;
  const connectionsRemoved = [...oldEdges].filter((k) => !newEdges.has(k)).length;
  return {
    added,
    removed,
    changed,
    connectionsAdded,
    connectionsRemoved,
    empty:
      !added.length &&
      !removed.length &&
      !changed.length &&
      !connectionsAdded &&
      !connectionsRemoved,
  };
}
