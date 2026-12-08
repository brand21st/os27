/*
 * Player app contracts (/play/[slug], proposed, M7). Public endpoints under /api/v1/public.
 * The API never sends quiz answers, secret codes or other players' contact details, and
 * awards points only after it has verified a checkpoint itself.
 */
import { z } from "zod";

export type PlayVerification =
  "rotating_qr" | "merchant_confirm" | "purchase_receipt" | "quiz" | "secret_code";

export interface PlayCheckpoint {
  id: string;
  number: number;
  name: string;
  clue: string;
  points: number;
  kind: "physical" | "digital";
  verification: PlayVerification;
  location: { id: string; name: string; latitude: number | null; longitude: number | null } | null;
  /** Quiz only. The answer stays on the server. */
  question: string | null;
}

export interface PlayCampaign {
  slug: string;
  name: string;
  description: string;
  organiser: string;
  /** scheduled = not started yet; ended = no more points can be earned. */
  status: "scheduled" | "active" | "ended";
  startsAt: string | null;
  endsAt: string | null;
  order: "any" | "sequential";
  /** Checkpoints needed to finish. */
  required: number;
  completionBonus: number;
  checkpoints: PlayCheckpoint[];
  reward: { description: string; minCheckpoints: number } | null;
  leaderboard: { enabled: boolean; rankBy: "points" | "checkpoints" | "fastest" } | null;
}

export interface PlayerFound {
  checkpointId: string;
  at: string;
  points: number;
}

export interface PlayerPending {
  checkpointId: string;
  requestId: string;
  /** Six digits staff match against the Counter queue. */
  code: string;
  status: "pending" | "rejected";
  reason: string | null;
}

export interface PlayerState {
  nickname: string;
  joinedAt: string;
  points: number;
  found: PlayerFound[];
  pending: PlayerPending[];
  finishedAt: string | null;
  claim: {
    id: string;
    pickupCode: string;
    status: "ready" | "redeemed";
    claimedAt: string;
    redeemedAt: string | null;
    location: string | null;
  } | null;
  rank: number | null;
}

export interface PlayStanding {
  rank: number;
  player: string;
  points: number;
  checkpoints: number;
  you: boolean;
}

export const JoinInput = z.object({
  nickname: z
    .string()
    .trim()
    .min(3, "Use at least 3 characters")
    .max(20, "Keep it under 20 characters")
    .regex(/^[\p{L}\p{N} _-]+$/u, "Letters, numbers, spaces, - and _ only"),
  acceptRules: z.literal(true, { message: "Please accept the rules to play" }),
  offers: z.boolean(),
});
export type JoinInput = z.input<typeof JoinInput>;

export type VerifyInput =
  | { checkpointId: string; method: "code"; value: string }
  | { checkpointId: string; method: "answer"; value: string }
  | { checkpointId: string; method: "staff" };

export interface VerifyResult {
  outcome: "found" | "waiting" | "wrong";
  message: string;
  points: number;
}
