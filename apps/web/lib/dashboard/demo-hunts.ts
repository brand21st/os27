/**
 * DEMO MODE FIXTURES — treasure hunts. Illustrative only; never sent to the API.
 * Location and business ids match ./demo-network.ts.
 */
import type { HuntCheckpoint, LeaderboardEntry, TreasureHunt } from "./contracts";

type Loc = NonNullable<HuntCheckpoint["location"]>;

const L: Record<string, Loc> = {
  cafe: {
    id: "loc-cafe",
    name: "Corner Café",
    businessId: "b-cafe",
    latitude: 11.6648,
    longitude: 76.2611,
  },
  books: {
    id: "loc-books",
    name: "Hilltop Books",
    businessId: "b-books",
    latitude: 11.6689,
    longitude: 76.2655,
  },
  spice1: {
    id: "loc-spice-1",
    name: "Spice Market — Main",
    businessId: "b-spice",
    latitude: 11.6661,
    longitude: 76.2602,
  },
  spice2: {
    id: "loc-spice-2",
    name: "Spice Market — Festival stall",
    businessId: "b-spice",
    latitude: null,
    longitude: null,
  },
  main: {
    id: "loc-main",
    name: "Main Street Store",
    businessId: "b-main",
    latitude: 11.6654,
    longitude: 76.2627,
  },
  mall: {
    id: "loc-mall",
    name: "City Mall Kiosk",
    businessId: "b-mall",
    latitude: 11.6702,
    longitude: 76.2701,
  },
};

const physical = (
  id: string,
  name: string,
  location: Loc,
  verification: "merchant_confirm" | "rotating_qr" | "purchase_receipt",
  points: number,
  clue: string,
  reached: number | null,
): HuntCheckpoint => ({
  id,
  kind: "physical",
  name,
  clue,
  points,
  location,
  verification,
  question: null,
  answer: null,
  reached,
});

export const DEMO_HUNTS: Record<string, TreasureHunt[]> = {
  "demo-festival": [
    {
      id: "h-town",
      name: "Town Treasure Hunt",
      description:
        "Visit festival merchants, solve the clues and collect points for the grand draw.",
      status: "active",
      startsAt: "2026-11-20",
      endsAt: "2026-12-31",
      campaign: { id: "c1", name: "Town Treasure Hunt" },
      businesses: [
        { id: "b-cafe", name: "Corner Café" },
        { id: "b-books", name: "Hilltop Books" },
        { id: "b-spice", name: "Spice Market" },
      ],
      checkpoints: [
        physical(
          "cp-1",
          "Café counter",
          L.cafe,
          "rotating_qr",
          100,
          "Where the filter coffee drips slowest.",
          1520,
        ),
        physical(
          "cp-2",
          "Reading room",
          L.books,
          "merchant_confirm",
          100,
          "Find the oldest map on the wall.",
          1190,
        ),
        {
          id: "cp-3",
          kind: "digital",
          name: "Festival history quiz",
          clue: "Answer one question about the town’s first festival.",
          points: 50,
          location: null,
          verification: "quiz",
          question: "Which year was the first town festival held?",
          answer: "1987",
          reached: 1310,
        },
        physical(
          "cp-4",
          "Tea stall",
          L.spice1,
          "purchase_receipt",
          150,
          "Buy any tea and keep the receipt.",
          980,
        ),
        physical(
          "cp-5",
          "Festival stall",
          L.spice2,
          "rotating_qr",
          100,
          "Row B, look for the yellow lanterns.",
          760,
        ),
      ],
      rules: { order: "any", required: 4, completionBonus: 200 },
      reward: {
        enabled: true,
        description: "Entry to the grand draw and a festival tote bag",
        minCheckpoints: 4,
        quantity: 500,
      },
      leaderboard: { enabled: true, rankBy: "points", visibility: "public", display: "nickname" },
      stats: { participants: 1840, completions: 712, verifiedVisits: 4450 },
      updatedAt: "2026-12-05",
    },
    {
      id: "h-winter",
      name: "Winter Lights Trail",
      description: "An evening trail past the festival lights.",
      status: "draft",
      startsAt: null,
      endsAt: null,
      campaign: null,
      businesses: [
        { id: "b-cafe", name: "Corner Café" },
        { id: "b-books", name: "Hilltop Books" },
      ],
      checkpoints: [
        physical("cp-w1", "Lantern window", L.books, "merchant_confirm", 100, "", null),
      ],
      rules: { order: "sequential", required: null, completionBonus: 100 },
      reward: { enabled: false, description: "", minCheckpoints: 1, quantity: null },
      leaderboard: {
        enabled: false,
        rankBy: "fastest",
        visibility: "participants",
        display: "anonymous",
      },
      stats: { participants: null, completions: null, verifiedVisits: null },
      updatedAt: "2026-12-06",
    },
  ],
  "demo-retail": [
    {
      id: "h-trail",
      name: "Mall to Main Street Trail",
      description: "Check in at both stores and unlock a members’ discount.",
      status: "scheduled",
      startsAt: "2026-12-20",
      endsAt: "2027-01-05",
      campaign: null,
      businesses: [
        { id: "b-main", name: "Main Street Store" },
        { id: "b-mall", name: "City Mall Kiosk" },
      ],
      checkpoints: [
        physical(
          "cp-r1",
          "Mall kiosk",
          L.mall,
          "rotating_qr",
          100,
          "Start where the escalators meet.",
          null,
        ),
        physical(
          "cp-r2",
          "Main Street till",
          L.main,
          "merchant_confirm",
          150,
          "Say the password at the till.",
          null,
        ),
        {
          id: "cp-r3",
          kind: "digital",
          name: "Newsletter code",
          clue: "The code is in this week’s newsletter.",
          points: 50,
          location: null,
          verification: "secret_code",
          question: null,
          answer: "WINTER26",
          reached: null,
        },
      ],
      rules: { order: "sequential", required: null, completionBonus: 100 },
      reward: {
        enabled: true,
        description: "15% members’ discount",
        minCheckpoints: 3,
        quantity: null,
      },
      leaderboard: {
        enabled: false,
        rankBy: "points",
        visibility: "participants",
        display: "anonymous",
      },
      stats: { participants: null, completions: null, verifiedVisits: null },
      updatedAt: "2026-12-03",
    },
  ],
};

const NICKNAMES = [
  "ChaiChaser",
  "MapMaker",
  "LanternFox",
  "QuietKoala",
  "RiverRunner",
  "SpiceTrail",
  "BookWorm42",
  "HillHopper",
  "SunnySide",
  "NightOwl",
];

/** Deterministic leaderboard for an active demo hunt. The first 10 places match the hunt page. */
export function demoLeaderboard(hunt: TreasureHunt, limit = 10): LeaderboardEntry[] {
  if (!hunt.leaderboard.enabled || hunt.stats.participants === null) return [];
  const maxPoints = hunt.checkpoints.reduce((a, c) => a + c.points, 0) + hunt.rules.completionBonus;
  return Array.from({ length: limit }, (_, i) => {
    const nick = NICKNAMES[i % 10] + (i >= 10 ? String(Math.floor(i / 10) + 1) : "");
    const checkpoints = Math.max(1, hunt.checkpoints.length - Math.floor(i / 3));
    const finished = checkpoints >= (hunt.rules.required ?? hunt.checkpoints.length);
    const drop = i < 10 ? i * 35 : 315 + (i - 9) * 8;
    return {
      rank: i + 1,
      player: hunt.leaderboard.display === "anonymous" ? `Player ${4821 - i * 137}` : nick,
      points: Math.max(0, maxPoints - drop - (finished ? 0 : hunt.rules.completionBonus)),
      checkpoints,
      finishedAt: finished ? `2026-12-0${1 + (i % 6)}T1${i % 10}:2${i % 6}:00Z` : null,
    };
  });
}
