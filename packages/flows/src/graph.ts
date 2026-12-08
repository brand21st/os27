import { z } from "zod";

/** Node and edge ids: short, URL-safe, chosen by the editor. */
export const FlowId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, "Ids use letters, digits, '-' and '_' (at most 64)");

export const FlowNode = z.object({
  id: FlowId,
  /** Registry key, e.g. `reward.loyalty_points`. */
  type: z.string().regex(/^[a-z]+\.[a-z0-9_]+$/, "Unknown node type"),
  /** Version of the node type's config schema the node was saved with. */
  typeVersion: z.number().int().min(1).max(1000).default(1),
  label: z.string().trim().max(80).optional(),
  position: z.object({
    x: z.number().finite().min(-100_000).max(100_000),
    y: z.number().finite().min(-100_000).max(100_000),
  }),
  /** Validated against the node type's own schema by `validateFlow`. */
  config: z.record(z.string(), z.unknown()).default({}),
});
export type FlowNode = z.infer<typeof FlowNode>;

export const FlowEdge = z.object({
  id: FlowId,
  source: FlowId,
  /** Output port on the source node (`out`, `yes`, `no`, `timeout`, …). */
  sourcePort: z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,31}$/)
    .default("out"),
  target: FlowId,
});
export type FlowEdge = z.infer<typeof FlowEdge>;

export const MAX_NODES = 200;
export const MAX_EDGES = 400;

export const FlowGraph = z.object({
  schemaVersion: z.literal(1),
  nodes: z.array(FlowNode).max(MAX_NODES, `A flow can have at most ${MAX_NODES} steps`),
  edges: z.array(FlowEdge).max(MAX_EDGES, `A flow can have at most ${MAX_EDGES} connections`),
});
export type FlowGraph = z.infer<typeof FlowGraph>;

export const emptyGraph = (): FlowGraph => ({ schemaVersion: 1, nodes: [], edges: [] });
