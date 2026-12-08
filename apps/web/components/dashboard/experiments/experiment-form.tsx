"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Controller, useForm, useWatch, type Control } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, FlaskConical, Ruler } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  ExperimentInput,
  ExperimentMetric,
  ExperimentSegment,
  type Experiment,
  type ExperimentInputParsed,
  type ExperimentKind,
} from "@/lib/dashboard/contracts";
import {
  useExperiment,
  useExperimentOptions,
  useSaveExperiment,
} from "@/lib/dashboard/experiment-queries";
import {
  type ExperimentOptions,
  METRIC_LABEL,
  planFor,
  sampleSize,
} from "@/lib/dashboard/experiment-stats";
import { ANY, Pick } from "../automations/shared";
import { FieldError } from "../network/shared";
import { QueryErrorState, StatePanel } from "../states";
import { ExperimentsHeader, KIND, SEGMENT_LABEL } from "./shared";

const blankVariant = (name: string) => ({ name, refId: null, headline: "", body: "" });

function toInput(e: Experiment | null): ExperimentInput {
  if (!e)
    return {
      name: "",
      kind: "offer",
      objective: "",
      campaignId: null,
      audience: { segment: "all", locationId: null },
      a: blankVariant("A"),
      b: blankVariant("B"),
      splitA: 50,
      metric: "claim_rate",
      baselineRate: 10,
      minDetectable: 5,
      durationDays: 14,
    };
  return {
    name: e.name,
    kind: e.kind,
    objective: e.objective,
    campaignId: e.campaignId,
    audience: { ...e.audience },
    a: { ...e.a },
    b: { ...e.b },
    splitA: e.splitA,
    metric: e.metric,
    baselineRate: e.baselineRate,
    minDetectable: e.minDetectable,
    durationDays: e.durationDays,
  };
}

const n = (v: unknown) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : NaN;
};

function Sizing({
  control,
}: {
  control: Control<ExperimentInput, unknown, ExperimentInputParsed>;
}) {
  const [base, mde, split, days] = useWatch({
    control,
    name: ["baselineRate", "minDetectable", "splitA", "durationDays"],
  });
  const b = n(base);
  const d = n(mde);
  const s = n(split);
  const ok = b >= 0.5 && b <= 95 && d >= 0.5 && d <= 50 && s >= 10 && s <= 90 && b + d < 100;
  const plan = ok ? planFor({ plannedPerVariant: sampleSize(b, d), splitA: s }) : null;
  return (
    <aside className="space-y-2 rounded-lg border bg-card p-4 text-sm">
      <h2 className="flex items-center gap-2 font-medium">
        <Ruler className="size-4 text-muted-foreground" /> Test size
      </h2>
      {plan ? (
        <>
          <p className="text-2xl font-semibold tabular-nums">
            {plan.total.toLocaleString("en-IN")}
            <span className="ml-1 text-sm font-normal text-muted-foreground">customers</span>
          </p>
          <p className="text-muted-foreground">
            A needs {plan.a.toLocaleString("en-IN")}, B needs {plan.b.toLocaleString("en-IN")} to
            reliably spot a change from {b}% to {Math.round((b + d) * 10) / 10}%.
          </p>
          <p className="text-xs text-muted-foreground">
            95% confidence, 80% power. If fewer than this see it in {String(days)} days, the test
            ends inconclusive rather than guessing. Smaller changes need far bigger tests.
          </p>
        </>
      ) : (
        <p className="text-muted-foreground">Enter the current rate and the change to detect.</p>
      )}
    </aside>
  );
}

function VariantFields({
  which,
  kind,
  form,
  o,
}: {
  which: "a" | "b";
  kind: ExperimentKind;
  form: ReturnType<typeof useForm<ExperimentInput, unknown, ExperimentInputParsed>>;
  o: ExperimentOptions;
}) {
  const {
    register,
    control,
    formState: { errors },
  } = form;
  const err = errors[which];
  const id = `ex-${which}`;
  const refItems =
    kind === "campaign"
      ? o.campaigns
          .filter((c) => c.status !== "completed")
          .map((c) => ({
            value: c.id,
            label: ["active", "scheduled"].includes(c.status) ? c.name : `${c.name} (${c.status})`,
          }))
      : o.rewards.map((r) => ({
          value: r.id,
          label: r.status === "active" ? r.name : `${r.name} (${r.status})`,
        }));
  return (
    <fieldset className="space-y-3 rounded-lg border bg-card p-4">
      <legend className="px-1 text-sm font-medium">Variant {which.toUpperCase()}</legend>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-name`}>Label</Label>
        <Input id={`${id}-name`} {...register(`${which}.name`)} aria-invalid={!!err?.name} />
        <FieldError message={err?.name?.message} />
      </div>
      {kind === "message" ? (
        <>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-headline`}>Headline</Label>
            <Input
              id={`${id}-headline`}
              {...register(`${which}.headline`)}
              aria-invalid={!!err?.headline}
            />
            <FieldError message={err?.headline?.message} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-body`}>Text</Label>
            <Textarea
              id={`${id}-body`}
              rows={2}
              {...register(`${which}.body`)}
              aria-invalid={!!err?.body}
            />
            <FieldError message={err?.body?.message} />
          </div>
        </>
      ) : (
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-ref`}>{kind === "campaign" ? "Campaign" : "Reward"}</Label>
          <Controller
            control={control}
            name={`${which}.refId`}
            render={({ field }) => (
              <Pick
                id={`${id}-ref`}
                value={field.value ?? ANY}
                onChange={(v) => field.onChange(v === ANY ? null : v)}
                items={[
                  {
                    value: ANY,
                    label: kind === "campaign" ? "Choose a campaign" : "Choose a reward",
                  },
                  ...refItems,
                ]}
              />
            )}
          />
          <FieldError message={err?.refId?.message} />
        </div>
      )}
    </fieldset>
  );
}

function Form({ initial, o }: { initial: Experiment | null; o: ExperimentOptions }) {
  const router = useRouter();
  const save = useSaveExperiment(initial?.id ?? null);
  const form = useForm<ExperimentInput, unknown, ExperimentInputParsed>({
    resolver: zodResolver(ExperimentInput),
    defaultValues: toInput(initial),
  });
  const {
    register,
    control,
    handleSubmit,
    setValue,
    formState: { errors, isDirty },
  } = form;
  const kind = useWatch({ control, name: "kind" });
  const back = initial ? `/dashboard/experiments/${initial.id}` : "/dashboard/experiments";

  const submit = handleSubmit((v) =>
    save.mutate(v, { onSuccess: (e) => router.push(`/dashboard/experiments/${e.id}`) }),
  );

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <Link
        href={back}
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> {initial ? initial.name : "A/B Experiments"}
      </Link>
      <ExperimentsHeader
        title={initial ? "Edit draft experiment" : "New experiment"}
        description="Settle the plan before it starts. Once it’s running the plan is locked, so the result can be trusted."
      />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="space-y-5">
          <section className="space-y-3 rounded-lg border bg-card p-4">
            <h2 className="text-sm font-medium">Objective</h2>
            <div className="space-y-1.5">
              <Label htmlFor="ex-name">Name</Label>
              <Input id="ex-name" {...register("name")} aria-invalid={!!errors.name} />
              <FieldError message={errors.name?.message} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ex-objective">What do you want to learn?</Label>
              <Textarea
                id="ex-objective"
                rows={2}
                {...register("objective")}
                aria-invalid={!!errors.objective}
              />
              <FieldError message={errors.objective?.message} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ex-kind">What are you comparing?</Label>
              <Controller
                control={control}
                name="kind"
                render={({ field }) => (
                  <Pick
                    id="ex-kind"
                    value={field.value}
                    onChange={(k) => {
                      field.onChange(k);
                      setValue("a.refId", null);
                      setValue("b.refId", null);
                      setValue(
                        "metric",
                        k === "message"
                          ? "join_rate"
                          : k === "campaign"
                            ? "verified_visit_rate"
                            : "claim_rate",
                      );
                    }}
                    items={(Object.keys(KIND) as ExperimentKind[]).map((k) => ({
                      value: k,
                      label: `${KIND[k].label}: ${KIND[k].help}`,
                    }))}
                  />
                )}
              />
            </div>
          </section>

          <section className="space-y-3 rounded-lg border bg-card p-4">
            <h2 className="text-sm font-medium">Audience</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {kind !== "campaign" && (
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="ex-campaign">Runs inside campaign</Label>
                  <Controller
                    control={control}
                    name="campaignId"
                    render={({ field }) => (
                      <Pick
                        id="ex-campaign"
                        value={field.value ?? ANY}
                        onChange={(v) => field.onChange(v === ANY ? null : v)}
                        items={[
                          { value: ANY, label: "Choose a campaign" },
                          ...o.campaigns
                            .filter((c) => c.status !== "completed")
                            .map((c) => ({
                              value: c.id,
                              label: ["active", "scheduled"].includes(c.status)
                                ? c.name
                                : `${c.name} (${c.status})`,
                            })),
                        ]}
                      />
                    )}
                  />
                  <FieldError message={errors.campaignId?.message} />
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="ex-segment">Customers</Label>
                <Controller
                  control={control}
                  name="audience.segment"
                  render={({ field }) => (
                    <Pick
                      id="ex-segment"
                      value={field.value}
                      onChange={field.onChange}
                      items={ExperimentSegment.options.map((s) => ({
                        value: s,
                        label: SEGMENT_LABEL[s],
                      }))}
                    />
                  )}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ex-location">Location</Label>
                <Controller
                  control={control}
                  name="audience.locationId"
                  render={({ field }) => (
                    <Pick
                      id="ex-location"
                      value={field.value ?? ANY}
                      onChange={(v) => field.onChange(v === ANY ? null : v)}
                      items={[
                        { value: ANY, label: "All locations" },
                        ...o.locations.map((l) => ({ value: l.id, label: l.name })),
                      ]}
                    />
                  )}
                />
              </div>
            </div>
          </section>

          <div className="grid gap-5 md:grid-cols-2">
            <VariantFields which="a" kind={kind} form={form} o={o} />
            <VariantFields which="b" kind={kind} form={form} o={o} />
          </div>

          <section className="space-y-3 rounded-lg border bg-card p-4">
            <h2 className="text-sm font-medium">Measurement</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="ex-metric">Primary metric</Label>
                <Controller
                  control={control}
                  name="metric"
                  render={({ field }) => (
                    <Pick
                      id="ex-metric"
                      value={field.value}
                      onChange={field.onChange}
                      items={ExperimentMetric.options.map((m) => ({
                        value: m,
                        label: `${METRIC_LABEL[m].label}: ${METRIC_LABEL[m].help}`,
                      }))}
                    />
                  )}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ex-split">Share of traffic to A (%)</Label>
                <Input
                  id="ex-split"
                  type="number"
                  min={10}
                  max={90}
                  step={5}
                  {...register("splitA")}
                  aria-invalid={!!errors.splitA}
                />
                <FieldError message={errors.splitA?.message} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ex-days">Duration (days)</Label>
                <Input
                  id="ex-days"
                  type="number"
                  min={7}
                  max={90}
                  {...register("durationDays")}
                  aria-invalid={!!errors.durationDays}
                />
                <FieldError message={errors.durationDays?.message} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ex-base">Current rate (%)</Label>
                <Input
                  id="ex-base"
                  type="number"
                  step="0.5"
                  {...register("baselineRate")}
                  aria-invalid={!!errors.baselineRate}
                />
                <FieldError message={errors.baselineRate?.message} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ex-mde">Smallest change worth detecting (points)</Label>
                <Input
                  id="ex-mde"
                  type="number"
                  step="0.5"
                  {...register("minDetectable")}
                  aria-invalid={!!errors.minDetectable}
                />
                <FieldError message={errors.minDetectable?.message} />
              </div>
            </div>
          </section>
        </div>
        <div className="space-y-3">
          <Sizing control={control} />
        </div>
      </div>
      <div className="sticky bottom-0 -mx-1 flex flex-wrap items-center gap-2 border-t bg-background/95 px-1 py-3 backdrop-blur">
        <Button type="submit" size="sm" disabled={save.isPending || (!!initial && !isDirty)}>
          <FlaskConical /> {save.isPending ? "Saving…" : initial ? "Save draft" : "Create draft"}
        </Button>
        <Button size="sm" variant="ghost" nativeButton={false} render={<Link href={back} />}>
          Cancel
        </Button>
        <span className="text-xs text-muted-foreground">
          Nothing runs until you start it from the experiment page.
        </span>
      </div>
    </form>
  );
}

export function NewExperiment() {
  const can = useCanWrite("experiments");
  const options = useExperimentOptions();
  if (!can.allowed)
    return (
      <StatePanel icon={<FlaskConical />} title="Can’t create experiments yet" className="py-16">
        {can.reason}
      </StatePanel>
    );
  if (options.isPending) return <Skeleton className="h-96" />;
  if (options.error)
    return (
      <QueryErrorState
        error={options.error}
        endpoint="GET /api/v1/experiments/options"
        onRetry={() => options.refetch()}
        className="py-16"
      />
    );
  return <Form initial={null} o={options.data} />;
}

export function EditExperiment() {
  const { id } = useParams<{ id: string }>();
  const can = useCanWrite("experiments");
  const exp = useExperiment(id);
  const options = useExperimentOptions();
  if (!can.allowed)
    return (
      <StatePanel icon={<FlaskConical />} title="Can’t edit experiments yet" className="py-16">
        {can.reason}
      </StatePanel>
    );
  if (exp.isPending || options.isPending) return <Skeleton className="h-96" />;
  if (exp.error || options.error)
    return (
      <QueryErrorState
        error={(exp.error ?? options.error)!}
        endpoint="GET /api/v1/experiments/:id"
        onRetry={() => (exp.error ? exp.refetch() : options.refetch())}
        className="py-16"
      />
    );
  if (!exp.data)
    return (
      <StatePanel icon={<FlaskConical />} title="Experiment not found" className="py-16">
        It may belong to another organisation.
      </StatePanel>
    );
  if (exp.data.status !== "draft")
    return (
      <StatePanel
        icon={<FlaskConical />}
        title="This experiment has started"
        className="py-16"
        actions={
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href={`/dashboard/experiments/${id}`} />}
          >
            View results
          </Button>
        }
      >
        Its plan is locked so the results stay valid. To test something else, create a new
        experiment.
      </StatePanel>
    );
  return <Form key={exp.data.updatedAt} initial={exp.data} o={options.data} />;
}
