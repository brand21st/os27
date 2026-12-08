/*
 * DEMO MODE — Automations. Nothing here runs for real and nothing is sent.
 *
 * Seeded workflows use the demo organisation's real campaigns, locations, rewards, coupons and
 * tiers. Their run history is produced by the same simulator as "Test workflow", walked over the
 * demo customers (masked labels only) with their real balances, visits, tiers and WhatsApp
 * consent, so a run never shows a message going to someone who hasn't agreed to it.
 */
import {
  type AutomationOptions,
  simulate,
  triggerLabel,
  workflowProblems,
} from "./automation-format";
import type {
  TestProfile,
  TestStepResult,
  WhatsAppTemplate,
  WorkflowMeta,
  WorkflowRun,
  WorkflowStatus,
  WorkflowStep,
  WorkflowSummary,
  WorkflowTrigger,
} from "./contracts";
import { demoCouponsSnapshot } from "./coupon-queries";
import { demoCampaignList } from "./demo-campaigns";
import { demoCustomers, STAFF_NAME } from "./demo-customers";
import { DEMO_NOW } from "./demo-rewards";
import { recordDemoAudit } from "./demo-settings";
import { integrationById } from "./integrations-catalog";
import { demoLoyaltySnapshot } from "./loyalty-queries";
import { demoNetworkSnapshot } from "./network-queries";
import { demoState } from "./reward-queries";

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString();
let clock = DEMO_NOW;
const now = () => (clock += 1000);

type Stored = Omit<WorkflowSummary, "stats" | "lastRunAt"> & { runs: WorkflowRun[] };
interface OrgState {
  workflows: Stored[];
  templates: WhatsAppTemplate[];
}

const TEMPLATES: Record<string, WhatsAppTemplate[]> = {
  "demo-festival": [
    {
      id: "tpl-winback",
      name: "We miss you",
      status: "approved",
      preview:
        "Hi {{first_name}}, it’s been a while! Scan any festival QR code this week for 100 bonus points.",
    },
    {
      id: "tpl-reward-ready",
      name: "Reward ready",
      status: "approved",
      preview: "Good news {{first_name}}: you have {{points}} points, enough for a reward.",
    },
    {
      id: "tpl-lantern",
      name: "Lantern parade invite",
      status: "pending",
      preview: "Join the lantern parade on Saturday, show this message for priority entry.",
    },
  ],
  "demo-retail": [
    {
      id: "tpl-thanks",
      name: "Thank you for shopping",
      status: "approved",
      preview: "Thanks for visiting {{store}}, {{first_name}}! Your points balance is {{points}}.",
    },
    {
      id: "tpl-sale",
      name: "Weekend sale",
      status: "rejected",
      preview: "Massive weekend sale, everything must go!",
    },
  ],
};

let n = 0;
const sid = () => `st-seed-${++n}`;

function seeds(orgId: string): Omit<Stored, "runs" | "version" | "updatedAt" | "updatedBy">[] {
  if (orgId === "demo-festival")
    return [
      {
        id: "wf-welcome",
        name: "Welcome new treasure hunters",
        description:
          "Thanks people for joining the treasure hunt and nudges them towards a second visit.",
        status: "active",
        trigger: { kind: "joined_campaign", campaignId: "c1" },
        steps: [
          {
            id: sid(),
            type: "action",
            action: { kind: "award_points", points: 50, reason: "Welcome bonus" },
          },
          { id: sid(), type: "action", action: { kind: "assign_tag", tag: "treasure-hunter" } },
          { id: sid(), type: "wait", amount: 2, unit: "days" },
          {
            id: sid(),
            type: "branch",
            rule: { field: "verified_visits", op: "gte", value: "2" },
            yes: [
              {
                id: sid(),
                type: "action",
                action: { kind: "generate_coupon", couponId: "cp-cafe" },
              },
            ],
            no: [
              {
                id: sid(),
                type: "action",
                action: { kind: "add_to_segment", segment: "Needs a nudge" },
              },
            ],
          },
        ],
      },
      {
        id: "wf-ready",
        name: "Ready to redeem",
        description: "Flags people with enough points for a reward after a verified visit.",
        status: "paused",
        trigger: { kind: "visit_verified", locationId: null },
        steps: [
          {
            id: sid(),
            type: "condition",
            rule: { field: "points_balance", op: "gte", value: "200" },
          },
          {
            id: sid(),
            type: "condition",
            rule: { field: "has_tag", op: "is_not", value: "ready-to-redeem" },
          },
          { id: sid(), type: "action", action: { kind: "assign_tag", tag: "ready-to-redeem" } },
          {
            id: sid(),
            type: "action",
            action: { kind: "add_to_segment", segment: "Ready to redeem" },
          },
        ],
      },
      {
        id: "wf-winback",
        name: "Win back lapsed visitors",
        description: "Reaches out to people who haven’t visited in three weeks.",
        status: "draft",
        trigger: { kind: "became_inactive", days: 21 },
        steps: [
          {
            id: sid(),
            type: "action",
            action: { kind: "send_whatsapp", templateId: "tpl-winback" },
          },
          { id: sid(), type: "wait", amount: 7, unit: "days" },
          {
            id: sid(),
            type: "branch",
            rule: { field: "days_since_last_visit", op: "lte", value: "7" },
            yes: [
              {
                id: sid(),
                type: "action",
                action: { kind: "award_points", points: 100, reason: "Welcome back" },
              },
            ],
            no: [
              { id: sid(), type: "action", action: { kind: "add_to_segment", segment: "Lapsed" } },
            ],
          },
        ],
      },
    ];
  if (orgId === "demo-retail")
    return [
      {
        id: "wf-members",
        name: "Members’ welcome",
        description: "Rewards new members and gives non-Gold members a discount code.",
        status: "active",
        trigger: { kind: "joined_campaign", campaignId: "c2" },
        steps: [
          {
            id: sid(),
            type: "action",
            action: { kind: "award_points", points: 25, reason: "Welcome bonus" },
          },
          {
            id: sid(),
            type: "branch",
            rule: { field: "loyalty_tier", op: "is", value: "Gold" },
            yes: [{ id: sid(), type: "action", action: { kind: "assign_tag", tag: "vip" } }],
            no: [
              {
                id: sid(),
                type: "action",
                action: { kind: "generate_coupon", couponId: "cp-members" },
              },
            ],
          },
        ],
      },
      {
        id: "wf-big-spend",
        name: "Big spender thank-you",
        description: "Bonus points for purchases over ₹2,000.",
        status: "draft",
        trigger: { kind: "purchase_completed", minAmount: 2000 },
        steps: [
          {
            id: sid(),
            type: "action",
            action: { kind: "award_points", points: 100, reason: "Thank you" },
          },
          {
            id: sid(),
            type: "action",
            action: { kind: "send_whatsapp", templateId: "tpl-thanks" },
          },
        ],
      },
    ];
  return [];
}

/** Deterministic pseudo-random numbers so the history is the same on every load. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

/* ---------- Options ---------- */

export function demoAutomationOptions(orgId: string): AutomationOptions {
  const loyalty = demoLoyaltySnapshot(orgId);
  return {
    campaigns: demoCampaignList().map((c) => ({ id: c.id, name: c.name, status: c.status })),
    locations: demoNetworkSnapshot(orgId).locations.map((l) => ({ id: l.id, name: l.name })),
    rewards: demoState(orgId).rewards.map((r) => ({ id: r.id, name: r.name, status: r.status })),
    coupons: demoCouponsSnapshot(orgId).map((c) => ({ id: c.id, name: c.name, status: c.status })),
    tiers: loyalty?.tiers.map((t) => t.name) ?? [],
    templates: structuredClone(state(orgId).templates),
    integrations: {
      whatsapp: integrationById("whatsapp")?.availability === "available",
      pos: integrationById("pos")?.availability === "available",
    },
  };
}

/* ---------- Seeded history ---------- */

const ERRORS = [
  "The coupon service didn’t respond in time, so no code was issued. Nothing was charged to the customer.",
  "Points couldn’t be added because the customer’s loyalty account was locked by staff for review.",
];

function seedRuns(orgId: string, wf: Stored, o: AutomationOptions, until: number): WorkflowRun[] {
  const rand = rng(wf.id.length * 7919 + orgId.length);
  const customers = demoCustomers(orgId).filter((c) =>
    wf.trigger.kind === "visit_verified" ? c.counts.verifiedActions > 0 : true,
  );
  const count = Math.min(customers.length, wf.status === "active" ? 36 : 14);
  const runs: WorkflowRun[] = [];
  for (let i = 0; i < count; i++) {
    const c = customers[Math.floor(rand() * customers.length)];
    const start = until - Math.floor(rand() * 28 * DAY) - 3_600_000;
    const profile: TestProfile = {
      pointsBalance: c.loyalty?.balance ?? 0,
      verifiedVisits: c.counts.verifiedActions,
      tier: c.loyalty?.tierName ?? "",
      tags: "",
      whatsappConsent: c.consent.whatsapp,
      daysSinceLastVisit: Math.max(0, Math.floor((start - Date.parse(c.lastActiveAt)) / DAY)),
    };
    const failAt = i % 13 === 5 ? ERRORS[i % 2] : null;
    let failed = false;
    const steps = simulate(wf, profile, o, "run", {
      start,
      now: until,
      fail: (s) => {
        if (!failAt || failed || s.type !== "action") return null;
        const kind = failAt === ERRORS[0] ? "generate_coupon" : "award_points";
        if (s.action.kind !== kind) return null;
        failed = true;
        return failAt;
      },
    });
    const last = steps[steps.length - 1];
    const status: WorkflowRun["status"] =
      last?.outcome === "failed"
        ? "failed"
        : last?.outcome === "waiting"
          ? "waiting"
          : last?.outcome === "stopped"
            ? "stopped"
            : "completed";
    runs.push({
      id: `run-${wf.id}-${i + 1}`,
      customer: c.label,
      startedAt: iso(start),
      finishedAt: status === "waiting" ? null : iso(last?.at ?? start),
      status,
      trigger: triggerLabel(wf.trigger, o),
      steps: steps.map((s) => ({ ...s, at: iso(s.at) })),
    });
  }
  return runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

/* ---------- Store ---------- */

const store: Record<string, OrgState> = {};

function state(orgId: string): OrgState {
  let s = store[orgId];
  if (!s) {
    s = store[orgId] = { workflows: [], templates: TEMPLATES[orgId] ?? [] };
    const o = demoAutomationOptions(orgId);
    s.workflows = seeds(orgId).map((w, i) => {
      const updatedAt = DEMO_NOW - (i + 1) * 6 * DAY;
      const stored: Stored = {
        ...w,
        version: 2 + i,
        updatedAt: iso(w.status === "active" ? DEMO_NOW - 30 * DAY : updatedAt),
        updatedBy: STAFF_NAME,
        runs: [],
      };
      if (w.status !== "draft")
        stored.runs = seedRuns(orgId, stored, o, w.status === "paused" ? updatedAt : DEMO_NOW);
      return stored;
    });
  }
  return s;
}

function summarise(w: Stored): WorkflowSummary {
  const { runs, ...rest } = w;
  const since = DEMO_NOW - 30 * DAY;
  const recent = runs.filter((r) => Date.parse(r.startedAt) >= since);
  return structuredClone({
    ...rest,
    stats: {
      runs30d: recent.length,
      completed30d: recent.filter((r) => r.status === "completed").length,
      failed30d: recent.filter((r) => r.status === "failed").length,
      waiting: runs.filter((r) => r.status === "waiting").length,
    },
    lastRunAt: runs[0]?.startedAt ?? null,
  });
}

function find(orgId: string, id: string) {
  const w = state(orgId).workflows.find((x) => x.id === id);
  if (!w) throw new Error("That workflow doesn’t exist in this organisation.");
  return w;
}

export function demoWorkflows(orgId: string): WorkflowSummary[] {
  return state(orgId).workflows.map(summarise);
}

export function demoWorkflow(orgId: string, id: string): WorkflowSummary | null {
  const w = state(orgId).workflows.find((x) => x.id === id);
  return w ? summarise(w) : null;
}

export function demoWorkflowRuns(orgId: string, id: string): WorkflowRun[] {
  return structuredClone(state(orgId).workflows.find((x) => x.id === id)?.runs ?? []);
}

/* ---------- Writes ---------- */

const target = (w: Stored) => ({ type: "workflow", id: w.id, name: w.name });

export function createDemoWorkflow(
  orgId: string,
  input: WorkflowMeta & { trigger: WorkflowTrigger },
): WorkflowSummary {
  const s = state(orgId);
  if (s.workflows.some((w) => w.name.toLowerCase() === input.name.toLowerCase()))
    throw new Error("A workflow with that name already exists.");
  const w: Stored = {
    id: `wf-${now().toString(36)}`,
    name: input.name,
    description: input.description,
    status: "draft",
    trigger: input.trigger,
    steps: [],
    version: 1,
    updatedAt: iso(clock),
    updatedBy: STAFF_NAME,
    runs: [],
  };
  s.workflows.unshift(w);
  recordDemoAudit(orgId, {
    action: "workflow.created",
    category: "automations",
    summary: `Created the workflow “${w.name}” as a draft`,
    target: target(w),
  });
  return summarise(w);
}

export function saveDemoWorkflow(
  orgId: string,
  id: string,
  input: WorkflowMeta & { trigger: WorkflowTrigger; steps: WorkflowStep[]; version: number },
): WorkflowSummary {
  const w = find(orgId, id);
  if (w.status === "active") throw new Error("Pause the workflow before editing it.");
  if (input.version !== w.version)
    throw new Error(
      "Someone else saved this workflow in the meantime. Reload to see their changes.",
    );
  if (
    state(orgId).workflows.some(
      (x) => x.id !== id && x.name.toLowerCase() === input.name.toLowerCase(),
    )
  )
    throw new Error("A workflow with that name already exists.");
  Object.assign(w, {
    name: input.name,
    description: input.description,
    trigger: input.trigger,
    steps: structuredClone(input.steps),
    version: w.version + 1,
    updatedAt: iso(now()),
    updatedBy: STAFF_NAME,
  });
  recordDemoAudit(orgId, {
    action: "workflow.updated",
    category: "automations",
    summary: `Saved version ${w.version} of the workflow “${w.name}”`,
    target: target(w),
  });
  return summarise(w);
}

export type WorkflowCommand = "activate" | "pause" | "resume";

export function demoWorkflowAction(
  orgId: string,
  id: string,
  action: WorkflowCommand,
): WorkflowSummary {
  const w = find(orgId, id);
  const next: Record<WorkflowCommand, [WorkflowStatus[], WorkflowStatus]> = {
    activate: [["draft"], "active"],
    pause: [["active"], "paused"],
    resume: [["paused"], "active"],
  };
  const [from, to] = next[action];
  if (!from.includes(w.status)) throw new Error(`The workflow is already ${w.status}.`);
  if (to === "active") {
    const problems = workflowProblems(w, demoAutomationOptions(orgId));
    if (problems.length) throw new Error(problems[0]);
  }
  w.status = to;
  w.updatedAt = iso(now());
  w.updatedBy = STAFF_NAME;
  const verb = { activate: "Switched on", pause: "Paused", resume: "Resumed" }[action];
  recordDemoAudit(orgId, {
    action: `workflow.${action === "activate" ? "activated" : action === "pause" ? "paused" : "resumed"}`,
    category: "automations",
    summary:
      action === "pause"
        ? `Paused the workflow “${w.name}”. Customers already in it stay where they are until it resumes`
        : `${verb} the workflow “${w.name}”`,
    target: target(w),
  });
  return summarise(w);
}

/** Test run: walks the (possibly unsaved) workflow for a sample profile. Sends and saves nothing. */
export function testDemoWorkflow(
  orgId: string,
  wf: Pick<WorkflowSummary, "steps">,
  profile: TestProfile,
) {
  return simulate(wf, profile, demoAutomationOptions(orgId), "test").map((r): TestStepResult => ({
    stepId: r.stepId,
    label: r.label,
    outcome: r.outcome,
    detail: r.detail,
  }));
}
