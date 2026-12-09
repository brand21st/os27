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
import { contestToInput, useContest, useSaveContest } from "@/lib/dashboard/contest-queries";
import { ContestInput, type Contest, type ContestInputParsed } from "@/lib/dashboard/contracts";
import { useRewards } from "@/lib/dashboard/reward-queries";
import { useTeam } from "@/lib/dashboard/team-queries";
import { roleLabel } from "@/lib/dashboard/team-roles";
import { cn } from "@/lib/utils";
import { FieldError } from "../network/shared";
import { DemoBadge, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import { ContestStatusBadge, ordinal } from "./shared";

const NONE = "none";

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

function Builder({ contest }: { contest: Contest | null }) {
  const { demo } = useWorkspace();
  const router = useRouter();
  const save = useSaveContest();
  const team = useTeam();
  const rewards = useRewards({ q: "", type: "all", status: "all" });
  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isDirty },
  } = useForm<ContestInput, unknown, ContestInputParsed>({
    resolver: zodResolver(ContestInput),
    // Photo entries need uploads, which the API doesn't have yet; live contests are creative.
    defaultValues: { ...contestToInput(contest), ...(!demo && !contest && { kind: "creative" }) },
  });
  const criteria = useFieldArray({ control, name: "criteria" });
  const prizes = useFieldArray({ control, name: "prizes" });
  const weights = useWatch({ control, name: "criteria" }) ?? [];
  const weightSum = weights.reduce((a, c) => a + (Number(c?.weight) || 0), 0);

  const members = (team.data?.members ?? []).filter((m) => m.status === "active");
  const rewardItems = [
    { value: NONE, label: "No reward — describe the prize" },
    ...(rewards.data ?? [])
      .filter((r) => r.status === "active" || r.status === "draft")
      .map((r) => ({ value: r.id, label: r.name })),
  ];

  const back = contest ? `/dashboard/contests/${contest.id}` : "/dashboard/contests";
  const submit = handleSubmit(
    (input) =>
      save.mutate(
        { id: contest?.id, input },
        { onSuccess: (c) => router.push(`/dashboard/contests/${c.id}`) },
      ),
    () => toast.error("Some fields need attention"),
  );

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <Link
        href={back}
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> {contest ? contest.name : "Contests"}
      </Link>
      <div className="space-y-1">
        <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
          {contest ? "Edit contest" : "Create a contest"}
          {contest && <ContestStatusBadge status={contest.status} />}
          {demo && <DemoBadge />}
        </h1>
        <p className="text-sm text-muted-foreground">
          Set the dates, how entries are judged, who judges them and what winners get. It’s saved as
          a draft; nobody can enter until you publish it.
        </p>
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-5">
          <Section title="Basics">
            <div className="space-y-1.5">
              <Label htmlFor="c-name">Contest name</Label>
              <Input id="c-name" {...register("name")} aria-invalid={!!errors.name} />
              <FieldError message={errors.name?.message} />
            </div>
            <Controller
              control={control}
              name="kind"
              render={({ field }) => (
                <RadioGroup
                  value={field.value}
                  onValueChange={(v) => field.onChange(String(v))}
                  aria-label="Type of contest"
                  className="grid gap-2 sm:grid-cols-2"
                >
                  {(
                    [
                      [
                        "photo",
                        "Photo contest",
                        demo
                          ? "Entrants upload one photo per entry."
                          : "Available once photo uploads are live.",
                      ],
                      ["creative", "Creative contest", "A sketch, design or written piece."],
                    ] as const
                  ).map(([v, label, help]) => (
                    <label
                      key={v}
                      className={cn(
                        "flex cursor-pointer items-start gap-2 rounded-md border p-3 text-sm has-data-checked:border-primary has-data-checked:bg-primary/5",
                        !demo && v === "photo" && "cursor-not-allowed opacity-60",
                      )}
                    >
                      <RadioGroupItem
                        value={v}
                        aria-label={label}
                        disabled={!demo && v === "photo"}
                        className="mt-0.5"
                      />
                      <span>
                        <span className="block font-medium">{label}</span>
                        <span className="block text-xs text-muted-foreground">{help}</span>
                      </span>
                    </label>
                  ))}
                </RadioGroup>
              )}
            />
            <div className="space-y-1.5">
              <Label htmlFor="c-desc">Description</Label>
              <Textarea
                id="c-desc"
                rows={2}
                {...register("description")}
                aria-invalid={!!errors.description}
              />
              <FieldError message={errors.description?.message} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="c-rules">Rules</Label>
              <Textarea
                id="c-rules"
                rows={4}
                placeholder="Who can enter, what’s allowed, and any consent needed for people in photos"
                {...register("rules")}
                aria-invalid={!!errors.rules}
              />
              <FieldError message={errors.rules?.message} />
            </div>
          </Section>

          <Section title="Dates and limits">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="c-open">Entries open</Label>
                <Input
                  id="c-open"
                  type="date"
                  {...register("entryOpensAt")}
                  aria-invalid={!!errors.entryOpensAt}
                />
                <FieldError message={errors.entryOpensAt?.message} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-close">Entries close</Label>
                <Input
                  id="c-close"
                  type="date"
                  {...register("entryClosesAt")}
                  aria-invalid={!!errors.entryClosesAt}
                />
                <FieldError message={errors.entryClosesAt?.message} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-judge">Judging ends</Label>
                <Input
                  id="c-judge"
                  type="date"
                  {...register("judgingEndsAt")}
                  aria-invalid={!!errors.judgingEndsAt}
                />
                <FieldError message={errors.judgingEndsAt?.message} />
              </div>
            </div>
            <div className="max-w-48 space-y-1.5">
              <Label htmlFor="c-max">Entries per person</Label>
              <Input
                id="c-max"
                type="number"
                min={1}
                max={10}
                {...register("maxEntriesPerPerson")}
                aria-invalid={!!errors.maxEntriesPerPerson}
              />
              <FieldError message={errors.maxEntriesPerPerson?.message} />
            </div>
          </Section>

          <Section
            title="Judging criteria"
            description="Judges score each criterion from 0 to 10. Weights decide how much each one counts."
          >
            <ul className="space-y-3">
              {criteria.fields.map((f, i) => (
                <li
                  key={f.id}
                  className="grid gap-2 rounded-md border p-3 sm:grid-cols-[1fr_6rem_auto]"
                >
                  <div className="space-y-1.5">
                    <Label htmlFor={`k-${i}-name`} className="sr-only">
                      Criterion {i + 1}
                    </Label>
                    <Input
                      id={`k-${i}-name`}
                      placeholder="e.g. Originality"
                      {...register(`criteria.${i}.name`)}
                      aria-invalid={!!errors.criteria?.[i]?.name}
                    />
                    <FieldError message={errors.criteria?.[i]?.name?.message} />
                    <Input
                      aria-label={`What judges look for in criterion ${i + 1}`}
                      placeholder="What judges look for"
                      className="h-8 text-xs"
                      {...register(`criteria.${i}.description`)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <div className="relative">
                      <Input
                        aria-label={`Weight of criterion ${i + 1}, percent`}
                        type="number"
                        min={5}
                        max={100}
                        step={5}
                        className="pr-6"
                        {...register(`criteria.${i}.weight`)}
                        aria-invalid={!!errors.criteria?.[i]?.weight}
                      />
                      <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-xs text-muted-foreground">
                        %
                      </span>
                    </div>
                    <FieldError message={errors.criteria?.[i]?.weight?.message} />
                  </div>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Remove criterion ${i + 1}`}
                    disabled={criteria.fields.length === 1}
                    onClick={() => criteria.remove(i)}
                  >
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={criteria.fields.length >= 6}
                onClick={() => criteria.append({ name: "", description: "", weight: 10 })}
              >
                <Plus /> Add criterion
              </Button>
              <span
                className={cn(
                  "text-xs tabular-nums",
                  weightSum === 100 ? "text-muted-foreground" : "font-medium text-destructive",
                )}
              >
                Weights total {weightSum}%
              </span>
            </div>
            <FieldError message={errors.criteria?.root?.message ?? errors.criteria?.message} />
          </Section>

          <Section
            title="Prizes"
            description="In order: the first prize goes to the top entry. Linked rewards are given when results are published."
          >
            <ul className="space-y-3">
              {prizes.fields.map((f, i) => (
                <li key={f.id} className="flex items-start gap-2">
                  <span className="mt-2 w-10 shrink-0 text-sm font-medium tabular-nums">
                    {ordinal(i + 1)}
                  </span>
                  <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
                    <Controller
                      control={control}
                      name={`prizes.${i}.rewardId`}
                      render={({ field }) => (
                        <Select
                          value={field.value || NONE}
                          onValueChange={(v) => field.onChange(v === NONE ? "" : String(v))}
                          items={rewardItems}
                        >
                          <SelectTrigger
                            className="w-full"
                            aria-label={`${ordinal(i + 1)} prize reward`}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {rewardItems.map((r) => (
                              <SelectItem key={r.value} value={r.value}>
                                {r.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    />
                    <div className="space-y-1">
                      <Input
                        aria-label={`${ordinal(i + 1)} prize description`}
                        placeholder="Or describe it, e.g. Certificate"
                        {...register(`prizes.${i}.label`)}
                        aria-invalid={!!errors.prizes?.[i]?.label}
                      />
                      <FieldError message={errors.prizes?.[i]?.label?.message} />
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    className="mt-0.5"
                    aria-label={`Remove ${ordinal(i + 1)} prize`}
                    disabled={prizes.fields.length === 1}
                    onClick={() => prizes.remove(i)}
                  >
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={prizes.fields.length >= 10}
              onClick={() => prizes.append({ rewardId: "", label: "" })}
            >
              <Trophy /> Add prize
            </Button>
            <FieldError message={errors.prizes?.root?.message ?? errors.prizes?.message} />
          </Section>
        </div>

        <div className="space-y-5 xl:sticky xl:top-20">
          <Section
            title="Judges"
            description="Anyone on the team. Judges only see the contests they’re assigned to."
          >
            {team.isPending ? (
              <Skeleton className="h-32" />
            ) : team.error ? (
              <p className="text-sm text-destructive">Couldn’t load the team.</p>
            ) : (
              <Controller
                control={control}
                name="judgeIds"
                render={({ field }) => (
                  <ul className="max-h-80 space-y-1 overflow-y-auto">
                    {members.map((m) => {
                      const on = field.value.includes(m.id);
                      return (
                        <li key={m.id}>
                          <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
                            <Checkbox
                              checked={on}
                              onCheckedChange={(c) =>
                                field.onChange(
                                  c
                                    ? [...field.value, m.id]
                                    : field.value.filter((x) => x !== m.id),
                                )
                              }
                            />
                            <span className="min-w-0 flex-1 truncate">
                              {m.name}
                              {m.isYou && <span className="text-muted-foreground"> (you)</span>}
                            </span>
                            <span className="shrink-0 text-xs text-muted-foreground">
                              {m.orgRole ? roleLabel(m.orgRole) : "Merchant team"}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              />
            )}
            <FieldError message={errors.judgeIds?.message} />
          </Section>
          <div className="flex flex-col gap-2">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? "Saving…" : contest ? "Save changes" : "Save as draft"}
            </Button>
            <Button variant="outline" nativeButton={false} render={<Link href={back} />}>
              Cancel
            </Button>
            {contest && !isDirty && (
              <p className="text-center text-xs text-muted-foreground">No changes yet.</p>
            )}
          </div>
        </div>
      </div>
    </form>
  );
}

export function ContestBuilder() {
  const params = useParams<{ id?: string }>();
  const can = useCanWrite("contests");
  const existing = useContest(params.id ?? "");
  const id = params.id;

  if (!can.allowed)
    return (
      <StatePanel icon={<Lock />} title="Contests can’t be created yet" className="py-16">
        {can.reason}
      </StatePanel>
    );
  if (!id) return <Builder contest={null} />;
  if (existing.isPending) return <Skeleton className="h-96" />;
  if (existing.error)
    return (
      <QueryErrorState
        error={existing.error}
        endpoint="GET /api/v1/contests/:id"
        onRetry={() => existing.refetch()}
        className="py-16"
      />
    );
  const c = existing.data;
  if (!c)
    return (
      <StatePanel icon={<Trophy />} title="Contest not found" className="py-16">
        It may have been deleted, or it belongs to another organisation.
      </StatePanel>
    );
  if (c.status !== "draft" && c.status !== "scheduled")
    return (
      <StatePanel
        icon={<Lock />}
        title="This contest can’t be changed now"
        className="py-16"
        actions={
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href={`/dashboard/contests/${c.id}`} />}
          >
            Back to the contest
          </Button>
        }
      >
        Entries have opened, so the criteria, judges and prizes stay fixed to keep judging fair.
      </StatePanel>
    );
  return <Builder key={c.id} contest={c} />;
}
