"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, Lock, Plus, Trash2, Trophy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import { useChallenges } from "@/lib/dashboard/challenge-queries";
import {
  type Leaderboard,
  LeaderboardInput,
  type LeaderboardInputParsed,
} from "@/lib/dashboard/contracts";
import { useHunts } from "@/lib/dashboard/hunt-queries";
import {
  leaderboardToInput,
  useLeaderboard,
  useSaveLeaderboard,
} from "@/lib/dashboard/leaderboard-queries";
import { useRewards } from "@/lib/dashboard/reward-queries";
import { FieldError } from "../network/shared";
import { DemoBadge, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import { DISPLAY, LeaderboardStatusBadge, PERIOD, RANK_BY, SOURCE, VISIBILITY } from "./shared";

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border bg-card">
      <header className="border-b px-4 py-3">
        <h2 className="text-sm font-medium">{title}</h2>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </header>
      <div className="space-y-4 p-4">{children}</div>
    </section>
  );
}

function SimpleSelect({
  id,
  value,
  onChange,
  items,
  disabled,
  invalid,
  placeholder,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  items: { value: string; label: string }[];
  disabled?: boolean;
  invalid?: boolean;
  placeholder?: string;
}) {
  return (
    <Select
      value={value || null}
      onValueChange={(v) => v !== null && onChange(String(v))}
      items={items}
      disabled={disabled}
    >
      <SelectTrigger id={id} className="w-full" aria-invalid={invalid}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {items.map((i) => (
          <SelectItem key={i.value} value={i.value}>
            {i.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Builder({ board }: { board: Leaderboard | null }) {
  const { demo } = useWorkspace();
  const router = useRouter();
  const save = useSaveLeaderboard();
  const hunts = useHunts({ status: "all", q: "" });
  const challenges = useChallenges();
  const rewards = useRewards({ q: "", type: "all", status: "all" });
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<LeaderboardInput, unknown, LeaderboardInputParsed>({
    resolver: zodResolver(LeaderboardInput),
    defaultValues: leaderboardToInput(board),
  });
  const prizes = useFieldArray({ control, name: "prizes" });
  const [source, period, size] = useWatch({ control, name: ["source", "period", "size"] });
  // A live board keeps ranking the same thing, or players would see the order jump.
  const locked = board?.status === "live";

  const huntItems = (hunts.data ?? [])
    .filter((h) => h.status !== "completed" || h.id === leaderboardToInput(board).huntId)
    .map((h) => ({ value: h.id, label: h.name }));
  const rewardItems = (rewards.data ?? [])
    .filter((r) => r.status === "active" || r.status === "draft")
    .map((r) => ({ value: r.id, label: r.name }));
  const opts = <K extends string>(m: Record<K, string | { label: string }>) =>
    (Object.keys(m) as K[]).map((k) => {
      const v = m[k];
      return { value: k, label: typeof v === "string" ? v : v.label };
    });

  const back = board ? `/dashboard/leaderboards/${board.id}` : "/dashboard/leaderboards";
  const submit = handleSubmit(
    (input) =>
      save.mutate(
        { id: board?.id, input },
        { onSuccess: (b) => router.push(`/dashboard/leaderboards/${b.id}`) },
      ),
    () => toast.error("Some fields need attention"),
  );

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <Link
        href={back}
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> {board ? board.name : "Leaderboards"}
      </Link>
      <div className="space-y-1">
        <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
          {board ? "Edit leaderboard" : "Create a leaderboard"}
          {board && <LeaderboardStatusBadge status={board.status} />}
          {demo && <DemoBadge />}
        </h1>
        <p className="text-sm text-muted-foreground">
          Choose what it ranks and who sees it. It’s saved as a draft until you publish it.
        </p>
      </div>
      {locked && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm">
          This board is live, so what it ranks and its period are fixed. You can still change the
          name, who sees it, how names show, the places shown and the prizes.
        </p>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-5">
          <Section title="Basics">
            <div className="space-y-1.5">
              <Label htmlFor="lb-name">Name</Label>
              <Input id="lb-name" {...register("name")} aria-invalid={!!errors.name} />
              <FieldError message={errors.name?.message} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lb-desc">What players see (optional)</Label>
              <Textarea
                id="lb-desc"
                rows={2}
                {...register("description")}
                aria-invalid={!!errors.description}
              />
              <FieldError message={errors.description?.message} />
            </div>
          </Section>

          <Section title="What it ranks" description="Only verified activity counts.">
            <Controller
              control={control}
              name="source"
              render={({ field }) => (
                <RadioGroup
                  value={field.value}
                  onValueChange={(v) => field.onChange(String(v))}
                  aria-label="What it ranks"
                  className="grid gap-2 sm:grid-cols-3"
                  disabled={locked}
                >
                  {(["hunt", "challenges", "loyalty"] as const).map((k) => {
                    const S = SOURCE[k];
                    // The API ranks loyalty points today; hunt and challenge boards come with
                    // those modules.
                    const unavailable = !demo && k !== "loyalty";
                    return (
                      <label
                        key={k}
                        className="flex cursor-pointer items-start gap-2 rounded-md border p-3 text-sm has-data-checked:border-primary has-data-checked:bg-primary/5 has-data-disabled:cursor-default has-data-disabled:opacity-60"
                      >
                        <RadioGroupItem
                          value={k}
                          aria-label={S.label}
                          className="mt-0.5"
                          disabled={unavailable}
                        />
                        <span>
                          <span className="flex items-center gap-1 font-medium">
                            <S.icon className="size-3.5" /> {S.label}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {unavailable
                              ? `Available once ${k === "hunt" ? "treasure hunts" : "challenges"} are live.`
                              : S.help}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </RadioGroup>
              )}
            />

            {source === "hunt" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="lb-hunt">Hunt</Label>
                  {hunts.isPending ? (
                    <Skeleton className="h-9" />
                  ) : huntItems.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No hunts yet.{" "}
                      <Link href="/dashboard/treasure-hunts" className="underline">
                        Create one first
                      </Link>
                      .
                    </p>
                  ) : (
                    <Controller
                      control={control}
                      name="huntId"
                      render={({ field }) => (
                        <SimpleSelect
                          id="lb-hunt"
                          value={field.value}
                          onChange={field.onChange}
                          items={huntItems}
                          disabled={locked}
                          invalid={!!errors.huntId}
                          placeholder="Choose a hunt"
                        />
                      )}
                    />
                  )}
                  <FieldError message={errors.huntId?.message} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="lb-rank">Rank by</Label>
                  <Controller
                    control={control}
                    name="rankBy"
                    render={({ field }) => (
                      <SimpleSelect
                        id="lb-rank"
                        value={field.value}
                        onChange={field.onChange}
                        items={opts(RANK_BY)}
                        disabled={locked}
                      />
                    )}
                  />
                </div>
              </div>
            )}

            {source === "challenges" &&
              (challenges.isPending ? (
                <Skeleton className="h-20" />
              ) : (
                <Controller
                  control={control}
                  name="challengeIds"
                  render={({ field }) => (
                    <div className="space-y-2">
                      <p className="text-xs text-muted-foreground">
                        Tick the challenges that count. Tick none to count all of them, including
                        ones you add later.
                      </p>
                      <ul className="grid gap-1 sm:grid-cols-2">
                        {(challenges.data ?? []).map((c) => (
                          <li key={c.id}>
                            <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
                              <Checkbox
                                checked={field.value.includes(c.id)}
                                disabled={locked}
                                onCheckedChange={(on) =>
                                  field.onChange(
                                    on
                                      ? [...field.value, c.id]
                                      : field.value.filter((x) => x !== c.id),
                                  )
                                }
                              />
                              {c.name}
                            </label>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                />
              ))}

            {source !== "hunt" && (
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="lb-period">Period</Label>
                  <Controller
                    control={control}
                    name="period"
                    render={({ field }) => (
                      <SimpleSelect
                        id="lb-period"
                        value={field.value}
                        onChange={field.onChange}
                        items={opts(PERIOD)}
                        disabled={locked}
                      />
                    )}
                  />
                </div>
                {period === "custom" && (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="lb-start">From</Label>
                      <Input
                        id="lb-start"
                        type="date"
                        disabled={locked}
                        {...register("startsAt")}
                        aria-invalid={!!errors.startsAt}
                      />
                      <FieldError message={errors.startsAt?.message} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="lb-end">To</Label>
                      <Input
                        id="lb-end"
                        type="date"
                        disabled={locked}
                        {...register("endsAt")}
                        aria-invalid={!!errors.endsAt}
                      />
                      <FieldError message={errors.endsAt?.message} />
                    </div>
                  </>
                )}
                {period !== "custom" && (
                  <p className="self-end pb-2 text-xs text-muted-foreground sm:col-span-2">
                    {period === "all_time"
                      ? "Everything since the start."
                      : "Starts afresh at the start of each " +
                        (period === "this_week" ? "week (Monday)." : "month.")}
                  </p>
                )}
              </div>
            )}
          </Section>

          <Section
            title="Prizes"
            description="Optional. The people in these places when the board closes win the reward."
          >
            {prizes.fields.length === 0 ? (
              <p className="text-sm text-muted-foreground">No prizes. It’s just for bragging.</p>
            ) : (
              <ul className="space-y-2">
                {prizes.fields.map((f, i) => {
                  const e = errors.prizes?.[i];
                  return (
                    <li key={f.id} className="space-y-1">
                      <div className="flex items-end gap-2">
                        <div className="w-20 space-y-1.5">
                          <Label htmlFor={`lb-pf-${i}`} className="text-xs">
                            From
                          </Label>
                          <Input
                            id={`lb-pf-${i}`}
                            type="number"
                            min={1}
                            {...register(`prizes.${i}.fromRank`)}
                            aria-invalid={!!e?.fromRank}
                          />
                        </div>
                        <div className="w-20 space-y-1.5">
                          <Label htmlFor={`lb-pt-${i}`} className="text-xs">
                            To
                          </Label>
                          <Input
                            id={`lb-pt-${i}`}
                            type="number"
                            min={1}
                            {...register(`prizes.${i}.toRank`)}
                            aria-invalid={!!e?.toRank}
                          />
                        </div>
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <Label htmlFor={`lb-pr-${i}`} className="text-xs">
                            Reward
                          </Label>
                          <Controller
                            control={control}
                            name={`prizes.${i}.rewardId`}
                            render={({ field }) => (
                              <SimpleSelect
                                id={`lb-pr-${i}`}
                                value={field.value}
                                onChange={field.onChange}
                                items={rewardItems}
                                invalid={!!e?.rewardId}
                                placeholder="Choose a reward"
                              />
                            )}
                          />
                        </div>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          className="mb-1"
                          aria-label={`Remove prize ${i + 1}`}
                          onClick={() => prizes.remove(i)}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                      <FieldError
                        message={e?.fromRank?.message ?? e?.toRank?.message ?? e?.rewardId?.message}
                      />
                    </li>
                  );
                })}
              </ul>
            )}
            <FieldError message={errors.prizes?.message ?? errors.prizes?.root?.message} />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={prizes.fields.length >= 5}
              onClick={() => {
                const last = prizes.fields.length
                  ? Number(prizes.fields[prizes.fields.length - 1].toRank) || 0
                  : 0;
                prizes.append({
                  fromRank: last + 1,
                  toRank: Math.min(last + 1, Number(size) || 10),
                  rewardId: "",
                });
              }}
            >
              <Plus /> Add prize
            </Button>
          </Section>
        </div>

        <div className="space-y-5 xl:sticky xl:top-20">
          <Section title="Display">
            <div className="space-y-1.5">
              <Label htmlFor="lb-vis">Who can see it</Label>
              <Controller
                control={control}
                name="visibility"
                render={({ field }) => (
                  <>
                    <SimpleSelect
                      id="lb-vis"
                      value={field.value}
                      onChange={field.onChange}
                      items={opts(VISIBILITY)}
                    />
                    <p className="text-xs text-muted-foreground">{VISIBILITY[field.value].help}</p>
                  </>
                )}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lb-display">Names shown</Label>
              <Controller
                control={control}
                name="display"
                render={({ field }) => (
                  <>
                    <SimpleSelect
                      id="lb-display"
                      value={field.value}
                      onChange={field.onChange}
                      items={opts(DISPLAY)}
                    />
                    <p className="text-xs text-muted-foreground">{DISPLAY[field.value].help}</p>
                  </>
                )}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lb-size">Places shown</Label>
              <Controller
                control={control}
                name="size"
                render={({ field }) => (
                  <SimpleSelect
                    id="lb-size"
                    value={String(field.value)}
                    onChange={(v) => field.onChange(Number(v))}
                    items={[10, 25, 50].map((n) => ({ value: String(n), label: `Top ${n}` }))}
                    invalid={!!errors.size}
                  />
                )}
              />
              <FieldError message={errors.size?.message} />
            </div>
            <p className="text-xs text-muted-foreground">
              Real names, phone numbers and emails are never shown on a leaderboard.
            </p>
          </Section>
          <div className="flex flex-col gap-2">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? "Saving…" : board ? "Save changes" : "Save as draft"}
            </Button>
            <Button variant="outline" nativeButton={false} render={<Link href={back} />}>
              Cancel
            </Button>
          </div>
        </div>
      </div>
    </form>
  );
}

export function LeaderboardBuilder() {
  const params = useParams<{ id?: string }>();
  const can = useCanWrite("leaderboards");
  const existing = useLeaderboard(params.id ?? "");

  if (!can.allowed)
    return (
      <StatePanel icon={<Lock />} title="Leaderboards can’t be created yet" className="py-16">
        {can.reason}
      </StatePanel>
    );
  if (!params.id) return <Builder board={null} />;
  if (existing.isPending) return <Skeleton className="h-96" />;
  if (existing.error)
    return (
      <QueryErrorState
        error={existing.error}
        endpoint="GET /api/v1/leaderboards/:id"
        onRetry={() => existing.refetch()}
        className="py-16"
      />
    );
  const b = existing.data;
  if (!b)
    return (
      <StatePanel icon={<Trophy />} title="Leaderboard not found" className="py-16">
        It may have been deleted, or it belongs to another organisation.
      </StatePanel>
    );
  if (b.status === "closed")
    return (
      <StatePanel
        icon={<Lock />}
        title="This leaderboard is closed"
        className="py-16"
        actions={
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href={`/dashboard/leaderboards/${b.id}`} />}
          >
            Back to the leaderboard
          </Button>
        }
      >
        Closed boards are kept as a record of the final standings and can’t be changed.
      </StatePanel>
    );
  return <Builder key={b.id} board={b} />;
}
