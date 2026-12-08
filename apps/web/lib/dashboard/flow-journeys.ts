"use client";

import {
  AI_DECIDED_EVENT,
  advanceRun,
  CONTEST_ENTERED_EVENT,
  CONTEST_RESULT_EVENT,
  OTP_CHECKED_EVENT,
  REFERRAL_JOINED_EVENT,
  type AdvanceInput,
  assignVariant,
  checkResponse,
  drawPrize,
  findTrigger,
  GAME_PLAYED_EVENT,
  isGameStep,
  LOCATION_CHECKED_EVENT,
  type Prize,
  type FlowEvent,
  type FlowGraph,
  type FlowNode,
  FORM_ANSWERED_EVENT,
  FORM_SUBMITTED_EVENT,
  isFormStep,
  LINK_CLICKED_EVENT,
  publicForm,
  initialRunState,
  inputApplies,
  MESSAGE_CONSENT,
  type ParticipantFacts,
  RUN_COMPLETED_EVENT,
  type RunState,
  validateFlow,
  WEBHOOK_DONE_EVENT,
} from "@engage/flows";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";
import type { CustomerSummary } from "./contracts";
import { demoCustomers } from "./demo-customers";
import { demoState as demoRewards } from "./reward-queries";
import { demoUuid, type FlowStats, type MessageCounts, type SegmentStats } from "./flow-queries";
import { demoSegmentMembers, saveDemoManagedMembers } from "./segment-queries";

/* ---------- API shapes (apps/api/src/flows/flows.service.ts: runs, run) ---------- */

export type JourneyStatus = "active" | "waiting" | "completed" | "failed" | "cancelled";

export interface JourneySummary {
  id: string;
  status: JourneyStatus;
  /** The step the journey is at (or ended at). */
  nodeId: string | null;
  flowVersion: number;
  customer: { id: string; label: string };
  startedAt: string;
  updatedAt: string;
  endedAt: string | null;
}

export interface JourneyPage {
  items: JourneySummary[];
  nextBefore: string | null;
}

export interface JourneyDetail extends JourneySummary {
  lastError: string | null;
  steps: {
    seq: number;
    nodeId: string;
    nodeType: string;
    outcome: string;
    port: string | null;
    /** AI steps: the option taken, who chose it, and the AI's short reason. */
    ai?: {
      option: string;
      by: "ai" | "fallback";
      reason: string | null;
      fallbackReason: string | null;
      model: string | null;
    } | null;
    at: string;
  }[];
  /** No addresses and no message text: only what happened. */
  messages: {
    nodeId: string;
    channel: "email" | "sms" | "whatsapp" | "push";
    status: "queued" | "sending" | "sent" | "failed" | "skipped";
    skipReason: "no_consent" | "opted_out" | "no_contact" | "customer_inactive" | null;
    provider: string | null;
    attempts: number;
    lastError: string | null;
    sentAt: string | null;
  }[];
  rewards: {
    nodeId: string;
    status: "unlocked" | "unavailable";
    reason: string | null;
    reward: { id: string; name: string };
    /** The claim's status when a reward was issued (phase 9). */
    claim?: "claimed" | "redeemed" | "expired" | "cancelled" | "reserved" | null;
  }[];
  /** Codes "Generate code" steps created (phase 9). */
  codes?: { nodeId: string; code: string; createdAt: string }[];
  /** "Webhook request" calls: outcomes only, never the address or body (phase 10). */
  webhooks?: {
    nodeId: string;
    event: string;
    status: "queued" | "sending" | "delivered" | "failed" | "expired";
    attempts: number;
    responseStatus: number | null;
    lastError: string | null;
    createdAt: string;
    completedAt: string | null;
  }[];
  /** The customer's profile fields now (phase 10); empty without customers.read. */
  attributes?: { key: string; value: string }[];
  /** Answers to form steps (phase 11); empty without customers.read. */
  answers?: {
    nodeId: string;
    nodeType: string;
    port: string | null;
    score: number | null;
    total: number | null;
    createdAt: string;
    items: { question: string; value: string }[];
  }[];
}

/* ---------- demo mode: demo customers run through the real flow engine ---------- */

const MAX_DEMO_JOURNEYS = 40;

/** Maps a demo customer's UUID back to its demo id (for contest entry ids). */
function rememberDemoCustomer(id: string): string {
  const uuid = demoUuid(id);
  demoCustomerIds.set(uuid, id);
  return uuid;
}
const HOUR = 3_600_000;

/** A demo contest entry (phase 13), as the judging view lists it. */
export interface DemoContestEntry {
  id: string;
  participant: string;
  text: string;
  createdAt: string;
}

interface DemoJourneys {
  runs: JourneyDetail[];
  stats: FlowStats;
  /** Contest entries per contest step (phase 13), oldest first. */
  contests: Record<string, DemoContestEntry[]>;
}

/** The organiser's demo judging per contest step (phase 13), kept in this browser. */
export interface DemoContestJudging {
  judged: Record<string, { shortlisted: boolean; place: string | null }>;
  announcedAt: string | null;
}

export const demoContestKey = (orgId: string, campaignId: string) =>
  `engage-demo-contests:${orgId}:${campaignId}`;

export function readDemoContests(
  orgId: string,
  campaignId: string,
): Record<string, DemoContestJudging> {
  try {
    const raw = window.localStorage.getItem(demoContestKey(orgId, campaignId));
    return raw ? (JSON.parse(raw) as Record<string, DemoContestJudging>) : {};
  } catch {
    return {};
  }
}

const DEMO_ENTRIES = [
  "The lanterns over the lake at closing time.",
  "Sharing chai with strangers at the spice stall.",
  "My daughter's first ride on the giant wheel.",
  "Dancing in the rain by the main stage.",
  "Finding the last clue with five minutes to spare.",
  "The drummers at the gate on the opening night.",
];

type Membership = ReturnType<typeof demoSegmentMembers>;

/** Demo extras a journey has collected so far (phase 9). */
interface DemoExtras {
  purchases: number;
  claims: { rewardId: string; status: string }[];
  /** Profile fields "Update customer" steps set (phase 10). */
  attributes: Record<string, string>;
  /** Whether the customer has a name and a mobile number on file (phase 11). */
  contact?: { name: boolean; phone: boolean };
}

function factsFor(
  c: CustomerSummary,
  visits: number,
  segments: Membership,
  managed: Set<string>,
  extras: DemoExtras = { purchases: 0, claims: [], attributes: {} },
): ParticipantFacts {
  const customerId = demoUuid(c.id);
  return {
    purchases: extras.purchases,
    rewardClaims: extras.claims.map((x) => ({ ...x })),
    attributes: { ...extras.attributes },
    completedCampaigns: [],
    contact: { ...(extras.contact ?? { name: true, phone: false }) },
    customerId,
    segments: [
      ...segments.filter((s) => !s.managed && s.members.has(customerId)).map((s) => s.id),
      ...managed,
    ],
    pointsBalance: c.loyalty?.balance ?? 0,
    verifiedVisits: visits,
    uniqueCheckpoints: visits,
    uniqueBusinesses: visits,
    tags: [],
    consents: (["email", "sms", "whatsapp"] as const)
      .filter((ch) => c.consent[ch])
      .map((ch) => MESSAGE_CONSENT[ch]!),
  };
}

/** Demo: every other customer turned notifications on. */
const demoPushOn = (index: number) => index % 2 === 0;
/** Demo: every other customer buys something a day after their journey starts. */
const demoBuys = (index: number) => index % 2 === 1;
/** Demo: two in three customers collect a reward two days after getting it. */
const demoRedeems = (index: number) => index % 3 !== 0;
/** Demo: one in three customers finishes the campaign a "Campaign completed" step waits for. */
const demoCompletesOther = (index: number) => index % 3 === 1;
/** Demo: three in four customers answer a form, three hours after it opens. */
const demoAnswers = (index: number) => index % 4 !== 3;

const DEMO_TEXT = ["Loved the food stalls", "More seating please", "Great music", "Easy to find"];

/**
 * A demo customer's answers to a form step: fixed per customer and question. Quizzes are
 * answered right three times in four.
 */
function demoFormAnswers(node: FlowNode, c: CustomerSummary, index: number) {
  const form = publicForm(node)!;
  const pick = (q: string, n: number) =>
    parseInt(demoUuid(`${c.id}-${node.id}-${q}`).slice(-6), 16) % Math.max(n, 1);
  const quiz = new Map(
    node.type === "engagement.quiz" && Array.isArray(node.config.questions)
      ? (node.config.questions as { id: string; options: string[]; correct: number }[]).map((q) => [
          q.id,
          q,
        ])
      : [],
  );
  const answers: Record<string, unknown> = {};
  for (const q of form.questions) {
    const quizQ = quiz.get(q.id);
    if (quizQ) {
      answers[q.id] =
        pick(q.id, 4) === 0
          ? quizQ.options[(quizQ.correct + 1) % quizQ.options.length]
          : quizQ.options[quizQ.correct];
      continue;
    }
    switch (q.kind) {
      case "name":
        answers[q.id] = c.label;
        break;
      case "phone":
        answers[q.id] = `+9198765${String(43210 + index)
          .padStart(5, "0")
          .slice(-5)}`;
        break;
      case "choice":
        answers[q.id] = q.options[pick(q.id, q.options.length)];
        break;
      case "multi":
        answers[q.id] = [q.options[pick(q.id, q.options.length)]];
        break;
      case "yes_no":
        answers[q.id] = pick(q.id, 3) !== 0;
        break;
      case "rating":
        answers[q.id] = 3 + pick(q.id, 3);
        break;
      case "number":
        answers[q.id] = 18 + pick(q.id, 40);
        break;
      case "date":
        answers[q.id] =
          `19${80 + pick(q.id, 20)}-0${1 + pick(`${q.id}m`, 9)}-1${pick(`${q.id}d`, 9)}`;
        break;
      default:
        if (q.required || pick(q.id, 2) === 0) {
          answers[q.id] = DEMO_TEXT[pick(q.id, DEMO_TEXT.length)]!.slice(0, q.maxLength ?? 100);
        }
    }
  }
  return answers;
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** A stable demo code, shaped like the database's. */
function demoCode(seed: string, prefix: string) {
  // demoUuid's last 12 hex digits carry the hash (48 bits, enough for 8 × 5-bit characters).
  let n = parseInt(demoUuid(seed).slice(-12), 16);
  let code = "";
  for (let i = 0; i < 8; i++) {
    code += CODE_ALPHABET[n % 32];
    n = Math.floor(n / 32);
  }
  return prefix ? `${prefix}-${code}` : code;
}

/** Demo AI: a fixed choice per customer and step, so results stay put between reloads. */
function demoAiChoice(customerId: string, nodeId: string, options: string[]) {
  const { index } = assignVariant(
    customerId,
    `demo-ai:${nodeId}`,
    options.map(() => 1),
  );
  return options[index]!;
}

function event(type: string, at: number, campaignId: string, c: CustomerSummary, i: number) {
  return {
    id: demoUuid(`${c.id}-${type}-${i}`),
    type,
    occurredAt: new Date(at).toISOString(),
    campaignId,
    customerId: demoUuid(c.id),
    locationId: null,
    metadata: { checkpointId: demoUuid(`demo-checkpoint-${i}`) },
  } satisfies FlowEvent;
}

/**
 * The event that starts a demo customer's journey, as the live trigger would see it, and when.
 * Null when it wouldn't start (yet): a schedule in the future or a customer outside its segment,
 * or a check-in trigger for someone with no verified visits. Manual, webhook and purchase
 * starts are shown as if everyone who joined was started an hour after joining.
 */
function demoStart(
  graph: FlowGraph,
  c: CustomerSummary,
  joinedAt: number,
  now: number,
  campaignId: string,
  facts: ParticipantFacts,
): { event: FlowEvent; at: number; usedVisit: boolean } | null {
  const trigger = findTrigger(graph);
  const config = trigger?.node.config ?? {};
  const hour = 3_600_000;
  switch (trigger?.node.type) {
    case "trigger.qr_scan": {
      if (c.counts.verifiedActions < 1 || joinedAt + 6 * hour > now) return null;
      const ev: FlowEvent = event("visit.verified", joinedAt + 6 * hour, campaignId, c, 1);
      const ids = Array.isArray(config.checkpointIds) ? (config.checkpointIds as string[]) : [];
      if (ids.length) ev.metadata.checkpointId = ids[0]!;
      return { event: ev, at: joinedAt + 6 * hour, usedVisit: true };
    }
    case "trigger.scheduled": {
      const at = typeof config.startAt === "string" ? Date.parse(config.startAt) : NaN;
      if (Number.isNaN(at) || at > now) return null;
      const seg = typeof config.segmentId === "string" ? config.segmentId : "";
      if (seg && !facts.segments?.includes(seg)) return null;
      const when = Math.max(at, joinedAt);
      return {
        event: event("flow.scheduled_start", when, campaignId, c, 0),
        at: when,
        usedVisit: false,
      };
    }
    case "trigger.link_click":
    case "trigger.form_submission": {
      const when = joinedAt + hour;
      if (when > now) return null;
      const type =
        trigger.node.type === "trigger.link_click" ? LINK_CLICKED_EVENT : FORM_SUBMITTED_EVENT;
      const ev: FlowEvent = event(type, when, campaignId, c, 0);
      ev.metadata = type === FORM_SUBMITTED_EVENT ? { nodeId: trigger.node.id, port: "out" } : {};
      return { event: ev, at: when, usedVisit: false };
    }
    case "trigger.manual":
    case "trigger.webhook":
    case "trigger.purchase": {
      const when = joinedAt + hour;
      if (when > now) return null;
      const type =
        trigger.node.type === "trigger.manual"
          ? "flow.manual_start"
          : trigger.node.type === "trigger.webhook"
            ? "flow.webhook"
            : "purchase.recorded";
      const ev: FlowEvent = event(type, when, campaignId, c, 0);
      ev.metadata =
        type === "purchase.recorded"
          ? {
              amount: Math.max(Number(config.minAmount) || 0, 25),
              currency: "EUR",
              orderId: `demo-${c.id}`,
            }
          : {};
      return { event: ev, at: when, usedVisit: false };
    }
    default:
      return {
        event: event("participation.created", joinedAt, campaignId, c, 0),
        at: joinedAt,
        usedVisit: false,
      };
  }
}

/**
 * The checkpoints a check-in step accepts, so demo visits match restricted steps too. A
 * treasure hunt wants its open clues' checkpoints (in order: the next one).
 */
function checkpointsWanted(graph: FlowGraph, state: RunState): string[] {
  const node = graph.nodes.find((n) => n.id === state.nodeId);
  if (node?.type === "engagement.treasure_hunt" && Array.isArray(node.config.clues)) {
    const found = state.memory[node.id]?.found;
    const done = Array.isArray(found) ? (found as string[]) : [];
    const open = (node.config.clues as { id: string; checkpointId: string }[]).filter(
      (q) => !done.includes(q.id),
    );
    return (node.config.inOrder === false ? open : open.slice(0, 1)).map((q) => q.checkpointId);
  }
  const ids = node?.config.checkpointIds;
  return Array.isArray(ids) ? (ids.filter((x) => typeof x === "string") as string[]) : [];
}

/**
 * Plays each demo customer's recorded activity through the published flow with `advanceRun`,
 * the same function the worker uses. Messages count as sent only with the channel's consent,
 * as the database would decide; nothing is sent. Deterministic for a given graph.
 */
export function simulateDemoJourneys(
  orgId: string,
  campaignId: string,
  graph: FlowGraph,
  version: number,
): DemoJourneys {
  const valid = validateFlow(graph, { forPublish: true });
  const g = valid.graph ?? graph;
  const rewardNames = new Map(demoRewards(orgId).rewards.map((r) => [demoUuid(r.id), r.name]));
  const segments = demoSegmentMembers(orgId);
  const customers = demoCustomers(orgId)
    .sort((a, b) => a.firstSeenAt.localeCompare(b.firstSeenAt))
    .slice(0, MAX_DEMO_JOURNEYS);
  const now = Date.now();
  const runs: JourneyDetail[] = [];
  const managedIds = new Set(segments.filter((s) => s.managed).map((s) => s.id));
  const rewardTypes = new Map(
    demoRewards(orgId).rewards.map((r) => [demoUuid(r.id), r.type as string]),
  );
  const revenue: { runId: string; amount: number; currency: string }[] = [];
  const engagement = new Map<string, Set<string>>();
  /** Form answers per step (phase 11), counted as the database would. */
  const forms: NonNullable<FlowStats["forms"]> = {};
  let linkClicks = 0;
  /** Game plays and location checks per step (phase 12), counted as the database would. */
  const games: NonNullable<FlowStats["games"]> = {};
  const locations: NonNullable<FlowStats["locations"]> = {};
  /** Phase 13: codes, contest entries and referrals per step. */
  const otp: NonNullable<FlowStats["otp"]> = {};
  const contests: NonNullable<FlowStats["contests"]> = {};
  const contestEntries: Record<string, DemoContestEntry[]> = {};
  const referrals: NonNullable<FlowStats["referrals"]> = {};
  const judging = readDemoContests(orgId, campaignId);
  /** Managed segment members this flow added (segment id -> customer ids). */
  const added = new Map<string, Set<string>>();

  for (const [index, c] of customers.entries()) {
    let state = initialRunState();
    const managed = new Set<string>();
    let aiEvents = 0;
    let t = Date.parse(c.firstSeenAt);
    const startedAt = new Date(t).toISOString();
    const detail: JourneyDetail = {
      id: demoUuid(`journey-${campaignId}-${c.id}`),
      status: "active",
      nodeId: null,
      flowVersion: version,
      customer: { id: rememberDemoCustomer(c.id), label: c.label },
      startedAt,
      updatedAt: startedAt,
      endedAt: null,
      lastError: null,
      steps: [],
      messages: [],
      rewards: [],
    };
    let visits = 0;
    const extras: DemoExtras = {
      purchases: 0,
      claims: [],
      attributes: {},
      contact: { name: index % 2 === 0, phone: index % 4 === 0 },
    };
    /** Later demo events (visits, purchases, redemptions), played in time order. */
    const queue: { at: number; event: () => FlowEvent | null }[] = [];
    /** Records a demo answer like engage_flow_submit_form: once per step. */
    const answered = new Set<string>();
    const answer = (node: FlowNode, at: number) => {
      if (answered.has(node.id)) return null;
      const checked = checkResponse(node, demoFormAnswers(node, c, index));
      if (!checked.ok) return null;
      answered.add(node.id);
      for (const f of checked.saves) extras.attributes[f.key] = f.value;
      if (checked.contact.name) extras.contact = { ...extras.contact!, name: true };
      if (checked.contact.phone) extras.contact = { ...extras.contact!, phone: true };
      const form = publicForm(node)!;
      (detail.answers ??= []).push({
        nodeId: node.id,
        nodeType: node.type,
        port: checked.port,
        score: checked.score,
        total: checked.total,
        createdAt: new Date(at).toISOString(),
        items: Object.entries(checked.answers).map(([id, v]) => ({
          question: form.questions.find((q) => q.id === id)?.label ?? id,
          value: Array.isArray(v)
            ? v.join(", ")
            : typeof v === "boolean"
              ? v
                ? "Yes"
                : "No"
              : String(v),
        })),
      });
      const k = (forms[node.id] ??= { responses: 0, passed: 0, avgScore: null, tally: {} });
      k.responses++;
      if (checked.port === "passed") k.passed++;
      if (checked.score !== null) {
        k.avgScore =
          Math.round(
            (((k.avgScore ?? 0) * (k.responses - 1) + checked.score) / k.responses) * 100,
          ) / 100;
      }
      for (const t of checked.tally) k.tally[t] = (k.tally[t] ?? 0) + 1;
      return checked;
    };
    const apply = (input: AdvanceInput, at: number) => {
      const r = advanceRun(
        g,
        state,
        input,
        factsFor(c, visits, segments, managed, extras),
        new Date(at),
      );
      if (!r.changed) return false;
      state = r.state;
      const iso = new Date(at).toISOString();
      for (const s of r.steps) {
        detail.steps.push({
          seq: detail.steps.length + 1,
          nodeId: s.nodeId,
          nodeType: s.nodeType,
          outcome: s.outcome,
          port: s.port ?? null,
          ai: aiDetail(s.nodeType, s.detail),
          at: iso,
        });
      }
      const pendingAi: { nodeId: string; options: string[] }[] = [];
      const pendingHooks: { nodeId: string; event: string }[] = [];
      for (const e of r.effects) {
        if (e.kind === "request_ai") pendingAi.push(e);
        if (e.kind === "change_segment" && managedIds.has(e.segmentId)) {
          if (e.action === "add") managed.add(e.segmentId);
          else managed.delete(e.segmentId);
        }
        if (e.kind === "send_message") {
          const consent = MESSAGE_CONSENT[e.message.channel];
          const ok = consent
            ? factsFor(c, visits, segments, managed).consents.includes(consent)
            : demoPushOn(index);
          detail.messages.push({
            nodeId: e.nodeId,
            channel: e.message.channel,
            status: ok ? "sent" : "skipped",
            skipReason: ok ? null : consent ? "no_consent" : "no_contact",
            provider: ok ? "demo" : null,
            attempts: ok ? 1 : 0,
            lastError: null,
            sentAt: ok ? iso : null,
          });
        } else if (e.kind === "unlock_reward") {
          const kind = rewardTypes.get(e.rewardId);
          const fits = !e.rewardTypes || (!!kind && e.rewardTypes.includes(kind));
          detail.rewards.push({
            nodeId: e.nodeId,
            status: fits ? "unlocked" : "unavailable",
            reason: fits ? null : "wrong_type",
            reward: { id: e.rewardId, name: rewardNames.get(e.rewardId) ?? "Reward" },
            claim: fits ? "claimed" : null,
          });
          if (fits) {
            const claim = { rewardId: e.rewardId, status: "claimed" };
            extras.claims.push(claim);
            const grant = detail.rewards.at(-1)!;
            if (demoRedeems(index)) {
              queue.push({
                at: at + 48 * HOUR,
                event: () => {
                  claim.status = "redeemed";
                  grant.claim = "redeemed";
                  const ev: FlowEvent = event(
                    "reward.redeemed",
                    at + 48 * HOUR,
                    campaignId,
                    c,
                    2000 + queue.length,
                  );
                  ev.metadata = { rewardId: e.rewardId, method: "demo" };
                  return ev;
                },
              });
            }
          }
        } else if (e.kind === "generate_code") {
          (detail.codes ??= []).push({
            nodeId: e.nodeId,
            code: demoCode(`${campaignId}-${c.id}-${e.nodeId}`, e.prefix),
            createdAt: iso,
          });
        } else if (e.kind === "track_revenue") {
          revenue.push({ runId: detail.id, amount: e.amount, currency: e.currency });
        } else if (e.kind === "track_engagement") {
          let set = engagement.get(e.name);
          if (!set) engagement.set(e.name, (set = new Set()));
          set.add(detail.id);
        } else if (e.kind === "call_webhook") {
          pendingHooks.push({ nodeId: e.nodeId, event: e.event });
        } else if (e.kind === "update_customer") {
          for (const f of e.set) {
            if (f.value) extras.attributes[f.key] = f.value;
            else delete extras.attributes[f.key];
          }
        }
      }
      detail.updatedAt = iso;
      // The demo has no AI: each request is answered at once with a fixed pick, so the
      // journey and results show how the step behaves.
      // Nothing is sent in demo mode: each call is shown as delivered at once.
      for (const hook of pendingHooks) {
        (detail.webhooks ??= []).push({
          nodeId: hook.nodeId,
          event: hook.event,
          status: "delivered",
          attempts: 1,
          responseStatus: 200,
          lastError: null,
          createdAt: iso,
          completedAt: iso,
        });
        const ev: FlowEvent = event(
          WEBHOOK_DONE_EVENT,
          at,
          campaignId,
          c,
          3000 + detail.steps.length,
        );
        ev.metadata = { nodeId: hook.nodeId, ok: true, status: 200, reason: null };
        apply({ kind: "event", event: ev }, at);
      }
      const at_ = state.nodeId ? g.nodes.find((n) => n.id === state.nodeId) : undefined;
      if (
        state.status === "waiting" &&
        at_ &&
        isGameStep(at_.type) &&
        demoAnswers(index) &&
        !answered.has(at_.id)
      ) {
        // Demo: three in four play, three hours in; the draw is fixed per customer and step,
        // and prizes run out like the database's stock check.
        const when = at + 3 * HOUR;
        queue.push({
          at: when,
          event: () => {
            if (state.nodeId !== at_.id || state.status !== "waiting") return null;
            answered.add(at_.id);
            const prizes = Array.isArray(at_.config.prizes) ? (at_.config.prizes as Prize[]) : [];
            const roll = parseInt(demoUuid(`${c.id}-${at_.id}-roll`).slice(-6), 16) % 100;
            const k = (games[at_.id] ??= { plays: 0, lost: 0, prizes: {} });
            let prize = drawPrize(prizes, roll);
            if (prize && prize.stock > 0 && (k.prizes[prize.id] ?? 0) >= prize.stock) prize = null;
            k.plays++;
            if (prize) k.prizes[prize.id] = (k.prizes[prize.id] ?? 0) + 1;
            else k.lost++;
            (detail.answers ??= []).push({
              nodeId: at_.id,
              nodeType: at_.type,
              port: prize?.id ?? "lost",
              score: null,
              total: null,
              createdAt: new Date(when).toISOString(),
              items: [{ question: "Prize", value: prize?.label ?? "No prize" }],
            });
            const ev: FlowEvent = event(
              GAME_PLAYED_EVENT,
              when,
              campaignId,
              c,
              5000 + answered.size,
            );
            ev.metadata = { nodeId: at_.id, port: prize?.id ?? "lost" };
            return ev;
          },
        });
      }
      if (
        state.status === "waiting" &&
        at_ &&
        at_.type === "condition.location" &&
        demoAnswers(index) &&
        !answered.has(at_.id)
      ) {
        // Demo: four in five who share are nearby. Nothing is located; the distance is made up.
        const when = at + 2 * HOUR;
        queue.push({
          at: when,
          event: () => {
            if (state.nodeId !== at_.id || state.status !== "waiting") return null;
            const near = index % 5 !== 4;
            if (!near && at_.config.untilNear !== false) return null; // they'd try again
            answered.add(at_.id);
            const port = near ? "near" : "far";
            const k = (locations[at_.id] ??= { near: 0, far: 0 });
            k[port]++;
            const radius = Number(at_.config.radiusMeters) || 200;
            const distance = near ? 20 + ((index * 37) % Math.max(radius - 20, 10)) : radius * 3;
            (detail.answers ??= []).push({
              nodeId: at_.id,
              nodeType: at_.type,
              port,
              score: null,
              total: null,
              createdAt: new Date(when).toISOString(),
              items: [
                {
                  question: "Location",
                  value: `${near ? "Nearby" : "Not nearby"} (about ${Math.round(distance / 10) * 10} m from the nearest checkpoint)`,
                },
              ],
            });
            const ev: FlowEvent = event(
              LOCATION_CHECKED_EVENT,
              when,
              campaignId,
              c,
              6000 + answered.size,
            );
            ev.metadata = { nodeId: at_.id, port };
            return ev;
          },
        });
      }
      if (
        state.status === "waiting" &&
        at_ &&
        at_.type === "customer.whatsapp_otp" &&
        demoAnswers(index) &&
        !answered.has(at_.id)
      ) {
        // Demo: a code "sent" to the test log an hour in; six in seven enter it right.
        const when = at + HOUR;
        queue.push({
          at: when,
          event: () => {
            if (state.nodeId !== at_.id || state.status !== "waiting") return null;
            answered.add(at_.id);
            const port = index % 7 === 3 ? "failed" : "verified";
            const k = (otp[at_.id] ??= { codes: 0, sent: 0, verified: 0, failed: 0, testOnly: 0 });
            k.codes++;
            k.sent++;
            k.testOnly++;
            k[port]++;
            const ev: FlowEvent = event(
              OTP_CHECKED_EVENT,
              when,
              campaignId,
              c,
              7000 + answered.size,
            );
            ev.metadata = { nodeId: at_.id, port };
            return ev;
          },
        });
      }
      if (state.status === "waiting" && at_ && at_.type === "engagement.contest") {
        const memory = state.memory[at_.id] ?? {};
        const closes = Date.parse(String(at_.config.closesAt ?? "")) || 0;
        if (memory.entered !== true && demoAnswers(index) && !answered.has(at_.id)) {
          // Demo: three in four send an entry four hours in, if entries are still open.
          const when = at + 4 * HOUR;
          queue.push({
            at: when,
            event: () => {
              if (state.nodeId !== at_.id || state.status !== "waiting" || when >= closes) {
                return null;
              }
              answered.add(at_.id);
              const text = DEMO_ENTRIES[index % DEMO_ENTRIES.length]!;
              const entry: DemoContestEntry = {
                id: demoUuid(`entry-${c.id}-${at_.id}`),
                participant: c.label,
                text,
                createdAt: new Date(when).toISOString(),
              };
              (contestEntries[at_.id] ??= []).push(entry);
              (detail.answers ??= []).push({
                nodeId: at_.id,
                nodeType: at_.type,
                port: null,
                score: null,
                total: null,
                createdAt: entry.createdAt,
                items: [{ question: "Entry", value: text }],
              });
              const ev: FlowEvent = event(
                CONTEST_ENTERED_EVENT,
                when,
                campaignId,
                c,
                8000 + answered.size,
              );
              ev.metadata = { nodeId: at_.id };
              return ev;
            },
          });
        }
        const judged = judging[at_.id];
        if (memory.entered === true && judged?.announcedAt) {
          // Results the organiser announced in this browser.
          const when = Math.max(at, Date.parse(judged.announcedAt));
          queue.push({
            at: when,
            event: () => {
              if (state.nodeId !== at_.id || state.status !== "waiting") return null;
              const id = demoUuid(`entry-${c.id}-${at_.id}`);
              const ev: FlowEvent = event(CONTEST_RESULT_EVENT, when, campaignId, c, 8500);
              ev.metadata = { nodeId: at_.id, port: judged.judged[id]?.place ?? "not_placed" };
              return ev;
            },
          });
        }
      }
      if (
        state.status === "waiting" &&
        at_ &&
        at_.type === "engagement.referral" &&
        !answered.has(at_.id)
      ) {
        // Demo: everyone gets a link; one in three brings the whole target, half bring one
        // friend, twelve hours apart.
        answered.add(at_.id);
        const target = Number(at_.config.target) || 1;
        const friends = index % 3 === 0 ? target : index % 2 === 0 ? 1 : 0;
        const k = (referrals[at_.id] ??= { links: 0, friends: 0 });
        k.links++;
        for (let n = 1; n <= friends; n++) {
          const when = at + n * 12 * HOUR;
          queue.push({
            at: when,
            event: () => {
              if (state.nodeId !== at_.id || state.status !== "waiting") return null;
              k.friends++;
              const ev: FlowEvent = event(REFERRAL_JOINED_EVENT, when, campaignId, c, 9000 + n);
              ev.metadata = { nodeId: at_.id, count: n };
              return ev;
            },
          });
        }
      }
      if (
        state.status === "waiting" &&
        at_ &&
        isFormStep(at_.type) &&
        demoAnswers(index) &&
        !answered.has(at_.id)
      ) {
        const when = at + 3 * HOUR;
        queue.push({
          at: when,
          event: () => {
            if (state.nodeId !== at_.id || state.status !== "waiting") return null;
            const checked = answer(at_, when);
            if (!checked) return null;
            const ev: FlowEvent = event(
              FORM_ANSWERED_EVENT,
              when,
              campaignId,
              c,
              4000 + answered.size,
            );
            ev.metadata = {
              nodeId: at_.id,
              port: checked.port,
              score: checked.score,
              total: checked.total,
            };
            return ev;
          },
        });
      }
      for (const req of pendingAi) {
        aiEvents++;
        const ev: FlowEvent = event(AI_DECIDED_EVENT, at, campaignId, c, 1000 + aiEvents);
        ev.metadata = {
          nodeId: req.nodeId,
          choice: demoAiChoice(demoUuid(c.id), req.nodeId, req.options),
          reason: "Demo: picked without AI. Set up AI to get real choices.",
          model: "demo",
        };
        apply({ kind: "event", event: ev }, at);
      }
      return true;
    };

    const begin = demoStart(g, c, t, now, campaignId, factsFor(c, 0, segments, managed));
    if (!begin) continue;
    t = begin.at;
    if (begin.usedVisit) visits = 1;
    if (begin.event.type === "purchase.recorded") extras.purchases = 1;
    if (begin.event.type === LINK_CLICKED_EVENT) linkClicks++;
    if (begin.event.type === FORM_SUBMITTED_EVENT) {
      // Everyone the demo starts sent the start form.
      answer(findTrigger(g)!.node, t);
    }
    detail.startedAt = new Date(t).toISOString();
    if (!apply({ kind: "start", event: begin.event }, t)) continue;
    // Each recorded verified action becomes a verified visit, six hours apart (a check-in that
    // started the journey was the first of them). Buyers report a purchase a day in; rewards
    // are collected two days after they're given (queued as they are given).
    for (let i = begin.usedVisit ? 2 : 1, at = t; i <= c.counts.verifiedActions; i++) {
      at += 6 * HOUR;
      const n = i;
      queue.push({
        at,
        event: () => {
          visits = n;
          const ev = event("visit.verified", at, campaignId, c, n);
          const wanted = checkpointsWanted(g, state);
          if (wanted.length) ev.metadata.checkpointId = wanted[(n - 1) % wanted.length]!;
          return ev;
        },
      });
    }
    if (demoBuys(index)) {
      const at = t + 24 * HOUR;
      queue.push({
        at,
        event: () => {
          extras.purchases += 1;
          const ev: FlowEvent = event("purchase.recorded", at, campaignId, c, 900);
          ev.metadata = {
            amount: 150 + (index % 5) * 75,
            currency: "INR",
            orderId: `demo-${c.id}-1`,
          };
          return ev;
        },
      });
    }
    if (demoCompletesOther(index)) {
      const at = t + 12 * HOUR;
      queue.push({
        at,
        event: () => {
          // Only when the journey waits at a "Campaign completed" step, for that campaign.
          const node = g.nodes.find((n) => n.id === state.nodeId);
          if (state.status !== "waiting" || node?.type !== "condition.campaign_completion") {
            return null;
          }
          const ev: FlowEvent = event(RUN_COMPLETED_EVENT, at, campaignId, c, 950);
          ev.campaignId = String(node.config.campaignId ?? "");
          ev.metadata = {};
          return ev;
        },
      });
    }
    for (let guard = 0; guard < 50 && queue.length; guard++) {
      queue.sort((a, b) => a.at - b.at);
      const next = queue.shift()!;
      if (next.at > now) break;
      if (state.status === "completed" || state.status === "failed") break;
      // Due timers (delays, time-outs) fire first, as the worker's sweep would.
      while (inputApplies(state, { kind: "timer" }, new Date(next.at))) {
        const due =
          state.wait?.kind === "time"
            ? Date.parse(state.wait.until)
            : Date.parse(state.wait!.timeoutAt!);
        if (!apply({ kind: "timer" }, due)) break;
      }
      const ev = next.event();
      t = next.at;
      if (ev) apply({ kind: "event", event: ev }, next.at);
    }
    // Then let due timers (delays, time-outs) fire, as the worker's timer sweep would.
    for (let guard = 0; guard < 10; guard++) {
      if (!inputApplies(state, { kind: "timer" }, new Date(now))) break;
      const due =
        state.wait?.kind === "time"
          ? Date.parse(state.wait.until)
          : Date.parse(state.wait!.timeoutAt!);
      apply({ kind: "timer" }, Math.max(t, due));
    }

    for (const id of managed) {
      let set = added.get(id);
      if (!set) added.set(id, (set = new Set()));
      set.add(detail.customer.id);
    }
    detail.attributes = Object.entries(extras.attributes)
      .map(([key, value]) => ({ key, value }))
      .sort((a, b) => a.key.localeCompare(b.key));
    detail.status = state.status;
    detail.nodeId = state.nodeId;
    if (state.status === "completed" || state.status === "failed")
      detail.endedAt = detail.updatedAt;
    runs.push(detail);
  }

  runs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  saveDemoManagedMembers(orgId, campaignId, added);

  const stats: FlowStats = {
    measured: true,
    journeys: {
      total: runs.length,
      active: runs.filter((r) => r.status === "active" || r.status === "waiting").length,
      completed: runs.filter((r) => r.status === "completed").length,
      failed: runs.filter((r) => r.status === "failed").length,
    },
    nodes: {},
    messages: {},
    rewards: {},
    variants: {},
    ai: {},
    codes: {},
    revenue: [],
    engagement: [...engagement]
      .map(([name, runs]) => ({ name, journeys: runs.size }))
      .sort((a, b) => b.journeys - a.journeys || a.name.localeCompare(b.name)),
    webhooks: {},
    forms,
    linkClicks,
    games,
    locations,
    otp,
    contests,
    referrals,
  };
  for (const [nodeId, list] of Object.entries(contestEntries)) {
    const judged = judging[nodeId];
    const calls = list.map((e) => judged?.judged[e.id]);
    contests[nodeId] = {
      entries: list.length,
      shortlisted: calls.filter((x) => x?.shortlisted || x?.place).length,
      placed: calls.filter((x) => x?.place).length,
      announced: !!judged?.announcedAt,
    };
  }
  for (const r of runs) {
    for (const a of r.answers ?? []) {
      if (a.nodeType !== "engagement.contest") continue;
      const call = judging[a.nodeId]?.judged[demoUuid(`entry-${demoIdOf(r)}-${a.nodeId}`)];
      const node = g.nodes.find((n) => n.id === a.nodeId);
      const placings = Array.isArray(node?.config.placings)
        ? (node.config.placings as string[])
        : [];
      const label = call?.place ? placings[Number(call.place.slice(5)) - 1] : undefined;
      a.port = call?.place ?? null;
      a.items = [
        a.items[0]!,
        {
          question: "Judging",
          value: label ?? (call?.shortlisted ? "Shortlisted" : "Not placed yet"),
        },
      ];
    }
  }
  const byCurrency = new Map<string, { amount: number; runs: Set<string> }>();
  for (const x of revenue) {
    const k = byCurrency.get(x.currency) ?? { amount: 0, runs: new Set<string>() };
    k.amount += x.amount;
    k.runs.add(x.runId);
    byCurrency.set(x.currency, k);
  }
  stats.revenue = [...byCurrency]
    .map(([currency, k]) => ({ currency, amount: k.amount, journeys: k.runs.size }))
    .sort((a, b) => b.amount - a.amount);
  for (const r of runs) {
    for (const code of r.codes ?? [])
      stats.codes![code.nodeId] = (stats.codes![code.nodeId] ?? 0) + 1;
    for (const w of r.webhooks ?? []) {
      const k = (stats.webhooks![w.nodeId] ??= { delivered: 0, failed: 0, pending: 0 });
      if (w.status === "delivered") k.delivered++;
      else if (w.status === "failed") k.failed++;
      else if (w.status === "queued" || w.status === "sending") k.pending++;
    }
    for (const s of r.steps) {
      if (!s.ai) continue;
      const v = ((stats.ai![s.nodeId] ??= {})[s.ai.option] ??= {
        entered: 0,
        completed: 0,
        byAi: 0,
      });
      v.entered++;
      if (s.ai.by === "ai") v.byAi++;
      if (r.status === "completed") v.completed++;
    }
    for (const s of r.steps) {
      if (s.nodeType !== "analytics.ab_test" || s.outcome !== "passed" || !s.port) continue;
      const v = ((stats.variants![s.nodeId] ??= {})[s.port] ??= { entered: 0, completed: 0 });
      v.entered++;
      if (r.status === "completed") v.completed++;
    }
    for (const s of r.steps) {
      const n = (stats.nodes[s.nodeId] ??= { waiting: 0, passed: 0, completed: 0, failed: 0 });
      if (s.outcome === "passed") n.passed++;
      if (s.outcome === "completed") n.completed++;
      if (s.outcome === "failed") n.failed++;
    }
    if (r.status === "waiting" && r.nodeId) {
      (stats.nodes[r.nodeId] ??= { waiting: 0, passed: 0, completed: 0, failed: 0 }).waiting++;
    }
    for (const m of r.messages) {
      const k: MessageCounts = (stats.messages[m.nodeId] ??= {
        queued: 0,
        sent: 0,
        failed: 0,
        skipped: 0,
        optedOut: 0,
        testOnly: 0,
      });
      if (m.status === "sent") {
        k.sent++;
        k.testOnly++;
      } else if (m.status === "skipped") k.skipped++;
    }
    for (const w of r.rewards) {
      const k = (stats.rewards[w.nodeId] ??= { unlocked: 0, unavailable: 0, redeemed: 0 });
      if (w.status === "unlocked") k.unlocked++;
      else k.unavailable++;
      if (w.claim === "redeemed") k.redeemed = (k.redeemed ?? 0) + 1;
    }
  }
  return { runs, stats, contests: contestEntries };
}

/** The demo customer id a demo journey belongs to (journey ids are derived from it). */
function demoIdOf(r: JourneyDetail): string {
  return demoCustomerIds.get(r.customer.id) ?? r.customer.id;
}
const demoCustomerIds = new Map<string, string>();

function aiDetail(nodeType: string, detail: Record<string, unknown> | undefined) {
  if (!nodeType.startsWith("ai.") || typeof detail?.option !== "string") return null;
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  return {
    option: detail.option,
    by: detail.by === "ai" ? ("ai" as const) : ("fallback" as const),
    reason: str(detail.reason),
    fallbackReason: str(detail.fallbackReason),
    model: str(detail.model),
  };
}

/* ---------- hooks ---------- */

interface DemoFlowDoc {
  publishedVersion: number | null;
  graph: FlowGraph;
}

function readDemoFlow(orgId: string, campaignId: string): DemoFlowDoc | null {
  try {
    const raw = window.localStorage.getItem(`engage-demo-flow:${orgId}:${campaignId}`);
    return raw ? (JSON.parse(raw) as DemoFlowDoc) : null;
  } catch {
    return null;
  }
}

/** Demo journeys for the published demo flow, or null when nothing is published. */
export function demoJourneys(orgId: string, campaignId: string): DemoJourneys | null {
  const doc = readDemoFlow(orgId, campaignId);
  if (!doc?.publishedVersion) return null;
  return simulateDemoJourneys(orgId, campaignId, doc.graph, doc.publishedVersion);
}

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgKey: demo ? (org?.id ?? "demo") : "live", orgId: org?.id ?? "demo" };
}

/** Aggregate journey results: from the API, or from the demo simulation. */
export function useFlowStats(id: string | undefined, enabled: boolean) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["campaign-flow", orgKey, id, "stats"],
    enabled: !!id && enabled,
    refetchInterval: demo ? false : 30_000,
    queryFn: async (): Promise<FlowStats> =>
      demo
        ? (demoJourneys(orgId, id!)?.stats ?? EMPTY_STATS)
        : apiFetch<FlowStats>(`/campaigns/${id}/flow/stats`),
  });
}

const EMPTY_STATS: FlowStats = {
  measured: true,
  journeys: { total: 0, active: 0, completed: 0, failed: 0 },
  nodes: {},
  messages: {},
  rewards: {},
  variants: {},
  ai: {},
};

const MIN_SEGMENT_GROUP = 5;

/** Demo journeys per active segment, suppressed below five like the database does. */
export function demoSegmentStats(orgId: string, campaignId: string): SegmentStats {
  const runs = demoJourneys(orgId, campaignId)?.runs ?? [];
  return {
    minGroup: MIN_SEGMENT_GROUP,
    items: demoSegmentMembers(orgId)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((s) => {
        const mine = runs.filter((r) => s.members.has(r.customer.id));
        const n = mine.length;
        const ok = n >= MIN_SEGMENT_GROUP;
        return {
          segmentId: s.id,
          name: s.name,
          suppressed: !ok,
          journeys: ok ? n : null,
          completed: ok ? mine.filter((r) => r.status === "completed").length : null,
        };
      }),
  };
}

/** Journeys and completions per customer segment. Counts only. */
export function useFlowSegmentStats(id: string | undefined, enabled: boolean) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["campaign-flow", orgKey, id, "segments"],
    enabled: !!id && enabled,
    refetchInterval: demo ? false : 60_000,
    queryFn: async (): Promise<SegmentStats> =>
      demo
        ? demoSegmentStats(orgId, id!)
        : apiFetch<SegmentStats>(`/campaigns/${id}/flow/segments`),
  });
}

export function useJourneys(campaignId: string, status: JourneyStatus | "all") {
  const { demo, orgKey, orgId } = useMode();
  return useInfiniteQuery({
    queryKey: ["campaign-flow", orgKey, campaignId, "runs", status],
    initialPageParam: null as string | null,
    getNextPageParam: (last: JourneyPage) => last.nextBefore,
    refetchInterval: demo ? false : 30_000,
    queryFn: async ({ pageParam }): Promise<JourneyPage> => {
      if (demo) {
        const runs = demoJourneys(orgId, campaignId)?.runs ?? [];
        const items = runs
          .filter((r) => status === "all" || r.status === status)
          .map((r): JourneySummary => ({
            id: r.id,
            status: r.status,
            nodeId: r.nodeId,
            flowVersion: r.flowVersion,
            customer: r.customer,
            startedAt: r.startedAt,
            updatedAt: r.updatedAt,
            endedAt: r.endedAt,
          }));
        return { items, nextBefore: null };
      }
      const q = new URLSearchParams({ limit: "25" });
      if (status !== "all") q.set("status", status);
      if (pageParam) q.set("before", pageParam);
      return apiFetch<JourneyPage>(`/campaigns/${campaignId}/flow/runs?${q}`);
    },
  });
}

export function useJourney(campaignId: string, runId: string | null) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["campaign-flow", orgKey, campaignId, "runs", "detail", runId],
    enabled: !!runId,
    queryFn: async (): Promise<JourneyDetail> => {
      if (demo) {
        const run = demoJourneys(orgId, campaignId)?.runs.find((r) => r.id === runId);
        if (!run) throw new Error("Journey not found.");
        return run;
      }
      return apiFetch<JourneyDetail>(`/campaigns/${campaignId}/flow/runs/${runId}`);
    },
  });
}
