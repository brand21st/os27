import type { z } from "zod";
import type { ExecContext, FlowEvent, NodeResult } from "./runtime.js";

export const nodeCategories = [
  "trigger",
  "customer",
  "engagement",
  "condition",
  "reward",
  "communication",
  "automation",
  "ai",
  "analytics",
  "end",
] as const;
export type NodeCategory = (typeof nodeCategories)[number];

export const categoryLabels: Record<NodeCategory, string> = {
  trigger: "Triggers",
  customer: "Customer data",
  engagement: "Engagement",
  condition: "Conditions",
  reward: "Rewards",
  communication: "Messages",
  automation: "Automation",
  ai: "AI",
  analytics: "Analytics",
  end: "Endings",
};

/** A form field the editor renders for a node setting. Kept simple on purpose. */
export type ConfigField =
  | {
      key: string;
      label: string;
      kind: "text";
      placeholder?: string;
      help?: string;
      /** Several lines (message bodies). */
      multiline?: boolean;
    }
  | { key: string; label: string; kind: "number"; min?: number; max?: number; help?: string }
  | { key: string; label: string; kind: "boolean"; help?: string }
  | {
      key: string;
      label: string;
      kind: "select";
      options: { value: string; label: string }[];
      help?: string;
    }
  | { key: string; label: string; kind: "datetime"; help?: string }
  | { key: string; label: string; kind: "list"; placeholder?: string; help?: string }
  | { key: string; label: string; kind: "rules"; help?: string }
  /**
   * One of the organization's rewards (the editor shows a picker). `rewardTypes`: only rewards
   * of these types (phase 9 reward steps).
   */
  | { key: string; label: string; kind: "reward"; help?: string; rewardTypes?: string[] }
  /** Checkpoints of this campaign (the editor shows a multi-select). */
  | { key: string; label: string; kind: "checkpoints"; help?: string }
  /**
   * One of the organization's customer segments (the editor shows a picker). `managedOnly`:
   * only segments filled by journeys; `optional`: "None" is allowed (stored as "").
   */
  | {
      key: string;
      label: string;
      kind: "segment";
      help?: string;
      managedOnly?: boolean;
      optional?: boolean;
    }
  /** A/B test variants: 2–4 rows of label and weight. */
  | { key: string; label: string; kind: "variants"; help?: string }
  /** AI decision paths: 2–4 rows of name and description. */
  | { key: string; label: string; kind: "ai_options"; help?: string }
  /** AI message versions: 2–4 rows of name, subject or title, and text. */
  | { key: string; label: string; kind: "message_variants"; help?: string }
  /** The option or version an AI step falls back to (a select over them). */
  | { key: string; label: string; kind: "ai_fallback"; help?: string }
  /** 2–4 managed segments, in order (AI segmentation). */
  | { key: string; label: string; kind: "segments"; help?: string }
  /** 2–4 rows of campaign, name and note (AI campaign recommendation). */
  | { key: string; label: string; kind: "ai_campaigns"; help?: string }
  /** One of the organization's other campaigns (phase 10, "Campaign completed"). */
  | { key: string; label: string; kind: "campaign"; help?: string }
  /** 1–5 rows of profile field name and value (phase 10, "Update customer"). */
  | { key: string; label: string; kind: "attributes"; help?: string }
  /**
   * The AI content editor (phase 10): channel, brief, "Draft with AI", the editable draft and
   * the approval box. It edits the whole step's settings.
   */
  | { key: string; label: string; kind: "ai_content"; help?: string }
  /**
   * Questions a participant answers (phase 11). `form`: any kind, optionally saved as profile
   * fields; `profile`: every answer saved; `quiz`: one right answer each; `survey`: as form.
   */
  | {
      key: string;
      label: string;
      kind: "questions";
      variant: "form" | "profile" | "quiz" | "survey";
      help?: string;
    }
  /** 2 to `max` answer options, one row each (phase 11 polls). */
  | { key: string; label: string; kind: "options"; max: number; help?: string }
  /** 1-6 prizes with name, chance (%) and stock (phase 12 games). */
  | { key: string; label: string; kind: "prizes"; help?: string }
  /** 1-10 clues, each a checkpoint and a line of text (phase 12 treasure hunts). */
  | { key: string; label: string; kind: "clues"; help?: string };

export interface PortDefinition {
  id: string;
  label: string;
}

interface BaseDefinition {
  type: string;
  category: NodeCategory;
  /** Short, plain-language name shown in the library and on the node. */
  title: string;
  description: string;
  /** lucide icon name, resolved by the editor. */
  icon: string;
}

/** A node the engine can run today. */
export interface LiveNodeDefinition<S extends z.ZodType = z.ZodType> extends BaseDefinition {
  availability: "live";
  version: number;
  trigger?: { eventTypes: string[] };
  /**
   * Triggers only: whether this event should start the journey (for example, the scan was at
   * one of the chosen checkpoints). Leave out to start on every event of `trigger.eventTypes`.
   */
  acceptsStart?: (config: z.output<S>, event: FlowEvent) => boolean;
  /** True for nodes that end a journey; they have no outputs. */
  terminal?: boolean;
  schema: S;
  defaults: z.input<S>;
  fields: ConfigField[];
  /** Output ports, which may depend on the configuration. */
  ports: (config: z.output<S>) => PortDefinition[];
  /** Domain event types this node may wait for (lets the engine route events to runs). */
  listensTo?: string[];
  execute: (ctx: ExecContext<z.output<S>>) => NodeResult;
  /** Extra checks beyond the schema (warnings don't block publishing). */
  check?: (config: z.output<S>) => { level: "error" | "warning"; message: string }[];
}

/** A node on the roadmap: visible in the library, never executable. */
export interface PlannedNodeDefinition extends BaseDefinition {
  availability: "planned";
  /** Delivery phase from docs/CAMPAIGN_FLOWS.md. */
  phase: 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13;
}

export type NodeDefinition = LiveNodeDefinition | PlannedNodeDefinition;

export class NodeRegistry {
  readonly #defs = new Map<string, NodeDefinition>();

  register(def: NodeDefinition): this {
    if (this.#defs.has(def.type)) throw new Error(`Node type ${def.type} is already registered`);
    if (!/^[a-z]+\.[a-z0-9_]+$/.test(def.type)) throw new Error(`Bad node type id ${def.type}`);
    this.#defs.set(def.type, def);
    return this;
  }

  get(type: string): NodeDefinition | undefined {
    return this.#defs.get(type);
  }

  live(type: string): LiveNodeDefinition | undefined {
    const def = this.#defs.get(type);
    return def?.availability === "live" ? def : undefined;
  }

  all(): NodeDefinition[] {
    return [...this.#defs.values()];
  }

  /** Every domain event type a live node listens to or is triggered by. */
  eventTypes(): Set<string> {
    const types = new Set<string>();
    for (const def of this.#defs.values()) {
      if (def.availability !== "live") continue;
      def.trigger?.eventTypes.forEach((t) => types.add(t));
      def.listensTo?.forEach((t) => types.add(t));
    }
    return types;
  }
}

/** Plain-data description of a node type, safe to send to the browser or an AI prompt. */
export interface NodeCatalogueEntry {
  type: string;
  category: NodeCategory;
  title: string;
  description: string;
  icon: string;
  availability: "live" | "planned";
  phase?: number;
  version?: number;
  trigger?: boolean;
  terminal?: boolean;
  defaults?: Record<string, unknown>;
  fields?: ConfigField[];
}

export function catalogue(registry: NodeRegistry): NodeCatalogueEntry[] {
  return registry.all().map((def) =>
    def.availability === "live"
      ? {
          type: def.type,
          category: def.category,
          title: def.title,
          description: def.description,
          icon: def.icon,
          availability: "live",
          version: def.version,
          trigger: !!def.trigger,
          terminal: !!def.terminal,
          defaults: def.defaults as Record<string, unknown>,
          fields: def.fields,
        }
      : {
          type: def.type,
          category: def.category,
          title: def.title,
          description: def.description,
          icon: def.icon,
          availability: "planned",
          phase: def.phase,
        },
  );
}
