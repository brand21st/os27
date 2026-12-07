import type pg from "pg";
import type { Logger } from "pino";
import type { Consumer, EventJob } from "./consumers.js";

interface OutboxRow {
  id: string;
  event_id: string;
  organization_id: string;
  topic: string;
  attempts: number;
}

/** Puts one job on a consumer's queue. Must reject if the job wasn't stored. */
export type Enqueue = (consumer: Consumer, job: EventJob, jobId: string) => Promise<void>;

export interface RelayOptions {
  batchSize: number;
  leaseSeconds: number;
  maxAttempts: number;
  intervalMs: number;
}

/**
 * Moves committed outbox rows to the consumers' queues.
 *
 * Rows are leased with SELECT … FOR UPDATE SKIP LOCKED (engage_outbox_claim), so several relays
 * can run at once. A row is marked published only after every interested consumer's job is
 * stored; if Redis refuses, the row backs off and is retried, and after `maxAttempts` it is
 * dead-lettered in failed_jobs. If the relay dies mid-batch the lease expires and another relay
 * picks the row up: delivery is at-least-once, and consumers are idempotent.
 */
export class OutboxRelay {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private stopped = true;

  constructor(
    private readonly db: pg.Pool,
    private readonly consumers: readonly Consumer[],
    private readonly enqueue: Enqueue,
    private readonly options: RelayOptions,
    private readonly log: Logger,
  ) {}

  start() {
    this.stopped = false;
    this.schedule(0);
  }

  async stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.running;
  }

  /** One pass. Returns how many rows were leased. */
  async tick(): Promise<number> {
    const { rows } = await this.db.query<OutboxRow>(
      "select id::text, event_id, organization_id, topic, attempts from public.engage_outbox_claim($1, $2)",
      [this.options.batchSize, this.options.leaseSeconds],
    );
    if (rows.length === 0) return 0;

    const published: string[] = [];
    await Promise.all(
      rows.map(async (row) => {
        const job: EventJob = {
          eventId: row.event_id,
          outboxId: row.id,
          organizationId: row.organization_id,
          topic: row.topic,
        };
        try {
          await Promise.all(
            this.consumers
              .filter((c) => c.topics.has(row.topic))
              // One job per delivery attempt; a redelivered row gets a new job, and the consumer
              // skips it if it already applied the event.
              .map((c) => this.enqueue(c, job, `${c.name}-${row.id}-${row.attempts}`)),
          );
          published.push(row.id);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const r = await this.db.query<{ s: string }>(
            "select public.engage_outbox_mark_retry($1::bigint, $2, $3) as s",
            [row.id, message, this.options.maxAttempts],
          );
          const level = r.rows[0]?.s === "dead" ? "error" : "warn";
          this.log[level](
            { outboxId: row.id, topic: row.topic, attempts: row.attempts, err: message },
            r.rows[0]?.s === "dead" ? "outbox row dead-lettered" : "enqueue failed; will retry",
          );
        }
      }),
    );
    if (published.length > 0) {
      await this.db.query("select public.engage_outbox_mark_published($1::bigint[])", [published]);
      this.log.debug({ count: published.length }, "outbox rows published");
    }
    return rows.length;
  }

  private schedule(delay: number) {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.running = this.tick()
        .then((n) => this.schedule(n >= this.options.batchSize ? 0 : this.options.intervalMs))
        .catch((error: unknown) => {
          this.log.error({ err: error }, "relay pass failed");
          this.schedule(this.options.intervalMs * 5);
        });
    }, delay);
  }
}
