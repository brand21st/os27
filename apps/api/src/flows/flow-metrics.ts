import {
  AI_STEP_TYPES,
  aiOptionLabels,
  compareVariants,
  defaultRegistry,
  type FlowGraph,
  type VariantComparison,
  VARIANT_IDS,
} from "@engage/flows";

/** One aggregate number (or label) the AI may cite. Keys are stable and flat. */
export interface Metric {
  key: string;
  label: string;
  value: number | string;
}

export interface StepCounts {
  waiting: number;
  passed: number;
  completed: number;
  failed: number;
}

export interface FlowInsightsData {
  journeys: { total: number; active: number; completed: number; failed: number };
  nodes: Record<string, StepCounts>;
  messages: Record<
    string,
    { queued: number; sent: number; failed: number; skipped: number; optedOut: number }
  >;
  rewards: Record<string, { unlocked: number; unavailable: number }>;
  variants?: Record<string, Record<string, { entered: number; completed: number }>>;
  ai?: Record<string, Record<string, { entered: number; completed: number; byAi: number }>>;
}

export interface SegmentInsight {
  segmentId: string;
  name: string;
  suppressed: boolean;
  journeys: number | null;
  completed: number | null;
}

export interface LocationResult {
  id: string;
  name: string;
  visits: number;
  visitors: number;
}

export interface MetricSet {
  metrics: Metric[];
  /** A/B comparisons per test step, used to cap the confidence of A/B recommendations. */
  comparisons: Record<string, VariantComparison>;
  journeys: number;
}

const MAX_METRICS = 250;
const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : 0);

/** The name a step shows on the canvas. */
export function stepLabel(graph: FlowGraph, nodeId: string): string {
  const node = graph.nodes.find((n) => n.id === nodeId);
  if (!node) return nodeId;
  return node.label || defaultRegistry.get(node.type)?.title || node.type;
}

/**
 * Flattens aggregate results into citable metrics. Counts only: nothing here identifies a
 * customer. Segment groups under the suppression threshold are left out entirely.
 */
export function buildMetrics(
  graph: FlowGraph,
  insights: FlowInsightsData,
  segments: SegmentInsight[],
  locations: LocationResult[],
): MetricSet {
  const metrics: Metric[] = [];
  const add = (key: string, label: string, value: number | string) =>
    metrics.push({ key, label, value });
  const j = insights.journeys;
  add("journeys.total", "Journeys started", j.total);
  add("journeys.completed", "Journeys completed", j.completed);
  add("journeys.failed", "Journeys that ended early", j.failed);
  add("journeys.in_progress", "Journeys still in progress", j.active);
  add("journeys.completion_rate", "Completion rate (%)", pct(j.completed, j.total));

  for (const node of graph.nodes) {
    const c = insights.nodes[node.id];
    if (!c) continue;
    const name = stepLabel(graph, node.id);
    const reached = c.passed + c.completed + c.failed + c.waiting;
    add(`step.${node.id}.reached`, `"${name}": journeys that reached it`, reached);
    if (c.waiting)
      add(`step.${node.id}.waiting`, `"${name}": journeys waiting there now`, c.waiting);
    if (c.failed)
      add(`step.${node.id}.ended_here`, `"${name}": journeys that ended early here`, c.failed);
    if (reached > 0 && c.failed + c.waiting > 0) {
      add(
        `step.${node.id}.stopped_share`,
        `"${name}": share of journeys stopped or waiting here (%)`,
        pct(c.failed + c.waiting, reached),
      );
    }
  }

  for (const [nodeId, m] of Object.entries(insights.messages)) {
    const name = stepLabel(graph, nodeId);
    add(`message.${nodeId}.sent`, `"${name}": messages sent`, m.sent);
    add(
      `message.${nodeId}.skipped`,
      `"${name}": messages skipped (no consent or contact)`,
      m.skipped,
    );
    if (m.failed) add(`message.${nodeId}.failed`, `"${name}": messages that failed`, m.failed);
    if (m.optedOut)
      add(`message.${nodeId}.opted_out`, `"${name}": skipped because opted out`, m.optedOut);
  }

  for (const [nodeId, r] of Object.entries(insights.rewards)) {
    const name = stepLabel(graph, nodeId);
    add(`reward.${nodeId}.unlocked`, `"${name}": rewards unlocked`, r.unlocked);
    if (r.unavailable) {
      add(
        `reward.${nodeId}.unavailable`,
        `"${name}": reward unavailable (paused or out of stock)`,
        r.unavailable,
      );
    }
  }

  const comparisons: Record<string, VariantComparison> = {};
  for (const node of graph.nodes) {
    if (node.type !== "analytics.ab_test") continue;
    const counts = insights.variants?.[node.id] ?? {};
    const variants = (node.config.variants as { label: string }[] | undefined) ?? [];
    const results = variants.map((v, i) => {
      const id = VARIANT_IDS[i]!;
      return {
        id,
        label: v.label,
        entered: counts[id]?.entered ?? 0,
        converted: counts[id]?.completed ?? 0,
      };
    });
    if (results.length < 2) continue;
    const cmp = compareVariants(results);
    comparisons[node.id] = cmp;
    const test = stepLabel(graph, node.id);
    for (const v of cmp.variants) {
      add(
        `ab.${node.id}.${v.id}.journeys`,
        `A/B "${test}", variant "${v.label}": journeys`,
        v.entered,
      );
      add(
        `ab.${node.id}.${v.id}.completed`,
        `A/B "${test}", variant "${v.label}": completed`,
        v.converted,
      );
      add(
        `ab.${node.id}.${v.id}.completion_rate`,
        `A/B "${test}", variant "${v.label}": completion rate (%)`,
        Math.round(v.rate * 1000) / 10,
      );
    }
    add(`ab.${node.id}.confidence`, `A/B "${test}": confidence in the difference`, cmp.confidence);
    add(`ab.${node.id}.finding`, `A/B "${test}": comparison`, cmp.message);
  }

  // AI steps: how each approved option performs, and how often the fallback was used.
  for (const node of graph.nodes) {
    if (!(AI_STEP_TYPES as readonly string[]).includes(node.type)) continue;
    const counts = insights.ai?.[node.id] ?? {};
    const list = aiOptionLabels(
      node.type,
      node.config,
      (id) => segments.find((s) => s.segmentId === id)?.name,
    );
    const step = stepLabel(graph, node.id);
    let fallbacks = 0;
    list.forEach((o, i) => {
      const id = VARIANT_IDS[i]!;
      const c = counts[id];
      if (!c) return;
      fallbacks += c.entered - c.byAi;
      add(
        `ai.${node.id}.${id}.journeys`,
        `AI step "${step}", option "${o.label}": journeys`,
        c.entered,
      );
      add(
        `ai.${node.id}.${id}.completion_rate`,
        `AI step "${step}", option "${o.label}": completion rate (%)`,
        pct(c.completed, c.entered),
      );
    });
    if (Object.keys(counts).length) {
      add(
        `ai.${node.id}.fallbacks`,
        `AI step "${step}": fallback used instead of the AI`,
        fallbacks,
      );
    }
  }

  for (const s of segments) {
    if (s.suppressed || s.journeys === null || s.completed === null) continue;
    add(`segment.${s.segmentId}.journeys`, `Segment "${s.name}": journeys`, s.journeys);
    add(
      `segment.${s.segmentId}.completion_rate`,
      `Segment "${s.name}": completion rate (%)`,
      pct(s.completed, s.journeys),
    );
  }

  for (const l of locations) {
    add(`location.${l.id}.visits`, `Location "${l.name}": verified visits`, l.visits);
    add(`location.${l.id}.visitors`, `Location "${l.name}": different visitors`, l.visitors);
  }

  return { metrics: metrics.slice(0, MAX_METRICS), comparisons, journeys: j.total };
}
