"use client";

import { loseChance, MAX_CLUES, MAX_PRIZES, type Prize } from "@engage/flows";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCheckpointOptions } from "@/lib/dashboard/flow-queries";
import { cn } from "@/lib/utils";

// Step settings for phase 12 games and treasure hunts: prizes (name, chance, stock) and clues
// (a checkpoint and a line of text each).

const selectClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";

/** A new id that isn't taken: prize ids are also the step's paths, so they never change. */
function freshId(prefix: "p" | "c", used: { id: string }[]) {
  const ids = new Set(used.map((x) => x.id));
  for (;;) {
    const id = `${prefix}${Math.random().toString(36).slice(2, 8)}`;
    if (/^[pc][a-z0-9]{1,12}$/.test(id) && !ids.has(id)) return id;
  }
}

const int = (v: string, max: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), max) : 0;
};

function rows<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value.filter((x) => x && typeof x === "object") as T[]) : [];
}

export function PrizesEditor({
  value,
  disabled,
  onChange,
}: {
  value: unknown;
  disabled: boolean;
  onChange: (prizes: Prize[]) => void;
}) {
  const prizes = rows<Prize>(value);
  const set = (i: number, patch: Partial<Prize>) =>
    onChange(prizes.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const total = prizes.reduce((a, p) => a + (Number(p.chance) || 0), 0);
  return (
    <div className="space-y-2">
      <ul className="space-y-2">
        {prizes.map((p, i) => (
          <li key={p.id} className="space-y-1.5 rounded-lg border p-2">
            <div className="flex items-center gap-1.5">
              <Input
                value={p.label}
                maxLength={40}
                disabled={disabled}
                placeholder={`Prize ${i + 1}`}
                aria-label={`Prize ${i + 1} name`}
                aria-invalid={!p.label?.trim() || undefined}
                onChange={(e) => set(i, { label: e.target.value })}
              />
              <Button
                size="icon-sm"
                variant="ghost"
                disabled={disabled || prizes.length <= 1}
                aria-label={`Remove prize ${i + 1}`}
                onClick={() => onChange(prizes.filter((_, j) => j !== i))}
              >
                <X />
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-0.5 text-xs text-muted-foreground">
                <span>Chance (%)</span>
                <Input
                  type="number"
                  min={1}
                  max={100}
                  value={p.chance}
                  disabled={disabled}
                  aria-label={`Prize ${i + 1} chance in percent`}
                  onChange={(e) => set(i, { chance: int(e.target.value, 100) })}
                />
              </label>
              <label className="space-y-0.5 text-xs text-muted-foreground">
                <span>In stock (0 = no limit)</span>
                <Input
                  type="number"
                  min={0}
                  max={100000}
                  value={p.stock}
                  disabled={disabled}
                  aria-label={`Prize ${i + 1} stock, 0 for no limit`}
                  onChange={(e) => set(i, { stock: int(e.target.value, 100_000) })}
                />
              </label>
            </div>
          </li>
        ))}
      </ul>
      <p
        className={cn("text-xs", total > 100 ? "text-destructive" : "text-muted-foreground")}
        role={total > 100 ? "alert" : undefined}
      >
        {total > 100
          ? `The chances add up to ${total}%: bring them down to 100% or less.`
          : `No prize: ${loseChance(prizes)}% of plays. A prize that runs out counts as no prize.`}
      </p>
      <Button
        size="sm"
        variant="outline"
        disabled={disabled || prizes.length >= MAX_PRIZES}
        onClick={() =>
          onChange([...prizes, { id: freshId("p", prizes), label: "", chance: 10, stock: 0 }])
        }
      >
        <Plus /> Add prize
      </Button>
    </div>
  );
}

interface ClueRow {
  id: string;
  checkpointId: string;
  clue: string;
}

export function CluesEditor({
  campaignId,
  value,
  disabled,
  onChange,
}: {
  campaignId: string;
  value: unknown;
  disabled: boolean;
  onChange: (clues: ClueRow[]) => void;
}) {
  const clues = rows<ClueRow>(value);
  const query = useCheckpointOptions(campaignId);
  const options = query.data ?? [];
  const set = (i: number, patch: Partial<ClueRow>) =>
    onChange(clues.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const move = (i: number, d: -1 | 1) => {
    const next = [...clues];
    [next[i], next[i + d]] = [next[i + d]!, next[i]!];
    onChange(next);
  };
  return (
    <div className="space-y-2">
      {query.isError && (
        <p className="text-xs text-destructive">Checkpoints couldn’t be loaded. Try again.</p>
      )}
      {query.isSuccess && options.length === 0 && (
        <p className="rounded-lg bg-muted p-2.5 text-xs text-muted-foreground">
          This campaign has no checkpoints yet. Add places to the campaign first.
        </p>
      )}
      <ol className="space-y-2">
        {clues.map((c, i) => {
          const taken = new Set(clues.filter((_, j) => j !== i).map((x) => x.checkpointId));
          return (
            <li key={c.id} className="space-y-1.5 rounded-lg border p-2">
              <div className="flex items-center gap-1">
                <span className="flex-1 text-xs font-medium">Clue {i + 1}</span>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={disabled || i === 0}
                  aria-label={`Move clue ${i + 1} up`}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={disabled || i === clues.length - 1}
                  aria-label={`Move clue ${i + 1} down`}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={disabled || clues.length <= 1}
                  aria-label={`Remove clue ${i + 1}`}
                  onClick={() => onChange(clues.filter((_, j) => j !== i))}
                >
                  <X />
                </Button>
              </div>
              <select
                className={selectClass}
                value={c.checkpointId}
                disabled={disabled}
                aria-label={`Clue ${i + 1} checkpoint`}
                aria-invalid={!c.checkpointId || undefined}
                onChange={(e) => set(i, { checkpointId: e.target.value })}
              >
                <option value="">Choose a checkpoint…</option>
                {options.map((o) => (
                  <option key={o.id} value={o.id} disabled={taken.has(o.id)}>
                    {o.name} · {o.detail}
                  </option>
                ))}
                {c.checkpointId && !options.some((o) => o.id === c.checkpointId) && (
                  <option value={c.checkpointId}>Unknown checkpoint</option>
                )}
              </select>
              <Input
                value={c.clue}
                maxLength={200}
                disabled={disabled}
                placeholder="Where the coffee is always fresh"
                aria-label={`Clue ${i + 1} text`}
                aria-invalid={!c.clue?.trim() || undefined}
                onChange={(e) => set(i, { clue: e.target.value })}
              />
            </li>
          );
        })}
      </ol>
      <Button
        size="sm"
        variant="outline"
        disabled={disabled || clues.length >= MAX_CLUES}
        onClick={() =>
          onChange([...clues, { id: freshId("c", clues), checkpointId: "", clue: "" }])
        }
      >
        <Plus /> Add clue
      </Button>
    </div>
  );
}
