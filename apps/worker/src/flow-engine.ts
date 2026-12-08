import {
  type AdvanceInput,
  advanceRun,
  defaultRegistry,
  type FlowEvent,
  type FlowGraph,
  type NodeRegistry,
  type ParticipantFacts,
  type RunState,
  triggerAccepts,
} from "@engage/flows";
import type pg from "pg";
import type { Logger } from "pino";

/** A run as `engage_flow_run_json` returns it. */
interface RunRow {
  id: string;
  organizationId: string;
  campaignId: string;
  revision: number;
  status: string;
  state: RunState;
  graph: FlowGraph;
  campaignLive: boolean;
  facts: ParticipantFacts;
}

interface EventContext {
  processed: boolean;
  event?: FlowEvent;
  runs?: RunRow[];
  /** Set when the customer joined the campaign but has no journey in it yet. */
  start?: { version: number; graph: FlowGraph } | null;
}

export type ApplyOutcome = "applied" | "stale" | "duplicate" | "missing" | "unchanged" | "skipped";

/** How many times a run is reloaded when another worker moved it first. */
const MAX_STALE_RETRIES = 5;

/**
 * Moves journeys forward. All decisions come from the pure interpreter in @engage/flows; this
 * class only loads context and stores results through the worker functions, so it holds no
 * state of its own and any number of workers can run it.
 */
export class FlowEngine {
  constructor(
    private readonly db: pg.Pool,
    private readonly log: Logger,
    private readonly registry: NodeRegistry = defaultRegistry,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Applies one domain event to every run it affects. Safe to call more than once: each run
   * records the events it has applied, and the event is marked processed at the end.
   */
  async handleEvent(eventId: string): Promise<{ applied: boolean; runs: ApplyOutcome[] }> {
    const { rows } = await this.db.query<{ ctx: EventContext | null }>(
      "select public.engage_flow_event_context($1::uuid) as ctx",
      [eventId],
    );
    const ctx = rows[0]?.ctx;
    if (!ctx || ctx.processed || !ctx.event) return { applied: false, runs: [] };
    const event = ctx.event;
    const outcomes: ApplyOutcome[] = [];
    const runs = [...(ctx.runs ?? [])];
    // A journey starts only when the live flow's trigger accepts this event; only then is a run
    // opened, so events that start nothing leave no trace.
    if (ctx.start && triggerAccepts(ctx.start.graph, event, this.registry)) {
      const opened = await this.db.query<{ run: RunRow | null }>(
        "select public.engage_flow_open_run($1::uuid, $2::integer) as run",
        [eventId, ctx.start.version],
      );
      const run = opened.rows[0]?.run;
      if (run) runs.push(run);
    }
    for (const run of runs) {
      const input: AdvanceInput =
        run.state.nodeId === null ? { kind: "start", event } : { kind: "event", event };
      outcomes.push(await this.advance(run, input, event.id));
    }
    const marked = await this.db.query<{ ok: boolean }>(
      "select public.engage_flow_mark_processed($1::uuid) as ok",
      [eventId],
    );
    return { applied: marked.rows[0]?.ok ?? false, runs: outcomes };
  }

  /**
   * Fires scheduled starts that are due: each emits one start event per participant, which the
   * flows consumer then handles like any other. Returns how many flows fired.
   */
  async fireSchedules(limit = 20): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>(
      "select public.engage_flow_fire_schedules($1) as n",
      [limit],
    );
    return rows[0]?.n ?? 0;
  }

  /** Fires due timers (delays and timeouts). Returns how many runs were moved. */
  async processDue(limit = 100, leaseSeconds = 60): Promise<number> {
    const { rows } = await this.db.query<{ run: RunRow }>(
      "select r as run from public.engage_flow_claim_due($1, $2) as r",
      [limit, leaseSeconds],
    );
    let moved = 0;
    for (const { run } of rows) {
      try {
        if ((await this.advance(run, { kind: "timer" }, null)) === "applied") moved += 1;
      } catch (error) {
        const message = (error as Error).message ?? String(error);
        this.log.error({ runId: run.id, err: message }, "flow timer failed");
        await this.db.query("select public.engage_flow_record_error($1::uuid, $2)", [
          run.id,
          message,
        ]);
      }
    }
    return moved;
  }

  private async advance(
    initial: RunRow,
    input: AdvanceInput,
    eventId: string | null,
  ): Promise<ApplyOutcome> {
    let run = initial;
    for (let attempt = 0; ; attempt++) {
      if (!run.campaignLive) return "skipped";
      const result = advanceRun(run.graph, run.state, input, run.facts, this.now(), {
        registry: this.registry,
      });
      if (!result.changed) return "unchanged";
      const { rows } = await this.db.query<{ outcome: ApplyOutcome }>(
        `select public.engage_flow_apply($1::uuid, $2, $3::uuid, $4::jsonb, $5::jsonb, $6::jsonb) as outcome`,
        [
          run.id,
          run.revision,
          eventId,
          JSON.stringify(result.state),
          JSON.stringify(result.steps),
          JSON.stringify(result.effects),
        ],
      );
      const outcome = rows[0]!.outcome;
      if (outcome !== "stale") {
        this.log.debug(
          { runId: run.id, outcome, status: result.state.status },
          "flow run advanced",
        );
        return outcome;
      }
      if (attempt >= MAX_STALE_RETRIES)
        throw new Error(`Flow run ${run.id} kept changing; retry later`);
      const reload = await this.db.query<{ run: RunRow | null }>(
        "select public.engage_flow_run_json($1::uuid) as run",
        [run.id],
      );
      if (!reload.rows[0]?.run) return "missing";
      run = reload.rows[0].run;
    }
  }
}
