import { isFormStep, type PublicForm, publicForm } from "./forms.js";
import type { FlowGraph } from "./graph.js";
import { findTrigger } from "./interpreter.js";
import { defaultRegistry } from "./nodes.js";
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
  /** Step log in order, as stored in `flow_run_steps`. */
  steps: { nodeId: string; outcome: string }[];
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
  } | null;
  /** Visible milestones so far, oldest first. */
  milestones: {
    nodeId: string;
    kind: "visits" | "points" | "reward" | "goal" | "code" | "quiz";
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
