"use client";

import { AI_CONTENT_LIMITS } from "@engage/flows";
import { Plus, Sparkles, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { demoUuid, useDraftContent, useFlowAiStatus } from "@/lib/dashboard/flow-queries";
import { useCampaigns } from "@/lib/dashboard/queries";
import { cn } from "@/lib/utils";
import { useWorkspace } from "../workspace-context";

// Step settings for phase 10 steps: "Campaign completed", "Update customer" and "AI content".

const inputClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 aria-invalid:border-destructive";

/** Another campaign of the organization, whose completed journey this step waits for. */
export function CampaignPicker({
  id,
  campaignId,
  value,
  invalid,
  disabled,
  onChange,
}: {
  id: string;
  /** The campaign this flow belongs to: it isn't offered. */
  campaignId: string;
  value: unknown;
  invalid: boolean;
  disabled: boolean;
  onChange: (v: string) => void;
}) {
  const { demo } = useWorkspace();
  const list = useCampaigns({ status: "all", q: "", page: 1, pageSize: 100 });
  const campaigns = (list.data?.items ?? [])
    .filter((c) => c.id !== campaignId && c.status !== "archived")
    .map((c) => ({ id: demo ? demoUuid(c.id) : c.id, name: c.name, status: c.status }));
  const current = typeof value === "string" ? value : "";
  if (list.isError) {
    return <p className="text-xs text-destructive">Campaigns couldn’t be loaded. Try again.</p>;
  }
  return (
    <select
      id={id}
      className={inputClass}
      value={current}
      disabled={disabled || list.isPending}
      aria-invalid={invalid || undefined}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{list.isPending ? "Loading campaigns…" : "Choose a campaign"}</option>
      {current && !list.isPending && !campaigns.some((c) => c.id === current) ? (
        <option value={current}>Archived or deleted campaign</option>
      ) : null}
      {campaigns.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
          {c.status !== "active" ? ` (${c.status})` : ""}
        </option>
      ))}
    </select>
  );
}

interface AttributeRow {
  key: string;
  value: string;
}

const MAX_ATTRIBUTES = 5;

/** 1–5 profile fields to set. Names are lower-case letters, digits and underscores. */
export function AttributesEditor({
  value,
  disabled,
  onChange,
}: {
  value: unknown;
  disabled: boolean;
  onChange: (v: AttributeRow[]) => void;
}) {
  const rows: AttributeRow[] = Array.isArray(value) ? (value as AttributeRow[]) : [];
  const set = (i: number, patch: Partial<AttributeRow>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-1.5">
      <ul className="space-y-1.5" aria-label="Profile fields">
        {rows.map((r, i) => (
          <li key={i} className="flex items-center gap-1.5">
            <Input
              value={r.key}
              placeholder="tier"
              maxLength={40}
              disabled={disabled}
              aria-label={`Field ${i + 1} name`}
              aria-invalid={!/^[a-z][a-z0-9_]{0,39}$/.test(r.key) || undefined}
              className="w-28 font-mono text-xs"
              onChange={(e) =>
                set(i, { key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })
              }
            />
            <Input
              value={r.value}
              placeholder="(clear)"
              maxLength={100}
              disabled={disabled}
              aria-label={`Field ${i + 1} value`}
              onChange={(e) => set(i, { value: e.target.value })}
            />
            <Button
              size="icon-sm"
              variant="ghost"
              disabled={disabled}
              onClick={() => onChange(rows.filter((_, j) => j !== i))}
              aria-label={`Remove field ${i + 1}`}
            >
              <X />
            </Button>
          </li>
        ))}
      </ul>
      <Button
        size="sm"
        variant="outline"
        disabled={disabled || rows.length >= MAX_ATTRIBUTES}
        onClick={() => onChange([...rows, { key: "", value: "" }])}
      >
        <Plus /> Add field
      </Button>
    </div>
  );
}

type Channel = keyof typeof AI_CONTENT_LIMITS;
const CHANNELS: { value: Channel; label: string }[] = [
  { value: "sms", label: "SMS" },
  { value: "email", label: "Email" },
  { value: "push", label: "Push notification" },
];

function Counter({ length, max }: { length: number; max: number }) {
  return (
    <span
      className={cn("text-[11px]", length > max ? "text-destructive" : "text-muted-foreground")}
    >
      {length}/{max}
    </span>
  );
}

/**
 * The AI content step: the organiser writes a brief, AI drafts the message, a person edits it
 * and approves it. Only the approved text is sent; any change to the message needs approving
 * again.
 */
export function AiContentEditor({
  campaignId,
  config,
  disabled,
  onConfig,
}: {
  campaignId: string;
  config: Record<string, unknown>;
  disabled: boolean;
  onConfig: (config: Record<string, unknown>) => void;
}) {
  const ai = useFlowAiStatus();
  const draft = useDraftContent(campaignId);
  const [error, setError] = useState<string | null>(null);
  const channel: Channel =
    config.channel === "email" || config.channel === "push" ? config.channel : "sms";
  const limits = AI_CONTENT_LIMITS[channel];
  const brief = typeof config.brief === "string" ? config.brief : "";
  const subject = typeof config.subject === "string" ? config.subject : "";
  const body = typeof config.body === "string" ? config.body : "";
  const approved = config.approved === true;
  // Any change to what would be sent withdraws the approval.
  const edit = (patch: Record<string, unknown>) =>
    onConfig({ ...config, ...patch, approved: false });
  const briefOk = brief.trim().length >= 10;

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="ai-content-channel">Channel</Label>
        <select
          id="ai-content-channel"
          className={inputClass}
          value={channel}
          disabled={disabled}
          onChange={(e) => edit({ channel: e.target.value })}
        >
          {CHANNELS.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="ai-content-brief">Brief for AI</Label>
        <Textarea
          id="ai-content-brief"
          rows={3}
          maxLength={300}
          value={brief}
          disabled={disabled}
          placeholder="Remind visitors the fest ends today and the last prize draw is at 6pm."
          onChange={(e) => onConfig({ ...config, brief: e.target.value })}
        />
        <Button
          size="sm"
          variant="outline"
          className="w-full"
          disabled={disabled || !ai.available || !briefOk || draft.isPending}
          title={ai.reason}
          onClick={() => {
            setError(null);
            draft.mutate(
              { channel, brief: brief.trim() },
              {
                onSuccess: (d) => edit({ subject: limits.subject ? d.subject : "", body: d.body }),
                onError: (e) => setError(e.message),
              },
            );
          }}
        >
          <Sparkles />
          {draft.isPending ? "Drafting…" : body ? "Draft again with AI" : "Draft with AI"}
        </Button>
        {ai.reason ? (
          <p className="text-[11px] text-muted-foreground">
            {ai.reason} You can write it yourself.
          </p>
        ) : !briefOk ? (
          <p className="text-[11px] text-muted-foreground">
            Write at least 10 characters. The brief goes to the AI service; leave out customer
            details.
          </p>
        ) : null}
        {error && <p className="text-[11px] text-destructive">{error}</p>}
      </div>

      {limits.subject > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between">
            <Label htmlFor="ai-content-subject">{channel === "email" ? "Subject" : "Title"}</Label>
            <Counter length={subject.length} max={limits.subject} />
          </div>
          <Input
            id="ai-content-subject"
            value={subject}
            disabled={disabled}
            aria-invalid={subject.length > limits.subject || undefined}
            onChange={(e) => edit({ subject: e.target.value })}
          />
        </div>
      )}

      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between">
          <Label htmlFor="ai-content-body">Message</Label>
          <Counter length={body.length} max={limits.body} />
        </div>
        <Textarea
          id="ai-content-body"
          rows={6}
          value={body}
          disabled={disabled}
          aria-invalid={body.length > limits.body || undefined}
          onChange={(e) => edit({ body: e.target.value })}
        />
        <p className="text-[11px] text-muted-foreground">
          Placeholders: {"{{name}}"}, {"{{campaign}}"}. Opt-out text is added when needed.
        </p>
      </div>

      <label
        className={cn(
          "flex items-start gap-2 rounded-lg p-2.5 text-xs",
          approved ? "bg-emerald-500/10 text-emerald-900" : "bg-amber-500/10 text-amber-900",
        )}
      >
        <input
          type="checkbox"
          className="mt-px size-4"
          checked={approved}
          disabled={disabled || !body.trim()}
          onChange={(e) => onConfig({ ...config, approved: e.target.checked })}
        />
        <span>
          {approved
            ? "Approved. This exact text is sent."
            : "I’ve reviewed this message and approve sending it. Changing it needs approving again."}
        </span>
      </label>
    </div>
  );
}
