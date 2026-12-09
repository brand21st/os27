import type { OutgoingMessage } from "./messages.js";
import type { AiStepKind } from "./ai-steps.js";
/**
 * Types shared by node handlers and the interpreter. Everything here is plain data so run state
 * can be stored as JSON and replayed.
 */

/** A domain event as the flow engine sees it (a projection of `domain_events`). */
export interface FlowEvent {
  id: string;
  type: string;
  occurredAt: string;
  campaignId: string | null;
  customerId: string | null;
  locationId: string | null;
  metadata: Record<string, unknown>;
}

/**
 * Ground truth about the participant, read from the database when the event is processed.
 * Nodes decide on facts, never on numbers they counted themselves, so a replayed or reordered
 * event can't inflate them.
 */
export interface ParticipantFacts {
  /** Current points balance in the organization's wallet. */
  pointsBalance: number;
  /** Verified visits in this campaign. */
  verifiedVisits: number;
  uniqueCheckpoints: number;
  uniqueBusinesses: number;
  /** The customer's tags. */
  tags: string[];
  /** Consent purposes the customer has currently granted (e.g. `marketing_whatsapp`). */
  consents: string[];
  /** Ids of the organization's active segments the customer is in (phase 5). */
  segments?: string[];
  /** The customer the journey belongs to; A/B tests assign variants by it (phase 5). */
  customerId?: string;
  /** Purchases reported for the customer in this campaign (phase 9). */
  purchases?: number;
  /** Rewards this journey gave out and their claims' status (phase 9). */
  rewardClaims?: { rewardId: string; status: string }[];
  /** Profile fields the organization set on the customer, e.g. `{ tier: "gold" }` (phase 10). */
  attributes?: Record<string, string>;
  /** Campaigns of the organization where the customer's journey completed (phase 10). */
  completedCampaigns?: string[];
  /** Whether the customer has a name and a mobile number on file (phase 11). */
  contact?: { name: boolean; phone: boolean };
}

export type WaitState =
  | {
      kind: "event";
      eventTypes: string[];
      /** ISO time at which the `timeout` port fires, if the node has one. */
      timeoutAt?: string;
    }
  | { kind: "time"; until: string };

export type RunStatus = "active" | "waiting" | "completed" | "failed";

export interface RunState {
  status: RunStatus;
  /** The node the run is waiting at (or ended at). */
  nodeId: string | null;
  wait: WaitState | null;
  /** Per-node scratch data, e.g. matching check-ins seen while waiting. */
  memory: Record<string, Record<string, unknown>>;
  /** Number of nodes executed over the run's life. */
  stepCount: number;
}

export const initialRunState = (): RunState => ({
  status: "active",
  nodeId: null,
  wait: null,
  memory: {},
  stepCount: 0,
});

/** Side effects the database applies, from a closed list. Nothing else can be requested. */
export type FlowEffect =
  | { kind: "award_points"; nodeId: string; points: number; label: string }
  | { kind: "add_tag"; nodeId: string; tag: string }
  | { kind: "track_conversion"; nodeId: string; name: string; value: number | null }
  | { kind: "goal_reached"; nodeId: string; name: string }
  /**
   * Issues an existing reward at no points cost, if it is available (checked in the database).
   * `rewardTypes`: the reward must be of one of these types (phase 9 reward steps).
   */
  | { kind: "unlock_reward"; nodeId: string; rewardId: string; rewardTypes?: string[] }
  /** Creates a code unique in the organization, once per run and node (phase 9). */
  | { kind: "generate_code"; nodeId: string; prefix: string }
  /** Records campaign-attributed revenue, once per run and node (phase 9). */
  | {
      kind: "track_revenue";
      nodeId: string;
      amount: number;
      currency: string;
      orderId?: string;
    }
  /** Records a named engagement event, once per run and node (phase 10). */
  | { kind: "track_engagement"; nodeId: string; name: string }
  /**
   * Queues a signed POST to the organiser's https endpoint, once per run and node (phase 10).
   * The worker sends it and emits `flow.webhook_done`, which the step waits for.
   * `includeContact`: also send the customer's name, email and phone.
   */
  | {
      kind: "call_webhook";
      nodeId: string;
      url: string;
      event: string;
      includeContact: boolean;
    }
  /**
   * Sets (or, with an empty value, clears) profile fields and removes tags (phase 10). Keys and
   * values are checked again in the database.
   */
  | {
      kind: "update_customer";
      nodeId: string;
      set: { key: string; value: string }[];
      removeTags: string[];
    }
  /** Queues a message; the database checks consent, opt-out and contact details first. */
  | { kind: "send_message"; nodeId: string; message: OutgoingMessage }
  /**
   * Adds the customer to, or removes them from, a managed segment (phase 6). The database
   * ignores segments that aren't the organization's active managed segments.
   */
  | { kind: "change_segment"; nodeId: string; segmentId: string; action: "add" | "remove" }
  /**
   * Asks the worker for an AI choice between the step's approved options (phase 6). The answer
   * comes back as a `flow.ai_decided` event the step is waiting for.
   */
  | { kind: "request_ai"; nodeId: string; step: AiStepKind; options: string[] };

export type StepOutcome = "entered" | "passed" | "waiting" | "resumed" | "completed" | "failed";

/** One line of the execution log (`flow_run_steps`). */
export interface FlowStep {
  nodeId: string;
  nodeType: string;
  outcome: StepOutcome;
  port?: string;
  detail?: Record<string, unknown>;
}

/** What a node handler receives. */
export interface ExecContext<C> {
  nodeId: string;
  config: C;
  facts: ParticipantFacts;
  /** This node's scratch data (a copy; return changes in `memory`). */
  memory: Record<string, unknown>;
  /** `enter`: the run just arrived. `event`/`timer`: the run was waiting here. */
  input: { kind: "enter" } | { kind: "event"; event: FlowEvent } | { kind: "timer" };
  /** The event being processed, also when entering a node during that event. */
  event: FlowEvent | null;
  now: Date;
  wait: WaitState | null;
}

export type NodeResult =
  | {
      kind: "next";
      port: string;
      effects?: FlowEffect[];
      detail?: Record<string, unknown>;
    }
  | {
      kind: "wait";
      wait: WaitState;
      memory?: Record<string, unknown>;
      /** Effects applied with the wait (e.g. the AI request a step then waits for). */
      effects?: FlowEffect[];
      detail?: Record<string, unknown>;
    }
  | { kind: "end"; status: "completed" | "failed"; detail?: Record<string, unknown> };
