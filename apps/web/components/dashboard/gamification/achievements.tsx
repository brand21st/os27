"use client";

import { useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Archive, EyeOff, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { Switch } from "@/components/ui/switch";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  ACHIEVEMENT_CRITERIA,
  ACHIEVEMENT_ICONS,
  type Achievement,
  UNAVAILABLE_CRITERIA,
  AchievementInput,
  type AchievementInputParsed,
} from "@/lib/dashboard/contracts";
import { formatNumber } from "@/lib/dashboard/format";
import {
  type AchievementAction,
  useAchievementAction,
  useAchievements,
  useGameOverview,
  useSaveAchievement,
} from "@/lib/dashboard/gamification-queries";
import { cn } from "@/lib/utils";
import { FieldError } from "../network/shared";
import { EmptyState, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { CRITERION, GameHeader, ICON, criterionLine } from "./shared";

/* ---------- Form ---------- */

const blank: AchievementInput = {
  name: "",
  description: "",
  icon: "trophy",
  criterion: "visits",
  threshold: 5,
  xp: 50,
  secret: false,
};

function AchievementForm({ badge, onDone }: { badge: Achievement | null; onDone: () => void }) {
  const save = useSaveAchievement();
  const { demo } = useWorkspace();
  const locked = !!badge?.earned;
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<AchievementInput, unknown, AchievementInputParsed>({
    resolver: zodResolver(AchievementInput),
    defaultValues: badge
      ? {
          name: badge.name,
          description: badge.description,
          icon: badge.icon,
          criterion: badge.criterion,
          threshold: badge.threshold,
          xp: badge.xp,
          secret: badge.secret,
        }
      : blank,
  });
  const icon = useWatch({ control, name: "icon" });
  // Hunt checkpoints and finished hunts aren't counted until treasure hunts ship.
  const criterionItems = ACHIEVEMENT_CRITERIA.map((c) => ({
    value: c,
    label: CRITERION[c].label,
    disabled: !demo && UNAVAILABLE_CRITERIA.includes(c),
  }));

  return (
    <form
      noValidate
      onSubmit={handleSubmit((input) =>
        save.mutate({ id: badge?.id, input }, { onSuccess: onDone }),
      )}
      className="space-y-4"
    >
      <div className="space-y-1.5">
        <Label>Badge</Label>
        <Controller
          control={control}
          name="icon"
          render={({ field }) => (
            <div role="radiogroup" aria-label="Badge icon" className="flex flex-wrap gap-1.5">
              {ACHIEVEMENT_ICONS.map((k) => {
                const I = ICON[k];
                const on = field.value === k;
                return (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    aria-label={k}
                    onClick={() => field.onChange(k)}
                    className={cn(
                      "grid size-9 place-items-center rounded-md border transition-colors",
                      on ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted",
                    )}
                  >
                    <I className="size-4" />
                  </button>
                );
              })}
            </div>
          )}
        />
        <span className="sr-only">Selected: {icon}</span>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="ac-name">Name</Label>
        <Input id="ac-name" {...register("name")} aria-invalid={!!errors.name} />
        <FieldError message={errors.name?.message} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="ac-desc">How to earn it (players see this)</Label>
        <Input id="ac-desc" {...register("description")} aria-invalid={!!errors.description} />
        <FieldError message={errors.description?.message} />
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_7rem]">
        <div className="space-y-1.5">
          <Label htmlFor="ac-criterion">Earned for</Label>
          <Controller
            control={control}
            name="criterion"
            render={({ field }) => (
              <Select
                value={field.value}
                onValueChange={(v) => v && field.onChange(String(v))}
                items={criterionItems}
                disabled={locked}
              >
                <SelectTrigger id="ac-criterion" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {criterionItems.map((c) => (
                    <SelectItem key={c.value} value={c.value} disabled={c.disabled}>
                      {c.label}
                      {c.disabled && " (once treasure hunts are live)"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ac-threshold">Target</Label>
          <Input
            id="ac-threshold"
            type="number"
            min={1}
            disabled={locked}
            {...register("threshold")}
            aria-invalid={!!errors.threshold}
          />
        </div>
      </div>
      <FieldError message={errors.threshold?.message} />
      {locked && (
        <p className="text-xs text-muted-foreground">
          {formatNumber(badge!.earned!)} people have earned this, so what it takes is fixed. Retire
          it and create a new one to change it.
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="ac-xp">Bonus XP</Label>
          <Input id="ac-xp" type="number" min={0} {...register("xp")} aria-invalid={!!errors.xp} />
          <FieldError message={errors.xp?.message} />
        </div>
        <Controller
          control={control}
          name="secret"
          render={({ field }) => (
            <label className="flex items-center justify-between gap-3 self-end pb-1.5 text-sm">
              <span>
                Secret
                <span className="block text-xs text-muted-foreground">Hidden until earned</span>
              </span>
              <Switch checked={field.value} onCheckedChange={field.onChange} />
            </label>
          )}
        />
      </div>
      {!badge && (
        <p className="text-xs text-muted-foreground">
          People who already qualify get it straight away, with the bonus XP.
        </p>
      )}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : badge ? "Save changes" : "Create achievement"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/* ---------- List ---------- */

function BadgeCard({
  b,
  players,
  onEdit,
  onAction,
}: {
  b: Achievement;
  players: number | null;
  onEdit: () => void;
  onAction: (a: AchievementAction) => void;
}) {
  const can = useCanWrite("gamification");
  const I = ICON[b.icon];
  const share =
    players && b.earned !== null ? `${Math.round((b.earned / players) * 100)}% of players` : null;
  return (
    <li
      className={cn(
        "flex flex-col gap-3 rounded-lg border bg-card p-4",
        b.status === "retired" && "opacity-70",
      )}
    >
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
          <I className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-center gap-1.5 font-medium">
            {b.name}
            {b.secret && (
              <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">
                <EyeOff className="size-3" /> Secret
              </span>
            )}
            {b.status === "retired" && (
              <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">
                Retired
              </span>
            )}
          </h2>
          <p className="text-sm text-muted-foreground">{b.description}</p>
        </div>
      </div>
      <dl className="grid grid-cols-3 gap-2 border-t pt-3 text-sm">
        <div className="col-span-1">
          <dt className="text-xs text-muted-foreground">Needs</dt>
          <dd>{criterionLine(b.criterion, b.threshold)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Bonus</dt>
          <dd className="tabular-nums">{b.xp ? `${formatNumber(b.xp)} XP` : "—"}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Earned by</dt>
          <dd className="tabular-nums">
            {b.earned === null ? "—" : formatNumber(b.earned)}
            {share && <span className="block text-xs text-muted-foreground">{share}</span>}
          </dd>
        </div>
      </dl>
      <div className="mt-auto flex flex-wrap gap-2">
        {b.status === "active" ? (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={!can.allowed}
              title={can.reason}
              onClick={onEdit}
            >
              <Pencil /> Edit
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!can.allowed}
              title={can.reason}
              onClick={() => onAction("retire")}
            >
              <Archive /> Retire
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={!can.allowed}
            title={can.reason}
            onClick={() => onAction("restore")}
          >
            <RotateCcw /> Restore
          </Button>
        )}
        {b.earned === 0 && (
          <Button
            size="sm"
            variant="ghost"
            disabled={!can.allowed}
            title={can.reason}
            onClick={() => onAction("delete")}
          >
            <Trash2 /> Delete
          </Button>
        )}
      </div>
    </li>
  );
}

const CONFIRM: Record<AchievementAction, { title: string; body: (b: Achievement) => string }> = {
  retire: {
    title: "Retire",
    body: (b) =>
      `Nobody new can earn it. The ${formatNumber(b.earned ?? 0)} people who have it keep it, and their XP.`,
  },
  restore: { title: "Restore", body: () => "People can earn it again from now on." },
  delete: { title: "Delete", body: () => "Nobody has earned it, so it’s removed completely." },
};

export function GamificationAchievements() {
  const can = useCanWrite("gamification");
  const { data, error, isPending, refetch } = useAchievements();
  const overview = useGameOverview();
  const act = useAchievementAction();
  const [editing, setEditing] = useState<Achievement | "new" | null>(null);
  const [confirm, setConfirm] = useState<{ b: Achievement; a: AchievementAction } | null>(null);
  const players = overview.data?.players ?? null;
  const active = (data ?? []).filter((b) => b.status === "active");
  const retired = (data ?? []).filter((b) => b.status === "retired");

  const create = (
    <Button size="sm" disabled={!can.allowed} title={can.reason} onClick={() => setEditing("new")}>
      <Plus /> New achievement
    </Button>
  );
  const grid = (list: Achievement[]) => (
    <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {list.map((b) => (
        <BadgeCard
          key={b.id}
          b={b}
          players={players}
          onEdit={() => setEditing(b)}
          onAction={(a) => setConfirm({ b, a })}
        />
      ))}
    </ul>
  );

  return (
    <div className="space-y-5">
      <GameHeader
        title="Achievements"
        description="Badges people earn across every game. Each one is awarded by the server when the activity is verified."
        actions={create}
      />
      {isPending ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-48" />
          ))}
        </div>
      ) : error ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/achievements"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : data.length === 0 ? (
        <EmptyState className="py-16" title="No achievements yet" actions={create}>
          Reward milestones like a first visit, finishing a hunt or a week-long streak.
        </EmptyState>
      ) : (
        <>
          {active.length ? (
            grid(active)
          ) : (
            <p className="text-sm text-muted-foreground">No active achievements.</p>
          )}
          {retired.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-sm font-medium text-muted-foreground">Retired</h2>
              {grid(retired)}
            </section>
          )}
        </>
      )}

      {editing && (
        <Dialog open onOpenChange={(o) => !o && setEditing(null)}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>
                {editing === "new" ? "New achievement" : `Edit ${editing.name}`}
              </DialogTitle>
              <DialogDescription>
                Counted from verified activity only, across all games.
              </DialogDescription>
            </DialogHeader>
            <AchievementForm
              badge={editing === "new" ? null : editing}
              onDone={() => setEditing(null)}
            />
          </DialogContent>
        </Dialog>
      )}

      {confirm && (
        <Dialog open onOpenChange={(o) => !o && setConfirm(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>
                {CONFIRM[confirm.a].title} {confirm.b.name}?
              </DialogTitle>
              <DialogDescription>{CONFIRM[confirm.a].body(confirm.b)}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
              <Button
                variant={confirm.a === "restore" ? "default" : "destructive"}
                disabled={act.isPending}
                onClick={() =>
                  act.mutate(
                    { id: confirm.b.id, action: confirm.a },
                    { onSuccess: () => setConfirm(null) },
                  )
                }
              >
                {act.isPending ? "Working…" : CONFIRM[confirm.a].title}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
