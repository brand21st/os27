/**
 * A/B tests: stable variant assignment and a plain-language comparison of results.
 * Nothing here predicts outcomes; the comparison says how sure the measured difference is.
 */

export const VARIANT_IDS = ["a", "b", "c", "d"] as const;
export type VariantId = (typeof VARIANT_IDS)[number];

/**
 * FNV-1a over the key, then the MurmurHash3 finalizer so similar keys (consecutive ids) spread
 * evenly, mapped to [0, 1). Stable across runs and machines.
 */
export function stableFraction(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 0x1_0000_0000;
}

/**
 * The variant for a subject (a customer). The same customer always gets the same variant for the
 * same test, so replays and re-entries don't move them.
 */
export function assignVariant(
  subject: string,
  testKey: string,
  weights: number[],
): { index: number; id: VariantId } {
  const total = weights.reduce((a, w) => a + Math.max(0, w), 0);
  const x = stableFraction(`${testKey}:${subject}`) * total;
  let acc = 0;
  for (let i = 0; i < weights.length; i++) {
    acc += Math.max(0, weights[i]!);
    if (x < acc) return { index: i, id: VARIANT_IDS[i]! };
  }
  const last = weights.length - 1;
  return { index: last, id: VARIANT_IDS[last]! };
}

export interface VariantResult {
  id: string;
  label: string;
  /** Journeys assigned to the variant. */
  entered: number;
  /** Of those, journeys that completed. */
  converted: number;
}

export type ComparisonConfidence = "insufficient" | "low" | "medium" | "high";

export interface VariantComparison {
  variants: (VariantResult & { rate: number })[];
  /** The variant with the highest completion rate, when there is enough data. */
  leaderId: string | null;
  /** Leader's rate minus the first variant's (the control), in percentage points. */
  differencePoints: number | null;
  /** Two-sided p-value of leader vs control (two-proportion z-test). */
  pValue: number | null;
  confidence: ComparisonConfidence;
  /** One or two plain sentences. Never states a guaranteed outcome. */
  message: string;
}

/** Each variant needs this many journeys, and the test this many completions, to compare. */
export const MIN_VARIANT_JOURNEYS = 30;
export const MIN_TOTAL_CONVERSIONS = 10;

/** Standard normal CDF (Abramowitz–Stegun 7.1.26 via erf). */
function normalCdf(z: number): number {
  const t = 1 / (1 + (0.3275911 * Math.abs(z)) / Math.SQRT2);
  const erf =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

const pct = (r: number) => `${Math.round(r * 100)}%`;

export function compareVariants(results: VariantResult[]): VariantComparison {
  const variants = results.map((v) => ({
    ...v,
    rate: v.entered > 0 ? v.converted / v.entered : 0,
  }));
  const none = (message: string): VariantComparison => ({
    variants,
    leaderId: null,
    differencePoints: null,
    pValue: null,
    confidence: "insufficient",
    message,
  });
  if (variants.length < 2) return none("An A/B test needs at least two variants.");
  const small = variants.filter((v) => v.entered < MIN_VARIANT_JOURNEYS);
  const conversions = variants.reduce((a, v) => a + v.converted, 0);
  if (small.length > 0 || conversions < MIN_TOTAL_CONVERSIONS) {
    return none(
      `Not enough data yet: each variant needs ${MIN_VARIANT_JOURNEYS} journeys and the test ${MIN_TOTAL_CONVERSIONS} completions before results mean much.`,
    );
  }

  const control = variants[0]!;
  const leader = variants.reduce((best, v) => (v.rate > best.rate ? v : best), control);
  if (leader === control) {
    // Compare the control with the best challenger instead.
    const challenger = variants.slice(1).reduce((best, v) => (v.rate > best.rate ? v : best));
    const p = twoSidedP(control, challenger);
    const confidence = confidenceOf(p);
    return {
      variants,
      leaderId: control.id,
      differencePoints: round1((control.rate - challenger.rate) * 100),
      pValue: p,
      confidence,
      message:
        confidence === "low"
          ? `${control.label} and ${challenger.label} perform about the same so far (${pct(control.rate)} vs ${pct(challenger.rate)} completed).`
          : `${control.label} completes more often than ${challenger.label} (${pct(control.rate)} vs ${pct(challenger.rate)}). ${CERTAINTY[confidence]}`,
    };
  }
  const p = twoSidedP(control, leader);
  const confidence = confidenceOf(p);
  return {
    variants,
    leaderId: leader.id,
    differencePoints: round1((leader.rate - control.rate) * 100),
    pValue: p,
    confidence,
    message:
      confidence === "low"
        ? `${leader.label} is ahead of ${control.label} (${pct(leader.rate)} vs ${pct(control.rate)} completed), but the difference could still be chance.`
        : `${leader.label} completes more often than ${control.label} (${pct(leader.rate)} vs ${pct(control.rate)}). ${CERTAINTY[confidence]}`,
  };
}

const CERTAINTY: Record<"medium" | "high", string> = {
  medium:
    "The difference is probably real, but not certain; keep the test running a little longer.",
  high: "The difference is very likely real, though future results can still differ.",
};

function twoSidedP(a: VariantResult & { rate: number }, b: VariantResult & { rate: number }) {
  const pooled = (a.converted + b.converted) / (a.entered + b.entered);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / a.entered + 1 / b.entered));
  if (se === 0) return 1;
  const z = (b.rate - a.rate) / se;
  return Math.min(1, Math.max(0, 2 * (1 - normalCdf(Math.abs(z)))));
}

function confidenceOf(p: number): Exclude<ComparisonConfidence, "insufficient"> {
  return p < 0.01 ? "high" : p < 0.05 ? "medium" : "low";
}

const round1 = (n: number) => Math.round(n * 10) / 10;
