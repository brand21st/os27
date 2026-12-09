/*
 * Pure helpers for automations: plain-language labels, the checks a workflow must pass before
 * it can be switched on, and a step-by-step simulator. The simulator powers "Test workflow"
 * in every mode (it sends and saves nothing) and generates the demo run history.
 */
import type {
  ActionKind,
  ConditionField,
  ConditionRule,
  StepOutcome,
  TestProfile,
  TestStepResult,
  TriggerKind,
  WhatsAppTemplate,
  WorkflowAction,
  WorkflowStep,
  WorkflowSummary,
  WorkflowTrigger,
} from "./contracts";

export interface AutomationOptions {
  campaigns: { id: string; name: string; status: string }[];
  locations: { id: string; name: string }[];
  rewards: { id: string; name: string; status: string }[];
  coupons: { id: string; name: string; status: string }[];
  tiers: string[];
  templates: WhatsAppTemplate[];
  /** Whether the integration is live for this organisation. */
  integrations: { whatsapp: boolean; pos: boolean };
  /** Actions the server can't carry out yet. A workflow using one can't be switched on. */
  unavailableActions?: ActionKind[];
}

/** Whether runs can carry out this action today. */
export function actionAvailable(kind: ActionKind, o: AutomationOptions) {
  if (o.unavailableActions?.includes(kind)) return false;
  return kind !== "send_whatsapp" || o.integrations.whatsapp;
}

const nameOf = (list: { id: string; name: string }[], id: string | null) =>
  id ? (list.find((x) => x.id === id)?.name ?? "a deleted item") : null;

export const TRIGGER_LABEL: Record<TriggerKind, string> = {
  joined_campaign: "Customer joins a campaign",
  visit_verified: "QR visit verified",
  reward_claimed: "Reward claimed",
  purchase_completed: "Purchase completed",
  became_inactive: "Customer becomes inactive",
};

export function triggerLabel(t: WorkflowTrigger, o: AutomationOptions) {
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

export const FIELD_LABEL: Record<ConditionField, string> = {
  points_balance: "Points balance",
  verified_visits: "Verified visits",
  loyalty_tier: "Loyalty tier",
  has_tag: "Tag",
  whatsapp_consent: "WhatsApp consent",
  days_since_last_visit: "Days since last visit",
};

export const NUMERIC_FIELDS: ConditionField[] = [
  "points_balance",
  "verified_visits",
  "days_since_last_visit",
];

export function ruleLabel(r: ConditionRule) {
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

export const ACTION_LABEL: Record<ActionKind, string> = {
  award_points: "Award points",
  assign_tag: "Assign tag",
  generate_coupon: "Generate coupon",
  send_whatsapp: "Send WhatsApp message",
  add_to_segment: "Add to segment",
  trigger_campaign: "Trigger another campaign",
};

export function actionLabel(a: WorkflowAction, o: AutomationOptions) {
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

export function stepLabel(s: WorkflowStep, o: AutomationOptions) {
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

/* ---------- Tree helpers ---------- */

export function walk(steps: WorkflowStep[], fn: (s: WorkflowStep, path: WorkflowStep[]) => void) {
  for (const s of steps) {
    fn(s, steps);
    if (s.type === "branch") {
      walk(s.yes, fn);
      walk(s.no, fn);
    }
  }
}

export function countSteps(steps: WorkflowStep[]) {
  let n = 0;
  walk(steps, () => n++);
  return n;
}

/** Returns a copy of the tree with `fn` applied to the list that contains step `id`. */
export function editList(
  steps: WorkflowStep[],
  listId: string,
  fn: (list: WorkflowStep[]) => WorkflowStep[],
): WorkflowStep[] {
  if (listId === "root") return fn(steps);
  return steps.map((s) => {
    if (s.type !== "branch") return s;
    if (listId === `${s.id}:yes`) return { ...s, yes: fn(s.yes) };
    if (listId === `${s.id}:no`) return { ...s, no: fn(s.no) };
    return { ...s, yes: editList(s.yes, listId, fn), no: editList(s.no, listId, fn) };
  });
}

export function replaceStep(steps: WorkflowStep[], step: WorkflowStep): WorkflowStep[] {
  return steps.map((s) =>
    s.id === step.id
      ? step.type === "branch" && s.type === "branch"
        ? { ...step, yes: s.yes, no: s.no }
        : step
      : s.type === "branch"
        ? { ...s, yes: replaceStep(s.yes, step), no: replaceStep(s.no, step) }
        : s,
  );
}

export function removeStep(steps: WorkflowStep[], id: string): WorkflowStep[] {
  return steps
    .filter((s) => s.id !== id)
    .map((s) =>
      s.type === "branch" ? { ...s, yes: removeStep(s.yes, id), no: removeStep(s.no, id) } : s,
    );
}

/* ---------- Checks before switching on ---------- */

export function workflowProblems(
  wf: Pick<WorkflowSummary, "trigger" | "steps">,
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
  if (t.kind === "became_inactive" && !(t.days >= 1))
    out.push("Set how many days without activity counts as inactive.");
  if (wf.steps.length === 0) out.push("Add at least one step after the trigger.");

  let actions = 0;
  let n = 0;
  const check = (list: WorkflowStep[]) => {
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
      if (a.kind !== "send_whatsapp" && !actionAvailable(a.kind, o)) {
        out.push(
          `${where}: “${ACTION_LABEL[a.kind]}” isn’t available yet. Remove this step to switch the workflow on.`,
        );
        return;
      }
      if (a.kind === "award_points" && !(a.points >= 1)) out.push(`${where}: enter the points.`);
      if ((a.kind === "assign_tag" && !a.tag) || (a.kind === "add_to_segment" && !a.segment))
        out.push(`${where}: enter a name.`);
      if (a.kind === "generate_coupon") {
        const c = o.coupons.find((x) => x.id === a.couponId);
        if (!c) out.push(`${where}: choose a coupon.`);
        else if (c.status !== "active") out.push(`${where}: ${c.name} is ${c.status}.`);
      }
      if (a.kind === "trigger_campaign") {
        const c = o.campaigns.find((x) => x.id === a.campaignId);
        if (!c) out.push(`${where}: choose a campaign.`);
        else if (!["active", "scheduled"].includes(c.status))
          out.push(`${where}: ${c.name} isn’t running, so nobody can be entered.`);
      }
      if (a.kind === "send_whatsapp") {
        if (!o.integrations.whatsapp)
          out.push(
            `${where}: WhatsApp messaging isn’t available yet. Remove this step to switch the workflow on.`,
          );
        const tpl = o.templates.find((x) => x.id === a.templateId);
        if (!tpl) out.push(`${where}: choose a message template.`);
        else if (tpl.status !== "approved")
          out.push(`${where}: “${tpl.name}” isn’t approved by WhatsApp yet.`);
      }
    });
  };
  check(wf.steps);
  if (wf.steps.length > 0 && actions === 0)
    out.push("Add at least one action. Without one the workflow does nothing.");
  return out;
}

/* ---------- Simulator ---------- */

export function evaluate(r: ConditionRule, p: TestProfile): boolean {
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

const WAIT_MS = { minutes: 60_000, hours: 3_600_000, days: 86_400_000 };

/**
 * Walks the workflow for one customer. In "test" mode waits are skipped and actions are
 * described as what would happen. In "run" mode (demo history) a wait that hasn't finished by
 * `now` stops the walk with "waiting", and `fail` can force an action to fail.
 */
export function simulate(
  wf: Pick<WorkflowSummary, "steps">,
  profile: TestProfile,
  o: AutomationOptions,
  mode: "test" | "run" = "test",
  run?: { start: number; now: number; fail?: (s: WorkflowStep) => string | null },
): (TestStepResult & { at: number })[] {
  const out: (TestStepResult & { at: number })[] = [];
  let t = run?.start ?? 0;
  const p = { ...profile };
  const would = (test: string, done: string) => (mode === "test" ? test : done);
  const push = (s: WorkflowStep, outcome: StepOutcome, detail: string) =>
    out.push({ stepId: s.id, label: stepLabel(s, o), outcome, detail, at: t });

  const go = (list: WorkflowStep[]): boolean => {
    for (const s of list) {
      t += 1000;
      if (s.type === "end") {
        push(s, "done", "The workflow ends here.");
        return false;
      }
      if (s.type === "wait") {
        const ms = s.amount * WAIT_MS[s.unit];
        if (mode === "run" && run && t + ms > run.now) {
          push(
            s,
            "waiting",
            `Waiting until ${new Date(t + ms).toISOString().slice(0, 16).replace("T", " ")} UTC.`,
          );
          return false;
        }
        t += ms;
        push(s, "done", would("Skipped in a test. A real run would pause here.", "Waited."));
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
      const forced = mode === "run" ? run?.fail?.(s) : null;
      if (forced) {
        push(s, "failed", forced);
        return false;
      }
      switch (a.kind) {
        case "award_points":
          p.pointsBalance += a.points;
          push(
            s,
            "done",
            would(
              `Would add ${a.points} points (balance ${p.pointsBalance}).`,
              `Added ${a.points} points.`,
            ),
          );
          break;
        case "assign_tag":
          p.tags = p.tags ? `${p.tags}, ${a.tag}` : a.tag;
          push(s, "done", would(`Would tag them “${a.tag}”.`, `Tagged “${a.tag}”.`));
          break;
        case "add_to_segment":
          push(s, "done", would(`Would add them to “${a.segment}”.`, `Added to “${a.segment}”.`));
          break;
        case "generate_coupon": {
          const c = o.coupons.find((x) => x.id === a.couponId);
          if (!c || c.status !== "active") {
            push(s, "failed", `${c?.name ?? "The coupon"} isn’t active, so no code can be issued.`);
            return false;
          }
          push(
            s,
            "done",
            would(`Would issue a code from ${c.name}.`, `Issued a code from ${c.name}.`),
          );
          break;
        }
        case "trigger_campaign": {
          const c = o.campaigns.find((x) => x.id === a.campaignId);
          push(
            s,
            "done",
            would(
              `Would enter them in ${c?.name ?? "the campaign"}.`,
              `Entered in ${c?.name ?? "the campaign"}.`,
            ),
          );
          break;
        }
        case "send_whatsapp": {
          const tpl = o.templates.find((x) => x.id === a.templateId);
          if (!p.whatsappConsent) {
            push(s, "skipped", "Not sent: this customer hasn’t agreed to WhatsApp messages.");
            break;
          }
          if (!o.integrations.whatsapp) {
            push(s, "skipped", "Not sent: WhatsApp messaging isn’t available yet.");
            break;
          }
          push(
            s,
            "done",
            would(
              `Would send “${tpl?.name ?? "the template"}”.`,
              `Sent “${tpl?.name ?? "the template"}”.`,
            ),
          );
          break;
        }
      }
    }
    return true;
  };
  go(wf.steps);
  return out;
}

export function newStepId() {
  return `st-${Math.random().toString(36).slice(2, 9)}`;
}

export function defaultStep(type: WorkflowStep["type"], action?: ActionKind): WorkflowStep {
  const id = newStepId();
  switch (type) {
    case "condition":
      return { id, type, rule: { field: "points_balance", op: "gte", value: "" } };
    case "branch":
      return {
        id,
        type,
        rule: { field: "verified_visits", op: "gte", value: "" },
        yes: [],
        no: [],
      };
    case "wait":
      return { id, type, amount: 1, unit: "days" };
    case "end":
      return { id, type };
    case "action": {
      const k = action ?? "award_points";
      const a: WorkflowAction =
        k === "award_points"
          ? { kind: k, points: 50, reason: "" }
          : k === "assign_tag"
            ? { kind: k, tag: "" }
            : k === "add_to_segment"
              ? { kind: k, segment: "" }
              : k === "generate_coupon"
                ? { kind: k, couponId: null }
                : k === "send_whatsapp"
                  ? { kind: k, templateId: null }
                  : { kind: k, campaignId: null };
      return { id, type, action: a };
    }
  }
}
