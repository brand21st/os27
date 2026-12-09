"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  type Control,
  Controller,
  type FieldErrors,
  type UseFormRegister,
  useFieldArray,
  useForm,
  useWatch,
} from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, ListChecks, Lock, Plus, Trash2 } from "lucide-react";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  blankQuestion,
  challengeToInput,
  useChallenge,
  useSaveChallenge,
} from "@/lib/dashboard/challenge-queries";
import {
  ChallengeInput,
  type Challenge,
  type ChallengeInputParsed,
} from "@/lib/dashboard/contracts";
import { useBusinesses } from "@/lib/dashboard/network-queries";
import { useRewards } from "@/lib/dashboard/reward-queries";
import { cn } from "@/lib/utils";
import { FieldError } from "../network/shared";
import { DemoBadge, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import { ChallengeStatusBadge, KIND, REPEAT_LABEL } from "./shared";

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

function QuestionEditor({
  index,
  control,
  register,
  errors,
  onRemove,
  canRemove,
  locked,
}: {
  index: number;
  control: Control<ChallengeInput, unknown, ChallengeInputParsed>;
  register: UseFormRegister<ChallengeInput>;
  errors: FieldErrors<ChallengeInput>;
  onRemove: () => void;
  canRemove: boolean;
  locked: boolean;
}) {
  const options = useFieldArray({ control, name: `questions.${index}.options` });
  const qErr = errors.questions?.[index];
  return (
    <li className="space-y-3 rounded-md border p-3">
      <div className="flex items-start gap-2">
        <span className="mt-2 w-6 shrink-0 text-sm font-medium tabular-nums">{index + 1}.</span>
        <div className="min-w-0 flex-1 space-y-1">
          <Input
            aria-label={`Question ${index + 1}`}
            placeholder="Ask a question"
            disabled={locked}
            {...register(`questions.${index}.prompt`)}
            aria-invalid={!!qErr?.prompt}
          />
          <FieldError message={qErr?.prompt?.message} />
        </div>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={`Remove question ${index + 1}`}
          disabled={!canRemove || locked}
          onClick={onRemove}
        >
          <Trash2 />
        </Button>
      </div>
      <Controller
        control={control}
        name={`questions.${index}.correct`}
        render={({ field }) => (
          <RadioGroup
            value={String(field.value)}
            onValueChange={(v) => field.onChange(Number(v))}
            aria-label={`Right answer to question ${index + 1}`}
            className="space-y-1.5 pl-8"
            disabled={locked}
          >
            {options.fields.map((o, i) => (
              <div key={o.id} className="flex items-start gap-2">
                <RadioGroupItem
                  value={String(i)}
                  aria-label={`Answer ${i + 1} is right`}
                  className="mt-2.5"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <Input
                    aria-label={`Question ${index + 1}, answer ${i + 1}`}
                    placeholder={`Answer ${i + 1}`}
                    className={cn("h-8", Number(field.value) === i && "border-primary")}
                    disabled={locked}
                    {...register(`questions.${index}.options.${i}.text`)}
                    aria-invalid={!!qErr?.options?.[i]?.text}
                  />
                  <FieldError message={qErr?.options?.[i]?.text?.message} />
                </div>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Remove answer ${i + 1}`}
                  disabled={options.fields.length <= 2 || locked}
                  onClick={() => {
                    // Keep the same answer marked as right after the list shifts.
                    const cur = Number(field.value);
                    if (cur === i) field.onChange(0);
                    else if (cur > i) field.onChange(cur - 1);
                    options.remove(i);
                  }}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
          </RadioGroup>
        )}
      />
      <div className="flex items-center justify-between gap-2 pl-8">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={options.fields.length >= 5 || locked}
          onClick={() => options.append({ text: "" })}
        >
          <Plus /> Add answer
        </Button>
        <span className="text-xs text-muted-foreground">Select the right answer</span>
      </div>
      <FieldError message={qErr?.correct?.message} />
    </li>
  );
}

function Builder({ challenge }: { challenge: Challenge | null }) {
  const { demo } = useWorkspace();
  const router = useRouter();
  const save = useSaveChallenge();
  const rewards = useRewards({ q: "", type: "all", status: "all" });
  const businesses = useBusinesses({
    q: "",
    status: "active",
    category: "all",
    page: 1,
    pageSize: 100,
  });
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<ChallengeInput, unknown, ChallengeInputParsed>({
    resolver: zodResolver(ChallengeInput),
    defaultValues: challengeToInput(challenge),
  });
  const questions = useFieldArray({ control, name: "questions" });
  const [kind, distinct] = useWatch({ control, name: ["kind", "distinctBusinesses"] });
  // People have completed it: the goal is fixed, the rest can still change while paused.
  const goalLocked = !!challenge?.stats.completions;

  const rewardItems = [
    { value: NONE, label: "No reward, points only" },
    ...(rewards.data ?? [])
      .filter((r) => r.status === "active" || r.status === "draft")
      .map((r) => ({ value: r.id, label: r.name })),
  ];
  const repeatItems = (["once", "daily", "weekly"] as const).map((v) => ({
    value: v,
    label: REPEAT_LABEL[v],
  }));

  const back = challenge ? `/dashboard/challenges/${challenge.id}` : "/dashboard/challenges";
  const submit = handleSubmit(
    (input) =>
      save.mutate(
        { id: challenge?.id, input },
        { onSuccess: (c) => router.push(`/dashboard/challenges/${c.id}`) },
      ),
    () => toast.error("Some fields need attention"),
  );

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <Link
        href={back}
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> {challenge ? challenge.name : "Challenges"}
      </Link>
      <div className="space-y-1">
        <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
          {challenge ? "Edit challenge" : "Create a challenge"}
          {challenge && <ChallengeStatusBadge status={challenge.status} />}
          {demo && <DemoBadge />}
        </h1>
        <p className="text-sm text-muted-foreground">
          Choose what people have to do, and what they get for it. It’s saved as a draft until you
          start it.
        </p>
      </div>
      {goalLocked && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm">
          People have already completed this challenge, so its goal is fixed. You can still change
          the name, dates, points and reward.
        </p>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-5">
          <Section title="Basics">
            <div className="space-y-1.5">
              <Label htmlFor="ch-name">Name</Label>
              <Input id="ch-name" {...register("name")} aria-invalid={!!errors.name} />
              <FieldError message={errors.name?.message} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ch-desc">What players see</Label>
              <Textarea
                id="ch-desc"
                rows={2}
                {...register("description")}
                aria-invalid={!!errors.description}
              />
              <FieldError message={errors.description?.message} />
            </div>
            <Controller
              control={control}
              name="kind"
              render={({ field }) => (
                <RadioGroup
                  value={field.value}
                  onValueChange={(v) => field.onChange(String(v))}
                  aria-label="Type of challenge"
                  className="grid gap-2 sm:grid-cols-3"
                  disabled={!!challenge}
                >
                  {(["quiz", "visits", "secret_code"] as const).map((k) => {
                    const K = KIND[k];
                    return (
                      <label
                        key={k}
                        className="flex cursor-pointer items-start gap-2 rounded-md border p-3 text-sm has-data-checked:border-primary has-data-checked:bg-primary/5 has-data-disabled:cursor-default"
                      >
                        <RadioGroupItem value={k} aria-label={K.label} className="mt-0.5" />
                        <span>
                          <span className="flex items-center gap-1 font-medium">
                            <K.icon className="size-3.5" /> {K.label}
                          </span>
                          <span className="block text-xs text-muted-foreground">{K.help}</span>
                        </span>
                      </label>
                    );
                  })}
                </RadioGroup>
              )}
            />
            {challenge && (
              <p className="text-xs text-muted-foreground">
                The type can’t change after creating. Make a new challenge instead.
              </p>
            )}
          </Section>

          {kind === "quiz" && (
            <Section
              title="Questions"
              description="Players get three tries per period. The right answers never leave the server."
            >
              <ol className="space-y-3">
                {questions.fields.map((f, i) => (
                  <QuestionEditor
                    key={f.id}
                    index={i}
                    control={control}
                    register={register}
                    errors={errors}
                    canRemove={questions.fields.length > 1}
                    locked={goalLocked}
                    onRemove={() => questions.remove(i)}
                  />
                ))}
              </ol>
              <FieldError message={errors.questions?.message ?? errors.questions?.root?.message} />
              <div className="flex flex-wrap items-end justify-between gap-3">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={questions.fields.length >= 10 || goalLocked}
                  onClick={() => questions.append(blankQuestion())}
                >
                  <Plus /> Add question
                </Button>
                <div className="w-40 space-y-1.5">
                  <Label htmlFor="ch-pass">Right answers to pass</Label>
                  <Input
                    id="ch-pass"
                    type="number"
                    min={1}
                    max={10}
                    disabled={goalLocked}
                    {...register("passMark")}
                    aria-invalid={!!errors.passMark}
                  />
                  <FieldError message={errors.passMark?.message} />
                </div>
              </div>
            </Section>
          )}

          {kind === "visits" && (
            <Section
              title="Visit goal"
              description="Only visits verified by staff, a rotating QR or a receipt count. QR scans alone don’t."
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ch-visits">Verified visits needed</Label>
                  <Input
                    id="ch-visits"
                    type="number"
                    min={1}
                    max={20}
                    disabled={goalLocked}
                    {...register("visits")}
                    aria-invalid={!!errors.visits}
                  />
                  <FieldError message={errors.visits?.message} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ch-within">Within (days)</Label>
                  <Input
                    id="ch-within"
                    inputMode="numeric"
                    placeholder="No time limit"
                    disabled={goalLocked}
                    {...register("withinDays")}
                    aria-invalid={!!errors.withinDays}
                  />
                  <FieldError message={errors.withinDays?.message} />
                </div>
              </div>
              <Controller
                control={control}
                name="distinctBusinesses"
                render={({ field }) => (
                  <label className="flex items-center justify-between gap-3 text-sm">
                    <span>
                      Each visit at a different business
                      <span className="block text-xs text-muted-foreground">
                        {distinct
                          ? "Good for getting people to explore."
                          : "Repeat visits to the same place count."}
                      </span>
                    </span>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                      disabled={goalLocked}
                    />
                  </label>
                )}
              />
            </Section>
          )}

          {kind === "secret_code" && (
            <Section
              title="Secret code"
              description="Put the code somewhere people have to go to find it. Codes aren’t case-sensitive, and each person gets five wrong guesses a day."
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ch-code">Code</Label>
                  <Input
                    id="ch-code"
                    className="font-mono uppercase"
                    autoComplete="off"
                    disabled={goalLocked}
                    {...register("code")}
                    aria-invalid={!!errors.code}
                  />
                  <FieldError message={errors.code?.message} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ch-hint">Hint for players (optional)</Label>
                  <Input
                    id="ch-hint"
                    disabled={goalLocked}
                    {...register("hint")}
                    aria-invalid={!!errors.hint}
                  />
                  <FieldError message={errors.hint?.message} />
                </div>
              </div>
            </Section>
          )}

          <Section title="Where it counts">
            {businesses.isPending ? (
              <Skeleton className="h-20" />
            ) : (
              <Controller
                control={control}
                name="businessIds"
                render={({ field }) => (
                  <div className="space-y-2">
                    <p className="text-xs text-muted-foreground">
                      {kind === "visits"
                        ? "Visits only count at the businesses you tick. Tick none for all of them."
                        : "Shown in the app at these businesses. Tick none to show it everywhere."}
                    </p>
                    <ul className="grid gap-1 sm:grid-cols-2">
                      {(businesses.data?.items ?? []).map((b) => (
                        <li key={b.id}>
                          <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
                            <Checkbox
                              checked={field.value.includes(b.id)}
                              disabled={goalLocked && kind === "visits"}
                              onCheckedChange={(c) =>
                                field.onChange(
                                  c
                                    ? [...field.value, b.id]
                                    : field.value.filter((x) => x !== b.id),
                                )
                              }
                            />
                            {b.name}
                          </label>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              />
            )}
          </Section>
        </div>

        <div className="space-y-5 xl:sticky xl:top-20">
          <Section title="Reward">
            <div className="space-y-1.5">
              <Label htmlFor="ch-points">Points</Label>
              <Input
                id="ch-points"
                type="number"
                min={0}
                {...register("points")}
                aria-invalid={!!errors.points}
              />
              <FieldError message={errors.points?.message} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ch-reward">Also unlock a reward</Label>
              <Controller
                control={control}
                name="rewardId"
                render={({ field }) => (
                  <Select
                    value={field.value || NONE}
                    onValueChange={(v) => field.onChange(v === NONE ? "" : String(v))}
                    items={rewardItems}
                  >
                    <SelectTrigger id="ch-reward" className="w-full">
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
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ch-repeat">How often</Label>
              <Controller
                control={control}
                name="repeat"
                render={({ field }) => (
                  <Select
                    value={field.value}
                    onValueChange={(v) => v && field.onChange(String(v))}
                    items={repeatItems}
                  >
                    <SelectTrigger id="ch-repeat" className="w-full" aria-invalid={!!errors.repeat}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {repeatItems.map((r) => (
                        <SelectItem key={r.value} value={r.value}>
                          {r.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
              <FieldError message={errors.repeat?.message} />
            </div>
          </Section>
          <Section title="Dates" description="Leave empty to run until you end it.">
            <div className="space-y-1.5">
              <Label htmlFor="ch-start">Starts</Label>
              <Input id="ch-start" type="date" {...register("startsAt")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ch-end">Ends</Label>
              <Input
                id="ch-end"
                type="date"
                {...register("endsAt")}
                aria-invalid={!!errors.endsAt}
              />
              <FieldError message={errors.endsAt?.message} />
            </div>
          </Section>
          <div className="flex flex-col gap-2">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? "Saving…" : challenge ? "Save changes" : "Save as draft"}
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

export function ChallengeBuilder() {
  const params = useParams<{ id?: string }>();
  const can = useCanWrite("challenges");
  const existing = useChallenge(params.id ?? "");

  if (!can.allowed)
    return (
      <StatePanel icon={<Lock />} title="Challenges can’t be created yet" className="py-16">
        {can.reason}
      </StatePanel>
    );
  if (!params.id) return <Builder challenge={null} />;
  if (existing.isPending) return <Skeleton className="h-96" />;
  if (existing.error)
    return (
      <QueryErrorState
        error={existing.error}
        endpoint="GET /api/v1/challenges/:id"
        onRetry={() => existing.refetch()}
        className="py-16"
      />
    );
  const c = existing.data;
  if (!c)
    return (
      <StatePanel icon={<ListChecks />} title="Challenge not found" className="py-16">
        It may have been deleted, or it belongs to another organisation.
      </StatePanel>
    );
  if (c.status === "active" || c.status === "ended")
    return (
      <StatePanel
        icon={<Lock />}
        title={c.status === "ended" ? "This challenge has ended" : "Pause it to make changes"}
        className="py-16"
        actions={
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href={`/dashboard/challenges/${c.id}`} />}
          >
            Back to the challenge
          </Button>
        }
      >
        {c.status === "ended"
          ? "Ended challenges are kept as a record and can’t be changed."
          : "It’s live, so pause it first. People can’t complete it while it’s paused."}
      </StatePanel>
    );
  return <Builder key={c.id} challenge={c} />;
}
