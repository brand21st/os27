/**
 * AI hunt planner helpers: build the request from the workspace's locations, and turn the
 * returned plan into builder form values. Pure; no React.
 */
import {
  DigitalVerification,
  PhysicalVerification,
  type HuntAiLocation,
  type HuntAiPlan,
  type HuntCheckpointInput,
  type HuntInput,
} from "./contracts";

type LocationLike = {
  id: string;
  name: string;
  businessId: string;
  businessName: string;
  latitude: number | null;
  longitude: number | null;
};

/** Candidate locations sent to the planner (capped at the contract's 100). */
export function toAiLocations(locations: LocationLike[]): HuntAiLocation[] {
  return locations.slice(0, 100).map((l) => ({
    id: l.id,
    name: l.name.slice(0, 120),
    businessId: l.businessId,
    businessName: l.businessName.slice(0, 120),
    latitude: l.latitude,
    longitude: l.longitude,
  }));
}

const clampInt = (n: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Math.round(Number.isFinite(n) ? n : min)));
const cut = (s: string, max: number) => s.trim().slice(0, max);

export interface AppliedPlan {
  input: HuntInput;
  /** checkpoints removed because their location isn't in the workspace */
  dropped: number;
}

/**
 * Builder values from an AI plan. Keeps the organiser's dates, enforces the form's limits,
 * and drops in-person stops at unknown locations, so the result always passes the same
 * validation as a hand-built hunt (except a too-short name, which is filled in).
 */
export function planToInput(
  plan: HuntAiPlan,
  current: HuntInput,
  locations: Pick<LocationLike, "id" | "businessId">[],
): AppliedPlan {
  const byId = new Map(locations.map((l) => [l.id, l]));
  let dropped = 0;
  const checkpoints: HuntCheckpointInput[] = [];

  for (const c of plan.checkpoints.slice(0, 50)) {
    if (c.kind === "physical") {
      if (!byId.has(c.locationId)) {
        dropped++;
        continue;
      }
      checkpoints.push({
        kind: "physical",
        name: cut(c.name, 60) || "Checkpoint",
        clue: cut(c.clue, 200),
        points: clampInt(c.points, 0, 10_000),
        locationId: c.locationId,
        verification: PhysicalVerification.safeParse(c.verification).success
          ? c.verification
          : "rotating_qr",
        question: "",
        answer: "",
      });
    } else {
      const verification = DigitalVerification.safeParse(c.verification).success
        ? c.verification
        : "quiz";
      checkpoints.push({
        kind: "digital",
        name: cut(c.name, 60) || "Online step",
        clue: cut(c.clue, 200),
        points: clampInt(c.points, 0, 10_000),
        locationId: "",
        verification,
        question: verification === "quiz" ? cut(c.question, 200) : "",
        answer: cut(c.answer, 60),
      });
    }
  }

  const n = Math.max(checkpoints.length, 1);
  const usedBusinesses = [
    ...new Set(
      checkpoints.flatMap((c) =>
        c.kind === "physical" ? [byId.get(c.locationId)!.businessId] : [],
      ),
    ),
  ];
  const name = cut(plan.name, 80);

  return {
    dropped,
    input: {
      ...current,
      name: name.length >= 3 ? name : "AI treasure hunt",
      description: cut(plan.description, 500),
      businessIds: usedBusinesses.length ? usedBusinesses : current.businessIds,
      checkpoints,
      rules: {
        order: plan.rules.order === "sequential" ? "sequential" : "any",
        requireAll: plan.rules.requireAll,
        required: clampInt(plan.rules.required, 1, n),
        completionBonus: clampInt(plan.rules.completionBonus, 0, 10_000),
      },
      reward: {
        enabled: plan.reward.enabled && plan.reward.description.trim().length > 0,
        description: cut(plan.reward.description, 120),
        minCheckpoints: clampInt(plan.reward.minCheckpoints, 1, n),
        limited: plan.reward.limited,
        quantity: clampInt(plan.reward.quantity, 1, 1_000_000),
      },
      leaderboard: plan.leaderboard,
    },
  };
}

/** Rough distance in km between two points (equirectangular; fine at town scale). */
export function distanceKm(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const rad = Math.PI / 180;
  const x = (b.longitude - a.longitude) * rad * Math.cos(((a.latitude + b.latitude) / 2) * rad);
  const y = (b.latitude - a.latitude) * rad;
  return Math.sqrt(x * x + y * y) * 6371;
}

/**
 * Walking order by nearest neighbour, starting from the first located point.
 * Locations without coordinates go last, in their original order.
 */
export function nearestNeighbourRoute<
  T extends { latitude: number | null; longitude: number | null },
>(points: T[]): T[] {
  const located = points.filter(
    (p): p is T & { latitude: number; longitude: number } =>
      p.latitude !== null && p.longitude !== null,
  );
  const rest = points.filter((p) => p.latitude === null || p.longitude === null);
  if (located.length === 0) return rest;
  const route = [located[0]];
  const left = located.slice(1);
  while (left.length) {
    const last = route[route.length - 1];
    let best = 0;
    for (let i = 1; i < left.length; i++) {
      if (distanceKm(last, left[i]) < distanceKm(last, left[best])) best = i;
    }
    route.push(left.splice(best, 1)[0]);
  }
  return [...route, ...rest];
}
