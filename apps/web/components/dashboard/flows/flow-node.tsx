"use client";

import { Handle, type NodeProps, Position } from "@xyflow/react";
import { AlertCircle, AlertTriangle, Clock } from "lucide-react";
import { memo } from "react";
import { type MessageCounts, useRewardOptions } from "@/lib/dashboard/flow-queries";
import { useSegments } from "@/lib/dashboard/segment-queries";
import { cn } from "@/lib/utils";
import { StepIcon } from "./flow-icons";
import { CATEGORY_STYLE, def, isTrigger, portsOf, type StepNode } from "./flow-model";

/** Steps whose summary is the chosen reward's name. */
const REWARD_SUMMARY = new Set([
  "reward.unlock",
  "reward.coupon",
  "reward.discount",
  "reward.gift",
  "reward.voucher",
  "reward.prize_redemption",
]);

function StepNodeView({ data, selected }: NodeProps<StepNode>) {
  const d = def(data.type);
  const category = d?.category ?? "automation";
  const style = CATEGORY_STYLE[category];
  const ports = d ? portsOf(data) : [];
  const errors = data.issues.filter((i) => i.level === "error").length;
  const warnings = data.issues.length - errors;
  const planned = d?.availability === "planned";
  const terminal = d?.availability === "live" && d.terminal;

  return (
    <div
      className={cn(
        "relative w-56 rounded-xl border bg-card text-card-foreground shadow-sm transition-shadow",
        selected ? cn("ring-2 shadow-md", style.ring) : "hover:shadow-md",
        errors > 0 ? "border-destructive/60" : "border-border",
        planned && "border-dashed",
      )}
    >
      {!isTrigger(data.type) && (
        <Handle
          type="target"
          position={Position.Top}
          className="!size-2.5 !border-2 !border-background !bg-graphite"
        />
      )}
      <div className="flex items-start gap-2.5 p-3">
        <span
          className={cn("mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg", style.chip)}
        >
          <StepIcon name={d?.icon ?? ""} category={category} className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] leading-tight font-semibold">
            {data.label || d?.title || data.type}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
            {data.label ? (
              d?.title
            ) : REWARD_SUMMARY.has(data.type) ? (
              <RewardSummary rewardId={data.config.rewardId} />
            ) : data.type === "condition.segment" || data.type === "customer.segment" ? (
              <SegmentSummary segmentId={data.config.segmentId} />
            ) : data.type === "ai.segmentation" ? (
              <SortSummary ids={data.config.segmentIds} />
            ) : data.type === "automation.change_segment" ? (
              <MoveSummary from={data.config.removeFrom} to={data.config.addTo} />
            ) : (
              summary(data)
            )}
          </p>
        </div>
        {errors > 0 ? (
          <AlertCircle
            className="size-4 shrink-0 text-destructive"
            aria-label={`${errors} problem(s)`}
          />
        ) : warnings > 0 ? (
          <AlertTriangle
            className="size-4 shrink-0 text-amber-500"
            aria-label={`${warnings} warning(s)`}
          />
        ) : null}
      </div>
      {(planned || data.stats || data.messages || data.rewards) && (
        <div className="flex items-center gap-2 border-t px-3 py-1.5 text-[10px] text-muted-foreground">
          {planned && d?.availability === "planned" && (
            <span className="rounded bg-amber-500/10 px-1.5 py-0.5 font-semibold text-amber-700 uppercase">
              Coming in phase {d.phase}
            </span>
          )}
          {data.stats && (
            <>
              <span title="Journeys that went through this step">
                {data.stats.passed + data.stats.completed} passed
              </span>
              {data.stats.waiting > 0 && (
                <span
                  className="inline-flex items-center gap-0.5 text-violet-deep"
                  title="Journeys waiting here now"
                >
                  <Clock className="size-3" /> {data.stats.waiting} waiting
                </span>
              )}
              {data.stats.failed > 0 && (
                <span
                  className="text-destructive"
                  title="Journeys that ended here as not completed"
                >
                  {data.stats.failed} ended here
                </span>
              )}
            </>
          )}
          {data.messages && <MessageCountsView m={data.messages} />}
          {data.rewards && (
            <span title="Rewards unlocked here (and how many weren't available)">
              {data.rewards.unlocked} unlocked
              {data.rewards.unavailable > 0 && ` · ${data.rewards.unavailable} unavailable`}
            </span>
          )}
        </div>
      )}
      {!terminal && ports.length > 1 && (
        <div className="flex h-4 px-0 pb-1 text-[10px] leading-none text-muted-foreground">
          {ports.map((p) => (
            <span key={p.id} className="flex-1 text-center">
              {p.label}
            </span>
          ))}
        </div>
      )}
      {!terminal &&
        ports.map((p, i) => (
          <Handle
            key={p.id}
            id={p.id}
            type="source"
            position={Position.Bottom}
            // Centre of the i-th equal slot, matching the labels above.
            style={{ left: `${((i + 0.5) / ports.length) * 100}%` }}
            className="!size-2.5 !border-2 !border-background !bg-violet"
            aria-label={`${p.label} path`}
          />
        ))}
    </div>
  );
}

function MessageCountsView({ m }: { m: MessageCounts }) {
  const notSent = m.skipped + m.failed;
  return (
    <>
      <span
        title={
          m.testOnly > 0
            ? "Sent with the test sender: recorded in the worker log, nobody received them"
            : "Messages sent from this step"
        }
      >
        {m.sent} sent{m.testOnly > 0 && " (test)"}
      </span>
      {m.queued > 0 && <span title="Waiting to be sent">{m.queued} queued</span>}
      {notSent > 0 && (
        <span title="Not sent: no consent, opted out, no contact details, or delivery failed">
          {notSent} not sent
        </span>
      )}
    </>
  );
}

/** The chosen segment's name, from the (cached) segments list. */
function SegmentSummary({ segmentId }: { segmentId: unknown }) {
  const segments = useSegments("active");
  if (typeof segmentId !== "string" || !segmentId) return <>Choose a segment</>;
  if (segments.isPending) return <>Customer segment</>;
  return <>{segments.data?.find((s) => s.id === segmentId)?.name ?? "Segment not active"}</>;
}

/** "Lapsed → VIP list" for a segment move, from the (cached) segments list. */
function MoveSummary({ from, to }: { from: unknown; to: unknown }) {
  const segments = useSegments("active");
  const name = (id: unknown) =>
    typeof id === "string" && id
      ? (segments.data?.find((s) => s.id === id)?.name ?? "inactive segment")
      : null;
  const a = name(from);
  const b = name(to);
  if (!a && !b) return <>Choose segments</>;
  if (!a) return <>Add to {b}</>;
  if (!b) return <>Remove from {a}</>;
  return (
    <>
      {a} → {b}
    </>
  );
}

/** "AI sorts into Engaged / Casual" for AI segmentation. */
function SortSummary({ ids }: { ids: unknown }) {
  const segments = useSegments("active");
  const list = Array.isArray(ids) ? (ids as string[]) : [];
  if (list.every((id) => !id)) return <>Choose segments</>;
  const names = list.map((id) =>
    id ? (segments.data?.find((s) => s.id === id)?.name ?? "inactive segment") : "?",
  );
  return <>AI sorts into {names.join(" / ")}</>;
}

/** The chosen reward's name, from the (cached) rewards list. */
function RewardSummary({ rewardId }: { rewardId: unknown }) {
  const { options } = useRewardOptions();
  if (typeof rewardId !== "string" || !rewardId) return <>Choose a reward</>;
  return <>{options?.find((o) => o.id === rewardId)?.name ?? "Unlock a reward"}</>;
}

function labels(list: unknown) {
  return Array.isArray(list) ? list.map((o: { label?: string }) => o.label ?? "").join(" / ") : "";
}

function summary(data: StepNode["data"]): string {
  const c = data.config;
  switch (data.type) {
    case "customer.consent": {
      const d = def(data.type);
      const field =
        d?.availability === "live" ? d.fields.find((f) => f.key === "purpose") : undefined;
      const option =
        field?.kind === "select" ? field.options.find((o) => o.value === c.purpose) : undefined;
      return `Consent: ${option?.label ?? String(c.purpose ?? "")}`;
    }
    case "communication.email":
      return String(c.subject ?? "");
    case "communication.sms":
      return String(c.body ?? "");
    case "communication.whatsapp":
      return `Template: ${String(c.template ?? "")}`;
    case "communication.push":
      return String(c.title ?? "");
    case "ai.decision":
      return `AI picks: ${labels(c.options)}`;
    case "ai.personalization":
      return `AI picks ${String(c.channel ?? "sms").toUpperCase()}: ${labels(c.variants)}`;
    case "ai.recommendation":
      return `AI recommends: ${labels(c.campaigns)}`;
    case "end.thank_you":
      return `“${String(c.title ?? "")}”`;
    case "trigger.qr_scan": {
      const n = Array.isArray(c.checkpointIds) ? c.checkpointIds.length : 0;
      return n ? `Check-in at ${n} checkpoint${n === 1 ? "" : "s"}` : "Check-in anywhere";
    }
    case "trigger.scheduled": {
      const at = typeof c.startAt === "string" && c.startAt ? new Date(c.startAt) : null;
      return at && !Number.isNaN(at.getTime())
        ? `Starts ${at.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}${c.segmentId ? " · one segment" : ""}`
        : "Choose a start time";
    }
    case "automation.unique_code":
      return c.prefix ? `Code like ${String(c.prefix)}-7K2M9QXA` : "Code like 7K2M9QXA";
    case "automation.schedule": {
      const at = typeof c.until === "string" && c.until ? new Date(c.until) : null;
      return at && !Number.isNaN(at.getTime())
        ? `Until ${at.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`
        : "Choose a time";
    }
    case "condition.purchase_status":
      return `${Number(c.minPurchases) > 1 ? `${c.minPurchases} purchases` : "Bought"}${Number(c.waitHours) > 0 ? ` · waits ${c.waitHours} h` : ""}`;
    case "analytics.revenue":
      return c.source === "fixed"
        ? `${c.amount} ${String(c.currency ?? "")}`
        : "The reported purchase";
    case "trigger.purchase":
      return Number(c.minAmount) > 0 ? `Purchase of ${c.minAmount} or more` : "Any purchase";
    case "engagement.shop_checkin":
      return `${c.count ?? 1} shop${c.count === 1 ? "" : "s"}${c.timeoutHours ? ` · within ${c.timeoutHours} h` : ""}`;
    case "reward.loyalty_points":
      return `+${c.points ?? 0} points`;
    case "automation.delay":
      return `${c.amount ?? 1} ${c.unit ?? "days"}`;
    case "automation.add_tag":
      return `#${c.tag ?? ""}`;
    case "condition.points_threshold":
      return `≥ ${c.min ?? 0} points`;
    case "condition.visit_count":
      return `≥ ${c.min ?? 0} ${c.measure ?? "visits"}`;
    case "condition.if_else":
      return `${Array.isArray(c.rules) ? c.rules.length : 0} rule(s), ${c.match === "any" ? "any" : "all"}`;
    case "analytics.ab_test": {
      const vs = Array.isArray(c.variants)
        ? (c.variants as { label: string; weight: number }[])
        : [];
      const total = vs.reduce((a, v) => a + (Number(v.weight) || 0), 0);
      return vs
        .map((v) => `${v.label} ${total ? Math.round((v.weight / total) * 100) : 0}%`)
        .join(" · ");
    }
    case "analytics.goal":
    case "analytics.conversion":
    case "analytics.engagement":
      return String(c.name ?? "");
    case "automation.webhook_request": {
      try {
        return c.url ? `POST ${new URL(String(c.url)).host}` : "Add the address";
      } catch {
        return "Add the address";
      }
    }
    case "automation.update_customer": {
      const set = Array.isArray(c.set) ? (c.set as { key: string; value: string }[]) : [];
      const tags = Array.isArray(c.removeTags) ? (c.removeTags as string[]) : [];
      return [
        ...set.map((f) => (f.value ? `${f.key} = ${f.value}` : `clear ${f.key}`)),
        ...tags.map((t) => `remove #${t}`),
      ].join(" · ");
    }
    case "condition.campaign_completion":
      return c.campaignId
        ? `Completed another campaign${Number(c.waitHours) > 0 ? ` · waits ${c.waitHours} h` : ""}`
        : "Choose a campaign";
    case "end.redirect":
      return `“${String(c.label ?? "Continue")}” button`;
    case "ai.content":
      return c.approved === true
        ? `${String(c.channel ?? "sms").toUpperCase()}: ${String(c.subject || c.body || "")}`
        : "Draft and approve the message";
    case "trigger.link_click":
      try {
        return c.url ? `Link, then ${new URL(String(c.url)).host}` : "Link to the campaign page";
      } catch {
        return "Link to the campaign page";
      }
    case "trigger.form_submission":
    case "customer.custom_form":
    case "engagement.survey": {
      const n = Array.isArray(c.questions) ? c.questions.length : 0;
      return `${String(c.title ?? "")} · ${n} question${n === 1 ? "" : "s"}`;
    }
    case "customer.registration_form":
      return c.phone === "off"
        ? "Name"
        : `Name and mobile${c.phone === "optional" ? " (optional)" : ""}`;
    case "customer.phone":
      return "Mobile number";
    case "customer.profile": {
      const keys = Array.isArray(c.questions)
        ? (c.questions as { saveAs?: string }[]).map((q) => q.saveAs).filter(Boolean)
        : [];
      return keys.length ? `Saves ${keys.join(", ")}` : "Name the profile fields";
    }
    case "engagement.quiz": {
      const n = Array.isArray(c.questions) ? c.questions.length : 0;
      return `${n} question${n === 1 ? "" : "s"} · pass with ${c.passCount ?? 1}`;
    }
    case "engagement.poll":
      return `${String(c.question ?? "")}${c.branchByAnswer === true ? " · splits by answer" : ""}`;
    case "engagement.spin_win":
    case "engagement.scratch_card": {
      const prizes = Array.isArray(c.prizes) ? (c.prizes as { chance?: number }[]) : [];
      const win = prizes.reduce((a, p) => a + (Number(p.chance) || 0), 0);
      return `${prizes.length} prize${prizes.length === 1 ? "" : "s"} · ${win}% win`;
    }
    case "engagement.treasure_hunt": {
      const n = Array.isArray(c.clues) ? c.clues.length : 0;
      return `${n} clue${n === 1 ? "" : "s"}${c.inOrder === false ? " · any order" : " · in order"}`;
    }
    case "engagement.challenge": {
      const target = Number(c.target) || 0;
      const what =
        c.measure === "spend"
          ? `spend ${target} ${String(c.currency ?? "")}`
          : `${target} ${c.measure === "checkpoints" ? "places" : String(c.measure ?? "")}`;
      return `${what} in ${Number(c.hours) || 0} h`;
    }
    case "condition.location": {
      const n = Array.isArray(c.checkpointIds) ? c.checkpointIds.length : 0;
      return `Within ${Number(c.radiusMeters) || 0} m of ${n ? `${n} checkpoint${n === 1 ? "" : "s"}` : "any checkpoint"}`;
    }
    default:
      return def(data.type)?.description ?? "";
  }
}

export const FlowStepNode = memo(StepNodeView);
