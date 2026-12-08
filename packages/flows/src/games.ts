import { z } from "zod";
import type { FlowNode } from "./graph.js";

// Phase 12: games, treasure hunts, challenges and location checks. This file holds the settings
// those steps share and what a participant is shown of them. Prize draws happen in the API
// (`drawPrize`, with server-side randomness); the database enforces stock and records each play
// once. Odds and stock never leave the server.

/** Emitted when a participant plays the spin-the-wheel or scratch card their journey waits at. */
export const GAME_PLAYED_EVENT = "flow.game_played";
/** Emitted when a participant shares their location for the step their journey waits at. */
export const LOCATION_CHECKED_EVENT = "flow.location_checked";

export const GAME_STEP_TYPES = ["engagement.spin_win", "engagement.scratch_card"] as const;
export type GameStepType = (typeof GAME_STEP_TYPES)[number];
export const isGameStep = (type: string): type is GameStepType =>
  (GAME_STEP_TYPES as readonly string[]).includes(type);

export const MAX_PRIZES = 6;
export const MAX_CLUES = 10;
/** Prize ids are also the step's port ids. */
export const PRIZE_ID = /^p[a-z0-9]{1,12}$/;

const CONTROL = /[\u0000-\u001f\u007f]/;
const line = (max: number, empty: string) =>
  z
    .string()
    .trim()
    .min(1, empty)
    .max(max, `Keep it to ${max} characters.`)
    .refine((v) => !CONTROL.test(v), { message: "Use a single line of text." });

export const Prize = z.object({
  id: z.string().regex(PRIZE_ID),
  label: line(40, "Name the prize."),
  /** Chance of winning it, in percent of plays. */
  chance: z.number().int().min(1, "At least 1%.").max(100),
  /** How many can be won in total; 0 = no limit. */
  stock: z.number().int().min(0).max(100_000),
});
export type Prize = z.infer<typeof Prize>;

export const prizeList = z
  .array(Prize)
  .min(1, "Add at least one prize.")
  .max(MAX_PRIZES, `Offer at most ${MAX_PRIZES} prizes.`)
  .refine((ps) => new Set(ps.map((p) => p.id)).size === ps.length, {
    message: "Each prize needs its own id.",
  })
  .refine((ps) => new Set(ps.map((p) => p.label.toLowerCase())).size === ps.length, {
    message: "Prizes must have different names.",
  })
  .refine((ps) => ps.reduce((a, p) => a + p.chance, 0) <= 100, {
    message: "The chances add up to more than 100%.",
  });

export const gameText = {
  title: line(80, "Add a title."),
  intro: z.string().trim().max(300),
  loseLabel: line(60, "Write what people see when they don't win."),
};

export interface GameConfig {
  title: string;
  intro: string;
  prizes: Prize[];
  loseLabel: string;
  timeoutHours: number;
}

/** The percent chance of not winning anything. */
export const loseChance = (prizes: Prize[]) =>
  Math.max(0, 100 - prizes.reduce((a, p) => a + p.chance, 0));

/**
 * Picks a prize for a roll in [0, 100): each prize covers `chance` numbers, the rest lose.
 * The API rolls with `crypto.randomInt`; the database may still turn a win into a loss when the
 * prize has run out.
 */
export function drawPrize(prizes: Prize[], roll: number): Prize | null {
  let edge = 0;
  for (const p of prizes) {
    edge += p.chance;
    if (roll < edge) return p;
  }
  return null;
}

/** A game as the participant sees it: prize names only, never chances or stock. */
export interface PublicGame {
  nodeId: string;
  kind: "spin" | "scratch";
  title: string;
  intro: string;
  prizes: string[];
  loseLabel: string;
}

export function publicGame(node: FlowNode): PublicGame | null {
  if (!isGameStep(node.type)) return null;
  const c = node.config;
  const prizes = Array.isArray(c.prizes) ? (c.prizes as { label?: unknown }[]) : [];
  return {
    nodeId: node.id,
    kind: node.type === "engagement.spin_win" ? "spin" : "scratch",
    title:
      String(c.title ?? "") ||
      (node.type === "engagement.spin_win" ? "Spin to win" : "Scratch to win"),
    intro: String(c.intro ?? ""),
    prizes: prizes.map((p) => String(p.label ?? "")).filter(Boolean),
    loseLabel: String(c.loseLabel ?? "") || "Better luck next time",
  };
}

/** The prize a port stands for, or null for "lost" / "no_answer". */
export function prizeForPort(node: FlowNode, port: string): { id: string; label: string } | null {
  const prizes = Array.isArray(node.config.prizes)
    ? (node.config.prizes as { id?: unknown; label?: unknown }[])
    : [];
  const p = prizes.find((x) => x.id === port);
  return p ? { id: String(p.id), label: String(p.label ?? "") } : null;
}

/* ------------------------------------------------------------------ treasure hunt */

export const Clue = z.object({
  id: z.string().regex(/^c[a-z0-9]{1,12}$/),
  checkpointId: z.uuid({ error: "Choose a checkpoint." }).toLowerCase(),
  clue: line(200, "Write the clue."),
});
export type Clue = z.infer<typeof Clue>;

export const clueList = z
  .array(Clue)
  .min(1, "Add at least one clue.")
  .max(MAX_CLUES, `Use at most ${MAX_CLUES} clues.`)
  .refine((cs) => new Set(cs.map((c) => c.id)).size === cs.length, {
    message: "Each clue needs its own id.",
  })
  .refine((cs) => new Set(cs.map((c) => c.checkpointId)).size === cs.length, {
    message: "Each clue needs a different checkpoint.",
  });

/* ------------------------------------------------------------------ challenge */

export const CHALLENGE_MEASURES = ["visits", "checkpoints", "purchases", "spend"] as const;
export type ChallengeMeasure = (typeof CHALLENGE_MEASURES)[number];

export const CHALLENGE_UNITS: Record<ChallengeMeasure, [string, string]> = {
  visits: ["visit", "visits"],
  checkpoints: ["place", "places"],
  purchases: ["purchase", "purchases"],
  spend: ["", ""],
};

/* ------------------------------------------------------------------ location check */

/** What a participant sees of a location check: never the places' coordinates. */
export interface PublicLocation {
  nodeId: string;
  title: string;
  intro: string;
  radiusMeters: number;
}

export function publicLocation(node: FlowNode): PublicLocation | null {
  if (node.type !== "condition.location") return null;
  const c = node.config;
  return {
    nodeId: node.id,
    title: String(c.title ?? "") || "Check you're here",
    intro: String(c.intro ?? ""),
    radiusMeters: Number(c.radiusMeters) || 200,
  };
}

/** Great-circle distance in metres (the database computes the same for real checks). */
export function distanceMeters(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Location fixes less precise than this (metres) are refused. */
export const MAX_ACCURACY_METERS = 1000;
