"use client";

import { aiOptionLabels } from "@engage/flows";
import { Plus, X } from "lucide-react";
import Link from "next/link";
import { demoUuid } from "@/lib/dashboard/flow-queries";
import { useCampaigns } from "@/lib/dashboard/queries";
import { useSegmentAccess, useSegments } from "@/lib/dashboard/segment-queries";
import { cn } from "@/lib/utils";
import { useWorkspace } from "../workspace-context";

const inputClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 aria-invalid:border-destructive";

const MAX = 4;
const letter = (i: number) => String.fromCharCode(65 + i);
const optionId = (i: number) => String.fromCharCode(97 + i);

interface AiOption {
  label: string;
  description: string;
}

interface MessageVariant {
  label: string;
  subject: string;
  body: string;
}

type Channel = "sms" | "email" | "push";

/**
 * Keeps an AI step's fallback valid when its list shrinks: the stored fallback is a letter
 * ("a".."d"), so removing an option past it points it back at the first one.
 */
export function withFallback(
  config: Record<string, unknown>,
  key: "options" | "variants" | "segmentIds" | "campaigns",
  list: unknown[],
): Record<string, unknown> {
  const fallback = typeof config.fallback === "string" ? config.fallback : "a";
  const index = fallback.charCodeAt(0) - 97;
  return { ...config, [key]: list, fallback: index < list.length ? fallback : "a" };
}

function RowShell({
  index,
  disabled,
  canRemove,
  noun,
  onRemove,
  children,
}: {
  index: number;
  disabled: boolean;
  canRemove: boolean;
  noun: string;
  onRemove: () => void;
  children: React.ReactNode;
}) {
  return (
    <li className="flex gap-1.5 rounded-lg border p-2">
      <span className="grid size-6 shrink-0 place-items-center rounded-md bg-muted text-[11px] font-semibold">
        {letter(index)}
      </span>
      <div className="min-w-0 flex-1 space-y-1.5">{children}</div>
      <button
        type="button"
        className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
        disabled={disabled || !canRemove}
        aria-label={`Remove ${noun} ${letter(index)}`}
        onClick={onRemove}
      >
        <X className="size-3.5" />
      </button>
    </li>
  );
}

function AddButton({
  disabled,
  label,
  onClick,
}: {
  disabled: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1 text-xs font-medium text-violet hover:underline disabled:opacity-40 disabled:no-underline"
      disabled={disabled}
      onClick={onClick}
    >
      <Plus className="size-3.5" /> {label}
    </button>
  );
}

/** ai.decision: the 2–4 paths the AI may choose between, each with a short description. */
export function AiOptionsEditor({
  value,
  disabled,
  onChange,
}: {
  value: unknown;
  disabled: boolean;
  onChange: (v: AiOption[]) => void;
}) {
  const options: AiOption[] = Array.isArray(value) ? (value as AiOption[]) : [];
  const set = (i: number, patch: Partial<AiOption>) =>
    onChange(options.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  return (
    <div className="space-y-1.5">
      <ul className="space-y-1.5" aria-label="Paths">
        {options.map((o, i) => (
          <RowShell
            key={i}
            index={i}
            disabled={disabled}
            canRemove={options.length > 2}
            noun="path"
            onRemove={() => onChange(options.filter((_, j) => j !== i))}
          >
            <input
              className={inputClass}
              value={o.label}
              maxLength={40}
              placeholder="Bonus points"
              disabled={disabled}
              aria-label={`Path ${letter(i)} name`}
              onChange={(e) => set(i, { label: e.target.value })}
            />
            <textarea
              className={cn(inputClass, "h-auto min-h-14 py-1.5 text-xs")}
              rows={2}
              value={o.description}
              maxLength={200}
              placeholder="What this path does, so the AI can choose well."
              disabled={disabled}
              aria-label={`Path ${letter(i)} description`}
              onChange={(e) => set(i, { description: e.target.value })}
            />
          </RowShell>
        ))}
      </ul>
      <AddButton
        disabled={disabled || options.length >= MAX}
        label="Add path"
        onClick={() =>
          onChange([...options, { label: `Path ${letter(options.length)}`, description: "" }])
        }
      />
    </div>
  );
}

/** ai.personalization: the 2–4 message versions the AI may choose between. */
export function MessageVariantsEditor({
  value,
  channel,
  disabled,
  onChange,
}: {
  value: unknown;
  channel: Channel;
  disabled: boolean;
  onChange: (v: MessageVariant[]) => void;
}) {
  const variants: MessageVariant[] = Array.isArray(value) ? (value as MessageVariant[]) : [];
  const set = (i: number, patch: Partial<MessageVariant>) =>
    onChange(variants.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  const heading = channel === "email" ? "Subject" : channel === "push" ? "Title" : null;
  const max = { email: 2000, sms: 300, push: 200 }[channel];
  return (
    <div className="space-y-1.5">
      <ul className="space-y-1.5" aria-label="Message versions">
        {variants.map((v, i) => (
          <RowShell
            key={i}
            index={i}
            disabled={disabled}
            canRemove={variants.length > 2}
            noun="version"
            onRemove={() => onChange(variants.filter((_, j) => j !== i))}
          >
            <input
              className={inputClass}
              value={v.label}
              maxLength={40}
              placeholder="Name (only you see it)"
              disabled={disabled}
              aria-label={`Version ${letter(i)} name`}
              onChange={(e) => set(i, { label: e.target.value })}
            />
            {heading ? (
              <input
                className={inputClass}
                value={v.subject}
                maxLength={channel === "push" ? 60 : 120}
                placeholder={heading}
                disabled={disabled}
                aria-label={`Version ${letter(i)} ${heading.toLowerCase()}`}
                onChange={(e) => set(i, { subject: e.target.value })}
              />
            ) : null}
            <textarea
              className={cn(inputClass, "h-auto min-h-16 py-1.5 text-xs")}
              rows={3}
              value={v.body}
              maxLength={max}
              disabled={disabled}
              aria-label={`Version ${letter(i)} message`}
              onChange={(e) => set(i, { body: e.target.value })}
            />
            <p className="text-right text-[11px] text-muted-foreground tabular-nums">
              {v.body.length}/{max}
            </p>
          </RowShell>
        ))}
      </ul>
      <AddButton
        disabled={disabled || variants.length >= MAX}
        label="Add version"
        onClick={() =>
          onChange([
            ...variants,
            { label: `Version ${letter(variants.length)}`, subject: "", body: "" },
          ])
        }
      />
      <p className="text-[11px] text-muted-foreground">
        Use {"{{name}}"}, {"{{campaign}}"} and {"{{code}}"} to personalise. The AI only picks a
        version; it never writes or changes text.
      </p>
    </div>
  );
}

/** The path or version used when the AI can't choose. */
export function AiFallbackPicker({
  id,
  nodeType,
  config,
  invalid,
  disabled,
  onChange,
}: {
  id: string;
  nodeType: string;
  config: Record<string, unknown>;
  invalid: boolean;
  disabled: boolean;
  onChange: (v: string) => void;
}) {
  const segments = useSegments("active");
  const items = aiOptionLabels(
    nodeType,
    config,
    (sid) => segments.data?.find((s) => s.id === sid)?.name,
  );
  return (
    <select
      id={id}
      className={inputClass}
      value={typeof config.fallback === "string" ? config.fallback : "a"}
      disabled={disabled}
      aria-invalid={invalid || undefined}
      onChange={(e) => onChange(e.target.value)}
    >
      {items.map((o, i) => (
        <option key={i} value={optionId(i)}>
          {letter(i)}. {o.label || `Option ${letter(i)}`}
        </option>
      ))}
    </select>
  );
}

/** AI segmentation: 2–4 managed segments, in order (the first is "a"). */
export function SegmentListEditor({
  value,
  disabled,
  onChange,
}: {
  value: unknown;
  disabled: boolean;
  onChange: (v: string[]) => void;
}) {
  const { canRead } = useSegmentAccess();
  const segments = useSegments("active");
  const ids: string[] = Array.isArray(value) ? (value as string[]) : [];
  const managed = segments.data?.filter((s) => s.kind === "managed") ?? [];
  if (!canRead) {
    return (
      <p className="rounded-lg bg-muted p-2.5 text-xs text-muted-foreground">
        You can’t see customer segments in this workspace.
      </p>
    );
  }
  if (!segments.isPending && managed.length < 2) {
    return (
      <p className="rounded-lg bg-muted p-2.5 text-xs text-muted-foreground">
        This step needs at least two segments filled by journeys.{" "}
        <Link
          href="/dashboard/customers/segments"
          className="font-medium text-foreground underline"
        >
          Create them
        </Link>{" "}
        (“Customers journeys add”), then pick them here.
      </p>
    );
  }
  const set = (i: number, id: string) => onChange(ids.map((x, j) => (j === i ? id : x)));
  return (
    <div className="space-y-1.5">
      <ul className="space-y-1.5" aria-label="Segments">
        {ids.map((current, i) => (
          <li key={i} className="flex items-center gap-1.5">
            <span className="grid size-6 shrink-0 place-items-center rounded-md bg-muted text-[11px] font-semibold">
              {letter(i)}
            </span>
            <select
              className={inputClass}
              value={current}
              disabled={disabled || segments.isPending}
              aria-label={`Segment ${letter(i)}`}
              aria-invalid={!current || undefined}
              onChange={(e) => set(i, e.target.value)}
            >
              <option value="">
                {segments.isPending ? "Loading segments…" : "Choose a segment"}
              </option>
              {current && !managed.some((m) => m.id === current) && !segments.isPending ? (
                <option value={current}>Archived or not filled by journeys</option>
              ) : null}
              {managed.map((m) => (
                <option key={m.id} value={m.id} disabled={m.id !== current && ids.includes(m.id)}>
                  {m.name}
                  {m.size !== null ? ` (${m.size.toLocaleString()} now)` : ""}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
              disabled={disabled || ids.length <= 2}
              aria-label={`Remove segment ${letter(i)}`}
              onClick={() => onChange(ids.filter((_, j) => j !== i))}
            >
              <X className="size-3.5" />
            </button>
          </li>
        ))}
      </ul>
      <AddButton
        disabled={disabled || ids.length >= MAX}
        label="Add segment"
        onClick={() => onChange([...ids, ""])}
      />
    </div>
  );
}

interface CampaignOption {
  campaignId: string;
  label: string;
  note: string;
}

/** AI campaign recommendation: 2–4 of the organization's campaigns, each a path. */
export function CampaignOptionsEditor({
  campaignId,
  value,
  disabled,
  onChange,
}: {
  /** The campaign this flow belongs to: it isn't offered. */
  campaignId: string;
  value: unknown;
  disabled: boolean;
  onChange: (v: CampaignOption[]) => void;
}) {
  const { demo } = useWorkspace();
  const list = useCampaigns({ status: "all", q: "", page: 1, pageSize: 100 });
  const campaigns = (list.data?.items ?? [])
    .filter((c) => c.id !== campaignId && c.status !== "archived" && c.status !== "completed")
    .map((c) => ({ id: demo ? demoUuid(c.id) : c.id, name: c.name, status: c.status }));
  const rows: CampaignOption[] = Array.isArray(value) ? (value as CampaignOption[]) : [];
  const set = (i: number, patch: Partial<CampaignOption>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-1.5">
      <ul className="space-y-1.5" aria-label="Campaigns">
        {rows.map((r, i) => (
          <RowShell
            key={i}
            index={i}
            disabled={disabled}
            canRemove={rows.length > 2}
            noun="campaign"
            onRemove={() => onChange(rows.filter((_, j) => j !== i))}
          >
            <select
              className={inputClass}
              value={r.campaignId}
              disabled={disabled || list.isPending}
              aria-label={`Campaign ${letter(i)}`}
              aria-invalid={!r.campaignId || undefined}
              onChange={(e) => {
                const picked = campaigns.find((c) => c.id === e.target.value);
                const autoLabel = !r.label || /^Option [A-D]$/.test(r.label);
                set(i, {
                  campaignId: e.target.value,
                  ...(picked && autoLabel && { label: picked.name.slice(0, 40) }),
                });
              }}
            >
              <option value="">
                {list.isPending ? "Loading campaigns…" : "Choose a campaign"}
              </option>
              {r.campaignId && !campaigns.some((c) => c.id === r.campaignId) && !list.isPending ? (
                <option value={r.campaignId}>Ended, archived or deleted campaign</option>
              ) : null}
              {campaigns.map((c) => (
                <option
                  key={c.id}
                  value={c.id}
                  disabled={c.id !== r.campaignId && rows.some((x) => x.campaignId === c.id)}
                >
                  {c.name}
                  {c.status !== "active" ? ` (${c.status})` : ""}
                </option>
              ))}
            </select>
            <input
              className={inputClass}
              value={r.label}
              maxLength={40}
              placeholder="Path name"
              disabled={disabled}
              aria-label={`Campaign ${letter(i)} path name`}
              onChange={(e) => set(i, { label: e.target.value })}
            />
            <input
              className={cn(inputClass, "text-xs")}
              value={r.note}
              maxLength={200}
              placeholder="When it suits (optional, for the AI)"
              disabled={disabled}
              aria-label={`Campaign ${letter(i)} note`}
              onChange={(e) => set(i, { note: e.target.value })}
            />
          </RowShell>
        ))}
      </ul>
      <AddButton
        disabled={disabled || rows.length >= MAX}
        label="Add campaign"
        onClick={() =>
          onChange([...rows, { campaignId: "", label: `Option ${letter(rows.length)}`, note: "" }])
        }
      />
      <p className="text-[11px] text-muted-foreground">
        Only live campaigns are offered to the AI when a journey reaches this step.
      </p>
    </div>
  );
}
