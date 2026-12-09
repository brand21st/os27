import { z } from "zod";

/**
 * Customer segments: saved, rule-based groups of an organization's customers. Rules come from a
 * closed list, so no admin-supplied code or SQL ever runs. The database evaluates the same rules
 * (`engage_segment_matches` in the phase 5 migration); keep the two in step.
 */

export const SEGMENT_MAX_RULES = 10;

const tag = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, "Tags use a-z, 0-9, '-' and '_'");

export const segmentConsentPurposes = [
  "marketing_email",
  "marketing_sms",
  "marketing_whatsapp",
  "analytics",
] as const;

export const SegmentRule = z.discriminatedUnion("field", [
  z.object({
    field: z.enum(["points_balance", "verified_visits", "campaigns_joined"]),
    op: z.enum(["gte", "lte"]),
    value: z.number().int().min(0).max(10_000_000),
  }),
  z.object({
    field: z.literal("has_tag"),
    op: z.enum(["is", "is_not"]),
    value: tag,
  }),
  z.object({
    field: z.literal("consent"),
    op: z.enum(["is", "is_not"]),
    value: z.enum(segmentConsentPurposes),
  }),
  z.object({
    field: z.literal("last_active_days"),
    /** `within`: active in the last N days. `not_within`: nothing in the last N days. */
    op: z.enum(["within", "not_within"]),
    value: z.number().int().min(1).max(3650),
  }),
]);
export type SegmentRule = z.infer<typeof SegmentRule>;

export const SegmentDefinition = z.object({
  match: z.enum(["all", "any"]),
  rules: z.array(SegmentRule).min(1, "Add at least one rule").max(SEGMENT_MAX_RULES),
});
export type SegmentDefinition = z.infer<typeof SegmentDefinition>;

/** What a segment can look at, across the whole organization (not one campaign). */
export interface CustomerProfile {
  pointsBalance: number;
  /** Verified visits in any of the organization's campaigns. */
  verifiedVisits: number;
  campaignsJoined: number;
  tags: string[];
  /** Consent purposes currently granted. */
  consents: string[];
  /** Last join or verified visit, ISO; null if never. */
  lastActiveAt: string | null;
}

const DAY = 86_400_000;

export function segmentRuleMatches(rule: SegmentRule, p: CustomerProfile, now: Date): boolean {
  switch (rule.field) {
    case "points_balance":
    case "verified_visits":
    case "campaigns_joined": {
      const v =
        rule.field === "points_balance"
          ? p.pointsBalance
          : rule.field === "verified_visits"
            ? p.verifiedVisits
            : p.campaignsJoined;
      return rule.op === "gte" ? v >= rule.value : v <= rule.value;
    }
    case "has_tag": {
      const has = p.tags.includes(rule.value);
      return rule.op === "is" ? has : !has;
    }
    case "consent": {
      const has = p.consents.includes(rule.value);
      return rule.op === "is" ? has : !has;
    }
    case "last_active_days": {
      const recent =
        p.lastActiveAt !== null && now.getTime() - Date.parse(p.lastActiveAt) <= rule.value * DAY;
      return rule.op === "within" ? recent : !recent;
    }
  }
}

export function segmentMatches(def: SegmentDefinition, p: CustomerProfile, now: Date): boolean {
  const results = def.rules.map((r) => segmentRuleMatches(r, p, now));
  return def.match === "all" ? results.every(Boolean) : results.some(Boolean);
}

const CONSENT_LABEL: Record<(typeof segmentConsentPurposes)[number], string> = {
  marketing_email: "email marketing",
  marketing_sms: "SMS marketing",
  marketing_whatsapp: "WhatsApp marketing",
  analytics: "analytics",
};

/** One rule in plain language, completing "Customers who …", e.g. "have at least 3 verified visits". */
export function describeSegmentRule(rule: SegmentRule): string {
  switch (rule.field) {
    case "points_balance":
      return `${rule.op === "gte" ? "have at least" : "have at most"} ${rule.value} points`;
    case "verified_visits":
      return `${rule.op === "gte" ? "have at least" : "have at most"} ${rule.value} verified visit${rule.value === 1 ? "" : "s"}`;
    case "campaigns_joined":
      return `joined ${rule.op === "gte" ? "at least" : "at most"} ${rule.value} campaign${rule.value === 1 ? "" : "s"}`;
    case "has_tag":
      return `${rule.op === "is" ? "are tagged" : "aren't tagged"} #${rule.value}`;
    case "consent":
      return `${rule.op === "is" ? "allow" : "don't allow"} ${CONSENT_LABEL[rule.value]}`;
    case "last_active_days":
      return rule.op === "within"
        ? `were active in the last ${rule.value} days`
        : `haven't been active for ${rule.value} days`;
  }
}

export function describeSegment(def: SegmentDefinition): string {
  const parts = def.rules.map(describeSegmentRule);
  return `Customers who ${parts.join(def.match === "all" ? " and " : " or ")}`;
}
