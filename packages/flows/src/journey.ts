import {
  placingForPort,
  type PublicContest,
  publicContest,
  type PublicOtp,
  publicOtp,
  type PublicReferral,
  publicReferral,
} from "./community.js";
import { isFormStep, type PublicForm, publicForm } from "./forms.js";
import type { FlowGraph } from "./graph.js";
import {
  isGameStep,
  type PublicGame,
  type PublicLocation,
  prizeForPort,
  publicGame,
  publicLocation,
} from "./games.js";
import { findTrigger } from "./interpreter.js";
import { challengeUnit, defaultRegistry } from "./nodes.js";
import type { NodeRegistry } from "./registry.js";
import type { RunState } from "./runtime.js";

// What a participant sees of their own journey on the campaign page. Internal steps
// (conditions, tags, analytics) are never shown; wording is plain and second person.

export interface JourneyRewardGrant {
  nodeId: string;
  rewardName: string;
  status: "unlocked" | "unavailable";
}

export interface JourneyInput {
  graph: FlowGraph;
  state: Pick<RunState, "nodeId" | "wait" | "memory"> & {
    /** The stored run status (`cancelled` exists only in the database). */
    status: RunState["status"] | "cancelled";
  };
  /** Step log in order, as stored in `flow_run_steps` (`port` since phase 12). */
  steps: { nodeId: string; outcome: string; port?: string | null }[];
  grants: JourneyRewardGrant[];
  /** Codes "Generate code" steps created for the participant (phase 9). */
  codes?: { nodeId: string; code: string }[];
  /** Quiz scores of answered quiz steps (phase 11). */
  responses?: { nodeId: string; score: number | null; total: number | null }[];
}

export interface JourneyView {
  /** `not_started`: the participant joined and the journey starts with their form (phase 11). */
  status: "not_started" | "in_progress" | "completed" | "ended";
  /** What the participant should do or wait for now. */
  next: {
    title: string;
    detail?: string;
    progress?: { done: number; needed: number };
    /** ISO time the current step must be finished by. */
    deadline?: string;
    /** ISO time the next step opens (after a delay). */
    opensAt?: string;
    /** A form to fill in now (phase 11): quiz answers are never included. */
    form?: PublicForm;
    /** A game to play now (phase 12): prize names only. */
    game?: PublicGame;
    /** A location to share now (phase 12). */
    location?: PublicLocation;
    /** Treasure hunt clues to show (phase 12): solved ones and the open ones. */
    clues?: { text: string; solved: boolean }[];
    /** A WhatsApp number to verify now (phase 13). */
    otp?: PublicOtp;
    /** A contest to enter, or whose results they wait for (phase 13). */
    contest?: PublicContest;
    /** Friends to invite (phase 13): the link comes from `POST …/journey/referral`. */
    referral?: PublicReferral;
  } | null;
  /** Visible milestones so far, oldest first. */
  milestones: {
    nodeId: string;
    kind:
      | "visits"
      | "points"
      | "reward"
      | "goal"
      | "code"
      | "quiz"
      | "prize"
      | "hunt"
      | "challenge"
      | "verified"
      | "placed"
      | "referral";
    title: string;
    /** `code` milestones: the participant's code. */
    code?: string;
  }[];
  thankYou: { title: string; message: string } | null;
  /** Journeys that ended at a Redirect step: the page to continue to (phase 10). */
  redirect: { url: string; label: string } | null;
}

/** Steps that give out one of the organization's rewards. */
const REWARD_STEPS = new Set([
  "reward.unlock",
  "reward.coupon",
  "reward.discount",
  "reward.gift",
  "reward.voucher",
]);

const VISIBLE = new Set([
  "engagement.shop_checkin",
  "reward.loyalty_points",
  ...REWARD_STEPS,
  "automation.unique_code",
  "analytics.goal",
  "engagement.quiz",
  "engagement.spin_win",
  "engagement.scratch_card",
  "engagement.treasure_hunt",
  "engagement.challenge",
  "customer.whatsapp_otp",
  "engagement.contest",
  "engagement.referral",
]);

export function journeyView(
  input: JourneyInput,
  registry: NodeRegistry = defaultRegistry,
): JourneyView {
  const nodes = new Map(input.graph.nodes.map((n) => [n.id, n]));
  const grants = new Map(input.grants.map((g) => [g.nodeId, g]));
  const codes = new Map((input.codes ?? []).map((c) => [c.nodeId, c.code]));
  const scores = new Map((input.responses ?? []).map((r) => [r.nodeId, r]));
  const title = (id: string) => {
    const n = nodes.get(id);
    return n?.label || (n ? (registry.get(n.type)?.title ?? n.type) : id);
  };

  const milestones: JourneyView["milestones"] = [];
  const seen = new Set<string>();
  for (const s of input.steps) {
    if (s.outcome !== "passed" || seen.has(s.nodeId)) continue;
    const n = nodes.get(s.nodeId);
    if (!n || !VISIBLE.has(n.type)) continue;
    seen.add(s.nodeId);
    const c = n.config;
    if (n.type === "reward.loyalty_points") {
      milestones.push({
        nodeId: n.id,
        kind: "points",
        title: `You earned ${Number(c.points)} points`,
      });
    } else if (REWARD_STEPS.has(n.type)) {
      const g = grants.get(n.id);
      if (g?.status === "unlocked") {
        milestones.push({
          nodeId: n.id,
          kind: "reward",
          title: `Reward unlocked: ${g.rewardName}`,
        });
      }
    } else if (n.type === "automation.unique_code") {
      const code = codes.get(n.id);
      if (code)
        milestones.push({ nodeId: n.id, kind: "code", title: n.label || "Your code", code });
    } else if (n.type === "engagement.quiz") {
      const r = scores.get(n.id);
      if (r && r.score !== null && r.total !== null && n.config.showScore === true) {
        milestones.push({
          nodeId: n.id,
          kind: "quiz",
          title: `${n.label || String(n.config.title || "Quiz")}: ${r.score} of ${r.total} right`,
        });
      }
    } else if (isGameStep(n.type)) {
      const prize = s.port ? prizeForPort(n, s.port) : null;
      if (prize) milestones.push({ nodeId: n.id, kind: "prize", title: `You won: ${prize.label}` });
    } else if (n.type === "engagement.treasure_hunt") {
      if (s.port === "done") {
        milestones.push({
          nodeId: n.id,
          kind: "hunt",
          title: `${n.label || String(c.title || "Treasure hunt")}: solved`,
        });
      }
    } else if (n.type === "engagement.challenge") {
      if (s.port === "completed") {
        milestones.push({
          nodeId: n.id,
          kind: "challenge",
          title: `Challenge done: ${n.label || String(c.title || "Challenge")}`,
        });
      }
    } else if (n.type === "customer.whatsapp_otp") {
      if (s.port === "verified") {
        milestones.push({ nodeId: n.id, kind: "verified", title: "WhatsApp number verified" });
      }
    } else if (n.type === "engagement.contest") {
      const placing = s.port ? placingForPort(n, s.port) : null;
      if (placing) {
        milestones.push({
          nodeId: n.id,
          kind: "placed",
          title: `${n.label || String(c.title || "Contest")}: ${placing}`,
        });
      }
    } else if (n.type === "engagement.referral") {
      if (s.port === "reached") {
        const target = Number(c.target) || 1;
        milestones.push({
          nodeId: n.id,
          kind: "referral",
          title: `${target} ${target === 1 ? "friend" : "friends"} joined`,
        });
      }
    } else if (n.type === "engagement.shop_checkin") {
      const count = Number(c.count) || 1;
      milestones.push({
        nodeId: n.id,
        kind: "visits",
        title: n.label || `Visited ${count} ${count === 1 ? "place" : "places"}`,
      });
    } else {
      milestones.push({
        nodeId: n.id,
        kind: "goal",
        title: n.label || String(c.name ?? title(n.id)),
      });
    }
  }

  const { state } = input;
  if (state.status === "completed") {
    const end = state.nodeId ? nodes.get(state.nodeId) : undefined;
    const url = String(end?.config.url ?? "");
    return {
      status: "completed",
      next: null,
      milestones,
      thankYou:
        end?.type === "end.thank_you"
          ? { title: String(end.config.title ?? ""), message: String(end.config.message ?? "") }
          : null,
      // Only https links, as the step's settings require.
      redirect:
        end?.type === "end.redirect" && /^https:\/\//i.test(url)
          ? { url, label: String(end.config.label || "Continue") }
          : null,
    };
  }
  if (state.status === "failed" || state.status === "cancelled") {
    return { status: "ended", next: null, milestones, thankYou: null, redirect: null };
  }

  let next: JourneyView["next"] = null;
  const at = state.nodeId ? nodes.get(state.nodeId) : undefined;
  if (state.status === "waiting" && at) {
    if (at.type === "engagement.shop_checkin") {
      const needed = Number(at.config.count) || 1;
      const memory = state.memory[at.id] ?? {};
      const done = Array.isArray(memory.seen) ? memory.seen.length : 0;
      const left = Math.max(needed - done, 0);
      const deadline =
        state.wait?.kind === "event" && state.wait.timeoutAt ? state.wait.timeoutAt : undefined;
      next = {
        title: at.label || `Check in at ${left} more ${left === 1 ? "place" : "places"}`,
        detail: "Scan the QR code at each participating place.",
        progress: { done, needed },
        ...(deadline ? { deadline } : {}),
      };
    } else if (at.type === "reward.prize_redemption") {
      next = {
        title: at.label || "Collect your reward",
        detail: "Show your reward code at a participating shop.",
        ...(state.wait?.kind === "event" && state.wait.timeoutAt
          ? { deadline: state.wait.timeoutAt }
          : {}),
      };
    } else if (
      (at.type === "automation.delay" || at.type === "automation.schedule") &&
      state.wait?.kind === "time"
    ) {
      next = { title: "Your next step unlocks soon", opensAt: state.wait.until };
    } else if (at.type === "automation.webhook_request") {
      // Internal: never show the step's name or address.
      next = { title: "Getting your next step ready" };
    } else if (isFormStep(at.type) && state.wait?.kind === "event") {
      const form = publicForm(at);
      next = {
        title: form?.title ?? title(at.id),
        ...(state.wait.timeoutAt ? { deadline: state.wait.timeoutAt } : {}),
        ...(form ? { form } : {}),
      };
    } else if (isGameStep(at.type) && state.wait?.kind === "event") {
      const game = publicGame(at)!;
      next = {
        title: game.title,
        ...(state.wait.timeoutAt ? { deadline: state.wait.timeoutAt } : {}),
        game,
      };
    } else if (at.type === "condition.location" && state.wait?.kind === "event") {
      const location = publicLocation(at)!;
      next = {
        title: location.title,
        ...(state.wait.timeoutAt ? { deadline: state.wait.timeoutAt } : {}),
        location,
      };
    } else if (at.type === "engagement.treasure_hunt") {
      const clues = Array.isArray(at.config.clues)
        ? (at.config.clues as { id: string; clue: string }[])
        : [];
      const memory = state.memory[at.id] ?? {};
      const found = Array.isArray(memory.found) ? (memory.found as string[]) : [];
      const open = clues.filter((q) => !found.includes(q.id));
      // In order: only the next clue is shown, never the ones after it.
      const shown = at.config.inOrder === false ? open : open.slice(0, 1);
      next = {
        title: at.label || String(at.config.title || "Treasure hunt"),
        detail: "Solve each clue, then scan the QR code at the place it points to.",
        progress: { done: found.length, needed: clues.length },
        clues: [
          ...clues.filter((q) => found.includes(q.id)).map((q) => ({ text: q.clue, solved: true })),
          ...shown.map((q) => ({ text: q.clue, solved: false })),
        ],
        ...(state.wait?.kind === "event" && state.wait.timeoutAt
          ? { deadline: state.wait.timeoutAt }
          : {}),
      };
    } else if (at.type === "engagement.challenge") {
      const c = at.config;
      const memory = state.memory[at.id] ?? {};
      const target = Number(c.target) || 1;
      const done = Math.min(Number(memory.done) || 0, target);
      const unit = challengeUnit({
        measure: String(c.measure),
        target,
        currency: String(c.currency ?? ""),
      });
      next = {
        title: at.label || String(c.title || "Challenge"),
        detail:
          String(c.description ?? "") ||
          (c.measure === "spend" ? `Spend ${target} ${unit}` : `${target} ${unit}`),
        progress: { done, needed: target },
        ...(state.wait?.kind === "event" && state.wait.timeoutAt
          ? { deadline: state.wait.timeoutAt }
          : {}),
      };
    } else if (at.type === "customer.whatsapp_otp" && state.wait?.kind === "event") {
      const otp = publicOtp(at)!;
      next = {
        title: otp.title,
        ...(state.wait.timeoutAt ? { deadline: state.wait.timeoutAt } : {}),
        otp,
      };
    } else if (at.type === "engagement.contest" && state.wait?.kind === "event") {
      const memory = state.memory[at.id] ?? {};
      const contest = publicContest(at, memory.entered === true)!;
      next = contest.entered
        ? {
            title: contest.title,
            detail: "Your entry is in. We'll let you know the results here.",
            contest,
          }
        : {
            title: contest.title,
            ...(contest.closesAt ? { deadline: contest.closesAt } : {}),
            contest,
          };
    } else if (at.type === "engagement.referral") {
      const memory = state.memory[at.id] ?? {};
      const referral = publicReferral(at, Number(memory.joined) || 0)!;
      next = {
        title: referral.title,
        ...(referral.intro ? { detail: referral.intro } : {}),
        progress: { done: referral.joined, needed: referral.target },
        ...(state.wait?.kind === "event" && state.wait.timeoutAt
          ? { deadline: state.wait.timeoutAt }
          : {}),
        referral,
      };
    } else if (at.type === "condition.campaign_completion") {
      next = {
        title: at.label || "Finish the other campaign to carry on",
        ...(state.wait?.kind === "event" && state.wait.timeoutAt
          ? { deadline: state.wait.timeoutAt }
          : {}),
      };
    } else {
      next = { title: title(at.id) };
    }
  }
  return { status: "in_progress", next, milestones, thankYou: null, redirect: null };
}

/**
 * A participant who joined but has no journey yet: when the journey starts with "Form
 * submitted", they see its form; otherwise there is nothing to show (null).
 */
export function notStartedView(
  graph: FlowGraph,
  registry: NodeRegistry = defaultRegistry,
): JourneyView | null {
  const trigger = findTrigger(graph, registry);
  if (trigger?.node.type !== "trigger.form_submission") return null;
  const form = publicForm(trigger.node)!;
  return {
    status: "not_started",
    next: { title: form.title, form },
    milestones: [],
    thankYou: null,
    redirect: null,
  };
}
