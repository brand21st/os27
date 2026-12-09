/*
 * Plain-language labels, the checks a workflow must pass before it's switched on, and the test
 * simulator. Ported from apps/web/lib/dashboard/automation-format.ts so the dashboard and the
 * API describe steps the same way; keep the two in step.
 */
import type { Action, Rule, Step, TestWorkflowBody, Trigger } from "./automations.schemas.js";

export type ActionKind = Action["kind"];
export type StepOutcome = "done" | "skipped" | "failed" | "waiting" | "stopped";

/** `AutomationOptions` in apps/web/lib/dashboard/automation-format.ts. */
export interface AutomationOptions {
  campaigns: { id: string; name: string; status: string }[];
  locations: { id: string; name: string }[];
  rewards: { id: string; name: string; status: string }[];
  coupons: { id: string; name: string; status: string }[];
  tiers: string[];
  templates: { id: string; name: string; status: string; preview: string }[];
  integrations: { whatsapp: boolean; pos: boolean };
  /** Actions the engine can't carry out yet. A workflow using one can't be switched on. */
  unavailableActions: ActionKind[];
}

/**
 * What the engine can't do yet: there's no WhatsApp provider, coupon codes can't be issued to a
 * named customer, and entering someone in a campaign needs them to join it themselves.
 */
export const UNAVAILABLE_ACTIONS: ActionKind[] = [
  "send_whatsapp",
  "generate_coupon",
  "trigger_campaign",
];

const nameOf = (list: { id: string; name: string }[], id: string | null) =>
  id ? (list.find((x) => x.id === id)?.name ?? "a deleted item") : null;

export function triggerLabel(t: Trigger, o: AutomationOptions) {
  switch (t.kind) {
    case "joined_campaign":
      return `Customer joins ${nameOf(o.campaigns, t.campaignId) ?? "any campaign"}`;
    case "visit_verified":
      return `Visit verified at ${nameOf(o.locations, t.locationId) ?? "any location"}`;
    case "reward_claimed":
      return `Claims ${nameOf(o.rewards, t.rewardId) ?? "any reward"}`;
    case "purchase_completed":
      return t.minAmount ? `Purchase over ₹${t.minAmount.toLocaleString("en-IN")}` : "Any purchase";
    case "became_inactive":
      return `No activity for ${t.days} day${t.days === 1 ? "" : "s"}`;
  }
}

const FIELD_LABEL: Record<Rule["field"], string> = {
  points_balance: "Points balance",
  verified_visits: "Verified visits",
  loyalty_tier: "Loyalty tier",
  has_tag: "Tag",
  whatsapp_consent: "WhatsApp consent",
  days_since_last_visit: "Days since last visit",
};

export function ruleLabel(r: Rule) {
  if (r.field === "whatsapp_consent")
    return (r.value === "yes") === (r.op === "is")
      ? "Agreed to WhatsApp messages"
      : "Hasn’t agreed to WhatsApp messages";
  if (r.field === "has_tag")
    return `${r.op === "is" ? "Has" : "Doesn’t have"} the tag “${r.value || "…"}”`;
  if (r.field === "loyalty_tier")
    return `Loyalty tier ${r.op === "is" ? "is" : "isn’t"} ${r.value || "…"}`;
  return `${FIELD_LABEL[r.field]} ${r.op === "gte" ? "≥" : "≤"} ${r.value || "…"}`;
}

export function actionLabel(a: Action, o: AutomationOptions) {
  switch (a.kind) {
    case "award_points":
      return `Award ${a.points.toLocaleString("en-IN")} points`;
    case "assign_tag":
      return `Assign the tag “${a.tag || "…"}”`;
    case "generate_coupon":
      return `Issue a code from ${nameOf(o.coupons, a.couponId) ?? "…"}`;
    case "send_whatsapp":
      return `Send WhatsApp “${o.templates.find((t) => t.id === a.templateId)?.name ?? "…"}”`;
    case "add_to_segment":
      return `Add to the segment “${a.segment || "…"}”`;
    case "trigger_campaign":
      return `Enter them in ${nameOf(o.campaigns, a.campaignId) ?? "…"}`;
  }
}

export function stepLabel(s: Step, o: AutomationOptions) {
  switch (s.type) {
    case "condition":
      return `Only if: ${ruleLabel(s.rule)}`;
    case "wait":
      return `Wait ${s.amount} ${s.amount === 1 ? s.unit.replace(/s$/, "") : s.unit}`;
    case "action":
      return actionLabel(s.action, o);
    case "branch":
      return `Branch: ${ruleLabel(s.rule)}?`;
    case "end":
      return "End";
  }
}

/** Every step in the tree, by id. */
export function indexSteps(steps: Step[], into = new Map<string, Step>()) {
  for (const s of steps) {
    into.set(s.id, s);
    if (s.type === "branch") {
      indexSteps(s.yes, into);
      indexSteps(s.no, into);
    }
  }
  return into;
}

/** Same checks as `workflowProblems` in the web helper, plus actions the engine can't run. */
export function workflowProblems(
  wf: { trigger: Trigger; steps: Step[] },
  o: AutomationOptions,
): string[] {
  const out: string[] = [];
  const t = wf.trigger;
  if (t.kind === "purchase_completed" && !o.integrations.pos)
    out.push(
      "Purchase triggers need a POS integration, which isn’t available yet. Choose another trigger.",
    );
  if (
    t.kind === "joined_campaign" &&
    t.campaignId &&
    !o.campaigns.some((c) => c.id === t.campaignId)
  )
    out.push("The trigger’s campaign no longer exists.");
  if (
    t.kind === "visit_verified" &&
    t.locationId &&
    !o.locations.some((l) => l.id === t.locationId)
  )
    out.push("The trigger’s location no longer exists.");
  if (t.kind === "reward_claimed" && t.rewardId && !o.rewards.some((r) => r.id === t.rewardId))
    out.push("The trigger’s reward no longer exists.");
  if (t.kind === "became_inactive" && !(t.days >= 1))
    out.push("Set how many days without activity counts as inactive.");
  if (wf.steps.length === 0) out.push("Add at least one step after the trigger.");

  let actions = 0;
  let n = 0;
  const check = (list: Step[]) => {
    list.forEach((s, i) => {
      n++;
      const where = `Step ${n}`;
      if (s.type === "end" && i !== list.length - 1)
        out.push(`${where}: an End step has to be the last step on its path.`);
      if (s.type === "wait" && !(s.amount >= 1)) out.push(`${where}: set how long to wait.`);
      if ((s.type === "condition" || s.type === "branch") && !s.rule.value)
        out.push(`${where}: finish the rule.`);
      if (s.type === "branch") {
        check(s.yes);
        check(s.no);
      }
      if (s.type !== "action") return;
      actions++;
      const a = s.action;
      if (o.unavailableActions.includes(a.kind)) {
        out.push(
          `${where}: “${actionLabel(a, o)}” isn’t available yet. Remove this step to switch the workflow on.`,
        );
        return;
      }
      if (a.kind === "award_points" && !(a.points >= 1)) out.push(`${where}: enter the points.`);
      if ((a.kind === "assign_tag" && !a.tag) || (a.kind === "add_to_segment" && !a.segment))
        out.push(`${where}: enter a name.`);
    });
  };
  check(wf.steps);
  if (wf.steps.length > 0 && actions === 0)
    out.push("Add at least one action. Without one the workflow does nothing.");
  return out;
}

type Profile = TestWorkflowBody["profile"];

export function evaluate(r: Rule, p: Profile): boolean {
  const num = Number(r.value);
  switch (r.field) {
    case "points_balance":
      return r.op === "gte" ? p.pointsBalance >= num : p.pointsBalance <= num;
    case "verified_visits":
      return r.op === "gte" ? p.verifiedVisits >= num : p.verifiedVisits <= num;
    case "days_since_last_visit":
      return r.op === "gte" ? p.daysSinceLastVisit >= num : p.daysSinceLastVisit <= num;
    case "loyalty_tier":
      return (p.tier.toLowerCase() === r.value.toLowerCase()) === (r.op === "is");
    case "has_tag": {
      const tags = p.tags
        .split(",")
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);
      return tags.includes(r.value.toLowerCase()) === (r.op === "is");
    }
    case "whatsapp_consent":
      return (p.whatsappConsent === (r.value === "yes")) === (r.op === "is");
  }
}

export interface TestStepResult {
  stepId: string;
  label: string;
  outcome: StepOutcome;
  detail: string;
}

/** Walks the workflow for a made-up customer. Waits are skipped; nothing is sent or saved. */
export function simulate(steps: Step[], profile: Profile, o: AutomationOptions): TestStepResult[] {
  const out: TestStepResult[] = [];
  const p = { ...profile };
  const push = (s: Step, outcome: StepOutcome, detail: string) =>
    out.push({ stepId: s.id, label: stepLabel(s, o), outcome, detail });

  const go = (list: Step[]): boolean => {
    for (const s of list) {
      if (s.type === "end") {
        push(s, "done", "The workflow ends here.");
        return false;
      }
      if (s.type === "wait") {
        push(s, "done", "Skipped in a test. A real run would pause here.");
        continue;
      }
      if (s.type === "condition") {
        if (!evaluate(s.rule, p)) {
          push(s, "stopped", "Condition not met, so the workflow stops for this customer.");
          return false;
        }
        push(s, "done", "Condition met.");
        continue;
      }
      if (s.type === "branch") {
        const yes = evaluate(s.rule, p);
        push(s, "done", yes ? "Yes, so the yes path runs." : "No, so the no path runs.");
        if (!go(yes ? s.yes : s.no)) return false;
        continue;
      }
      const a = s.action;
      if (o.unavailableActions.includes(a.kind)) {
        push(s, "failed", "This action isn’t available yet, so a real run would stop here.");
        return false;
      }
      switch (a.kind) {
        case "award_points":
          p.pointsBalance += a.points;
          push(s, "done", `Would add ${a.points} points (balance ${p.pointsBalance}).`);
          break;
        case "assign_tag":
          p.tags = p.tags ? `${p.tags}, ${a.tag}` : a.tag;
          push(s, "done", `Would tag them “${a.tag}”.`);
          break;
        case "add_to_segment":
          push(s, "done", `Would add them to “${a.segment}”.`);
          break;
        default:
          push(s, "failed", "This action isn’t available yet, so a real run would stop here.");
          return false;
      }
    }
    return true;
  };
  go(steps);
  return out;
}
