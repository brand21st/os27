"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TRIGGER_LABEL, type AutomationOptions } from "@/lib/dashboard/automation-format";
import { TRIGGER_KINDS, type TriggerKind, type WorkflowTrigger } from "@/lib/dashboard/contracts";
import { ANY, Pick } from "./shared";

export function defaultTrigger(kind: TriggerKind): WorkflowTrigger {
  switch (kind) {
    case "joined_campaign":
      return { kind, campaignId: null };
    case "visit_verified":
      return { kind, locationId: null };
    case "reward_claimed":
      return { kind, rewardId: null };
    case "purchase_completed":
      return { kind, minAmount: null };
    case "became_inactive":
      return { kind, days: 21 };
  }
}

const num = (s: string) => (s === "" ? NaN : Math.floor(Number(s)));

export function TriggerEditor({
  value,
  onChange,
  options: o,
  disabled,
  idPrefix = "trg",
}: {
  value: WorkflowTrigger;
  onChange: (t: WorkflowTrigger) => void;
  options: AutomationOptions;
  disabled?: boolean;
  idPrefix?: string;
}) {
  const kinds = TRIGGER_KINDS.map((k) => ({
    value: k,
    label:
      k === "purchase_completed" && !o.integrations.pos
        ? `${TRIGGER_LABEL[k]} (needs POS, coming soon)`
        : TRIGGER_LABEL[k],
  }));
  const ref = (
    list: { id: string; name: string }[],
    any: string,
    current: string | null,
    set: (id: string | null) => void,
    label: string,
  ) => (
    <div className="space-y-1.5">
      <Label htmlFor={`${idPrefix}-ref`}>{label}</Label>
      <Pick
        id={`${idPrefix}-ref`}
        value={current ?? ANY}
        onChange={(v) => set(v === ANY ? null : v)}
        disabled={disabled}
        items={[{ value: ANY, label: any }, ...list.map((x) => ({ value: x.id, label: x.name }))]}
      />
    </div>
  );

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-kind`}>When</Label>
        <Pick
          id={`${idPrefix}-kind`}
          value={value.kind}
          onChange={(k) => onChange(defaultTrigger(k))}
          items={kinds}
          disabled={disabled}
        />
      </div>
      {value.kind === "joined_campaign" &&
        ref(
          o.campaigns.filter((c) => c.status !== "completed"),
          "Any campaign",
          value.campaignId,
          (campaignId) => onChange({ ...value, campaignId }),
          "Campaign",
        )}
      {value.kind === "visit_verified" &&
        ref(
          o.locations,
          "Any location",
          value.locationId,
          (locationId) => onChange({ ...value, locationId }),
          "Location",
        )}
      {value.kind === "reward_claimed" &&
        ref(
          o.rewards,
          "Any reward",
          value.rewardId,
          (rewardId) => onChange({ ...value, rewardId }),
          "Reward",
        )}
      {value.kind === "purchase_completed" && (
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-min`}>Minimum amount (₹, optional)</Label>
          <Input
            id={`${idPrefix}-min`}
            type="number"
            min={1}
            inputMode="numeric"
            disabled={disabled}
            value={value.minAmount ?? ""}
            onChange={(e) => {
              const v = num(e.target.value);
              onChange({ ...value, minAmount: Number.isFinite(v) && v > 0 ? v : null });
            }}
          />
        </div>
      )}
      {value.kind === "became_inactive" && (
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-days`}>Days without a verified visit</Label>
          <Input
            id={`${idPrefix}-days`}
            type="number"
            min={1}
            max={365}
            inputMode="numeric"
            disabled={disabled}
            value={Number.isFinite(value.days) ? value.days : ""}
            onChange={(e) => onChange({ ...value, days: Math.min(365, num(e.target.value)) })}
          />
        </div>
      )}
    </div>
  );
}
