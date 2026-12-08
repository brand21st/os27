/*
 * Statistics for two-variant conversion experiments. Pure functions shared by the demo store and
 * the results page; the API computes the same figures server-side.
 *
 * - Each variant's rate gets a 95% Wilson interval.
 * - The difference (B − A) gets a 95% interval from the unpooled standard error, and a two-sided
 *   p-value from the pooled two-proportion z-test.
 * - The planned sample uses 95% confidence and 80% power for the minimum change worth detecting,
 *   adjusted for an uneven traffic split.
 * - A winner is only declared when the plan is met AND the interval for the difference excludes
 *   zero. Looking early is allowed, acting early is not: an early signal is labelled as such.
 */
import type { Experiment, ExperimentMetric, VariantResult } from "./contracts";

const Z95 = 1.959964;
const Z80 = 0.841621;

/** Standard normal CDF (Abramowitz–Stegun 7.1.26 erf approximation, error < 1.5e-7). */
export function normCdf(x: number) {
  const t = 1 / (1 + 0.3275911 * (Math.abs(x) / Math.SQRT2));
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

export const rateOf = (v: VariantResult) => (v.exposed > 0 ? v.converted / v.exposed : 0);

/** 95% Wilson interval for one rate, as fractions. */
export function wilson(v: VariantResult): [number, number] {
  const n = v.exposed;
  if (n === 0) return [0, 1];
  const p = v.converted / n;
  const z2 = Z95 * Z95;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (Z95 * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

export interface Comparison {
  rateA: number;
  rateB: number;
  ciA: [number, number];
  ciB: [number, number];
  /** B − A, in fractions. */
  diff: number;
  diffCi: [number, number];
  /** Relative change of B over A, or null when A is 0. */
  lift: number | null;
  pValue: number;
}

export function compare(a: VariantResult, b: VariantResult): Comparison {
  const pa = rateOf(a);
  const pb = rateOf(b);
  const se = Math.sqrt(
    (a.exposed ? (pa * (1 - pa)) / a.exposed : 0) + (b.exposed ? (pb * (1 - pb)) / b.exposed : 0),
  );
  const pooled = (a.converted + b.converted) / Math.max(1, a.exposed + b.exposed);
  const sePooled = Math.sqrt(
    pooled * (1 - pooled) * (1 / Math.max(1, a.exposed) + 1 / Math.max(1, b.exposed)),
  );
  const z = sePooled > 0 ? (pb - pa) / sePooled : 0;
  return {
    rateA: pa,
    rateB: pb,
    ciA: wilson(a),
    ciB: wilson(b),
    diff: pb - pa,
    diffCi: [pb - pa - Z95 * se, pb - pa + Z95 * se],
    lift: pa > 0 ? (pb - pa) / pa : null,
    pValue: sePooled > 0 ? 2 * (1 - normCdf(Math.abs(z))) : 1,
  };
}

/** Customers needed per variant for an even split (rates in percent, change in points). */
export function sampleSize(baselinePct: number, minDetectablePts: number) {
  const p1 = baselinePct / 100;
  const p2 = Math.min(0.999, p1 + minDetectablePts / 100);
  const pBar = (p1 + p2) / 2;
  const d = p2 - p1;
  const n =
    (Z95 * Math.sqrt(2 * pBar * (1 - pBar)) + Z80 * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2 /
    (d * d);
  return Math.ceil(n);
}

/** Needed per variant for the experiment's split (the smaller side needs more than half). */
export function planFor(e: Pick<Experiment, "plannedPerVariant" | "splitA">) {
  const n = e.plannedPerVariant;
  const a = e.splitA / 100;
  const b = 1 - a;
  // Same total variance as the even split: n(1/a + 1/b)/4 per side, scaled to the split.
  const total = (n * (1 / a + 1 / b)) / 2;
  return { a: Math.ceil(total * a), b: Math.ceil(total * b), total: Math.ceil(total) };
}

export type Verdict =
  | { kind: "not_started" }
  | { kind: "too_early"; minPerVariant: number }
  | { kind: "collecting"; progress: number; signal: boolean }
  | { kind: "winner"; variant: "a" | "b" }
  | { kind: "no_difference" }
  | { kind: "underpowered"; progress: number }
  | { kind: "stopped_early"; progress: number };

export const MIN_PER_VARIANT = 30;

export function verdict(e: Experiment): Verdict {
  if (!e.results || e.status === "draft") return { kind: "not_started" };
  const { a, b } = e.results;
  const plan = planFor(e);
  const progress = Math.min(1, Math.min(a.exposed / plan.a, b.exposed / plan.b));
  if (Math.min(a.exposed, b.exposed) < MIN_PER_VARIANT)
    return e.status === "running"
      ? { kind: "too_early", minPerVariant: MIN_PER_VARIANT }
      : { kind: "stopped_early", progress };
  const c = compare(a, b);
  const significant = c.diffCi[0] > 0 || c.diffCi[1] < 0;
  const met = progress >= 1;
  if (!met) {
    if (e.status === "running") return { kind: "collecting", progress, signal: significant };
    return e.status === "stopped"
      ? { kind: "stopped_early", progress }
      : { kind: "underpowered", progress };
  }
  if (significant) return { kind: "winner", variant: c.diff > 0 ? "b" : "a" };
  return { kind: "no_difference" };
}

export interface ExperimentOptions {
  campaigns: { id: string; name: string; status: string }[];
  rewards: { id: string; name: string; status: string }[];
  locations: { id: string; name: string }[];
}

/** Reasons an experiment can't start, in the order they should be fixed. */
export function startProblems(e: Experiment, o: ExperimentOptions): string[] {
  const out: string[] = [];
  const running = (id: string | null) =>
    ["active", "scheduled"].includes(o.campaigns.find((c) => c.id === id)?.status ?? "");
  if (e.kind === "campaign") {
    for (const [k, v] of [
      ["A", e.a],
      ["B", e.b],
    ] as const)
      if (!running(v.refId))
        out.push(
          `Variant ${k}: ${o.campaigns.find((c) => c.id === v.refId)?.name ?? "the campaign"} isn’t running or scheduled.`,
        );
  } else if (!running(e.campaignId)) {
    out.push(
      `${o.campaigns.find((c) => c.id === e.campaignId)?.name ?? "The campaign"} isn’t running or scheduled, so nobody would see either variant.`,
    );
  }
  if (e.kind === "offer")
    for (const [k, v] of [
      ["A", e.a],
      ["B", e.b],
    ] as const) {
      const r = o.rewards.find((x) => x.id === v.refId);
      if (!r || r.status !== "active")
        out.push(
          `Variant ${k}: ${r?.name ?? "the reward"} is ${r?.status ?? "missing"}. Activate it first.`,
        );
    }
  return out;
}

export const METRIC_LABEL: Record<ExperimentMetric, { label: string; help: string }> = {
  join_rate: {
    label: "Join rate",
    help: "Of those who saw it, the share who joined the campaign.",
  },
  verified_visit_rate: {
    label: "Second verified visit",
    help: "Of those who saw it, the share with another verified visit during the test.",
  },
  claim_rate: {
    label: "Claim rate",
    help: "Of those offered the reward, the share who claimed it.",
  },
  redemption_rate: {
    label: "Redemption rate",
    help: "Of those offered the reward, the share who redeemed it.",
  },
};
