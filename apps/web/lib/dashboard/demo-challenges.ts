/*
 * DEMO MODE — challenges. Completions are illustrative counts; the people shown as recent
 * completers are demo customers, and linked rewards and businesses are the demo ones.
 */
import type {
  Challenge,
  ChallengeGoal,
  ChallengeInputParsed,
  ChallengeResults,
  ChallengeStatus,
} from "./contracts";
import { demoCustomers } from "./demo-customers";
import { DEMO_NOW } from "./demo-rewards";
import { recordDemoAudit } from "./demo-settings";
import { demoNetworkSnapshot } from "./network-queries";
import { demoState } from "./reward-queries";

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString();
const ymd = (t: number) => iso(t).slice(0, 10);
export const CHALLENGE_TODAY = ymd(DEMO_NOW);

interface Row {
  c: Challenge;
  /** Seeded result shape; recent completers are generated from customers. */
  shape: { correctRates?: number[]; wrongGuesses?: number };
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const q = (id: string, prompt: string, options: string[], correct: number) => ({
  id,
  prompt,
  options,
  correct,
});

function seed(orgId: string): Row[] {
  const net = demoNetworkSnapshot(orgId);
  const biz = (id: string) => {
    const b = net.businesses.find((x) => x.id === id);
    return { id, name: b?.name ?? id };
  };
  const rewards = demoState(orgId).rewards;
  const reward = (id: string) => {
    const r = rewards.find((x) => x.id === id);
    return r ? { id: r.id, name: r.name } : null;
  };
  const day = (d: number) => ymd(DEMO_NOW + d * DAY);
  const base = { businesses: [] as Challenge["businesses"], updatedAt: iso(DEMO_NOW - 20 * DAY) };

  if (orgId === "demo-festival")
    return [
      {
        c: {
          ...base,
          id: "ch-history",
          name: "Festival history quiz",
          description:
            "Four questions about the town and its festival. Get three right to earn points.",
          status: "active",
          startsAt: "2026-11-20",
          endsAt: "2026-12-31",
          goal: {
            kind: "quiz",
            passMark: 3,
            questions: [
              q(
                "qq-1",
                "Which street does the lantern parade start from?",
                ["Market Lane", "Bus Stand Road", "Hill Road"],
                1,
              ),
              q(
                "qq-2",
                "What were the first festival lanterns made from?",
                ["Paper and bamboo", "Glass", "Coconut shells", "Tin"],
                0,
              ),
              q("qq-3", "How many nights does the festival run?", ["3", "7", "10", "14"], 2),
              q(
                "qq-4",
                "Which shop has hosted the reading tent every year?",
                ["Corner Café", "Hilltop Books", "Spice Market"],
                1,
              ),
            ],
          },
          points: 50,
          reward: null,
          repeat: "once",
          stats: { started: 640, completions: 410, pointsAwarded: 410 * 50 },
        },
        shape: { correctRates: [0.91, 0.74, 0.48, 0.83] },
      },
      {
        c: {
          ...base,
          id: "ch-three",
          name: "Visit three merchants",
          description: "Get a verified visit at three different festival merchants.",
          status: "active",
          startsAt: "2026-11-20",
          endsAt: "2026-12-31",
          goal: { kind: "visits", visits: 3, distinctBusinesses: true, withinDays: null },
          points: 150,
          reward: reward("r-wallpaper"),
          repeat: "once",
          businesses: [biz("b-cafe"), biz("b-books"), biz("b-spice")],
          stats: { started: 980, completions: 455, pointsAwarded: 455 * 150 },
        },
        shape: {},
      },
      {
        c: {
          ...base,
          id: "ch-code",
          name: "Find the lantern code",
          description: "A code is hidden on one of the parade banners. Enter it in the app.",
          status: "active",
          startsAt: "2026-11-25",
          endsAt: "2026-12-31",
          goal: {
            kind: "secret_code",
            code: "LANTERN-26",
            hint: "Look up when you pass the bookshop.",
          },
          points: 80,
          reward: null,
          repeat: "once",
          stats: { started: 702, completions: 312, pointsAwarded: 312 * 80 },
        },
        shape: { wrongGuesses: 1240 },
      },
      {
        c: {
          ...base,
          id: "ch-chai",
          name: "Daily chai check-in",
          description: "One verified visit to Corner Café a day earns a few points.",
          status: "paused",
          startsAt: "2026-11-20",
          endsAt: null,
          goal: { kind: "visits", visits: 1, distinctBusinesses: false, withinDays: null },
          points: 10,
          reward: null,
          repeat: "daily",
          businesses: [biz("b-cafe")],
          stats: { started: 260, completions: 1180, pointsAwarded: 11_800 },
          updatedAt: iso(DEMO_NOW - 3 * DAY),
        },
        shape: {},
      },
      {
        c: {
          ...base,
          id: "ch-winter",
          name: "Winter Lights trivia",
          description: "Questions for the Winter Lights Trail.",
          status: "draft",
          startsAt: day(10),
          endsAt: day(40),
          goal: {
            kind: "quiz",
            passMark: 1,
            questions: [
              q(
                "qw-1",
                "Where does the Winter Lights Trail end?",
                ["The river bank", "The town square"],
                0,
              ),
            ],
          },
          points: 40,
          reward: null,
          repeat: "once",
          stats: { started: null, completions: null, pointsAwarded: null },
          updatedAt: iso(DEMO_NOW - DAY),
        },
        shape: {},
      },
    ];

  if (orgId === "demo-retail")
    return [
      {
        c: {
          ...base,
          id: "ch-regular",
          name: "Become a regular",
          description: "Five verified purchases in 30 days unlocks the members’ discount.",
          status: "active",
          startsAt: "2026-10-01",
          endsAt: null,
          goal: { kind: "visits", visits: 5, distinctBusinesses: false, withinDays: 30 },
          points: 200,
          reward: reward("r-members"),
          repeat: "once",
          businesses: [biz("b-main"), biz("b-mall")],
          stats: { started: 540, completions: 118, pointsAwarded: 118 * 200 },
        },
        shape: {},
      },
      {
        c: {
          ...base,
          id: "ch-bags",
          name: "Know your bags",
          description: "A quick quiz about our reusable bag range.",
          status: "ended",
          startsAt: "2026-09-01",
          endsAt: "2026-09-30",
          goal: {
            kind: "quiz",
            passMark: 2,
            questions: [
              q("qb-1", "How many times can our cotton bag be washed?", ["10", "50", "100+"], 2),
              q(
                "qb-2",
                "Where can you return a worn-out bag?",
                ["Either store", "Main Street only"],
                0,
              ),
            ],
          },
          points: 30,
          reward: null,
          repeat: "once",
          stats: { started: 210, completions: 176, pointsAwarded: 176 * 30 },
          updatedAt: "2026-09-30T18:00:00.000Z",
        },
        shape: { correctRates: [0.62, 0.95] },
      },
    ];
  return [];
}

const store: Record<string, Row[]> = {};
const rows = (orgId: string) => (store[orgId] ??= seed(orgId));
const find = (orgId: string, id: string) => {
  const r = rows(orgId).find((x) => x.c.id === id);
  if (!r) throw new Error("That challenge no longer exists.");
  return r;
};

/* ---------- Reads ---------- */

export function demoChallenges(orgId: string): Challenge[] {
  return structuredClone(rows(orgId).map((r) => r.c));
}

export function demoChallenge(orgId: string, id: string): Challenge | null {
  const r = rows(orgId).find((x) => x.c.id === id);
  return r ? structuredClone(r.c) : null;
}

export function demoChallengeResults(orgId: string, id: string): ChallengeResults {
  const { c, shape } = find(orgId, id);
  const rand = rng([...id].reduce((a, ch) => a + ch.charCodeAt(0), 0));
  const started = c.stats.started ?? 0;
  const done = c.stats.completions ?? 0;
  const people = demoCustomers(orgId);
  // Nobody completes a challenge after it ended or while it's paused.
  const anchor =
    c.status === "ended" && c.endsAt
      ? Math.min(DEMO_NOW, Date.parse(c.endsAt) + 18 * 3_600_000)
      : c.status === "paused"
        ? Date.parse(c.updatedAt)
        : DEMO_NOW;
  const recent = done
    ? Array.from({ length: Math.min(8, done) }, (_, i) => {
        const who = people[Math.floor(rand() * people.length)];
        const g = c.goal;
        return {
          id: `${id}-r${i}`,
          customer: { id: who.id, label: who.label },
          at: iso(anchor - (i * 47 + Math.floor(rand() * 40) + 2) * 60_000),
          detail:
            g.kind === "quiz"
              ? `${Math.max(g.passMark, g.questions.length - Math.floor(rand() * 2))} of ${g.questions.length} right`
              : g.kind === "visits"
                ? `${g.visits} visit${g.visits === 1 ? "" : "s"} verified`
                : "Entered the code",
        };
      })
    : [];
  const g = c.goal;
  return {
    questions:
      g.kind === "quiz"
        ? g.questions.map((x, i) => ({
            id: x.id,
            prompt: x.prompt,
            attempts: started,
            correctRate: started ? (shape.correctRates?.[i] ?? 0) : 0,
          }))
        : null,
    progress:
      g.kind === "visits" && started
        ? Array.from({ length: g.visits }, (_, i) => ({
            step: i + 1,
            // Everyone who started has one visit; the rest taper to those who finished.
            people:
              g.visits === 1 ? done : Math.round(started - ((started - done) * i) / (g.visits - 1)),
          }))
        : null,
    wrongGuesses: g.kind === "secret_code" ? (shape.wrongGuesses ?? 0) : null,
    recent,
  };
}

/** For the festival workspace's "Completed challenges" metric. */
export function demoChallengeCompletions(orgId: string): number {
  return rows(orgId).reduce((a, r) => a + (r.c.stats.completions ?? 0), 0);
}

/* ---------- Writes ---------- */

let last = DEMO_NOW;
const writeTime = () => iso((last = Math.max(last + 1000, DEMO_NOW)));
const target = (c: Challenge) => ({ type: "challenge", id: c.id, name: c.name });

function goalFrom(i: ChallengeInputParsed, prev?: ChallengeGoal): ChallengeGoal {
  if (i.kind === "quiz")
    return {
      kind: "quiz",
      passMark: i.passMark,
      questions: i.questions.map((x, n) => ({
        id: x.id ?? `qq-${Date.now().toString(36)}-${n}`,
        prompt: x.prompt,
        options: x.options.map((o) => o.text),
        correct: x.correct,
      })),
    };
  if (i.kind === "visits")
    return {
      kind: "visits",
      visits: i.visits,
      distinctBusinesses: i.distinctBusinesses,
      withinDays: i.withinDays ? Number(i.withinDays) : null,
    };
  void prev;
  return { kind: "secret_code", code: i.code.toUpperCase(), hint: i.hint };
}

const strip = (g: ChallengeGoal) =>
  JSON.stringify(
    g.kind === "quiz"
      ? {
          ...g,
          questions: g.questions.map(({ prompt, options, correct }) => ({
            prompt,
            options,
            correct,
          })),
        }
      : g,
  );

export function saveDemoChallenge(orgId: string, i: ChallengeInputParsed, id?: string): Challenge {
  const net = demoNetworkSnapshot(orgId);
  const rewards = demoState(orgId).rewards;
  const prev = id ? find(orgId, id) : null;
  if (prev && (prev.c.status === "active" || prev.c.status === "ended"))
    throw new Error(
      prev.c.status === "ended"
        ? "This challenge has ended."
        : "Pause the challenge before editing it.",
    );
  const goal = goalFrom(i, prev?.c.goal);
  if (prev?.c.stats.completions && strip(goal) !== strip(prev.c.goal))
    throw new Error(
      "People have already completed this challenge, so its goal can’t change. Create a new challenge instead.",
    );
  if (goal.kind === "secret_code") {
    const clash = rows(orgId).find(
      (r) =>
        r.c.id !== id &&
        r.c.status !== "ended" &&
        r.c.goal.kind === "secret_code" &&
        r.c.goal.code === goal.code,
    );
    if (clash) throw new Error(`${clash.c.name} already uses that code.`);
  }
  const reward = i.rewardId ? rewards.find((r) => r.id === i.rewardId) : null;
  if (i.rewardId && !reward) throw new Error("That reward no longer exists.");
  const c: Challenge = {
    id: prev?.c.id ?? `ch-${Date.now().toString(36)}`,
    name: i.name,
    description: i.description,
    status: prev?.c.status ?? "draft",
    startsAt: i.startsAt || null,
    endsAt: i.endsAt || null,
    goal,
    points: i.points,
    reward: reward ? { id: reward.id, name: reward.name } : null,
    repeat: i.repeat,
    businesses: i.businessIds.map((b) => ({
      id: b,
      name: net.businesses.find((x) => x.id === b)?.name ?? b,
    })),
    stats: prev?.c.stats ?? { started: null, completions: null, pointsAwarded: null },
    updatedAt: writeTime(),
  };
  if (prev) prev.c = c;
  else rows(orgId).unshift({ c, shape: {} });
  recordDemoAudit(orgId, {
    action: prev ? "challenge.updated" : "challenge.created",
    category: "challenges",
    summary: `${prev ? "Updated" : "Created"} the challenge ${c.name}`,
    target: target(c),
  });
  return structuredClone(c);
}

export type ChallengeAction = "activate" | "pause" | "resume" | "end";

const ALLOWED: Record<ChallengeAction, ChallengeStatus[]> = {
  activate: ["draft"],
  pause: ["active", "scheduled"],
  resume: ["paused"],
  end: ["active", "paused", "scheduled"],
};

export function demoChallengeAction(orgId: string, id: string, action: ChallengeAction) {
  const r = find(orgId, id);
  const c = r.c;
  if (!ALLOWED[action].includes(c.status))
    throw new Error(
      `A ${c.status} challenge can’t be ${action === "end" ? "ended" : action + "d"}.`,
    );
  if ((action === "activate" || action === "resume") && c.endsAt && c.endsAt < CHALLENGE_TODAY)
    throw new Error("Its end date has passed. Edit the dates first.");
  c.status =
    action === "end"
      ? "ended"
      : action === "pause"
        ? "paused"
        : c.startsAt && c.startsAt > CHALLENGE_TODAY
          ? "scheduled"
          : "active";
  if (action === "activate") c.stats = { started: 0, completions: 0, pointsAwarded: 0 };
  c.updatedAt = writeTime();
  const verb = {
    activate: c.status === "active" ? "Started" : "Scheduled",
    pause: "Paused",
    resume: "Resumed",
    end: "Ended",
  }[action];
  recordDemoAudit(orgId, {
    action: `challenge.${action}`,
    category: "challenges",
    summary: `${verb} the challenge ${c.name}`,
    target: target(c),
  });
  return structuredClone(c);
}
