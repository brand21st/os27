import { z } from "zod";
import { FlowId, type FlowGraph } from "./graph.js";
import { layoutGraph } from "./layout.js";
import { defaultRegistry } from "./nodes.js";
import type { NodeRegistry } from "./registry.js";
import { defaultPorts } from "./validate.js";

// What an AI model may see of the node library, and the only shape it may answer with.
// The model's answer is data: it is parsed here, converted to a graph and then checked by
// validateFlow like any other graph. Nothing in it can run code or touch stored data.

export const AI_MAX_STEPS = 25;
export const AI_MAX_QUESTIONS = 3;
export const AI_TEXT_LIMIT = 2000;

/** Live steps only, as plain data for a prompt. Planned steps are never offered to a model. */
/**
 * Steps the flow builder AI may not use: "AI content" needs a person to approve its text in
 * the editor, and the builder writes message steps' text for the organiser to review anyway.
 */
const NOT_FOR_BUILDER = new Set(["ai.content"]);

export function aiCatalogue(registry: NodeRegistry = defaultRegistry) {
  return registry
    .all()
    .flatMap((d) => (d.availability === "live" && !NOT_FOR_BUILDER.has(d.type) ? [d] : []))
    .map((d) => {
      return {
        type: d.type,
        category: d.category,
        title: d.title,
        description: d.description,
        ...(d.trigger ? { trigger: true } : {}),
        ...(d.terminal ? { terminal: true } : { paths: defaultPorts(d).map((p) => p.id) }),
        defaults: d.defaults as Record<string, unknown>,
        settings: d.fields.map((f) => ({
          key: f.key,
          kind: f.kind,
          label: f.label,
          ...("min" in f && f.min !== undefined ? { min: f.min } : {}),
          ...("max" in f && f.max !== undefined ? { max: f.max } : {}),
          ...("options" in f ? { options: f.options.map((o) => o.value) } : {}),
          ...(f.help ? { help: f.help } : {}),
        })),
      };
    });
}

const DraftNode = z.object({
  id: FlowId,
  type: z.string().max(64),
  label: z.string().trim().max(80).optional(),
  config: z.record(z.string(), z.unknown()).default({}),
});

const DraftEdge = z.object({
  source: FlowId,
  sourcePort: z.string().max(32).optional(),
  target: FlowId,
});

export const AiAnswer = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("questions"),
    questions: z
      .array(
        z.object({
          id: z.string().regex(/^[a-z0-9_]{1,32}$/),
          question: z.string().trim().min(1).max(200),
        }),
      )
      .min(1)
      .max(AI_MAX_QUESTIONS),
  }),
  z.object({
    kind: z.literal("flow"),
    summary: z.string().trim().min(1).max(600),
    nodes: z.array(DraftNode).min(1).max(AI_MAX_STEPS),
    edges: z.array(DraftEdge).max(AI_MAX_STEPS * 2),
  }),
]);
export type AiAnswer = z.infer<typeof AiAnswer>;
export type AiFlowDraft = Extract<AiAnswer, { kind: "flow" }>;

/** JSON Schema for the `submit_flow` tool, mirroring `AiAnswer`. */
export const aiAnswerJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["kind"],
  properties: {
    kind: {
      type: "string",
      enum: ["questions", "flow"],
      description: "'questions' only when essential details are missing; otherwise 'flow'.",
    },
    questions: {
      type: "array",
      maxItems: AI_MAX_QUESTIONS,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "question"],
        properties: {
          id: { type: "string", pattern: "^[a-z0-9_]{1,32}$" },
          question: { type: "string", maxLength: 200 },
        },
      },
    },
    summary: {
      type: "string",
      maxLength: 600,
      description: "Two or three plain sentences describing the journey or the change.",
    },
    nodes: {
      type: "array",
      maxItems: AI_MAX_STEPS,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "type", "config"],
        properties: {
          id: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" },
          type: { type: "string", description: "A step type from the catalogue." },
          label: { type: "string", maxLength: 80 },
          config: {
            type: "object",
            description: "Settings for this step type; omitted keys use defaults.",
          },
        },
      },
    },
    edges: {
      type: "array",
      maxItems: AI_MAX_STEPS * 2,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["source", "target"],
        properties: {
          source: { type: "string" },
          sourcePort: {
            type: "string",
            description: "A path of the source step, e.g. out, yes, no, done, timeout.",
          },
          target: { type: "string" },
        },
      },
    },
  },
} as const;

/**
 * Turns a model's draft into a graph: settings are merged over the step's defaults, the
 * registry supplies `typeVersion`, connections get ids and steps get laid out. Unknown or
 * planned types are kept so `validateFlow` reports them instead of silently dropping them.
 */
export function draftToGraph(
  draft: AiFlowDraft,
  registry: NodeRegistry = defaultRegistry,
): FlowGraph {
  const nodes = draft.nodes.map((n) => {
    const def = registry.live(n.type);
    return {
      id: n.id,
      type: n.type,
      typeVersion: def?.version ?? 1,
      ...(n.label ? { label: n.label } : {}),
      position: { x: 0, y: 0 },
      config: { ...((def?.defaults as Record<string, unknown> | undefined) ?? {}), ...n.config },
    };
  });
  const edges = draft.edges.map((e, i) => ({
    id: `e${i + 1}`,
    source: e.source,
    sourcePort: e.sourcePort || "out",
    target: e.target,
  }));
  return layoutGraph({ schemaVersion: 1, nodes, edges }, registry);
}

/** The graph as a model should see it for edits: no positions, no ids it could confuse. */
export function graphForAi(graph: FlowGraph) {
  return {
    nodes: graph.nodes.map((n) => ({
      id: n.id,
      type: n.type,
      ...(n.label ? { label: n.label } : {}),
      config: n.config,
    })),
    edges: graph.edges.map((e) => ({
      source: e.source,
      sourcePort: e.sourcePort,
      target: e.target,
    })),
  };
}

/**
 * Keeps the positions of steps that already existed, so an edit doesn't rearrange the canvas.
 * New steps are placed by the layout.
 */
export function keepPositions(current: FlowGraph, proposed: FlowGraph): FlowGraph {
  const old = new Map(current.nodes.map((n) => [n.id, n.position]));
  return {
    ...proposed,
    nodes: proposed.nodes.map((n) => ({ ...n, position: old.get(n.id) ?? n.position })),
  };
}
