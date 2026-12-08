"use client";

import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  type GameSettings,
  GameSettingsInput,
  type GameSettingsInputParsed,
  UNAVAILABLE_XP_SOURCES,
  XP_SOURCES,
} from "@/lib/dashboard/contracts";
import { formatNumber } from "@/lib/dashboard/format";
import {
  settingsToInput,
  useGameOverview,
  useGameSettings,
  useSaveGameSettings,
} from "@/lib/dashboard/gamification-queries";
import { useRewards } from "@/lib/dashboard/reward-queries";
import { FieldError } from "../network/shared";
import { Panel } from "../overview/panels";
import { QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { GameHeader, XP_LABEL } from "./shared";

const NONE = "none";

function Editor({ settings }: { settings: GameSettings }) {
  const can = useCanWrite("gamification");
  const { demo } = useWorkspace();
  const save = useSaveGameSettings();
  const overview = useGameOverview();
  const rewards = useRewards({ q: "", type: "all", status: "all" });
  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<GameSettingsInput, unknown, GameSettingsInputParsed>({
    resolver: zodResolver(GameSettingsInput),
    defaultValues: settingsToInput(settings),
  });
  const levels = useFieldArray({ control, name: "levels" });
  // fields[i].id is react-hook-form's row key; the level's own id lives in the values.
  const values = useWatch({ control, name: "levels" });
  const perkItems = [
    { value: NONE, label: "No perk" },
    ...(rewards.data ?? [])
      .filter((r) => r.status === "active" || r.status === "draft")
      .map((r) => ({ value: r.id, label: r.name })),
  ];
  const playersAt = (id?: string) => overview.data?.levels.find((l) => l.id === id)?.players;
  const locked = !can.allowed;

  const submit = handleSubmit(
    (input) => save.mutate(input, { onSuccess: (s) => reset(settingsToInput(s)) }),
    () => toast.error("Some fields need attention"),
  );

  return (
    <form onSubmit={submit} noValidate className="grid items-start gap-3 lg:grid-cols-3">
      <Panel className="lg:col-span-2" title="Levels">
        <p className="mb-3 text-xs text-muted-foreground">
          People move up as their XP grows. Changing the ladder re-levels everyone from their XP;
          nobody loses XP, and a perk already given is kept.
        </p>
        <div className="-mx-4 overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="w-8 px-4 pb-2 font-normal">#</th>
                <th className="px-2 pb-2 font-normal">Name</th>
                <th className="w-32 px-2 pb-2 font-normal">From XP</th>
                <th className="px-2 pb-2 font-normal">Perk on reaching it</th>
                <th className="w-20 px-2 pb-2 text-right font-normal">People</th>
                <th className="w-10 px-4 pb-2" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {levels.fields.map((f, i) => {
                const e = errors.levels?.[i];
                const n = playersAt(values?.[i]?.id);
                return (
                  <tr key={f.id} className="align-top">
                    <td className="px-4 py-2 pt-4 text-xs text-muted-foreground tabular-nums">
                      {i + 1}
                    </td>
                    <td className="px-2 py-2">
                      <Input
                        aria-label={`Level ${i + 1} name`}
                        disabled={locked}
                        {...register(`levels.${i}.name`)}
                        aria-invalid={!!e?.name}
                      />
                      <FieldError message={e?.name?.message} />
                    </td>
                    <td className="px-2 py-2">
                      <Input
                        aria-label={`Level ${i + 1} XP`}
                        type="number"
                        min={0}
                        disabled={locked || i === 0}
                        {...register(`levels.${i}.xp`)}
                        aria-invalid={!!e?.xp}
                      />
                      <FieldError message={e?.xp?.message} />
                    </td>
                    <td className="px-2 py-2">
                      <Controller
                        control={control}
                        name={`levels.${i}.perkId`}
                        render={({ field }) => (
                          <Select
                            value={field.value || NONE}
                            onValueChange={(v) => field.onChange(v === NONE ? "" : String(v))}
                            items={perkItems}
                            disabled={locked}
                          >
                            <SelectTrigger className="w-full" aria-label={`Level ${i + 1} perk`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {perkItems.map((r) => (
                                <SelectItem key={r.value} value={r.value}>
                                  {r.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      />
                    </td>
                    <td className="px-2 py-2 pt-4 text-right tabular-nums">
                      {n === undefined ? "—" : formatNumber(n)}
                    </td>
                    <td className="px-4 py-2">
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        className="mt-0.5"
                        aria-label={`Remove level ${i + 1}`}
                        disabled={locked || i === 0 || levels.fields.length <= 2}
                        onClick={() => levels.remove(i)}
                      >
                        <Trash2 />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <FieldError message={errors.levels?.message ?? errors.levels?.root?.message} />
        <div className="mt-3 flex items-center justify-between gap-3">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={locked || levels.fields.length >= 10}
            onClick={() => {
              const last = levels.fields[levels.fields.length - 1];
              levels.append({
                name: "",
                xp: (Number(last?.xp) || 0) * 2 || 100,
                perkId: "",
              });
            }}
          >
            <Plus /> Add level
          </Button>
          <p className="text-xs text-muted-foreground">People counts are for the saved ladder.</p>
        </div>
      </Panel>

      <div className="space-y-3">
        <Panel title="XP per activity">
          <div className="space-y-3">
            {XP_SOURCES.map((k) => {
              // Hunts and contests don't record play yet, so the API keeps their XP at 0.
              const unavailable = !demo && UNAVAILABLE_XP_SOURCES.includes(k);
              return (
                <div key={k} className="flex items-start justify-between gap-3">
                  <Label htmlFor={`xp-${k}`} className="block flex-1 font-normal">
                    {XP_LABEL[k].label}
                    <span className="block text-xs text-muted-foreground">
                      {unavailable
                        ? `Available once ${k === "contest_entry" ? "contests" : "treasure hunts"} are live.`
                        : XP_LABEL[k].help}
                    </span>
                  </Label>
                  <div className="w-24">
                    <Input
                      id={`xp-${k}`}
                      type="number"
                      min={0}
                      disabled={locked || unavailable}
                      {...register(`xp.${k}`)}
                      aria-invalid={!!errors.xp?.[k]}
                    />
                    <FieldError message={errors.xp?.[k]?.message} />
                  </div>
                </div>
              );
            })}
            <FieldError message={errors.xp?.message ?? errors.xp?.root?.message} />
            <div className="flex items-start justify-between gap-3 border-t pt-3">
              <Label htmlFor="xp-cap" className="block flex-1 font-normal">
                Daily cap
                <span className="block text-xs text-muted-foreground">
                  Most XP one person can earn in a day. Empty for no cap.
                </span>
              </Label>
              <div className="w-24">
                <Input
                  id="xp-cap"
                  inputMode="numeric"
                  placeholder="None"
                  disabled={locked}
                  {...register("dailyCap")}
                  aria-invalid={!!errors.dailyCap}
                />
              </div>
            </div>
            <FieldError message={errors.dailyCap?.message} />
          </div>
        </Panel>
        <div className="flex flex-col gap-2">
          <Button type="submit" disabled={locked || save.isPending || !isDirty} title={can.reason}>
            {save.isPending ? "Saving…" : "Save levels and XP"}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!isDirty || save.isPending}
            onClick={() => reset(settingsToInput(settings))}
          >
            Discard changes
          </Button>
          {locked && <p className="text-xs text-muted-foreground">{can.reason}</p>}
        </div>
      </div>
    </form>
  );
}

export function GamificationLevels() {
  const { data, error, isPending, refetch } = useGameSettings();
  return (
    <div className="space-y-5">
      <GameHeader
        title="Levels and XP"
        description="XP is earned from verified activity in every game and moves people up the levels."
      />
      {isPending ? (
        <Skeleton className="h-96" />
      ) : error ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/gamification/settings"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : (
        <>
          {data.updatedAt === null && (
            <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
              Levels aren’t set up yet, so nobody is earning XP. Name at least two levels, choose
              what earns XP and save to start.
            </p>
          )}
          <Editor key={data.updatedAt ?? "new"} settings={data} />
        </>
      )}
    </div>
  );
}
