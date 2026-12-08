"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { AlertTriangle, ArrowLeft, FlaskConical, Pencil, Play, Square } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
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
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import type { Experiment, VariantResult } from "@/lib/dashboard/contracts";
import {
  useExperiment,
  useExperimentOptions,
  useStartExperiment,
  useStopExperiment,
} from "@/lib/dashboard/experiment-queries";
import {
  type ExperimentOptions,
  METRIC_LABEL,
  MIN_PER_VARIANT,
  compare,
  planFor,
  startProblems,
  verdict,
} from "@/lib/dashboard/experiment-stats";
import { formatDate } from "@/lib/dashboard/format";
import { cn } from "@/lib/utils";
import { ChartBox, Legend, Panel, shortDate, tick, tooltipStyle } from "../analytics/shared";
import { QueryErrorState, StatePanel } from "../states";
import {
  ExperimentStatusBadge,
  ExperimentsHeader,
  KIND,
  SEGMENT_LABEL,
  VERDICT_ICON,
  verdictText,
} from "./shared";

const COLOR = { a: "var(--chart-1)", b: "var(--chart-2)" } as const;
const p1 = (v: number) => `${(Math.round(v * 1000) / 10).toFixed(1)}%`;
const pts = (v: number) =>
  `${v >= 0 ? "+" : "−"}${(Math.abs(Math.round(v * 1000)) / 10).toFixed(1)}`;
const num = (v: number) => v.toLocaleString("en-IN");

function RateRow({
  label,
  name,
  v,
  ci,
  color,
  max,
  winner,
}: {
  label: string;
  name: string;
  v: VariantResult;
  ci: [number, number];
  color: string;
  max: number;
  winner: boolean;
}) {
  const rate = v.exposed ? v.converted / v.exposed : 0;
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <p className="text-sm">
          <span className="font-medium">{label}</span> {name}
          {winner && (
            <span className="ml-2 rounded bg-emerald-500/10 px-1.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              Better
            </span>
          )}
        </p>
        <p className="text-sm tabular-nums">
          <span className="font-semibold">{p1(rate)}</span>{" "}
          <span className="text-muted-foreground">
            (95% interval {p1(ci[0])} – {p1(ci[1])})
          </span>
        </p>
      </div>
      <div className="relative h-3 rounded-full bg-muted" aria-hidden>
        <div
          className="absolute top-0 h-3 rounded-full opacity-30"
          style={{
            left: `${(ci[0] / max) * 100}%`,
            width: `${((ci[1] - ci[0]) / max) * 100}%`,
            background: color,
          }}
        />
        <div
          className="absolute top-0 h-3 w-1 -translate-x-1/2 rounded-full"
          style={{ left: `${(rate / max) * 100}%`, background: color }}
        />
      </div>
      <p className="text-xs text-muted-foreground tabular-nums">
        {num(v.converted)} of {num(v.exposed)} customers
      </p>
    </div>
  );
}

function Results({ e }: { e: Experiment }) {
  const v = verdict(e);
  const t = verdictText(v, e);
  const { icon: Icon, tone } = VERDICT_ICON[v.kind];
  const r = e.results;
  const plan = planFor(e);
  const enough = !!r && Math.min(r.a.exposed, r.b.exposed) >= MIN_PER_VARIANT;
  const c = r ? compare(r.a, r.b) : null;
  const max = c ? Math.min(1, Math.max(c.ciA[1], c.ciB[1]) * 1.15) : 1;

  return (
    <div className="space-y-5">
      <section
        className={cn(
          "flex gap-3 rounded-lg border p-4",
          v.kind === "winner" && "border-emerald-500/40 bg-emerald-500/5",
        )}
        aria-live="polite"
      >
        <Icon className={cn("mt-0.5 size-5 shrink-0", tone)} aria-hidden />
        <div className="space-y-1">
          <h2 className="font-medium">{t.title}</h2>
          <p className="text-sm text-muted-foreground">{t.body}</p>
        </div>
      </section>

      {r && (
        <Panel title={`${METRIC_LABEL[e.metric].label} by variant`}>
          <div className="space-y-5">
            {enough && c ? (
              <>
                <RateRow
                  label="A"
                  name={e.a.name}
                  v={r.a}
                  ci={c.ciA}
                  color={COLOR.a}
                  max={max}
                  winner={v.kind === "winner" && v.variant === "a"}
                />
                <RateRow
                  label="B"
                  name={e.b.name}
                  v={r.b}
                  ci={c.ciB}
                  color={COLOR.b}
                  max={max}
                  winner={v.kind === "winner" && v.variant === "b"}
                />
                <dl className="grid gap-3 border-t pt-4 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-xs text-muted-foreground">Difference, B − A</dt>
                    <dd className="font-semibold tabular-nums">{pts(c.diff)} points</dd>
                    <dd className="text-xs text-muted-foreground tabular-nums">
                      95% interval {pts(c.diffCi[0])} to {pts(c.diffCi[1])}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Relative change</dt>
                    <dd className="font-semibold tabular-nums">
                      {c.lift === null ? "—" : `${pts(c.lift)}%`}
                    </dd>
                    <dd className="text-xs text-muted-foreground">Of B compared with A</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">p-value</dt>
                    <dd className="font-semibold tabular-nums">
                      {c.pValue < 0.001 ? "< 0.001" : c.pValue.toFixed(3)}
                    </dd>
                    <dd className="text-xs text-muted-foreground">
                      Chance of a gap this big if they performed the same
                    </dd>
                  </div>
                </dl>
                <p className="text-xs text-muted-foreground">
                  The shaded bars are 95% intervals: the true rate is very likely inside them. Where
                  the bars overlap a lot, the variants may well perform the same.
                </p>
              </>
            ) : (
              <p className="text-sm text-muted-foreground tabular-nums">
                A: {num(r.a.converted)} of {num(r.a.exposed)} · B: {num(r.b.converted)} of{" "}
                {num(r.b.exposed)}. Rates and intervals appear once each variant has{" "}
                {MIN_PER_VARIANT} customers.
              </p>
            )}
          </div>
        </Panel>
      )}

      {r && (
        <Panel title="Sample collected">
          <div className="grid gap-4 sm:grid-cols-2">
            {(["a", "b"] as const).map((k) => {
              const got = r[k].exposed;
              const need = plan[k];
              return (
                <div key={k} className="space-y-1.5">
                  <p className="flex justify-between text-sm">
                    <span>
                      {k.toUpperCase()} · {e[k].name}
                    </span>
                    <span className="tabular-nums">
                      {num(got)} / {num(need)}
                    </span>
                  </p>
                  <div className="h-2 rounded-full bg-muted">
                    <div
                      className="h-2 rounded-full"
                      style={{
                        width: `${Math.min(100, (got / need) * 100)}%`,
                        background: COLOR[k],
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Planned for {e.baselineRate}% →{" "}
            {Math.round((e.baselineRate + e.minDetectable) * 10) / 10}% at 95% confidence and 80%
            power, with {e.splitA}% of traffic to A.
          </p>
        </Panel>
      )}

      {e.daily.length > 1 && (
        <Panel title="Rate over time (cumulative)">
          <div className="space-y-3">
            <Legend
              items={[
                { label: `A · ${e.a.name}`, color: COLOR.a },
                { label: `B · ${e.b.name}`, color: COLOR.b },
              ]}
            />
            <ChartBox
              label={`Cumulative ${METRIC_LABEL[e.metric].label.toLowerCase()} for each variant by day`}
            >
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={e.daily} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis
                    dataKey="date"
                    tickFormatter={shortDate}
                    tickLine={false}
                    axisLine={false}
                    tick={tick}
                    minTickGap={24}
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    width={44}
                    tick={tick}
                    unit="%"
                    domain={[0, "auto"]}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    labelFormatter={(d) => shortDate(String(d))}
                    formatter={(val) => (val === null ? "—" : `${val}%`)}
                  />
                  {(["a", "b"] as const).map((k) => (
                    <Line
                      key={k}
                      type="monotone"
                      dataKey={k}
                      name={`${k.toUpperCase()} · ${e[k].name}`}
                      stroke={COLOR[k]}
                      strokeWidth={2}
                      dot={false}
                      connectNulls
                      animationDuration={400}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </ChartBox>
            <p className="text-xs text-muted-foreground">
              Early days swing a lot on few customers. Don’t read the result off the first days.
            </p>
          </div>
        </Panel>
      )}
    </div>
  );
}

function Setup({ e, o }: { e: Experiment; o: ExperimentOptions }) {
  const camp = (id: string | null) => o.campaigns.find((c) => c.id === id)?.name ?? "—";
  const reward = (id: string | null) => o.rewards.find((r) => r.id === id)?.name ?? "—";
  const variant = (k: "a" | "b") => {
    const x = e[k];
    return (
      <div className="space-y-0.5">
        <dt className="text-xs text-muted-foreground">
          Variant {k.toUpperCase()} · {x.name}
        </dt>
        <dd>
          {e.kind === "campaign" ? (
            camp(x.refId)
          ) : e.kind === "offer" ? (
            reward(x.refId)
          ) : (
            <>
              <span className="font-medium">{x.headline}</span>
              {x.body && <span className="block text-muted-foreground">{x.body}</span>}
            </>
          )}
        </dd>
      </div>
    );
  };
  return (
    <Panel title="Plan">
      <dl className="space-y-3 text-sm">
        <div className="space-y-0.5">
          <dt className="text-xs text-muted-foreground">Objective</dt>
          <dd>{e.objective}</dd>
        </div>
        <div className="space-y-0.5">
          <dt className="text-xs text-muted-foreground">Type</dt>
          <dd>
            {KIND[e.kind].label}
            {e.kind !== "campaign" && <> · in {camp(e.campaignId)}</>}
          </dd>
        </div>
        <div className="space-y-0.5">
          <dt className="text-xs text-muted-foreground">Audience</dt>
          <dd>
            {SEGMENT_LABEL[e.audience.segment]} ·{" "}
            {o.locations.find((l) => l.id === e.audience.locationId)?.name ?? "all locations"}
          </dd>
        </div>
        {variant("a")}
        {variant("b")}
        <div className="space-y-0.5">
          <dt className="text-xs text-muted-foreground">Traffic</dt>
          <dd>
            {e.splitA}% A · {100 - e.splitA}% B
          </dd>
        </div>
        <div className="space-y-0.5">
          <dt className="text-xs text-muted-foreground">Primary metric</dt>
          <dd>{METRIC_LABEL[e.metric].label}</dd>
          <dd className="text-xs text-muted-foreground">{METRIC_LABEL[e.metric].help}</dd>
        </div>
        <div className="space-y-0.5">
          <dt className="text-xs text-muted-foreground">Duration</dt>
          <dd>
            {e.durationDays} days
            {e.startedAt && (
              <span className="block text-muted-foreground">
                {formatDate(e.startedAt)} – {formatDate(e.endsAt)}
              </span>
            )}
          </dd>
        </div>
        {e.stopReason && (
          <div className="space-y-0.5">
            <dt className="text-xs text-muted-foreground">Stopped {formatDate(e.stoppedAt)}</dt>
            <dd>{e.stopReason}</dd>
          </div>
        )}
      </dl>
    </Panel>
  );
}

function Detail({ e, o }: { e: Experiment; o: ExperimentOptions }) {
  const can = useCanWrite("experiments");
  const start = useStartExperiment(e.id);
  const stop = useStopExperiment(e.id);
  const [confirm, setConfirm] = useState<"start" | "stop" | null>(null);
  const [reason, setReason] = useState("");
  const problems = e.status === "draft" ? startProblems(e, o) : [];
  const plan = planFor(e);

  const actions =
    e.status === "draft" ? (
      <>
        {can.allowed ? (
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href={`/dashboard/experiments/${e.id}/edit`} />}
          >
            <Pencil /> Edit
          </Button>
        ) : (
          <Button size="sm" variant="outline" disabled title={can.reason}>
            <Pencil /> Edit
          </Button>
        )}
        <Button
          size="sm"
          disabled={!can.allowed || problems.length > 0}
          title={can.reason ?? (problems.length ? "Fix the problems listed first." : undefined)}
          onClick={() => setConfirm("start")}
        >
          <Play /> Start
        </Button>
      </>
    ) : e.status === "running" ? (
      <Button
        size="sm"
        variant="outline"
        disabled={!can.allowed}
        title={can.reason}
        onClick={() => setConfirm("stop")}
      >
        <Square /> Stop early
      </Button>
    ) : null;

  return (
    <div className="space-y-5">
      <Link
        href="/dashboard/experiments"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> A/B Experiments
      </Link>
      <ExperimentsHeader
        title={e.name}
        badge={<ExperimentStatusBadge status={e.status} />}
        description={`${KIND[e.kind].label} experiment · ${METRIC_LABEL[e.metric].label} · updated ${formatDate(e.updatedAt)} by ${e.updatedBy}`}
        actions={actions}
      />
      {problems.length > 0 && (
        <section className="space-y-1.5 rounded-lg border border-amber-500/40 bg-amber-500/5 p-4">
          <h2 className="flex items-center gap-2 text-sm font-medium">
            <AlertTriangle className="size-4 text-amber-600" /> Can’t start yet
          </h2>
          <ul className="list-disc space-y-1 pl-6 text-sm">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </section>
      )}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Results e={e} />
        <Setup e={e} o={o} />
      </div>

      {confirm === "start" && (
        <Dialog open onOpenChange={(v) => !v && setConfirm(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Start {e.name}?</DialogTitle>
              <DialogDescription>
                Customers in the audience are split {e.splitA}/{100 - e.splitA} for {e.durationDays}{" "}
                days. It needs about {num(plan.total)} customers in that time to give a reliable
                answer. Once started, the plan can’t be edited.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
              <Button
                disabled={start.isPending}
                onClick={() => start.mutate(undefined, { onSettled: () => setConfirm(null) })}
              >
                {start.isPending ? "Starting…" : "Start experiment"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {confirm === "stop" && (
        <Dialog open onOpenChange={(v) => !v && setConfirm(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Stop {e.name} early?</DialogTitle>
              <DialogDescription>
                Everyone goes back to the normal experience. Results so far are kept, but no winner
                is declared for a test stopped before its planned sample. This can’t be undone.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="stop-reason">Reason (kept in the audit log)</Label>
              <Textarea
                id="stop-reason"
                rows={2}
                maxLength={200}
                value={reason}
                onChange={(ev) => setReason(ev.target.value)}
              />
            </div>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
              <Button
                variant="destructive"
                disabled={stop.isPending || reason.trim().length < 3}
                onClick={() =>
                  stop.mutate(reason.trim(), {
                    onSettled: () => setConfirm(null),
                  })
                }
              >
                {stop.isPending ? "Stopping…" : "Stop experiment"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

export function ExperimentDetail() {
  const { id } = useParams<{ id: string }>();
  const { data, error, isPending, refetch } = useExperiment(id);
  const options = useExperimentOptions();
  if (isPending || options.isPending) return <Skeleton className="h-96" />;
  if (error || options.error)
    return (
      <QueryErrorState
        error={(error ?? options.error)!}
        endpoint={error ? "GET /api/v1/experiments/:id" : "GET /api/v1/experiments/options"}
        onRetry={() => (error ? refetch() : options.refetch())}
        className="py-16"
      />
    );
  if (!data)
    return (
      <StatePanel icon={<FlaskConical />} title="Experiment not found" className="py-16">
        It may belong to another organisation.
      </StatePanel>
    );
  return <Detail key={`${data.id}-${data.status}`} e={data} o={options.data} />;
}
