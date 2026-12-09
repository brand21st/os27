import type { EvidenceItem, RecommendationKind } from "@engage/database";

/*
 * The fixed rules behind AI Intelligence. Everything here reads `Facts`, the counts returned by
 * public.engage_intelligence_facts, and nothing else, so every figure an answer or a
 * recommendation cites can be traced to one query. No customer-level data is ever involved.
 *
 * Mirrors the demo rules in apps/web/lib/dashboard/demo-intelligence.ts, with thresholds sized
 * for real organisations and links to pages that work in live mode.
 */

export interface PeriodTotals {
  newCustomers: number;
  joined: number;
  engagements: number;
  verified: number;
  rewardsClaimed: number;
  rewardsRedeemed: number;
}

export interface Facts {
  from: string;
  to: string;
  totals: { current: PeriodTotals; previous: PeriodTotals; hasPrevious: boolean };
  scans: number;
  customers: {
    total: number;
    active: number;
    returning: number;
    lapsed: number;
    lapsedWhatsapp: number;
    lapsedAnyConsent: number;
    activeWithPoints: number;
  };
  secondVisit: { firstTimers: number; returned: number };
  campaigns: { id: string; name: string; participants: number; verified: number }[];
  locations: {
    id: string;
    name: string;
    verified: number;
    visitors: number;
    repeat_visitors: number;
  }[];
  rewards: { id: string; name: string; claimed: number; redeemed: number }[];
  closedClaims: { redeemed: number; expired: number };
  busiest: { day: number; hour: number; count: number } | null;
}

export type Availability = "measured" | "estimated" | "unavailable";
export interface MetricReference {
  label: string;
  value: string;
  availability: Availability;
  href: string;
}

export interface RecommendationDraft {
  kind: RecommendationKind;
  title: string;
  evidence: EvidenceItem[];
  objective: string;
  suggestedAction: string;
  priority: "high" | "medium" | "low";
  section: string;
}

export interface Proposal {
  kind: RecommendationKind;
  title: string;
  objective: string;
  suggestedAction: string;
  priority: "high" | "medium" | "low";
}

export const TOPICS = [
  "revenue",
  "audience",
  "repeat",
  "campaigns",
  "locations",
  "rewards",
  "timing",
  "sponsors",
  "none",
] as const;
export type Topic = (typeof TOPICS)[number];

export interface BuiltAnswer {
  topic: Topic;
  paragraphs: string[];
  references: MetricReference[];
  proposal: Proposal | null;
  unanswered: boolean;
}

export const SCOPE_LABEL = "Last 30 days · Whole organisation";

/** Minimum sizes before a rule speaks up, so tiny samples don't drive advice. */
export const THRESHOLDS = {
  firstTimers: 10,
  lapsedWithConsent: 10,
  campaignParticipants: 20,
  locationVisits: 20,
  rewardClaims: 20,
} as const;

const PAGES = {
  overview: "/dashboard",
  campaigns: "/dashboard/campaigns",
  customers: "/dashboard/customers",
  locations: "/dashboard/locations",
  rewards: "/dashboard/rewards",
  loyalty: "/dashboard/loyalty",
  integrations: "/dashboard/integrations",
  sponsors: "/dashboard/sponsors",
} as const;

export const n = (v: number) => Math.round(v).toLocaleString("en-IN");
export const pct = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 100) : null;
const pctTxt = (v: number | null) => (v === null ? "not available" : `${v}%`);
const ref = (
  label: string,
  value: string,
  href: string,
  availability: Availability = "measured",
): MetricReference => ({ label, value, href, availability });

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const campaignHref = (id: string) => `${PAGES.campaigns}/${id}`;

const conversion = (c: Facts["campaigns"][number]) => pct(c.verified, c.participants);

/* ---------- Recommendations ---------- */

export function ruleRecommendations(f: Facts): RecommendationDraft[] {
  const out: RecommendationDraft[] = [];

  const sv = f.secondVisit;
  const returned = pct(sv.returned, sv.firstTimers);
  if (sv.firstTimers >= THRESHOLDS.firstTimers && returned !== null && returned < 60) {
    out.push({
      kind: "repeat_visits",
      title: `${100 - returned}% of first-time visitors haven’t come back for a second visit`,
      evidence: [
        { label: "First-time visitors in the last 60 days", value: n(sv.firstTimers) },
        { label: "Came back for a second visit", value: `${returned}%` },
      ],
      objective: "Raise the share of people who make a second verified visit",
      suggestedAction:
        "Run a Digital Passport that gives a reward for a second verified visit within 14 days.",
      priority: "high",
      section: "retention",
    });
  }

  const c = f.customers;
  if (c.lapsedWhatsapp >= THRESHOLDS.lapsedWithConsent) {
    out.push({
      kind: "reengage_inactive",
      title: `${n(c.lapsed)} customers haven’t been back in 21 days`,
      evidence: [
        { label: "Lapsed customers", value: n(c.lapsed) },
        { label: "Lapsed and agreed to WhatsApp", value: n(c.lapsedWhatsapp) },
      ],
      objective: "Win back lapsed customers who agreed to hear from you",
      suggestedAction: `Send an approved WhatsApp offer to the ${n(c.lapsedWhatsapp)} lapsed customers who opted in to WhatsApp. Nobody else is messaged.`,
      priority: "medium",
      section: "retention",
    });
  }

  const running = f.campaigns.filter(
    (r) => r.participants >= THRESHOLDS.campaignParticipants && r.verified > 0,
  );
  const byConv = [...running].sort((a, b) => (conversion(b) ?? 0) - (conversion(a) ?? 0));
  const best = byConv[0];
  const worst = byConv[byConv.length - 1];
  if (
    best &&
    worst &&
    best.id !== worst.id &&
    (conversion(worst) ?? 0) < (conversion(best) ?? 0) / 1.5
  ) {
    out.push({
      kind: "campaign_conversion",
      title: `${worst.name} converts ${conversion(worst)}% of participants, against ${conversion(best)}% for ${best.name}`,
      evidence: [
        { label: `${worst.name} conversion`, value: `${conversion(worst)}%` },
        { label: `${best.name} conversion`, value: `${conversion(best)}%` },
      ],
      objective: `Lift verified actions in ${worst.name}`,
      suggestedAction: `Add a staff-verified checkpoint with an instant reward to ${worst.name}, as ${best.name} does.`,
      priority: "medium",
      section: "campaigns",
    });
  }

  const visited = f.locations.filter((r) => r.verified > 0);
  if (visited.length >= 2) {
    const top = visited[0]!;
    const low = visited[visited.length - 1]!;
    const ratio = Math.round((top.verified / low.verified) * 10) / 10;
    if (top.verified >= THRESHOLDS.locationVisits && ratio >= 1.5) {
      out.push({
        kind: "top_locations",
        title: `${top.name} gets ${ratio}× the verified visits of ${low.name}`,
        evidence: [
          { label: `${top.name} verified visits`, value: n(top.verified) },
          { label: `${low.name} verified visits`, value: n(low.verified) },
        ],
        objective: `Bring more people to ${low.name}`,
        suggestedAction: `Make ${low.name} a bonus checkpoint in your busiest campaign so visitors at ${top.name} are sent on to it.`,
        priority: "low",
        section: "locations",
      });
    }
  }

  const slow = f.rewards
    .filter((r) => r.claimed >= THRESHOLDS.rewardClaims)
    .map((r) => ({ ...r, rate: pct(r.redeemed, r.claimed) ?? 0 }))
    .sort((a, b) => a.rate - b.rate)[0];
  if (slow && slow.rate < 80) {
    out.push({
      kind: "reward_distribution",
      title: `Only ${slow.rate}% of “${slow.name}” claims have been redeemed`,
      evidence: [
        { label: "Claimed in last 30 days", value: n(slow.claimed) },
        { label: "Redeemed so far", value: n(slow.redeemed) },
      ],
      objective: "Get claimed rewards into people’s hands before they expire",
      suggestedAction: `Remind people holding “${slow.name}” a few days before it expires, and add a pickup point at your busiest location.`,
      priority: "low",
      section: "rewards",
    });
  }
  return out;
}

/* ---------- Performance summary ---------- */

export interface PerformanceSummary {
  period: { from: string; to: string };
  scope: string;
  headline: string;
  highlights: { text: string; tone: "good" | "bad" | "neutral"; ref: MetricReference }[];
  behaviour: { title: string; detail: string; ref: MetricReference }[];
  campaignTips: {
    campaign: { id: string; name: string };
    finding: string;
    suggestion: string;
    ref: MetricReference;
  }[];
}

export function performanceSummary(f: Facts): PerformanceSummary {
  const { current: cur, previous: prev, hasPrevious } = f.totals;
  const change = (a: number, b: number) => (hasPrevious && b > 0 ? ((a - b) / b) * 100 : null);
  const tone = (c: number | null) =>
    c === null || Math.abs(c) < 1 ? "neutral" : c > 0 ? "good" : "bad";
  const moved = (c: number | null) =>
    c === null
      ? "with no earlier period to compare"
      : Math.abs(c) < 1
        ? "about the same as the previous 30 days"
        : `${c > 0 ? "up" : "down"} ${Math.abs(c).toFixed(1)}% on the previous 30 days`;

  const engChange = change(cur.engagements, prev.engagements);
  const top = f.campaigns[0];
  const headline = top
    ? `Engagement is ${moved(engChange)}. ${top.name} brought in the most people.`
    : `Engagement is ${moved(engChange)}. No campaign had new participants in this period.`;

  const returningShare = pct(f.customers.returning, f.customers.active);
  const closed = f.closedClaims.redeemed + f.closedClaims.expired;
  const redemption = pct(f.closedClaims.redeemed, closed);
  const newChange = change(cur.newCustomers, prev.newCustomers);

  const behaviour: PerformanceSummary["behaviour"] = [];
  if (f.busiest) {
    behaviour.push({
      title: `Busiest on ${DAYS[f.busiest.day]}s around ${f.busiest.hour}:00`,
      detail:
        "That’s when the most visits are verified. Staff the counters and time messages for just before.",
      ref: ref("Verified visits in that hour", n(f.busiest.count), PAGES.locations),
    });
  }
  const joined = f.campaigns.reduce((a, c) => a + c.participants, 0);
  const converted = f.campaigns.reduce((a, c) => a + c.verified, 0);
  if (joined > 0) {
    behaviour.push({
      title: `${pct(joined - converted, joined)}% stop after joining`,
      detail:
        "They join a campaign and don’t make a verified visit. A reward on the first visit gives them a reason to come in.",
      ref: ref("Joined, no verified visit yet", n(joined - converted), PAGES.campaigns),
    });
  }
  const sv = pct(f.secondVisit.returned, f.secondVisit.firstTimers);
  if (sv !== null) {
    behaviour.push({
      title: `${sv}% of first-time visitors came back`,
      detail:
        "Counted over the last 60 days, on a different day from the first visit. The first week matters most.",
      ref: ref("Came back for a second visit", `${sv}%`, PAGES.customers),
    });
  }

  const campaignTips: PerformanceSummary["campaignTips"] = f.campaigns.map((r) => {
    const campaign = { id: r.id, name: r.name };
    const href = campaignHref(r.id);
    const conv = conversion(r);
    if (!r.verified)
      return {
        campaign,
        finding: "No verified visits from people who joined in the period.",
        suggestion:
          "Add a staff-verified step or a checkpoint so you can tell who actually took part.",
        ref: ref("Verified visits", "0", href),
      };
    if ((conv ?? 0) < 25)
      return {
        campaign,
        finding: `${conv}% of participants made a verified visit.`,
        suggestion: "Put a small reward on the first verified visit to shorten the path.",
        ref: ref("Conversion", `${conv}%`, href),
      };
    return {
      campaign,
      finding: `${conv}% of participants made a verified visit.`,
      suggestion: "Converting well. Keep it running.",
      ref: ref("Conversion", `${conv}%`, href),
    };
  });

  return {
    period: { from: f.from, to: f.to },
    scope: SCOPE_LABEL,
    headline,
    highlights: [
      {
        text: `${n(cur.engagements)} engagements and ${n(cur.verified)} verified visits, ${moved(engChange)}.`,
        tone: tone(engChange),
        ref: ref("Engagements", n(cur.engagements), PAGES.overview),
      },
      {
        text: `${n(cur.newCustomers)} new customers, ${moved(newChange)}.`,
        tone: tone(newChange),
        ref: ref("New customers", n(cur.newCustomers), PAGES.overview),
      },
      {
        text:
          returningShare === null
            ? "No customers were active in the period."
            : `${returningShare}% of active customers had been before.`,
        tone: "neutral",
        ref: ref(
          "Returning customers",
          returningShare === null ? "Not available" : `${returningShare}%`,
          PAGES.customers,
          returningShare === null ? "unavailable" : "measured",
        ),
      },
      {
        text:
          redemption === null
            ? "No reward claims closed in the period."
            : `${redemption}% of reward claims that closed in the period were redeemed rather than left to expire.`,
        tone: redemption === null ? "neutral" : redemption >= 80 ? "good" : "bad",
        ref: ref(
          "Redemption rate",
          redemption === null ? "Not available" : `${redemption}%`,
          PAGES.rewards,
          redemption === null ? "unavailable" : "measured",
        ),
      },
    ],
    behaviour,
    campaignTips,
  };
}

/* ---------- Growth plan ---------- */

export interface GrowthPlanGoal {
  id: string;
  horizon: "30" | "60" | "90";
  objective: string;
  metric: string;
  baseline: string;
  target: string;
  recommendationIds: string[];
}

const num = (v: string | undefined) => Number((v ?? "").replace(/[,%]/g, "")) || 0;

/** One goal per open recommendation, measured against today's figures. Targets, not forecasts. */
export function growthPlan(
  recs: { id: string; kind: RecommendationKind; objective: string; evidence: EvidenceItem[] }[],
  f: Facts,
): GrowthPlanGoal[] {
  const goals: GrowthPlanGoal[] = [];
  const seen = new Set<RecommendationKind>();
  for (const r of recs) {
    if (seen.has(r.kind)) continue;
    seen.add(r.kind);
    const base = { id: `goal-${r.id}`, recommendationIds: [r.id] };
    switch (r.kind) {
      case "repeat_visits": {
        const v = pct(f.secondVisit.returned, f.secondVisit.firstTimers) ?? 0;
        goals.push({
          ...base,
          horizon: "30",
          objective: "More second visits",
          metric: "Came back for a second visit",
          baseline: `${v}%`,
          target: `${Math.min(100, v + 6)}%`,
        });
        break;
      }
      case "reengage_inactive":
        goals.push({
          ...base,
          horizon: "30",
          objective: "Win back lapsed customers",
          metric: "Lapsed customers",
          baseline: n(f.customers.lapsed),
          target: n(Math.round(f.customers.lapsed * 0.8)),
        });
        break;
      case "campaign_conversion": {
        const v = num(r.evidence[0]?.value);
        goals.push({
          ...base,
          horizon: "60",
          objective: r.objective,
          metric: r.evidence[0]?.label ?? "Conversion",
          baseline: `${v}%`,
          target: `${Math.min(100, Math.round(v + 5))}%`,
        });
        break;
      }
      case "top_locations": {
        const v = num(r.evidence[1]?.value);
        goals.push({
          ...base,
          horizon: "60",
          objective: r.objective,
          metric: r.evidence[1]?.label ?? "Verified visits",
          baseline: n(v),
          target: n(Math.round(v * 1.25)),
        });
        break;
      }
      case "reward_distribution": {
        const rate = pct(num(r.evidence[1]?.value), num(r.evidence[0]?.value)) ?? 0;
        goals.push({
          ...base,
          horizon: "90",
          objective: r.objective,
          metric: "Share of claims redeemed",
          baseline: `${rate}%`,
          target: `${Math.min(95, rate + 15)}%`,
        });
        break;
      }
      default:
        goals.push({
          ...base,
          horizon: "90",
          objective: r.objective,
          metric: r.evidence[0]?.label ?? "Progress",
          baseline: r.evidence[0]?.value ?? "—",
          target: "Set when you build the campaign",
        });
    }
  }
  return goals.sort((a, b) => Number(a.horizon) - Number(b.horizon));
}

/* ---------- Assistant ---------- */

const PATTERNS: [Topic, RegExp][] = [
  ["revenue", /revenue|sales|profit|income|spend per customer|basket|money|turnover/],
  [
    "audience",
    /(which|who|what) (customers|people)|new offer|send .*offer|win back|lapsed|inactive|target/,
  ],
  ["repeat", /repeat|return|come back|coming back|retention|retain|loyal/],
  ["campaigns", /campaign/],
  ["locations", /location|store|branch|shop|outlet|merchant|where/],
  ["rewards", /reward|redeem|redemption|voucher|gift/],
  ["timing", /when|busiest|busy|peak|time of day|which day|hour/],
  ["sponsors", /sponsor/],
];

/** The topic a question is about, by keywords. "none" when nothing matches. */
export function matchTopic(question: string): Topic {
  const t = question.toLowerCase();
  return PATTERNS.find(([, re]) => re.test(t))?.[0] ?? "none";
}

const PROPOSAL_KIND: Partial<Record<Topic, RecommendationKind>> = {
  audience: "reengage_inactive",
  repeat: "repeat_visits",
  campaigns: "campaign_conversion",
  locations: "top_locations",
  rewards: "reward_distribution",
};

export function proposalFor(topic: Topic, f: Facts): Proposal | null {
  const kind = PROPOSAL_KIND[topic];
  const r = kind ? ruleRecommendations(f).find((x) => x.kind === kind) : undefined;
  return r
    ? {
        kind: r.kind,
        title: r.title,
        objective: r.objective,
        suggestedAction: r.suggestedAction,
        priority: r.priority,
      }
    : null;
}

export function answerFor(topic: Topic, f: Facts): BuiltAnswer {
  const built = (
    paragraphs: string[],
    references: MetricReference[],
    unanswered = false,
  ): BuiltAnswer => ({
    topic,
    paragraphs: paragraphs.filter(Boolean),
    references,
    proposal: unanswered ? null : proposalFor(topic, f),
    unanswered,
  });

  switch (topic) {
    case "revenue":
      return built(
        [
          "I can’t answer that. Engage OS doesn’t record purchase amounts, so there’s no sales or revenue data to work from.",
          "Connecting a POS integration would let me answer questions about spend. Until then I can tell you about visits, campaigns, customers and rewards.",
        ],
        [ref("Purchases", "Not available", PAGES.integrations, "unavailable")],
        true,
      );

    case "audience": {
      const c = f.customers;
      if (c.total === 0)
        return built(
          ["You don’t have any customers yet, so there’s nobody to send an offer to."],
          [ref("Customers", "0", PAGES.customers)],
          true,
        );
      return built(
        [
          `The clearest group is lapsed customers: ${n(c.lapsed)} people haven’t done anything in the last 21 days.`,
          `Only ${n(c.lapsedWhatsapp)} of them agreed to WhatsApp messages (${n(c.lapsedAnyConsent)} agreed to at least one channel), so an offer can only go to those people. Everyone else is left alone.`,
          `A second group worth an offer is active customers who still have points to spend: ${n(c.activeWithPoints)} of them. A reward they can claim with points they already hold is a cheap reason to visit.`,
          "I only see counts here, never names or contact details. You choose the audience when you build the campaign.",
        ],
        [
          ref("Lapsed customers", n(c.lapsed), PAGES.customers),
          ref("Lapsed and agreed to WhatsApp", n(c.lapsedWhatsapp), PAGES.customers),
          ref("Active customers with points", n(c.activeWithPoints), PAGES.loyalty),
        ],
      );
    }

    case "repeat": {
      const sv = f.secondVisit;
      const returned = pct(sv.returned, sv.firstTimers);
      const returning = pct(f.customers.returning, f.customers.active);
      if (sv.firstTimers === 0 && f.customers.active === 0)
        return built(
          [
            "There were no verified visits or active customers in the period, so there’s nothing to measure yet.",
          ],
          [ref("Active customers", "0", PAGES.customers)],
          true,
        );
      return built(
        [
          `${pctTxt(returning)} of your active customers in the last 30 days had been before. The weak point is the second visit: of ${n(sv.firstTimers)} first-time visitors in the last 60 days, ${pctTxt(returned)} came back on another day.`,
          "Three things tend to help: a reward for the second verified visit within 14 days, a loyalty tier that’s reachable in two or three visits, and a reminder to people who opted in a few days after their first visit.",
        ],
        [
          ref(
            "Returning customers",
            returning === null ? "Not available" : `${returning}%`,
            PAGES.customers,
            returning === null ? "unavailable" : "measured",
          ),
          ref(
            "Came back for a second visit",
            returned === null ? "Not available" : `${returned}%`,
            PAGES.customers,
            returned === null ? "unavailable" : "measured",
          ),
        ],
      );
    }

    case "campaigns": {
      const rows = f.campaigns.filter((r) => r.participants > 0);
      if (rows.length === 0)
        return built(
          ["No campaign had new participants in the last 30 days, so there’s nothing to compare."],
          [ref("Campaigns with new participants", "0", PAGES.campaigns)],
          true,
        );
      const byConv = [...rows].sort((a, b) => (conversion(b) ?? 0) - (conversion(a) ?? 0));
      const best = byConv[0]!;
      const worst = byConv[byConv.length - 1]!;
      const reach = rows[0]!;
      return built(
        [
          `${best.name} is performing best: ${conversion(best)}% of the ${n(best.participants)} people who joined in the last 30 days made a verified visit.`,
          reach.id !== best.id
            ? `${reach.name} reached the most people (${n(reach.participants)}), but converted fewer of them (${conversion(reach)}%).`
            : "It also reached the most people of any campaign.",
          worst.id !== best.id
            ? `${worst.name} is the weakest at ${conversion(worst) ?? 0}%. Adding a verified step with an instant reward is the usual fix.`
            : "",
        ],
        [
          ref(`${best.name} conversion`, `${conversion(best)}%`, campaignHref(best.id)),
          ref(`${reach.name} participants`, n(reach.participants), campaignHref(reach.id)),
        ],
      );
    }

    case "locations": {
      const rows = f.locations.filter((r) => r.verified > 0);
      if (rows.length === 0)
        return built(
          [
            "None of your locations had a verified visit in the last 30 days, so I can’t compare them.",
          ],
          [ref("Locations with verified visits", "0", PAGES.locations)],
          true,
        );
      const top = rows[0]!;
      const total = rows.reduce((a, r) => a + r.verified, 0);
      const repeat = (r: (typeof rows)[number]) => pct(r.repeat_visitors, r.visitors) ?? 0;
      const loyal = [...rows].sort((a, b) => repeat(b) - repeat(a))[0]!;
      return built(
        [
          `${top.name} generates the most engagement: ${n(top.verified)} verified visits from ${n(top.visitors)} people, ${pct(top.verified, total)}% of all verified visits.`,
          loyal.id !== top.id
            ? `${loyal.name} is smaller but brings people back more often: ${repeat(loyal)}% of its visitors came on more than one day, against ${repeat(top)}% at ${top.name}.`
            : `It also has the highest share of visitors who came on more than one day (${repeat(top)}%).`,
          rows.length > 1
            ? `${rows[rows.length - 1]!.name} is the quietest. Linking it to ${top.name} in a campaign is a cheap way to share the footfall.`
            : "",
        ],
        [
          ref(`${top.name} verified visits`, n(top.verified), PAGES.locations),
          ref(`${loyal.name} came back`, `${repeat(loyal)}%`, PAGES.locations),
        ],
      );
    }

    case "rewards": {
      const claimed = f.totals.current.rewardsClaimed;
      const closed = f.closedClaims.redeemed + f.closedClaims.expired;
      const rate = pct(f.closedClaims.redeemed, closed);
      const top = f.rewards[0];
      return built(
        [
          `${n(claimed)} rewards were claimed in the last 30 days, and ${pctTxt(rate)} of claims that closed were redeemed rather than expiring.`,
          top ? `“${top.name}” is the most claimed (${n(top.claimed)}).` : "",
          "I can’t tell you how many extra visits rewards caused. That needs a holdout group, which an A/B experiment would give you.",
        ],
        [
          ref("Rewards claimed", n(claimed), PAGES.rewards),
          ref(
            "Redemption rate",
            rate === null ? "Not available" : `${rate}%`,
            PAGES.rewards,
            rate === null ? "unavailable" : "measured",
          ),
        ],
      );
    }

    case "timing": {
      const b = f.busiest;
      return built(
        [
          b
            ? `Your busiest hour is ${DAYS[b.day]} around ${b.hour}:00, with ${n(b.count)} verified visits in the last 30 days.`
            : "There were no verified visits in the period.",
          "Messages work best sent shortly before a busy period, to people who opted in.",
        ],
        b ? [ref("Verified visits in busiest hour", n(b.count), PAGES.locations)] : [],
        !b,
      );
    }

    case "sponsors":
      return built(
        [
          "Sponsor results are in each sponsor’s report, with small counts hidden for privacy.",
          "Impressions are only counted for placements in the app. Posters, banners and big screens can’t be measured.",
        ],
        [ref("Sponsor reports", "Open", PAGES.sponsors)],
      );

    default:
      return built(
        [
          "I couldn’t match that to the data I have. I can answer questions about repeat customers, campaign performance, which customers to send an offer to, locations, rewards and busy times.",
          "I won’t guess: if a figure isn’t tracked, I’ll say so.",
        ],
        [],
        true,
      );
  }
}

/* ---------- Grounding check for AI wording ---------- */

const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
const norm = (s: string) => s.replace(/,/g, "").replace(/\.0+$/, "");

/** Every number in `text`, normalised (commas dropped). */
export function numbersIn(text: string): string[] {
  return (text.match(NUMBER) ?? []).map(norm);
}

/**
 * True when every number in the AI's paragraphs also appears in the figures it was given (the
 * rule-based draft, the references or the question). Anything else is treated as invented.
 */
export function grounded(paragraphs: string[], allowedSources: string[]): boolean {
  const allowed = new Set(allowedSources.flatMap(numbersIn));
  return paragraphs.every((p) => numbersIn(p).every((x) => allowed.has(x)));
}
