/*
 * DEMO MODE — player app. Only slugs starting with "demo-" use this; every other slug goes to
 * the API, so a real customer never sees demo data. Progress lives in this browser tab's memory.
 *
 * It shares the dashboard's demo stores: asking staff to confirm a visit adds it to the Counter
 * page's queue, and a claimed reward is a real demo claim the Counter can hand over.
 */
import type { RewardClaim, TreasureHunt } from "@/lib/dashboard/contracts";
import { demoVisitById, pickupCode, requestDemoVisit } from "@/lib/dashboard/demo-counter";
import { DEMO_HUNTS, demoLeaderboard } from "@/lib/dashboard/demo-hunts";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import { demoState } from "@/lib/dashboard/reward-queries";
import type {
  JoinInput,
  PlayCampaign,
  PlayerState,
  PlayStanding,
  VerifyInput,
  VerifyResult,
} from "./contracts";

const DEMO_GAMES: Record<string, { orgId: string; huntId: string; organiser: string }> = {
  "demo-town-treasure-hunt": {
    orgId: "demo-festival",
    huntId: "h-town",
    organiser: "Demo Town Festival",
  },
  "demo-mall-trail": { orgId: "demo-retail", huntId: "h-trail", organiser: "Demo Retail Co." },
};

export const DEMO_SLUGS = Object.keys(DEMO_GAMES);
export const isDemoSlug = (slug: string) => slug.startsWith("demo-");

let clock = DEMO_NOW;
const tick = () => (clock += 1000);
const iso = (t: number) => new Date(t).toISOString();
const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

function game(slug: string) {
  const g = DEMO_GAMES[slug];
  if (!g) throw new Error("There’s no game at this address. Check the link on the poster.");
  const hunt = DEMO_HUNTS[g.orgId].find((h) => h.id === g.huntId)!;
  return { ...g, hunt };
}

/** What the poster at a scan-to-verify checkpoint would show. Rotates hourly in the product. */
export function demoCheckpointCode(checkpointId: string) {
  let h = 2166136261;
  for (const c of `cp:${checkpointId}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  const A = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 6; i++) {
    out += A[h % A.length];
    h = Math.floor(h / A.length) || 2654435761;
  }
  return out;
}

function toCampaign(slug: string, organiser: string, h: TreasureHunt): PlayCampaign {
  return {
    slug,
    name: h.name,
    description: h.description,
    organiser,
    status: h.status === "active" ? "active" : h.status === "completed" ? "ended" : "scheduled",
    startsAt: h.startsAt,
    endsAt: h.endsAt,
    order: h.rules.order,
    required: h.rules.required ?? h.checkpoints.length,
    completionBonus: h.rules.completionBonus,
    checkpoints: h.checkpoints.map((c, i) => ({
      id: c.id,
      number: i + 1,
      name: c.name,
      clue: c.clue,
      points: c.points,
      kind: c.kind,
      verification: c.verification,
      location: c.location
        ? {
            id: c.location.id,
            name: c.location.name,
            latitude: c.location.latitude,
            longitude: c.location.longitude,
          }
        : null,
      question: c.verification === "quiz" ? c.question : null,
    })),
    reward: h.reward.enabled
      ? { description: h.reward.description, minCheckpoints: h.reward.minCheckpoints }
      : null,
    leaderboard: h.leaderboard.enabled ? { enabled: true, rankBy: h.leaderboard.rankBy } : null,
  };
}

export function demoPlayCampaign(slug: string): PlayCampaign {
  const { hunt, organiser } = game(slug);
  return structuredClone(toCampaign(slug, organiser, hunt));
}

/* ---------- Player ---------- */

interface Player {
  state: PlayerState;
  offers: boolean;
}
const players: Record<string, Player> = {};
const playerId = (slug: string) => `player-${slug}`;

/** Folds in what staff decided at the Counter since the last look. */
function refresh(slug: string) {
  const p = players[slug];
  if (!p) return null;
  const { orgId, hunt } = game(slug);
  for (const pend of [...p.state.pending]) {
    const v = demoVisitById(orgId, pend.requestId);
    if (v?.status === "confirmed") {
      p.state.pending = p.state.pending.filter((x) => x !== pend);
      award(slug, pend.checkpointId, Date.parse(v.decidedAt ?? iso(tick())));
    } else if (v?.status === "rejected") {
      pend.status = "rejected";
      pend.reason = v.reason;
    }
  }
  const c = p.state.claim;
  if (c) {
    const claim = demoState(orgId).claims.find((x) => x.id === c.id);
    if (claim?.status === "redeemed") {
      c.status = "redeemed";
      c.redeemedAt = claim.redeemedAt;
      c.location = claim.location?.name ?? null;
    }
  }
  p.state.rank = rankOf(slug, hunt);
  return p;
}

function award(slug: string, checkpointId: string, at: number) {
  const p = players[slug];
  const { hunt } = game(slug);
  const cp = hunt.checkpoints.find((c) => c.id === checkpointId)!;
  if (p.state.found.some((f) => f.checkpointId === checkpointId)) return 0;
  p.state.found.push({ checkpointId, at: iso(at), points: cp.points });
  p.state.points += cp.points;
  let bonus = 0;
  const required = hunt.rules.required ?? hunt.checkpoints.length;
  if (!p.state.finishedAt && p.state.found.length >= required) {
    p.state.finishedAt = iso(at);
    bonus = hunt.rules.completionBonus;
    p.state.points += bonus;
  }
  return cp.points + bonus;
}

export function demoPlayer(slug: string): PlayerState | null {
  game(slug);
  const p = refresh(slug);
  return p ? structuredClone(p.state) : null;
}

export function joinDemo(slug: string, input: JoinInput): PlayerState {
  const { hunt } = game(slug);
  if (hunt.status !== "active") throw new Error("This game isn’t open for players right now.");
  const taken = demoLeaderboard(hunt, 25).some(
    (e) => e.player.toLowerCase() === input.nickname.trim().toLowerCase(),
  );
  if (taken) throw new Error("Someone already uses that nickname. Try another.");
  players[slug] = {
    offers: input.offers,
    state: {
      nickname: input.nickname.trim(),
      joinedAt: iso(tick()),
      points: 0,
      found: [],
      pending: [],
      finishedAt: null,
      claim: null,
      rank: null,
    },
  };
  return demoPlayer(slug)!;
}

export function leaveDemo(slug: string) {
  delete players[slug];
}

export function verifyDemo(slug: string, input: VerifyInput): VerifyResult {
  const { orgId, hunt } = game(slug);
  const p = refresh(slug);
  if (!p) throw new Error("Join the game first.");
  if (hunt.status !== "active")
    throw new Error("This game isn’t running, so no points can be earned.");
  const cp = hunt.checkpoints.find((c) => c.id === input.checkpointId);
  if (!cp) throw new Error("That checkpoint isn’t part of this game.");
  if (p.state.found.some((f) => f.checkpointId === cp.id))
    return { outcome: "found", message: `You already found ${cp.name}.`, points: 0 };
  if (hunt.rules.order === "sequential") {
    const next = hunt.checkpoints.find((c) => !p.state.found.some((f) => f.checkpointId === c.id));
    if (next && next.id !== cp.id)
      throw new Error(`This trail goes in order. Find “${next.name}” first.`);
  }

  if (input.method === "staff") {
    if (cp.verification !== "merchant_confirm" && cp.verification !== "purchase_receipt")
      throw new Error("This checkpoint doesn’t use staff confirmation.");
    if (!cp.location) throw new Error("This checkpoint has no counter to confirm at.");
    const req = requestDemoVisit(orgId, {
      customer: { id: playerId(slug), label: p.state.nickname },
      campaign: { id: hunt.campaign?.id ?? hunt.id, name: hunt.name },
      checkpoint: cp.name,
      location: { id: cp.location.id, name: cp.location.name },
    });
    p.state.pending = p.state.pending.filter((x) => x.checkpointId !== cp.id);
    p.state.pending.push({
      checkpointId: cp.id,
      requestId: req.id,
      code: req.code,
      status: "pending",
      reason: null,
    });
    return {
      outcome: "waiting",
      message: `Show code ${req.code} to the staff at ${cp.location.name}.`,
      points: 0,
    };
  }

  const expected =
    cp.verification === "rotating_qr"
      ? demoCheckpointCode(cp.id)
      : cp.verification === "quiz" || cp.verification === "secret_code"
        ? (cp.answer ?? "")
        : null;
  if (expected === null) throw new Error("Ask the staff at the counter to confirm this one.");
  const ok =
    cp.verification === "quiz"
      ? input.value.trim().toLowerCase() === expected.trim().toLowerCase()
      : norm(input.value) === norm(expected);
  if (!ok)
    return {
      outcome: "wrong",
      message:
        cp.verification === "quiz"
          ? "Not quite. Have another think."
          : "That code doesn’t match. Check it and try again.",
      points: 0,
    };
  const points = award(slug, cp.id, tick());
  return { outcome: "found", message: `${cp.name} found!`, points };
}

export function claimDemoReward(slug: string): PlayerState {
  const { orgId, hunt } = game(slug);
  const p = refresh(slug);
  if (!p) throw new Error("Join the game first.");
  if (!hunt.reward.enabled) throw new Error("This game has no reward to claim.");
  if (p.state.claim) return structuredClone(p.state);
  if (p.state.found.length < hunt.reward.minCheckpoints)
    throw new Error(`Find ${hunt.reward.minCheckpoints} checkpoints to unlock the reward.`);
  const t = tick();
  const claim: RewardClaim = {
    id: `cl-play-${slug}-${t}`,
    reward: { id: `hunt-reward-${hunt.id}`, name: hunt.reward.description, type: "physical_gift" },
    customer: { id: playerId(slug), label: p.state.nickname },
    status: "claimed",
    pointsSpent: 0,
    claimedAt: iso(t),
    expiresAt: hunt.endsAt ? `${hunt.endsAt}T23:59:59Z` : null,
    redeemedAt: null,
    location: null,
    verifiedBy: null,
    method: null,
    cancelledReason: null,
  };
  demoState(orgId).claims.unshift(claim);
  p.state.claim = {
    id: claim.id,
    pickupCode: pickupCode(claim.id),
    status: "ready",
    claimedAt: claim.claimedAt,
    redeemedAt: null,
    location: null,
  };
  return structuredClone(p.state);
}

/* ---------- Leaderboard ---------- */

function standings(slug: string, hunt: TreasureHunt): PlayStanding[] {
  const others = demoLeaderboard(hunt, 25).map((e) => ({
    player: e.player,
    points: e.points,
    checkpoints: e.checkpoints,
    you: false,
  }));
  const p = players[slug];
  const all = p
    ? [
        ...others,
        {
          player: p.state.nickname,
          points: p.state.points,
          checkpoints: p.state.found.length,
          you: true,
        },
      ]
    : others;
  return all
    .sort((a, b) => b.points - a.points || Number(a.you) - Number(b.you))
    .map((x, i) => ({ ...x, rank: i + 1 }));
}

function rankOf(slug: string, hunt: TreasureHunt) {
  if (!hunt.leaderboard.enabled) return null;
  return standings(slug, hunt).find((x) => x.you)?.rank ?? null;
}

export function demoStandingsFor(slug: string): PlayStanding[] {
  const { hunt } = game(slug);
  if (!hunt.leaderboard.enabled) throw new Error("This game doesn’t have a leaderboard.");
  return standings(slug, hunt);
}

/** Demo only: answers a visitor would find on posters and in clues, so the game can be tried. */
export function demoHints(slug: string) {
  const { hunt } = game(slug);
  return hunt.checkpoints.map((c) => ({
    checkpointId: c.id,
    hint:
      c.verification === "rotating_qr"
        ? `Poster code: ${demoCheckpointCode(c.id)}`
        : c.verification === "secret_code" || c.verification === "quiz"
          ? `Answer: ${c.answer}`
          : "Staff confirm this one on the Counter page",
  }));
}
