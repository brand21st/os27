"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { cn } from "@/lib/utils";
import {
  ArrowLeft,
  CheckCircle2,
  CircleAlert,
  List,
  Map as MapIcon,
  ShieldCheck,
  Workflow,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/dashboard/api";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  HuntInput,
  huntPublishIssues,
  type HuntAiPlan,
  type HuntInputParsed,
  type TreasureHunt,
} from "@/lib/dashboard/contracts";
import { planToInput } from "@/lib/dashboard/hunt-ai";
import { formatNumber } from "@/lib/dashboard/format";
import { huntToInput, useHunt, useSaveHunt } from "@/lib/dashboard/hunt-queries";
import { useBusinesses, useLocations } from "@/lib/dashboard/network-queries";
import { DemoBadge, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import { FieldError } from "../network/shared";
import { AiPlanner } from "./ai-planner";
import { JourneyEditor, type LocationOption } from "./journey-editor";
import { JourneyFlow } from "./journey-flow";
import { HuntStatusBadge, JourneyMap, maxPoints } from "./shared";

function Section({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="scroll-mt-20 rounded-lg border bg-card"
    >
      <header className="border-b px-4 py-3">
        <h2 id={`${id}-title`} className="text-sm font-medium">
          {title}
        </h2>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </header>
      <div className="space-y-4 p-4">{children}</div>
    </section>
  );
}

function Choice({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string; help?: string }[];
  label: string;
  className?: string;
}) {
  return (
    <RadioGroup
      value={value}
      onValueChange={(v) => onChange(String(v))}
      aria-label={label}
      className={className}
    >
      {options.map((o) => (
        <label
          key={o.value}
          className="flex cursor-pointer items-start gap-2 rounded-md border p-2 text-sm has-data-checked:border-primary has-data-checked:bg-primary/5"
        >
          <RadioGroupItem value={o.value} className="mt-0.5" aria-label={o.label} />
          <span>
            <span className="block font-medium">{o.label}</span>
            {o.help && <span className="block text-xs text-muted-foreground">{o.help}</span>}
          </span>
        </label>
      ))}
    </RadioGroup>
  );
}

function BuilderForm({ hunt }: { hunt: TreasureHunt | null }) {
  const router = useRouter();
  const { demo } = useWorkspace();
  const save = useSaveHunt();
  const can = useCanWrite("hunts");
  const [publishTried, setPublishTried] = useState(false);
  const isDraft = !hunt || hunt.status === "draft";

  const form = useForm<HuntInput, unknown, HuntInputParsed>({
    resolver: zodResolver(HuntInput),
    defaultValues: huntToInput(hunt),
    mode: "onTouched",
  });
  const { control, register, handleSubmit, setValue, setError, formState } = form;
  const [journeyView, setJourneyView] = useState<"list" | "flow">("list");
  const [focus, setFocus] = useState<{ index: number; nonce: number } | null>(null);
  const beforeAi = useRef<HuntInput | null>(null);
  // Bumped when the AI replaces the journey, so the flow drops hand-placed positions.
  const [flowKey, setFlowKey] = useState(0);
  const errors = formState.errors;

  const businesses = useBusinesses({
    q: "",
    status: "active",
    category: "all",
    page: 1,
    pageSize: 100,
  });
  const locations = useLocations({ q: "", businessId: "all", status: "active" });

  const [
    businessIds,
    checkpoints,
    order,
    bonus,
    requireAll,
    rewardOn,
    limited,
    boardOn,
    startsAt,
    endsAt,
  ] = useWatch({
    control,
    name: [
      "businessIds",
      "checkpoints",
      "rules.order",
      "rules.completionBonus",
      "rules.requireAll",
      "reward.enabled",
      "reward.limited",
      "leaderboard.enabled",
      "startsAt",
      "endsAt",
    ],
  });
  const issues = huntPublishIssues({ checkpoints: checkpoints ?? [], startsAt, endsAt });

  const locationOptions: LocationOption[] = useMemo(
    () =>
      (locations.data ?? [])
        .filter((l) => businessIds.includes(l.businessId))
        .map((l) => ({ id: l.id, name: l.name, hint: l.businessName, businessId: l.businessId })),
    [locations.data, businessIds],
  );

  // AI plans fill the whole form; keep the previous values so the organiser can undo.
  const applyAiPlan = (plan: HuntAiPlan) => {
    const current = form.getValues();
    beforeAi.current ??= current;
    const { input, dropped } = planToInput(plan, current, locations.data ?? []);
    form.reset(input, { keepDefaultValues: true });
    setFlowKey((k) => k + 1);
    setJourneyView("flow");
    return dropped;
  };
  const undoAiPlan = () => {
    if (beforeAi.current) form.reset(beforeAi.current, { keepDefaultValues: true });
    setFlowKey((k) => k + 1);
    beforeAi.current = null;
  };

  const mapPoints = (checkpoints ?? []).map((c, i) => {
    const loc = locations.data?.find((l) => l.id === c.locationId);
    return {
      key: `${i}-${c.name}`,
      number: i + 1,
      name: c.name || `Checkpoint ${i + 1}`,
      kind: c.kind,
      latitude: c.kind === "physical" ? (loc?.latitude ?? null) : null,
      longitude: c.kind === "physical" ? (loc?.longitude ?? null) : null,
    };
  });

  const submit = (publish: boolean) =>
    handleSubmit(
      (input) => {
        // Physical checkpoints must sit at a participating business.
        let bad = false;
        input.checkpoints.forEach((c, i) => {
          if (c.kind === "physical" && !locationOptions.some((l) => l.id === c.locationId)) {
            setError(`checkpoints.${i}.locationId`, {
              type: "manual",
              message: "This location’s business isn’t participating",
            });
            bad = true;
          }
        });
        if (bad) {
          toast.error("Some checkpoints need attention");
          return;
        }
        const problems = publish ? huntPublishIssues(input) : [];
        if (publish) setPublishTried(true);
        if (problems.length) {
          toast.error("Not ready to publish", { description: problems[0] });
          return;
        }
        save.mutate(
          { id: hunt?.id, input, publish },
          { onSuccess: (h) => router.push(`/dashboard/treasure-hunts/${h.id}`) },
        );
      },
      () => toast.error("Some fields need attention"),
    );

  const back = hunt ? `/dashboard/treasure-hunts/${hunt.id}` : "/dashboard/treasure-hunts";
  const totalPoints = maxPoints(checkpoints ?? [], Number(bonus) || 0);

  return (
    <form onSubmit={(e) => e.preventDefault()} noValidate className="space-y-5">
      <Link
        href={back}
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> {hunt ? hunt.name : "Treasure Hunts"}
      </Link>
      <div className="space-y-1">
        <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
          {hunt ? "Edit hunt" : "Create a treasure hunt"}
          {hunt && <HuntStatusBadge status={hunt.status} />}
          {demo && <DemoBadge />}
        </h1>
        <p className="text-sm text-muted-foreground">
          Plan the route, choose how each stop is verified, then set the rules for finishing,
          rewards and the leaderboard.
        </p>
      </div>
      {hunt && !isDraft && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm">
          This hunt is {hunt.status}. Changes apply to new verifications. Points and rewards players
          already earned are kept.
        </p>
      )}

      <AiPlanner
        locations={(locations.data ?? []).filter((l) => l.status === "active")}
        onApply={applyAiPlan}
        onUndo={undoAiPlan}
        disabled={!can}
        defaultOpen={!hunt}
      />

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-5">
          <Section id="basics" title="Basics">
            <div className="space-y-1.5">
              <Label htmlFor="h-name">Game name</Label>
              <Input id="h-name" {...register("name")} aria-invalid={!!errors.name} />
              <FieldError message={errors.name?.message} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="h-desc">Description</Label>
              <Textarea
                id="h-desc"
                rows={2}
                {...register("description")}
                aria-invalid={!!errors.description}
              />
              <p className="text-xs text-muted-foreground">Shown to players on the hunt page.</p>
              <FieldError message={errors.description?.message} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="h-start">Starts</Label>
                <Input id="h-start" type="date" {...register("startsAt")} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="h-end">Ends</Label>
                <Input
                  id="h-end"
                  type="date"
                  {...register("endsAt")}
                  aria-invalid={!!errors.endsAt}
                />
                <FieldError message={errors.endsAt?.message} />
              </div>
            </div>
          </Section>

          <Section
            id="businesses"
            title="Participating businesses"
            description="In-person checkpoints can only be placed at these businesses’ locations."
          >
            {businesses.isPending ? (
              <Skeleton className="h-24" />
            ) : (businesses.data?.items.length ?? 0) === 0 ? (
              <p className="text-sm text-muted-foreground">
                No active businesses.{" "}
                <Link href="/dashboard/businesses" className="text-primary hover:underline">
                  Add one first
                </Link>
                .
              </p>
            ) : (
              <Controller
                control={control}
                name="businessIds"
                render={({ field }) => (
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {businesses.data!.items.map((b) => (
                      <li key={b.id}>
                        <label className="flex cursor-pointer items-center gap-2.5 rounded-md border p-2.5 text-sm has-data-checked:border-primary has-data-checked:bg-primary/5">
                          <Checkbox
                            checked={field.value.includes(b.id)}
                            onCheckedChange={(on) =>
                              field.onChange(
                                on ? [...field.value, b.id] : field.value.filter((x) => x !== b.id),
                              )
                            }
                          />
                          <span className="flex-1">{b.name}</span>
                          <span className="text-xs text-muted-foreground">
                            {b.stats.locations} {b.stats.locations === 1 ? "location" : "locations"}
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
              />
            )}
            <FieldError message={errors.businessIds?.message} />
          </Section>

          <Section
            id="journey"
            title="Journey"
            description="Drag or use the arrows to set the order. Open a checkpoint to configure it."
          >
            <div
              role="group"
              aria-label="Journey view"
              className="inline-flex rounded-md border p-0.5"
            >
              {(
                [
                  ["list", "List", List],
                  ["flow", "Flow", Workflow],
                ] as const
              ).map(([v, label, Icon]) => (
                <Button
                  key={v}
                  type="button"
                  size="sm"
                  variant={journeyView === v ? "secondary" : "ghost"}
                  aria-pressed={journeyView === v}
                  onClick={() => setJourneyView(v)}
                >
                  <Icon /> {label}
                </Button>
              ))}
            </div>
            {journeyView === "flow" ? (
              <JourneyFlow
                key={flowKey}
                control={control}
                setValue={setValue}
                locations={locationOptions}
                onEdit={(index) => {
                  setFocus({ index, nonce: Date.now() });
                  setJourneyView("list");
                }}
              />
            ) : (
              <JourneyEditor
                control={control}
                register={register}
                errors={errors}
                setValue={setValue}
                locations={locationOptions}
                focus={focus}
              />
            )}
          </Section>

          <Section id="rules" title="Challenge rules">
            <div className="space-y-1.5">
              <p className="text-sm font-medium">Order</p>
              <Controller
                control={control}
                name="rules.order"
                render={({ field }) => (
                  <Choice
                    label="Order"
                    value={field.value}
                    onChange={field.onChange}
                    className="sm:grid-cols-2"
                    options={[
                      { value: "any", label: "Any order", help: "Players choose their own route." },
                      {
                        value: "sequential",
                        label: "In the listed order",
                        help: "The next clue unlocks after each verification.",
                      },
                    ]}
                  />
                )}
              />
            </div>
            <div className="space-y-1.5">
              <p className="text-sm font-medium">To finish</p>
              <Controller
                control={control}
                name="rules.requireAll"
                render={({ field }) => (
                  <Choice
                    label="To finish"
                    value={field.value ? "all" : "some"}
                    onChange={(v) => field.onChange(v === "all")}
                    className="sm:grid-cols-2"
                    options={[
                      { value: "all", label: "Every checkpoint" },
                      { value: "some", label: "A minimum number" },
                    ]}
                  />
                )}
              />
              {!requireAll && (
                <div className="flex items-center gap-2 pt-1">
                  <Input
                    type="number"
                    min={1}
                    className="w-20"
                    aria-label="Checkpoints needed to finish"
                    {...register("rules.required")}
                    aria-invalid={!!errors.rules?.required}
                  />
                  <span className="text-sm text-muted-foreground">
                    of {checkpoints?.length ?? 0} checkpoints
                  </span>
                </div>
              )}
              <FieldError message={errors.rules?.required?.message} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="h-bonus">Completion bonus (points)</Label>
              <Input
                id="h-bonus"
                type="number"
                min={0}
                className="w-32"
                {...register("rules.completionBonus")}
                aria-invalid={!!errors.rules?.completionBonus}
              />
              <FieldError message={errors.rules?.completionBonus?.message} />
            </div>
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
              Each checkpoint counts once per player. Points are awarded by the server after
              verification, never by the player’s phone.
            </p>
          </Section>

          <Section id="reward" title="Reward eligibility">
            <Controller
              control={control}
              name="reward.enabled"
              render={({ field }) => (
                <label className="flex items-center justify-between gap-3 text-sm">
                  <span>Give a reward when players reach a milestone</span>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    aria-label="Reward"
                  />
                </label>
              )}
            />
            {rewardOn && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="h-reward">Reward</Label>
                  <Input
                    id="h-reward"
                    {...register("reward.description")}
                    aria-invalid={!!errors.reward?.description}
                    placeholder="e.g. Free coffee"
                  />
                  <FieldError message={errors.reward?.description?.message} />
                </div>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span>After</span>
                  <Input
                    type="number"
                    min={1}
                    className="w-20"
                    aria-label="Checkpoints needed for the reward"
                    {...register("reward.minCheckpoints")}
                    aria-invalid={!!errors.reward?.minCheckpoints}
                  />
                  <span className="text-muted-foreground">verified checkpoints</span>
                </div>
                <FieldError message={errors.reward?.minCheckpoints?.message} />
                <Controller
                  control={control}
                  name="reward.limited"
                  render={({ field }) => (
                    <label className="flex items-center justify-between gap-3 text-sm">
                      <span>Limit how many can be given</span>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                        aria-label="Limit rewards"
                      />
                    </label>
                  )}
                />
                {limited && (
                  <div className="flex items-center gap-2 text-sm">
                    <span>First</span>
                    <Input
                      type="number"
                      min={1}
                      className="w-28"
                      aria-label="Reward quantity"
                      {...register("reward.quantity")}
                      aria-invalid={!!errors.reward?.quantity}
                    />
                    <span className="text-muted-foreground">players</span>
                  </div>
                )}
                <FieldError message={errors.reward?.quantity?.message} />
                <p className="text-xs text-muted-foreground">
                  Rewards are reserved and issued by the API in one transaction, so stock can’t be
                  over-claimed.
                </p>
              </>
            )}
          </Section>

          <Section id="leaderboard" title="Leaderboard rules">
            <Controller
              control={control}
              name="leaderboard.enabled"
              render={({ field }) => (
                <label className="flex items-center justify-between gap-3 text-sm">
                  <span>Show a leaderboard</span>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    aria-label="Leaderboard"
                  />
                </label>
              )}
            />
            {boardOn && (
              <>
                <Controller
                  control={control}
                  name="leaderboard.rankBy"
                  render={({ field }) => (
                    <Choice
                      label="Rank by"
                      value={field.value}
                      onChange={field.onChange}
                      className="sm:grid-cols-3"
                      options={[
                        { value: "points", label: "Most points" },
                        { value: "checkpoints", label: "Most checkpoints" },
                        { value: "fastest", label: "Fastest finish" },
                      ]}
                    />
                  )}
                />
                <div className="grid gap-3 sm:grid-cols-2">
                  <Controller
                    control={control}
                    name="leaderboard.visibility"
                    render={({ field }) => (
                      <Choice
                        label="Who can see it"
                        value={field.value}
                        onChange={field.onChange}
                        options={[
                          { value: "public", label: "Anyone", help: "On the public hunt page" },
                          { value: "participants", label: "Players only" },
                        ]}
                      />
                    )}
                  />
                  <Controller
                    control={control}
                    name="leaderboard.display"
                    render={({ field }) => (
                      <Choice
                        label="Names shown"
                        value={field.value}
                        onChange={field.onChange}
                        options={[
                          { value: "nickname", label: "Nicknames", help: "Players choose one" },
                          { value: "anonymous", label: "Anonymous", help: "e.g. Player 4821" },
                        ]}
                      />
                    )}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  Leaderboards never show real names, phone numbers or email addresses.
                </p>
              </>
            )}
          </Section>
        </div>

        <aside className="space-y-4 xl:sticky xl:top-16">
          <section className="rounded-lg border bg-card p-4">
            <h2 className="mb-3 flex items-center gap-1.5 text-sm font-medium">
              <MapIcon className="size-4 text-muted-foreground" /> Route
            </h2>
            <JourneyMap points={mapPoints} order={order} />
          </section>
          <section className="space-y-2 rounded-lg border bg-card p-4 text-sm">
            <h2 className="font-medium">Summary</h2>
            <dl className="grid grid-cols-2 gap-y-1">
              <dt className="text-muted-foreground">Checkpoints</dt>
              <dd className="text-right tabular">{checkpoints?.length ?? 0}</dd>
              <dt className="text-muted-foreground">In person / online</dt>
              <dd className="text-right tabular">
                {checkpoints?.filter((c) => c.kind === "physical").length ?? 0} /{" "}
                {checkpoints?.filter((c) => c.kind === "digital").length ?? 0}
              </dd>
              <dt className="text-muted-foreground">Maximum score</dt>
              <dd className="text-right font-medium tabular">{formatNumber(totalPoints)} pts</dd>
            </dl>
            {isDraft && (
              <div className="space-y-1 border-t pt-2 text-xs" aria-live="polite">
                <p className="font-medium">Before publishing</p>
                {issues.length === 0 ? (
                  <p className="flex items-start gap-1 text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" /> Ready to publish.
                  </p>
                ) : (
                  <ul
                    className={cn(
                      "space-y-1",
                      publishTried ? "text-destructive" : "text-muted-foreground",
                    )}
                  >
                    {issues.map((i) => (
                      <li key={i} className="flex items-start gap-1">
                        <CircleAlert className="mt-0.5 size-3.5 shrink-0" /> {i}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>
        </aside>
      </div>

      <div className="sticky bottom-0 z-30 -mx-4 border-t bg-background/95 backdrop-blur sm:-mx-6 lg:-mx-8">
        <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-2.5 sm:px-6 lg:px-8">
          {!can.allowed && <p className="mr-auto text-xs text-muted-foreground">{can.reason}</p>}
          <Button type="button" variant="ghost" nativeButton={false} render={<Link href={back} />}>
            Cancel
          </Button>
          <Button
            type="button"
            variant={isDraft ? "outline" : "default"}
            disabled={!can.allowed || save.isPending}
            onClick={submit(false)}
          >
            {isDraft ? "Save draft" : "Save changes"}
          </Button>
          {isDraft && (
            <Button type="button" disabled={!can.allowed || save.isPending} onClick={submit(true)}>
              <CheckCircle2 /> Save & publish
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}

/** `/treasure-hunts/new` (no id) and `/treasure-hunts/[id]/edit`. */
export function HuntBuilder() {
  const params = useParams<{ id?: string }>();
  const id = params.id;
  const { demo } = useWorkspace();
  const { data, error, isPending, refetch } = useHunt(id);

  if (!id) return <BuilderForm hunt={null} />;
  if (isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-6 w-64" />
        <Skeleton className="h-96" />
      </div>
    );
  }
  if (error || !data) {
    const notFound = demo && error instanceof ApiError && error.status === 404;
    return notFound ? (
      <StatePanel icon={<MapIcon />} title="Treasure hunt not found" className="py-16">
        It may belong to another organisation.
      </StatePanel>
    ) : (
      <QueryErrorState
        error={error}
        endpoint="GET /api/v1/treasure-hunts/:id"
        onRetry={() => refetch()}
        className="py-16"
      />
    );
  }
  if (data.status === "completed") {
    return (
      <StatePanel icon={<MapIcon />} title="This hunt has ended" className="py-16">
        Ended hunts can’t be edited.{" "}
        <Link
          href={`/dashboard/treasure-hunts/${data.id}`}
          className="text-primary hover:underline"
        >
          Back to results
        </Link>
      </StatePanel>
    );
  }
  return <BuilderForm key={data.id} hunt={data} />;
}
