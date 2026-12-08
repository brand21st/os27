"use client";

import Link from "next/link";
import { Check, Plus, X } from "lucide-react";
import { useCheckpointOptions, useRewardOptions } from "@/lib/dashboard/flow-queries";
import { useSegmentAccess, useSegments } from "@/lib/dashboard/segment-queries";
import { cn } from "@/lib/utils";

const selectClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 aria-invalid:border-destructive";

const REWARD_KIND_LABELS: Record<string, string> = {
  discount_coupon: "discount coupon",
  sponsor: "sponsor coupon",
  physical_gift: "gift",
  digital: "digital reward",
  points: "points reward",
  loyalty_benefit: "loyalty benefit",
};
const kindLabel = (k: string) => REWARD_KIND_LABELS[k] ?? k.replaceAll("_", " ");
const orList = (kinds: string[]) =>
  kinds.length <= 1
    ? kindLabel(kinds[0] ?? "")
    : `${kinds.slice(0, -1).map(kindLabel).join(", ")} or ${kindLabel(kinds.at(-1)!)}`;

/**
 * One of the organization's rewards, for reward steps. `rewardTypes`: only rewards of these
 * types are offered (coupon, discount, gift and voucher steps).
 */
export function RewardPicker({
  id,
  value,
  invalid,
  disabled,
  rewardTypes,
  onChange,
}: {
  id: string;
  value: unknown;
  invalid: boolean;
  disabled: boolean;
  rewardTypes?: string[];
  onChange: (v: string) => void;
}) {
  const all = useRewardOptions();
  const { isPending, isError } = all;
  const fits = (kind?: string) => !rewardTypes?.length || (!!kind && rewardTypes.includes(kind));
  const options = all.options?.filter((o) => fits(o.kind));
  const current = typeof value === "string" ? value : "";
  const known = options?.find((o) => o.id === current);
  const wrongKind = all.options?.find((o) => o.id === current && !fits(o.kind));

  if (isError) {
    return <p className="text-xs text-destructive">Rewards couldn’t be loaded. Try again.</p>;
  }
  if (!isPending && options?.length === 0) {
    return (
      <p className="rounded-lg bg-muted p-2.5 text-xs text-muted-foreground">
        {rewardTypes?.length ? `No ${orList(rewardTypes)} rewards yet.` : "No rewards yet."}{" "}
        <Link href="/dashboard/rewards" className="font-medium text-foreground underline">
          Create a reward
        </Link>{" "}
        first, then pick it here.
      </p>
    );
  }
  return (
    <>
      <select
        id={id}
        className={selectClass}
        value={current}
        disabled={disabled || isPending}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{isPending ? "Loading rewards…" : "Choose a reward"}</option>
        {current && !known && !isPending ? (
          <option value={current}>
            {wrongKind
              ? `${wrongKind.name} (not a ${orList(rewardTypes ?? [])})`
              : "Reward no longer available"}
          </option>
        ) : null}
        {options?.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name} ({o.detail})
          </option>
        ))}
      </select>
      {wrongKind ? (
        <p className="text-[11px] text-amber-700">
          This step only gives a {orList(rewardTypes ?? [])}. Participants won’t get “
          {wrongKind.name}” from it; choose another reward.
        </p>
      ) : null}
      {known && !known.usable ? (
        <p className="text-[11px] text-amber-700">
          This reward is {known.detail}. Participants who reach this step won’t get it until it’s
          active again.
        </p>
      ) : null}
    </>
  );
}

/** Checkpoints of this campaign, for check-in steps. None selected means any checkpoint. */
export function CheckpointPicker({
  campaignId,
  value,
  disabled,
  onChange,
}: {
  campaignId: string;
  value: unknown;
  disabled: boolean;
  onChange: (v: string[]) => void;
}) {
  const query = useCheckpointOptions(campaignId);
  const selected = new Set(Array.isArray(value) ? (value as string[]) : []);
  const options = query.data ?? [];
  const missing = [...selected].filter((id) => !options.some((o) => o.id === id));

  if (query.isPending) return <p className="text-xs text-muted-foreground">Loading checkpoints…</p>;
  if (query.isError) {
    return <p className="text-xs text-destructive">Checkpoints couldn’t be loaded. Try again.</p>;
  }
  if (options.length === 0 && missing.length === 0) {
    return (
      <p className="rounded-lg bg-muted p-2.5 text-xs text-muted-foreground">
        This campaign has no checkpoints yet, so any check-in counts.
      </p>
    );
  }

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange([...next]);
  };

  return (
    <ul
      className="max-h-48 space-y-1 overflow-y-auto rounded-lg border p-1"
      role="group"
      aria-label="Checkpoints"
    >
      {options.map((o) => {
        const on = selected.has(o.id);
        return (
          <li key={o.id}>
            <button
              type="button"
              role="checkbox"
              aria-checked={on}
              aria-label={`${o.name}, ${o.detail}${o.usable ? "" : ", inactive"}`}
              disabled={disabled}
              onClick={() => toggle(o.id)}
              className={cn(
                "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted disabled:pointer-events-none disabled:opacity-60",
                on && "bg-muted",
              )}
            >
              <span
                className={cn(
                  "mt-0.5 grid size-4 shrink-0 place-items-center rounded border",
                  on && "border-primary bg-primary text-primary-foreground",
                )}
              >
                {on ? <Check className="size-3" /> : null}
              </span>
              <span className="min-w-0">
                <span className="block truncate">{o.name}</span>
                <span className="block truncate text-[11px] text-muted-foreground">
                  {o.detail}
                  {o.usable ? "" : " · inactive"}
                </span>
              </span>
            </button>
          </li>
        );
      })}
      {missing.length > 0 ? (
        <li className="flex items-center justify-between gap-2 px-2 py-1.5 text-xs text-amber-700">
          {missing.length} removed checkpoint{missing.length === 1 ? "" : "s"} still selected
          <button
            type="button"
            className="font-medium underline"
            disabled={disabled}
            onClick={() => onChange([...selected].filter((id) => !missing.includes(id)))}
          >
            Clear
          </button>
        </li>
      ) : null}
    </ul>
  );
}

/**
 * One of the organization's active segments. `managedOnly`: only segments journeys fill (for
 * steps that add or remove customers); `optional`: "None" is a valid choice.
 */
export function SegmentPicker({
  id,
  value,
  invalid,
  disabled,
  managedOnly = false,
  optional = false,
  onChange,
}: {
  id: string;
  value: unknown;
  invalid: boolean;
  disabled: boolean;
  managedOnly?: boolean;
  optional?: boolean;
  onChange: (v: string) => void;
}) {
  const { canRead } = useSegmentAccess();
  const all = useSegments("active");
  const segments = {
    ...all,
    data: managedOnly ? all.data?.filter((s) => s.kind === "managed") : all.data,
  };
  const current = typeof value === "string" ? value : "";
  const known = segments.data?.find((s) => s.id === current);

  if (!canRead) {
    return (
      <p className="rounded-lg bg-muted p-2.5 text-xs text-muted-foreground">
        You can’t see customer segments in this workspace.
      </p>
    );
  }
  if (segments.isError) {
    return <p className="text-xs text-destructive">Segments couldn’t be loaded. Try again.</p>;
  }
  if (!segments.isPending && segments.data?.length === 0) {
    return (
      <p className="rounded-lg bg-muted p-2.5 text-xs text-muted-foreground">
        {managedOnly ? "No segments filled by journeys yet." : "No segments yet."}{" "}
        <Link
          href="/dashboard/customers/segments"
          className="font-medium text-foreground underline"
        >
          Create {managedOnly ? "one (“Customers journeys add”)" : "a segment"}
        </Link>{" "}
        first, then pick it here.
      </p>
    );
  }
  return (
    <>
      <select
        id={id}
        className={selectClass}
        value={current}
        disabled={disabled || segments.isPending}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">
          {segments.isPending ? "Loading segments…" : optional ? "None" : "Choose a segment"}
        </option>
        {current && !known && !segments.isPending ? (
          <option value={current}>Archived or deleted segment</option>
        ) : null}
        {segments.data?.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
            {s.size !== null ? ` (${s.size.toLocaleString()} now)` : ""}
          </option>
        ))}
      </select>
      {known ? (
        <p className="text-[11px] text-muted-foreground">{known.summary}.</p>
      ) : current && !segments.isPending ? (
        <p className="text-[11px] text-amber-700">
          {managedOnly
            ? "This segment is no longer active (or isn’t filled by journeys), so this step changes nothing."
            : "This segment is no longer active, so nobody matches it and journeys take the “No” path."}
        </p>
      ) : null}
    </>
  );
}

interface Variant {
  label: string;
  weight: number;
}

const letter = (i: number) => String.fromCharCode(65 + i);

/** 2–4 variants with their share of journeys. The first is the control. */
export function VariantsEditor({
  value,
  disabled,
  onChange,
}: {
  value: unknown;
  disabled: boolean;
  onChange: (v: Variant[]) => void;
}) {
  const variants: Variant[] = Array.isArray(value) ? (value as Variant[]) : [];
  const total = variants.reduce((a, v) => a + (Number(v.weight) || 0), 0);
  const set = (i: number, patch: Partial<Variant>) =>
    onChange(variants.map((v, j) => (j === i ? { ...v, ...patch } : v)));

  return (
    <div className="space-y-1.5">
      <ul className="space-y-1.5" aria-label="Variants">
        {variants.map((v, i) => (
          <li key={i} className="flex items-center gap-1.5">
            <span
              className="grid size-6 shrink-0 place-items-center rounded-md bg-muted text-[11px] font-semibold"
              title={i === 0 ? "Control" : undefined}
            >
              {letter(i)}
            </span>
            <input
              className={cn(selectClass, "min-w-0 flex-1")}
              value={v.label}
              maxLength={30}
              disabled={disabled}
              aria-label={`Variant ${letter(i)} name`}
              onChange={(e) => set(i, { label: e.target.value })}
            />
            <input
              className={cn(selectClass, "w-16 text-right")}
              type="number"
              min={1}
              max={100}
              value={Number.isFinite(v.weight) ? v.weight : ""}
              disabled={disabled}
              aria-label={`Variant ${letter(i)} weight`}
              onChange={(e) =>
                set(i, { weight: e.target.value === "" ? 0 : Number(e.target.value) })
              }
            />
            <span className="w-9 shrink-0 text-right text-[11px] text-muted-foreground tabular-nums">
              {total > 0 ? `${Math.round(((Number(v.weight) || 0) / total) * 100)}%` : "–"}
            </span>
            <button
              type="button"
              className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
              disabled={disabled || variants.length <= 2}
              aria-label={`Remove variant ${letter(i)}`}
              onClick={() => onChange(variants.filter((_, j) => j !== i))}
            >
              <X className="size-3.5" />
            </button>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="inline-flex items-center gap-1 text-xs font-medium text-violet hover:underline disabled:opacity-40 disabled:no-underline"
        disabled={disabled || variants.length >= 4}
        onClick={() => onChange([...variants, { label: letter(variants.length), weight: 50 }])}
      >
        <Plus className="size-3.5" /> Add variant
      </button>
    </div>
  );
}
