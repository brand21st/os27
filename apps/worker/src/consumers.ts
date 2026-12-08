import { defaultRegistry } from "@engage/flows";
import type pg from "pg";
import { pino } from "pino";
import { FlowEngine } from "./flow-engine.js";
import { webhooksConsumer } from "./webhooks.js";

/** What a consumer job carries. The event itself stays in the database. */
export interface EventJob {
  eventId: string;
  outboxId: string;
  organizationId: string;
  topic: string;
}

/**
 * An idempotent event consumer. Each runs on its own queue so a slow or failing consumer never
 * holds up the others. `handle` must be safe to run twice for the same event: the database
 * functions record (consumer, event) in processed_events in the same transaction as the work.
 */
export interface Consumer {
  /** Also the BullMQ queue name suffix and the `processed_events.consumer` value. */
  name: string;
  /** Outbox topics (domain event types) this consumer receives. */
  topics: ReadonlySet<string>;
  handle(db: pg.Pool, job: EventJob): Promise<{ applied: boolean }>;
}

/** Keeps campaign and organization daily aggregates current and pings live dashboards. */
export const analyticsConsumer: Consumer = {
  name: "analytics",
  topics: new Set([
    "participation.created",
    "visit.verified",
    "reward.claimed",
    "reward.redeemed",
    "reward_claim.cancelled",
  ]),
  async handle(db, job) {
    const { rows } = await db.query<{ applied: boolean }>(
      "select public.engage_consume_analytics($1::uuid) as applied",
      [job.eventId],
    );
    return { applied: rows[0]?.applied ?? false };
  },
};

/**
 * Runs campaign flows: starts journeys on the events their trigger starts on (joining, a check-in,
 * a manual or scheduled start, a webhook call) and moves waiting journeys on the events their
 * current step listens to. Idempotent per run (flow_run_events) and per event (processed_events).
 */
export function createFlowsConsumer(log = pino({ level: "silent" })): Consumer {
  return {
    name: "flows",
    topics: defaultRegistry.eventTypes(),
    async handle(db, job) {
      const result = await new FlowEngine(db, log).handleEvent(job.eventId);
      return { applied: result.applied };
    },
  };
}

export const flowsConsumer = createFlowsConsumer();

export const defaultConsumers: readonly Consumer[] = [
  analyticsConsumer,
  webhooksConsumer,
  flowsConsumer,
];

export const consumerQueue = (consumer: Pick<Consumer, "name">) => `events.${consumer.name}`;
export const MAINTENANCE_QUEUE = "maintenance";
export const DEAD_LETTER_QUEUE = "dead-letter";
