"use client";

import Link from "next/link";
import { Check } from "lucide-react";
import { useCheckpointOptions, useRewardOptions } from "@/lib/dashboard/flow-queries";
import { cn } from "@/lib/utils";

const selectClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 aria-invalid:border-destructive";

/** One of the organization's rewards, for the reward-unlock step. */
export function RewardPicker({
  id,
  value,
  invalid,
  disabled,
  onChange,
}: {
  id: string;
  value: unknown;
  invalid: boolean;
  disabled: boolean;
  onChange: (v: string) => void;
}) {
  const { options, isPending, isError } = useRewardOptions();
  const current = typeof value === "string" ? value : "";
  const known = options?.find((o) => o.id === current);

  if (isError) {
    return <p className="text-xs text-destructive">Rewards couldn’t be loaded. Try again.</p>;
  }
  if (!isPending && options?.length === 0) {
    return (
      <p className="rounded-lg bg-muted p-2.5 text-xs text-muted-foreground">
        No rewards yet.{" "}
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
          <option value={current}>Reward no longer available</option>
        ) : null}
        {options?.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name} ({o.detail})
          </option>
        ))}
      </select>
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
