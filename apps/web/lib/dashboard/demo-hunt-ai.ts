/**
 * DEMO MODE — a rule-based stand-in for the AI hunt planner. Illustrative only; it never
 * calls the API or a model. It routes through the workspace's locations by distance and
 * writes template clues, so demo users can try the flow end to end.
 */
import type { HuntAiCheckpoint, HuntAiPlan, HuntAiPlanRequest } from "./contracts";
import { nearestNeighbourRoute } from "./hunt-ai";

const MINUTES_PER_STOP = 15;

const CLUES = [
  (n: string) => `Start where the day begins: find the counter at ${n} and ask for today’s code.`,
  (n: string) => `Follow your nose to ${n}. The answer hides where locals queue.`,
  (n: string) => `Turn the corner to ${n}: look for the sign with the hunt logo.`,
  (n: string) => `Almost there! ${n} holds the next piece of the map.`,
  (n: string) => `Your last in-person stop is ${n}. Show this screen at the till.`,
];

export function demoHuntPlan(req: HuntAiPlanRequest): HuntAiPlan {
  // One stop per business where possible, so every partner gets a visit.
  const perBusiness = new Map<string, HuntAiPlanRequest["locations"][number]>();
  for (const l of req.locations)
    if (!perBusiness.has(l.businessId)) perBusiness.set(l.businessId, l);
  const target = Math.min(
    6,
    Math.max(2, Math.floor((req.durationMinutes ?? 75) / MINUTES_PER_STOP)),
  );
  const stops = nearestNeighbourRoute([...perBusiness.values()]).slice(0, target);

  const physical: HuntAiCheckpoint[] = stops.map((l, i) => ({
    kind: "physical",
    name: l.name.slice(0, 60),
    clue: CLUES[i % CLUES.length](l.name),
    points: 100,
    locationId: l.id,
    verification: "rotating_qr",
    question: "",
    answer: "",
    why:
      i === 0
        ? "Closest to the others, so it makes a good start."
        : `Nearest unvisited partner from the previous stop (${l.businessName}).`,
  }));

  const quiz: HuntAiCheckpoint = {
    kind: "digital",
    name: "Halfway riddle",
    clue: "Solve this on your phone to unlock bonus points.",
    points: 50,
    locationId: "",
    verification: "quiz",
    question: "What has a map but no roads, and treasure but no pirates?",
    answer: "This hunt",
    why: "A quick online step mid-route keeps groups together and adds variety.",
  };
  const half = Math.ceil(physical.length / 2);
  const checkpoints = [...physical.slice(0, half), quiz, ...physical.slice(half)];

  const budget = req.prizeBudget || "your budget";
  const audience = req.audience || "everyone";
  return {
    name: "Town Treasure Trail",
    description: `Visit ${physical.length} local favourites, solve the clues and win prizes. Made for ${audience}.`,
    summary: `A ${physical.length}-stop walking route ordered by distance, with one online riddle halfway. Demo plan: connect the API for AI-written plans.`,
    estimatedMinutes: physical.length * MINUTES_PER_STOP + 10,
    checkpoints,
    rules: {
      order: "sequential",
      requireAll: false,
      required: Math.max(1, physical.length - 1),
      completionBonus: 150,
    },
    reward: {
      enabled: true,
      description: "Free treat at any partner for finishers",
      minCheckpoints: Math.max(1, physical.length - 1),
      limited: true,
      quantity: 200,
    },
    leaderboard: { enabled: true, rankBy: "points", visibility: "public", display: "nickname" },
    prizes: [
      {
        name: "Hamper from all partner businesses",
        forWhom: "Grand prize (top of the leaderboard)",
        estimatedCost: `about a third of ${budget}`,
      },
      { name: "Free treat voucher", forWhom: "Every finisher", estimatedCost: "partner-sponsored" },
      { name: "Sticker or badge", forWhom: "At each checkpoint", estimatedCost: "low" },
    ],
    organiserTips: [
      "Ask each partner to keep the rotating QR visible at the counter.",
      "Brief staff on the hunt the day before it opens.",
      "Put the leaderboard on a screen at the busiest stop.",
    ],
  };
}
