"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  type CampaignPrize,
  type PrizeInput,
  useCampaignPrizes,
  useSaveCampaignPrizes,
} from "@/lib/dashboard/prize-queries";
import { useRewards } from "@/lib/dashboard/reward-queries";
import { Panel } from "../overview/panels";

interface Row {
  key: string;
  id?: string;
  rewardId: string;
  label: string;
  chance: string;
  quantity: string;
  awarded: number;
}

const toRow = (p: CampaignPrize): Row => ({
  key: p.id,
  id: p.id,
  rewardId: p.reward.id,
  label: p.label,
  chance: String(p.chancePercent),
  quantity: p.quantity === null ? "" : String(p.quantity),
  awarded: p.awarded,
});

/**
 * The prize table of a scan & win or spin & win campaign. Each verified visit earns a play;
 * the server draws against these chances. Whatever the chances leave over is a loss.
 */
export function PrizeEditor({ campaignId, canEdit }: { campaignId: string; canEdit: boolean }) {
  const prizes = useCampaignPrizes(campaignId, true);
  const rewards = useRewards({ q: "", type: "all", status: "all" });
  const save = useSaveCampaignPrizes();
  const [rows, setRows] = useState<Row[] | null>(null);

  const current = rows ?? (prizes.data?.items ?? []).map(toRow);
  const options = (rewards.data ?? [])
    .filter((r) => r.status !== "archived")
    .map((r) => ({ value: r.id, label: r.name }));
  const total = current.reduce((s, r) => s + (Number(r.chance) || 0), 0);
  const update = (key: string, patch: Partial<Row>) =>
    setRows(current.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const submit = () => {
    const payload: PrizeInput[] = current.map((r) => ({
      ...(r.id ? { id: r.id } : {}),
      rewardId: r.rewardId,
      label: r.label.trim(),
      chancePercent: Number(r.chance),
      quantity: r.quantity.trim() === "" ? null : Number(r.quantity),
    }));
    save.mutate({ id: campaignId, prizes: payload }, { onSuccess: () => setRows(null) });
  };

  return (
    <Panel
      title="Prizes"
      action={
        canEdit && (
          <Button
            size="sm"
            variant="outline"
            disabled={current.length >= 12}
            onClick={() =>
              setRows([
                ...current,
                {
                  key: crypto.randomUUID(),
                  rewardId: options[0]?.value ?? "",
                  label: "",
                  chance: "10",
                  quantity: "",
                  awarded: 0,
                },
              ])
            }
          >
            <Plus /> Add prize
          </Button>
        )
      }
    >
      <div className="space-y-3 p-4 text-sm">
        <p className="text-muted-foreground">
          Every verified visit earns one play. Chances are per play; the rest of the time it’s a
          loss. A prize stops when its quantity or its reward’s stock runs out.
        </p>
        {prizes.isLoading ? (
          <p className="text-muted-foreground">Loading prizes…</p>
        ) : current.length === 0 ? (
          <p className="text-muted-foreground">
            No prizes yet. Add at least one before publishing.
          </p>
        ) : (
          <div className="space-y-2">
            <div className="grid grid-cols-[1fr_1fr_6rem_6rem_2rem] gap-2 text-xs text-muted-foreground">
              <span>Reward</span>
              <span>Label</span>
              <span>Chance %</span>
              <span>Quantity</span>
              <span />
            </div>
            {current.map((r) => (
              <div
                key={r.key}
                className="grid grid-cols-[1fr_1fr_6rem_6rem_2rem] items-center gap-2"
              >
                <Select
                  value={r.rewardId || null}
                  onValueChange={(v) => v && update(r.key, { rewardId: v })}
                  items={options}
                  disabled={!canEdit}
                >
                  <SelectTrigger size="sm" className="w-full" aria-label="Reward">
                    <SelectValue placeholder="Choose a reward" />
                  </SelectTrigger>
                  <SelectContent>
                    {options.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  aria-label="Label"
                  value={r.label}
                  maxLength={40}
                  disabled={!canEdit}
                  onChange={(e) => update(r.key, { label: e.target.value })}
                />
                <Input
                  aria-label="Chance per play, percent"
                  inputMode="decimal"
                  value={r.chance}
                  disabled={!canEdit}
                  onChange={(e) => update(r.key, { chance: e.target.value })}
                />
                <Input
                  aria-label="Quantity"
                  inputMode="numeric"
                  placeholder="No limit"
                  value={r.quantity}
                  disabled={!canEdit}
                  title={r.awarded ? `Won ${r.awarded} times so far` : undefined}
                  onChange={(e) => update(r.key, { quantity: e.target.value })}
                />
                {canEdit ? (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Remove ${r.label || "prize"}`}
                    onClick={() => setRows(current.filter((x) => x.key !== r.key))}
                  >
                    <Trash2 />
                  </Button>
                ) : (
                  <span />
                )}
              </div>
            ))}
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <span className={total > 100 ? "text-destructive" : "text-muted-foreground"}>
            Chances add up to {Math.round(total * 100) / 100}% · loss{" "}
            {Math.max(0, Math.round((100 - total) * 100) / 100)}%
          </span>
          {canEdit && rows !== null && (
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setRows(null)}>
                Discard
              </Button>
              <Button size="sm" onClick={submit} disabled={save.isPending || total > 100}>
                Save prizes
              </Button>
            </div>
          )}
        </div>
      </div>
    </Panel>
  );
}
