/*
 * DEMO MODE — AI Intelligence. No AI model runs in demo mode.
 *
 * Recommendations, the performance summary, the growth plan and the assistant's answers are
 * put together by fixed rules from the same demo figures the Analytics, Campaigns, Locations,
 * Rewards and Customers pages show, so every number cited can be checked on those pages.
 * Customer-level details are never used in an answer: only counts.
 */
import type {
  AnalyticsFilters,
  AnalyticsStat,
  AssistantAnswer,
  Availability,
  GrowthPlanGoal,
  MetricReference,
  PerformanceSummary,
  Recommendation,
} from "./contracts";
import { DEMO_ORGS } from "./demo";
import { demoAnalytics } from "./demo-analytics";
import { demoCustomers, STAFF_NAME } from "./demo-customers";
import { DEMO_NOW } from "./demo-rewards";
import { recordDemoAudit } from "./demo-settings";

const n = (v: number) => v.toLocaleString("en-IN");
const pctTxt = (v: number | null) => (v === null ? "—" : `${n(v)}%`);

/** Demo "now": the demo's fixed today, a second later for each write so order is kept. */
let clock = DEMO_NOW;
const now = () => new Date((clock += 1000)).toISOString();

function filters(businessId: string): AnalyticsFilters {
  return {
    range: "30d",
    campaignId: "all",
    businessId,
    locationId: "all",
    segment: "all",
    channel: "all",
  };
}

function scopeLabel(orgId: string, businessId: string) {
  const org = DEMO_ORGS.find((o) => o.id === orgId);
  const name = org?.businesses.find((b) => b.id === businessId)?.name ?? "All";
  return `Last 30 days · ${name}`;
}

const ref = (
  label: string,
  value: string,
  href: string,
  availability: Availability = "measured",
): MetricReference => ({ label, value, href, availability });

const statRef = (s: AnalyticsStat | undefined, href: string): MetricReference =>
  ref(
    s?.label ?? "—",
    s?.value === null || s?.value === undefined
      ? "Not available"
      : s.unit === "percent"
        ? `${n(s.value)}%`
        : s.unit === "minutes"
          ? `${n(s.value)} min`
          : n(s.value),
    href,
    s?.availability ?? "unavailable",
  );

const A = (section: string) => `/dashboard/analytics?view=${section}`;

/** Everything the rules read, for one organisation and business. */
function facts(orgId: string, businessId: string) {
  const f = filters(businessId);
  const eng = demoAnalytics(orgId, "engagement", f);
  const acq = demoAnalytics(orgId, "acquisition", f);
  const camps = demoAnalytics(orgId, "campaigns", f);
  const locs = demoAnalytics(orgId, "locations", f);
  const ret = demoAnalytics(orgId, "retention", f);
  const jour = demoAnalytics(orgId, "journeys", f);
  const rew = demoAnalytics(orgId, "rewards", f);
  const customers = demoCustomers(orgId);
  const lapsed = customers.filter((c) => c.activity === "lapsed");
  const stat = (stats: AnalyticsStat[], key: string) => stats.find((s) => s.key === key);
  return {
    period: eng.period,
    eng,
    acq,
    camps,
    locs,
    ret,
    jour,
    rew,
    stat,
    customers: {
      total: customers.length,
      lapsed: lapsed.length,
      lapsedWhatsapp: lapsed.filter((c) => c.consent.whatsapp).length,
      lapsedAnyConsent: lapsed.filter((c) => c.consent.whatsapp || c.consent.sms || c.consent.email)
        .length,
      membersNearTier: customers.filter(
        (c) => c.activity !== "lapsed" && c.loyalty && c.loyalty.balance > 0,
      ).length,
    },
  };
}
type Facts = ReturnType<typeof facts>;

/* ---------- Recommendations ---------- */

type Draft = Omit<Recommendation, "id" | "approval" | "isExample" | "analysisPeriod">;

function ruleRecommendations(x: Facts): Draft[] {
  const out: Draft[] = [];
  const returned = x.stat(x.jour.stats, "returned");
  const week4 = x.stat(x.ret.stats, "week4");
  if (returned?.value !== null && returned?.value !== undefined && returned.value < 60) {
    out.push({
      kind: "repeat_visits",
      title: `${100 - returned.value}% of first-time visitors haven’t come back for a second visit`,
      evidence: [
        { label: "Came back for a second visit", value: `${returned.value}%` },
        { label: "Still active after 4 weeks", value: pctTxt(week4?.value ?? null) },
      ],
      objective: "Raise the share of people who make a second verified visit",
      suggestedAction:
        "Run a Digital Passport that gives a reward for a second verified visit within 14 days.",
      priority: "high",
      section: "retention",
    });
  }

  if (x.customers.lapsedWhatsapp >= 10) {
    out.push({
      kind: "reengage_inactive",
      title: `${n(x.customers.lapsed)} customers haven’t been back in 21 days`,
      evidence: [
        { label: "Lapsed customers", value: n(x.customers.lapsed) },
        { label: "Lapsed and agreed to WhatsApp", value: n(x.customers.lapsedWhatsapp) },
      ],
      objective: "Win back lapsed customers who agreed to hear from you",
      suggestedAction: `Send an approved WhatsApp offer to the ${n(x.customers.lapsedWhatsapp)} lapsed customers who opted in to WhatsApp. Nobody else is messaged.`,
      priority: "medium",
      section: "retention",
    });
  }

  // Campaigns with no verified actions at all are flagged in the campaign tips instead.
  const running = x.camps.rows.filter(
    (r) => r.participants >= 100 && r.conversion !== null && r.verified > 0,
  );
  const best = [...running].sort((a, b) => (b.conversion ?? 0) - (a.conversion ?? 0))[0];
  const worst = [...running].sort((a, b) => (a.conversion ?? 0) - (b.conversion ?? 0))[0];
  if (
    best &&
    worst &&
    best.id !== worst.id &&
    (worst.conversion ?? 0) < (best.conversion ?? 0) / 1.5
  ) {
    out.push({
      kind: "campaign_conversion",
      title: `${worst.name} converts ${worst.conversion}% of participants, against ${best.conversion}% for ${best.name}`,
      evidence: [
        { label: `${worst.name} conversion`, value: `${worst.conversion}%` },
        { label: `${best.name} conversion`, value: `${best.conversion}%` },
      ],
      objective: `Lift verified actions in ${worst.name}`,
      suggestedAction: `Add a staff-verified checkpoint with an instant reward to ${worst.name}, as ${best.name} does.`,
      priority: "medium",
      section: "campaigns",
    });
  }

  const visited = x.locs.rows.filter((r) => r.verified !== null && r.verified > 0);
  if (visited.length >= 2) {
    const top = visited[0];
    const low = visited[visited.length - 1];
    const ratio = Math.round(((top.verified ?? 0) / (low.verified ?? 1)) * 10) / 10;
    if (ratio >= 1.5) {
      out.push({
        kind: "top_locations",
        title: `${top.name} gets ${ratio}× the verified visits of ${low.name}`,
        evidence: [
          { label: `${top.name} verified visits`, value: n(top.verified ?? 0) },
          { label: `${low.name} verified visits`, value: n(low.verified ?? 0) },
        ],
        objective: `Bring more people to ${low.name}`,
        suggestedAction: `Make ${low.name} a bonus checkpoint in your busiest campaign so visitors at ${top.name} are sent on to it.`,
        priority: "low",
        section: "locations",
      });
    }
  }

  const slow = x.rew.top
    .filter((r) => r.claimed >= 20)
    .map((r) => ({ ...r, rate: Math.round((r.redeemed / r.claimed) * 100) }))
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

interface Store {
  recs: Recommendation[];
  answers: AssistantAnswer[];
  seq: number;
}
const stores: Record<string, Store> = {};

function store(orgId: string): Store {
  if (!stores[orgId]) {
    const x = facts(orgId, "all");
    const created = new Date(DEMO_NOW - 2 * 86_400_000).toISOString();
    stores[orgId] = {
      seq: 0,
      answers: [],
      recs: ruleRecommendations(x).map((d, i) => ({
        ...d,
        id: `rec-${orgId}-${i + 1}`,
        approval: "pending",
        isExample: false,
        origin: "analysis",
        createdAt: created,
        decision: null,
        analysisPeriod: x.period,
      })),
    };
  }
  return stores[orgId];
}

export function demoRecommendationsFor(orgId: string): Recommendation[] {
  return structuredClone(store(orgId).recs);
}

export function decideDemoRecommendation(
  orgId: string,
  id: string,
  decision: "approved" | "dismissed",
): Recommendation {
  const r = store(orgId).recs.find((x) => x.id === id);
  if (!r) throw new Error("Recommendation not found");
  if (r.approval !== "pending") throw new Error(`Already ${r.approval}`);
  r.approval = decision;
  r.decision = { by: STAFF_NAME, at: now() };
  recordDemoAudit(orgId, {
    action: `recommendation.${decision}`,
    category: "intelligence",
    summary: `${decision === "approved" ? "Approved" : "Dismissed"} the recommendation “${r.title}”`,
    target: { type: "recommendation", id: r.id, name: r.title },
  });
  return structuredClone(r);
}

/* ---------- Performance summary ---------- */

export function demoPerformanceSummary(orgId: string, businessId: string): PerformanceSummary {
  const x = facts(orgId, businessId);
  const engagements = x.stat(x.eng.stats, "engagements");
  const active = x.stat(x.eng.stats, "active");
  const newC = x.stat(x.acq.stats, "new");
  const returning = x.stat(x.ret.stats, "returning");
  const redemption = x.stat(x.rew.stats, "rate");
  const change = (s: AnalyticsStat | undefined) =>
    s?.value != null && s.previous ? ((s.value - s.previous) / s.previous) * 100 : null;
  const tone = (c: number | null) =>
    c === null || Math.abs(c) < 1 ? "neutral" : c > 0 ? "good" : "bad";
  const moved = (c: number | null) =>
    c === null
      ? "with no earlier period to compare"
      : Math.abs(c) < 1
        ? "about the same as the previous 30 days"
        : `${c > 0 ? "up" : "down"} ${Math.abs(c).toFixed(1)}% on the previous 30 days`;

  const topCampaign = [...x.camps.rows].sort((a, b) => b.engagements - a.engagements)[0];
  const engChange = change(engagements);
  const headline = topCampaign
    ? `Engagement is ${moved(engChange)}. ${topCampaign.name} brought in the most activity.`
    : `Engagement is ${moved(engChange)}. No campaigns ran in this period.`;

  const busiest = [...x.eng.heatmap].sort((a, b) => b.count - a.count)[0];
  const DAY = ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"];
  const topChannel = [...x.acq.byChannel].sort((a, b) => b.customers - a.customers)[0];
  const channelTotal = x.acq.byChannel.reduce((a, c) => a + c.customers, 0) || 1;
  const dropped = x.jour.paths
    .filter((p) => p.steps.includes("No further action"))
    .reduce((a, p) => a + p.customers, 0);
  const pathTotal = x.jour.paths.reduce((a, p) => a + p.customers, 0) || 1;
  const sameDay = x.jour.timeToReturn.find((b) => b.bucket === "Same day")?.customers ?? 0;
  const returners = x.jour.timeToReturn
    .filter((b) => !b.bucket.startsWith("Didn"))
    .reduce((a, b) => a + b.customers, 0);
  const CHANNEL: Record<string, string> = {
    qr: "QR scans",
    whatsapp: "WhatsApp",
    web: "web links",
    referral: "referrals",
    staff: "staff sign-ups",
  };

  const campaignTips: PerformanceSummary["campaignTips"] = x.camps.rows.map((r) => {
    const c = { id: r.id, name: r.name };
    const href = A("campaigns");
    if (!r.verified)
      return {
        campaign: c,
        finding: "No verified actions in the period.",
        suggestion:
          "Add a staff-verified step or a checkpoint so you can tell who actually took part.",
        ref: ref("Verified actions", "0", href),
      };
    if ((r.conversion ?? 0) < 25)
      return {
        campaign: c,
        finding: `${r.conversion}% of participants completed a verified action.`,
        suggestion: "Put a small reward on the first verified visit to shorten the path.",
        ref: ref("Conversion", `${r.conversion}%`, href),
      };
    return {
      campaign: c,
      finding: `${r.conversion}% of participants completed a verified action.`,
      suggestion: r.costPerVerified
        ? `Converting well at about ₹${n(r.costPerVerified)} per verified action. Keep it running.`
        : "Converting well. Keep it running.",
      ref: ref("Conversion", `${r.conversion}%`, href),
    };
  });

  return {
    period: x.period,
    scope: scopeLabel(orgId, businessId),
    headline,
    highlights: [
      {
        text: `${n(engagements?.value ?? 0)} engagements from ${n(active?.value ?? 0)} active customers, ${moved(engChange)}.`,
        tone: tone(engChange),
        ref: statRef(engagements, A("engagement")),
      },
      {
        text: `${n(newC?.value ?? 0)} new customers, ${moved(change(newC))}.`,
        tone: tone(change(newC)),
        ref: statRef(newC, A("acquisition")),
      },
      {
        text: `${pctTxt(returning?.value ?? null)} of active customers had been before.`,
        tone: "neutral",
        ref: statRef(returning, A("retention")),
      },
      {
        text: `${pctTxt(redemption?.value ?? null)} of reward claims that closed in the period were redeemed rather than left to expire.`,
        tone: (redemption?.value ?? 0) >= 80 ? "good" : "bad",
        ref: statRef(redemption, A("rewards")),
      },
    ],
    behaviour: [
      ...(busiest
        ? [
            {
              title: `Busiest on ${DAY[busiest.day]} around ${busiest.hour}:00`,
              detail:
                "That’s when the most visits are verified. Staff the counters and time messages for just before.",
              ref: ref("Verified actions in that hour", n(busiest.count), A("engagement")),
            },
          ]
        : []),
      ...(topChannel
        ? [
            {
              title: `Most new customers come from ${CHANNEL[topChannel.channel]}`,
              detail: `${Math.round((topChannel.customers / channelTotal) * 100)}% of new customers found you this way.`,
              ref: ref(
                `New customers via ${CHANNEL[topChannel.channel]}`,
                n(topChannel.customers),
                A("acquisition"),
                topChannel.availability,
              ),
            },
          ]
        : []),
      {
        title: `${Math.round((dropped / pathTotal) * 100)}% stop after joining`,
        detail:
          "They join a campaign and do nothing else. A reward on the first visit gives them a reason to come in.",
        ref: ref("Joined, then no further action", n(dropped), A("journeys")),
      },
      {
        title: `${Math.round((sameDay / (returners || 1)) * 100)}% of returning customers come back the same day`,
        detail: "Multi-stop campaigns keep people moving between places on one trip.",
        ref: ref("Came back the same day", n(sameDay), A("journeys")),
      },
    ],
    campaignTips,
  };
}

/* ---------- Growth plan ---------- */

export function demoGrowthPlan(orgId: string): GrowthPlanGoal[] {
  const recs = store(orgId).recs.filter((r) => r.approval !== "dismissed");
  const x = facts(orgId, "all");
  const goals: GrowthPlanGoal[] = [];
  for (const r of recs) {
    const base = { id: `goal-${r.id}`, recommendationIds: [r.id] };
    switch (r.kind) {
      case "repeat_visits": {
        const v = x.stat(x.jour.stats, "returned")?.value ?? 0;
        goals.push({
          ...base,
          horizon: "30",
          objective: "More second visits",
          metric: "Came back for a second visit",
          baseline: `${v}%`,
          target: `${v + 6}%`,
        });
        break;
      }
      case "reengage_inactive":
        goals.push({
          ...base,
          horizon: "30",
          objective: "Win back lapsed customers",
          metric: "Lapsed customers",
          baseline: n(x.customers.lapsed),
          target: n(Math.round(x.customers.lapsed * 0.8)),
        });
        break;
      case "campaign_conversion": {
        const v = Number(r.evidence[0]?.value.replace("%", "")) || 0;
        goals.push({
          ...base,
          horizon: "60",
          objective: r.objective,
          metric: r.evidence[0]?.label ?? "Conversion",
          baseline: `${v}%`,
          target: `${Math.round(v + 5)}%`,
        });
        break;
      }
      case "top_locations": {
        const v = Number(r.evidence[1]?.value.replace(/,/g, "")) || 0;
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
      default: {
        const claimed = Number(r.evidence[0]?.value.replace(/,/g, "")) || 0;
        const redeemed = Number(r.evidence[1]?.value.replace(/,/g, "")) || 0;
        const rate = claimed ? Math.round((redeemed / claimed) * 100) : 0;
        goals.push({
          ...base,
          horizon: "90",
          objective: r.objective,
          metric: "Share of claims redeemed",
          baseline: `${rate}%`,
          target: `${Math.min(95, rate + 15)}%`,
        });
      }
    }
  }
  return goals;
}

/* ---------- Assistant ---------- */

export const SUGGESTED_QUESTIONS = [
  "How can I increase repeat customers?",
  "Which campaign is performing best?",
  "Which customers should receive a new offer?",
  "Which store location generates the most engagement?",
];

type Built = Pick<AssistantAnswer, "paragraphs" | "references" | "proposal" | "unanswered">;

function answerFor(q: string, x: Facts, orgId: string): Built {
  const t = q.toLowerCase();
  const recFor = (kind: Recommendation["kind"]) =>
    ruleRecommendations(x).find((r) => r.kind === kind);
  const proposalFrom = (kind: Recommendation["kind"]) => {
    const r = recFor(kind);
    return r
      ? {
          kind,
          title: r.title,
          objective: r.objective,
          suggestedAction: r.suggestedAction,
          priority: r.priority,
        }
      : null;
  };

  if (/revenue|sales|profit|income|spend per customer|basket|money/.test(t)) {
    return {
      unanswered: true,
      paragraphs: [
        "I can’t answer that. Engage OS doesn’t record purchase amounts, so there’s no sales or revenue data to work from.",
        "Connecting a POS integration would let me answer questions about spend. Until then I can tell you about visits, campaigns, customers and rewards.",
      ],
      references: [ref("Purchases", "Not available", "/dashboard/integrations", "unavailable")],
      proposal: null,
    };
  }

  if (
    /(which|who|what) (customers|people)|new offer|send .*offer|win back|lapsed|inactive|target/.test(
      t,
    )
  ) {
    const c = x.customers;
    return {
      unanswered: false,
      paragraphs: [
        `The clearest group is lapsed customers: ${n(c.lapsed)} people haven’t done anything in the last 21 days.`,
        `Only ${n(c.lapsedWhatsapp)} of them agreed to WhatsApp messages (${n(c.lapsedAnyConsent)} agreed to at least one channel), so an offer can only go to those people. Everyone else is left alone.`,
        `A second group worth an offer is loyalty members who still have points to spend: ${n(c.membersNearTier)} are active with a balance. A reward they can claim with points they already hold is a cheap reason to visit.`,
        "I only see counts here, never names or contact details. You choose the audience when you build the campaign.",
      ],
      references: [
        ref("Lapsed customers", n(c.lapsed), "/dashboard/customers"),
        ref("Lapsed and agreed to WhatsApp", n(c.lapsedWhatsapp), "/dashboard/customers"),
        ref("Active members with points", n(c.membersNearTier), "/dashboard/loyalty"),
      ],
      proposal: proposalFrom("reengage_inactive"),
    };
  }

  if (/repeat|return|come back|coming back|retention|retain|loyal/.test(t)) {
    const returned = x.stat(x.jour.stats, "returned");
    const returning = x.stat(x.ret.stats, "returning");
    const week4 = x.stat(x.ret.stats, "week4");
    const w1 = x.ret.cohorts[0]?.retained[1];
    return {
      unanswered: false,
      paragraphs: [
        `${pctTxt(returning?.value ?? null)} of your active customers had been before. The weak point is the second visit: only ${pctTxt(returned?.value ?? null)} of first-time visitors came back at all, and the biggest drop is in the first week${w1 != null ? ` (about ${w1}% are still active in week 1)` : ""}.`,
        "Three things tend to help: a reward for the second verified visit within 14 days, a loyalty tier that’s reachable in two or three visits, and a reminder to people who opted in a few days after their first visit.",
        `By week 4 about ${pctTxt(week4?.value ?? null)} of a cohort is still active, so anything that lifts week 1 carries through.`,
      ],
      references: [
        statRef(returning, A("retention")),
        statRef(returned, A("journeys")),
        statRef(week4, A("retention")),
      ],
      proposal: proposalFrom("repeat_visits"),
    };
  }

  if (/campaign/.test(t)) {
    const rows = x.camps.rows.filter((r) => r.participants > 0);
    if (rows.length === 0)
      return {
        unanswered: true,
        paragraphs: ["No campaigns ran in the last 30 days, so there’s nothing to compare."],
        references: [ref("Campaigns that ran", "0", A("campaigns"))],
        proposal: null,
      };
    const byConv = [...rows].sort((a, b) => (b.conversion ?? 0) - (a.conversion ?? 0));
    const byReach = [...rows].sort((a, b) => b.participants - a.participants);
    const best = byConv[0];
    const worst = byConv[byConv.length - 1];
    return {
      unanswered: false,
      paragraphs: [
        `${best.name} is performing best: ${best.conversion}% of its ${n(best.participants)} participants completed a verified action${best.costPerVerified ? `, at about ₹${n(best.costPerVerified)} of budget per verified action` : ""}.`,
        byReach[0].id !== best.id
          ? `${byReach[0].name} reached the most people (${n(byReach[0].participants)}), but converted fewer of them (${byReach[0].conversion}%).`
          : `It also reached the most people of any campaign.`,
        worst.id !== best.id
          ? `${worst.name} is the weakest at ${worst.conversion ?? 0}%. Adding a verified step with an instant reward is the usual fix.`
          : "",
        "Spend per verified action is an estimate: budgets are spread evenly over each campaign’s dates.",
      ].filter(Boolean),
      references: [
        ref(`${best.name} conversion`, `${best.conversion}%`, A("campaigns")),
        ref(`${byReach[0].name} participants`, n(byReach[0].participants), A("campaigns")),
        ...(best.costPerVerified
          ? [
              ref(
                "Spend per verified action",
                `₹${n(best.costPerVerified)}`,
                A("campaigns"),
                "estimated",
              ),
            ]
          : []),
      ],
      proposal: proposalFrom("campaign_conversion"),
    };
  }

  if (/location|store|branch|shop|outlet|merchant|where/.test(t)) {
    const rows = x.locs.rows.filter((r) => r.verified !== null);
    if (rows.length === 0)
      return {
        unanswered: true,
        paragraphs: ["None of your locations can verify visits yet, so I can’t compare them."],
        references: [ref("Locations with verified visits", "0", A("locations"))],
        proposal: null,
      };
    const top = rows[0];
    const total = rows.reduce((a, r) => a + (r.verified ?? 0), 0) || 1;
    const loyal = [...rows].sort((a, b) => (b.repeatRate ?? 0) - (a.repeatRate ?? 0))[0];
    return {
      unanswered: false,
      paragraphs: [
        `${top.name} generates the most engagement: ${n(top.verified ?? 0)} verified visits from ${n(top.scans ?? 0)} QR scans, ${Math.round(((top.verified ?? 0) / total) * 100)}% of all verified visits.`,
        loyal.id !== top.id
          ? `${loyal.name} is smaller but brings people back more often: an estimated ${loyal.repeatRate}% came back, against ${top.repeatRate}% at ${top.name}.`
          : `It also has the highest estimated return rate (${top.repeatRate}%).`,
        rows.length > 1
          ? `${rows[rows.length - 1].name} is the quietest. Linking it to ${top.name} in a campaign is a cheap way to share the footfall.`
          : "",
      ].filter(Boolean),
      references: [
        ref(`${top.name} verified visits`, n(top.verified ?? 0), A("locations")),
        ref(`${loyal.name} came back`, `${loyal.repeatRate}%`, A("locations"), "estimated"),
      ],
      proposal: proposalFrom("top_locations"),
    };
  }

  if (/reward|redeem|redemption|voucher|gift/.test(t)) {
    const claims = x.stat(x.rew.stats, "claims");
    const rate = x.stat(x.rew.stats, "rate");
    const top = x.rew.top[0];
    return {
      unanswered: false,
      paragraphs: [
        `${n(claims?.value ?? 0)} rewards were claimed in the last 30 days, and ${pctTxt(rate?.value ?? null)} of claims that closed were redeemed rather than expiring.`,
        top ? `“${top.name}” is the most claimed (${n(top.claimed)}).` : "",
        "I can’t tell you how many extra visits rewards caused. That needs a holdout group, which an A/B experiment would give you.",
      ].filter(Boolean),
      references: [statRef(claims, A("rewards")), statRef(rate, A("rewards"))],
      proposal: proposalFrom("reward_distribution"),
    };
  }

  if (/when|busiest|busy|peak|time of day|which day|hour/.test(t)) {
    const busiest = [...x.eng.heatmap].sort((a, b) => b.count - a.count)[0];
    const DAY = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    return {
      unanswered: false,
      paragraphs: [
        busiest
          ? `Your busiest hour is ${DAY[busiest.day]} around ${busiest.hour}:00, with ${n(busiest.count)} verified actions in the last 30 days. Weekends are busier overall.`
          : "There’s no verified activity in the period.",
        "Messages work best sent shortly before a busy period, to people who opted in.",
      ],
      references: busiest
        ? [ref("Verified actions in busiest hour", n(busiest.count), A("engagement"))]
        : [],
      proposal: null,
    };
  }

  if (/sponsor/.test(t)) {
    return {
      unanswered: false,
      paragraphs: [
        "Sponsor results are on the Sponsors tab of Analytics, one row per sponsor, with counts under 10 hidden for privacy.",
        "Impressions are only counted for placements in the app. Posters, banners and big screens can’t be measured.",
      ],
      references: [ref("Sponsor analytics", "Open", A("sponsors"))],
      proposal: null,
    };
  }

  void orgId;
  return {
    unanswered: true,
    paragraphs: [
      "I couldn’t match that to the data I have. I can answer questions about repeat customers, campaign performance, which customers to send an offer to, locations, rewards and busy times.",
      "I won’t guess: if a figure isn’t tracked, I’ll say so.",
    ],
    references: [],
    proposal: null,
  };
}

export function demoAsk(orgId: string, businessId: string, question: string): AssistantAnswer {
  const s = store(orgId);
  const built = answerFor(question, facts(orgId, businessId), orgId);
  // Don't propose something that's already waiting or approved: point at it instead.
  const open = built.proposal
    ? s.recs.find((r) => r.kind === built.proposal!.kind && r.approval !== "dismissed")
    : undefined;
  const a: AssistantAnswer = {
    id: `ans-${orgId}-${++s.seq}`,
    question: question.trim(),
    askedAt: now(),
    scope: scopeLabel(orgId, businessId),
    recommendationId: open?.id ?? null,
    alreadyOpen: !!open,
    ...built,
  };
  s.answers.unshift(a);
  return structuredClone(a);
}

export function demoAnswers(orgId: string): AssistantAnswer[] {
  return structuredClone(store(orgId).answers);
}

/** Turns an answer's proposal into a pending recommendation. It runs nothing. */
export function sendDemoProposal(orgId: string, answerId: string): Recommendation {
  const s = store(orgId);
  const a = s.answers.find((x) => x.id === answerId);
  if (!a?.proposal) throw new Error("This answer has no proposal");
  if (a.recommendationId) throw new Error("Already sent for approval");
  const x = facts(orgId, "all");
  const draft = ruleRecommendations(x).find((r) => r.kind === a.proposal!.kind);
  const rec: Recommendation = {
    kind: a.proposal.kind,
    title: a.proposal.title,
    objective: a.proposal.objective,
    suggestedAction: a.proposal.suggestedAction,
    priority: a.proposal.priority,
    evidence: draft?.evidence ?? [],
    section: draft?.section,
    id: `rec-${orgId}-q${s.seq}-${s.recs.length + 1}`,
    approval: "pending",
    isExample: false,
    origin: "assistant",
    createdAt: now(),
    decision: null,
    analysisPeriod: x.period,
  };
  s.recs.unshift(rec);
  a.recommendationId = rec.id;
  recordDemoAudit(orgId, {
    action: "recommendation.requested",
    category: "intelligence",
    summary: `Sent an assistant suggestion for approval: “${rec.title}”`,
    target: { type: "recommendation", id: rec.id, name: rec.title },
  });
  return structuredClone(rec);
}
