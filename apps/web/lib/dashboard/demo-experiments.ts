/*
 * DEMO MODE — A/B experiments. Nothing is assigned to real customers.
 *
 * Seeded experiments use the demo organisation's real campaigns, rewards and locations. Their
 * results are fixed counts sized to fit the demo audience, chosen to show each outcome honestly:
 * a clear winner, no real difference, too early to tell, and a test that ended under-sized.
 * A newly started demo experiment starts at zero, because nobody has seen it yet.
 */
import type { Experiment, ExperimentInputParsed, VariantResult } from "./contracts";
import { demoCampaignList } from "./demo-campaigns";
import { STAFF_NAME } from "./demo-customers";
import { DEMO_NOW } from "./demo-rewards";
import { recordDemoAudit } from "./demo-settings";
import { type ExperimentOptions, sampleSize, startProblems } from "./experiment-stats";
import { demoNetworkSnapshot } from "./network-queries";
import { demoState } from "./reward-queries";

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString();
let clock = DEMO_NOW;
const now = () => (clock += 1000);

export function demoExperimentOptions(orgId: string): ExperimentOptions {
  return {
    campaigns: demoCampaignList().map((c) => ({ id: c.id, name: c.name, status: c.status })),
    rewards: demoState(orgId).rewards.map((r) => ({ id: r.id, name: r.name, status: r.status })),
    locations: demoNetworkSnapshot(orgId).locations.map((l) => ({ id: l.id, name: l.name })),
  };
}

const variant = (name: string, refId: string | null, headline = "", body = "") => ({
  name,
  refId,
  headline,
  body,
});

interface Seed extends ExperimentInputParsed {
  id: string;
  status: Experiment["status"];
  startDaysAgo: number | null;
  stopReason?: string;
  stoppedDaysAgo?: number;
  results: { a: VariantResult; b: VariantResult } | null;
}

function seeds(orgId: string): Seed[] {
  if (orgId === "demo-festival")
    return [
      {
        id: "ex-reward-pick",
        name: "Café discount or wallpaper pack?",
        kind: "offer",
        objective:
          "Find out which reward gets more treasure hunters to claim something after their first find.",
        campaignId: "c1",
        audience: { segment: "all", locationId: null },
        a: variant("₹50 café discount", "r-coffee"),
        b: variant("Wallpaper pack", "r-wallpaper"),
        splitA: 50,
        metric: "claim_rate",
        baselineRate: 12,
        minDetectable: 6,
        durationDays: 21,
        status: "completed",
        startDaysAgo: 30,
        results: { a: { exposed: 600, converted: 72 }, b: { exposed: 590, converted: 106 } },
      },
      {
        id: "ex-headline",
        name: "Scan & Win headline",
        kind: "message",
        objective:
          "See whether naming the prize in the headline gets more people to join after scanning.",
        campaignId: "c2",
        audience: { segment: "all", locationId: null },
        a: variant(
          "Current headline",
          null,
          "Scan, play and win this weekend",
          "Scan any festival QR code to enter.",
        ),
        b: variant(
          "Prize in headline",
          null,
          "Win a festival tote bag this weekend",
          "Scan any festival QR code to enter.",
        ),
        splitA: 50,
        metric: "join_rate",
        baselineRate: 40,
        minDetectable: 8,
        durationDays: 14,
        status: "completed",
        startDaysAgo: 20,
        results: { a: { exposed: 640, converted: 262 }, b: { exposed: 650, converted: 275 } },
      },
      {
        id: "ex-hunt-format",
        name: "Treasure hunt vs Scan & Win for newcomers",
        kind: "campaign",
        objective:
          "Learn which campaign brings first-time visitors back for a second verified visit.",
        campaignId: null,
        audience: { segment: "new", locationId: null },
        a: variant("Town Treasure Hunt", "c1"),
        b: variant("Scan & Win Weekend", "c2"),
        splitA: 50,
        metric: "verified_visit_rate",
        baselineRate: 30,
        minDetectable: 8,
        durationDays: 21,
        status: "running",
        startDaysAgo: 8,
        results: { a: { exposed: 212, converted: 59 }, b: { exposed: 205, converted: 74 } },
      },
      {
        id: "ex-lantern",
        name: "Lantern parade priority entry",
        kind: "offer",
        objective: "Check whether priority entry beats bonus points for getting rewards redeemed.",
        campaignId: "c1",
        audience: { segment: "active", locationId: null },
        a: variant("200 bonus points", "r-bonus"),
        b: variant("Priority entry", "r-priority"),
        splitA: 50,
        metric: "redemption_rate",
        baselineRate: 25,
        minDetectable: 8,
        durationDays: 14,
        status: "draft",
        startDaysAgo: null,
        results: null,
      },
    ];
  if (orgId === "demo-retail")
    return [
      {
        id: "ex-members-bag",
        name: "Members’ discount or free bag",
        kind: "offer",
        objective: "Which welcome reward gets more new members to redeem in store?",
        campaignId: "c2",
        audience: { segment: "new", locationId: "loc-main" },
        a: variant("15% members’ discount", "r-members"),
        b: variant("Reusable shopping bag", "r-bag"),
        splitA: 50,
        metric: "redemption_rate",
        baselineRate: 10,
        minDetectable: 5,
        durationDays: 21,
        status: "completed",
        startDaysAgo: 25,
        results: { a: { exposed: 312, converted: 34 }, b: { exposed: 305, converted: 44 } },
      },
      {
        id: "ex-feedback-copy",
        name: "Feedback Fridays invitation",
        kind: "message",
        objective: "See whether a shorter invitation gets more shoppers to join Feedback Fridays.",
        campaignId: "c7",
        audience: { segment: "active", locationId: null },
        a: variant(
          "Current text",
          null,
          "Tell us how we did",
          "Answer three quick questions every Friday and earn points for each one.",
        ),
        b: variant("Shorter text", null, "3 questions, 30 points", "Every Friday."),
        splitA: 70,
        metric: "join_rate",
        baselineRate: 20,
        minDetectable: 6,
        durationDays: 28,
        status: "running",
        startDaysAgo: 2,
        results: { a: { exposed: 41, converted: 9 }, b: { exposed: 17, converted: 5 } },
      },
      {
        id: "ex-weekend-vs-loyalty",
        name: "Weekend promotion vs Bring a Friend",
        kind: "campaign",
        objective: "Which campaign earns more verified visits from lapsed shoppers?",
        campaignId: null,
        audience: { segment: "lapsed", locationId: null },
        a: variant("Scan & Win Weekend", "c2"),
        b: variant("Bring a Friend", "c6"),
        splitA: 50,
        metric: "verified_visit_rate",
        baselineRate: 15,
        minDetectable: 6,
        durationDays: 21,
        status: "stopped",
        startDaysAgo: 18,
        stoppedDaysAgo: 12,
        stopReason: "Bring a Friend was paused, so variant B stopped receiving customers.",
        results: { a: { exposed: 88, converted: 15 }, b: { exposed: 81, converted: 19 } },
      },
    ];
  return [];
}

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

/** Cumulative daily rates that settle on the final counts. Earlier days are noisier. */
function dailyFor(
  id: string,
  start: number,
  end: number,
  r: { a: VariantResult; b: VariantResult },
): Experiment["daily"] {
  const days = Math.max(1, Math.round((end - start) / DAY));
  const rand = rng([...id].reduce((s, c) => s * 31 + c.charCodeAt(0), 7) >>> 0);
  const out: Experiment["daily"] = [];
  const point = (v: VariantResult, f: number) => {
    const n = Math.round(v.exposed * f);
    if (n < 10) return null;
    const noise = (rand() - 0.5) * 0.6 * Math.sqrt(1 / n);
    const rate = v.converted / Math.max(1, v.exposed) + (f < 1 ? noise : 0);
    return Math.round(Math.min(1, Math.max(0, rate)) * 1000) / 10;
  };
  for (let d = 1; d <= days; d++) {
    const f = d / days;
    out.push({
      date: iso(start + d * DAY).slice(0, 10),
      a: point(r.a, f),
      b: point(r.b, f),
    });
  }
  return out;
}

type Stored = Experiment;
const store: Record<string, Stored[]> = {};

function state(orgId: string): Stored[] {
  return (store[orgId] ??= seeds(orgId).map((s) => {
    const { startDaysAgo, stoppedDaysAgo, stopReason, results, ...input } = s;
    const startedAt = startDaysAgo === null ? null : DEMO_NOW - startDaysAgo * DAY;
    const endsAt = startedAt === null ? null : startedAt + s.durationDays * DAY;
    const stoppedAt = stoppedDaysAgo !== undefined ? DEMO_NOW - stoppedDaysAgo * DAY : null;
    const lastDay = stoppedAt ?? Math.min(endsAt ?? DEMO_NOW, DEMO_NOW);
    return {
      ...input,
      plannedPerVariant: sampleSize(s.baselineRate, s.minDetectable),
      startedAt: startedAt === null ? null : iso(startedAt),
      endsAt: endsAt === null ? null : iso(endsAt),
      stoppedAt: stoppedAt === null ? null : iso(stoppedAt),
      stopReason: stopReason ?? null,
      updatedAt: iso(stoppedAt ?? startedAt ?? DEMO_NOW - 2 * DAY),
      updatedBy: STAFF_NAME,
      results,
      daily: results && startedAt !== null ? dailyFor(s.id, startedAt, lastDay, results) : [],
    };
  }));
}

function find(orgId: string, id: string) {
  const e = state(orgId).find((x) => x.id === id);
  if (!e) throw new Error("That experiment doesn’t exist in this organisation.");
  return e;
}

export function demoExperiments(orgId: string): Experiment[] {
  return structuredClone(state(orgId));
}

export function demoExperiment(orgId: string, id: string): Experiment | null {
  const e = state(orgId).find((x) => x.id === id);
  return e ? structuredClone(e) : null;
}

const target = (e: Stored) => ({ type: "experiment", id: e.id, name: e.name });

function checkName(orgId: string, name: string, id?: string) {
  if (state(orgId).some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase()))
    throw new Error("An experiment with that name already exists.");
}

export function createDemoExperiment(orgId: string, input: ExperimentInputParsed): Experiment {
  checkName(orgId, input.name);
  const e: Stored = {
    ...structuredClone(input),
    id: `ex-${now().toString(36)}`,
    status: "draft",
    plannedPerVariant: sampleSize(input.baselineRate, input.minDetectable),
    startedAt: null,
    endsAt: null,
    stoppedAt: null,
    stopReason: null,
    updatedAt: iso(clock),
    updatedBy: STAFF_NAME,
    results: null,
    daily: [],
  };
  state(orgId).unshift(e);
  recordDemoAudit(orgId, {
    action: "experiment.created",
    category: "experiments",
    summary: `Created the experiment “${e.name}” as a draft`,
    target: target(e),
  });
  return structuredClone(e);
}

export function updateDemoExperiment(
  orgId: string,
  id: string,
  input: ExperimentInputParsed,
): Experiment {
  const e = find(orgId, id);
  if (e.status !== "draft")
    throw new Error(
      "Only drafts can be edited. A started experiment keeps its plan so results stay valid.",
    );
  checkName(orgId, input.name, id);
  Object.assign(e, structuredClone(input), {
    plannedPerVariant: sampleSize(input.baselineRate, input.minDetectable),
    updatedAt: iso(now()),
    updatedBy: STAFF_NAME,
  });
  recordDemoAudit(orgId, {
    action: "experiment.updated",
    category: "experiments",
    summary: `Edited the draft experiment “${e.name}”`,
    target: target(e),
  });
  return structuredClone(e);
}

export function startDemoExperiment(orgId: string, id: string): Experiment {
  const e = find(orgId, id);
  if (e.status !== "draft") throw new Error("This experiment has already started.");
  const problems = startProblems(e, demoExperimentOptions(orgId));
  if (problems.length) throw new Error(problems[0]);
  const t = now();
  Object.assign(e, {
    status: "running",
    startedAt: iso(t),
    endsAt: iso(t + e.durationDays * DAY),
    updatedAt: iso(t),
    updatedBy: STAFF_NAME,
    results: { a: { exposed: 0, converted: 0 }, b: { exposed: 0, converted: 0 } },
    daily: [],
  });
  recordDemoAudit(orgId, {
    action: "experiment.started",
    category: "experiments",
    summary: `Started the experiment “${e.name}” for ${e.durationDays} days`,
    target: target(e),
  });
  return structuredClone(e);
}

export function stopDemoExperiment(orgId: string, id: string, reason: string): Experiment {
  const e = find(orgId, id);
  if (e.status !== "running") throw new Error("Only a running experiment can be stopped.");
  const t = now();
  Object.assign(e, {
    status: "stopped",
    stoppedAt: iso(t),
    stopReason: reason,
    updatedAt: iso(t),
    updatedBy: STAFF_NAME,
  });
  recordDemoAudit(orgId, {
    action: "experiment.stopped",
    category: "experiments",
    summary: `Stopped the experiment “${e.name}” early: ${reason}`,
    target: target(e),
  });
  return structuredClone(e);
}
