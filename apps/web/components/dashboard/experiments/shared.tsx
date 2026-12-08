"use client";

import type { ReactNode } from "react";
import { CheckCircle2, Clock, Hourglass, Scale, StopCircle } from "lucide-react";
import type { Experiment, ExperimentKind, ExperimentStatus } from "@/lib/dashboard/contracts";
import type { Verdict } from "@/lib/dashboard/experiment-stats";
import { cn } from "@/lib/utils";
import { DemoBadge } from "../states";
import { useWorkspace } from "../workspace-context";

export const KIND: Record<ExperimentKind, { label: string; help: string }> = {
  campaign: { label: "Campaign", help: "Two campaigns, each customer sees one." },
  offer: { label: "Offer", help: "Two rewards in the same campaign." },
  message: { label: "Message", help: "Two headlines and texts on the campaign page." },
};

export const SEGMENT_LABEL = {
  all: "All customers",
  new: "New customers",
  active: "Active customers",
  lapsed: "Lapsed customers",
} as const;

const STATUS: Record<ExperimentStatus, { label: string; tone: string }> = {
  draft: { label: "Draft", tone: "bg-muted text-muted-foreground before:bg-muted-foreground/50" },
  running: {
    label: "Running",
    tone: "bg-sky-500/10 text-sky-700 dark:text-sky-300 before:bg-sky-500",
  },
  stopped: {
    label: "Stopped early",
    tone: "bg-amber-500/10 text-amber-700 dark:text-amber-300 before:bg-amber-500",
  },
  completed: {
    label: "Completed",
    tone: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 before:bg-emerald-500",
  },
};

export function ExperimentStatusBadge({ status }: { status: ExperimentStatus }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-xs font-medium whitespace-nowrap before:size-1.5 before:rounded-full",
        STATUS[status].tone,
      )}
    >
      {STATUS[status].label}
    </span>
  );
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** Plain-language outcome. Only "winner" names a variant as better. */
export function verdictText(v: Verdict, e: Pick<Experiment, "a" | "b">) {
  switch (v.kind) {
    case "not_started":
      return { short: "Not started", title: "Not started", body: "Results appear once it runs." };
    case "too_early":
      return {
        short: "Too early",
        title: "Too early to say anything",
        body: `Each variant needs at least ${v.minPerVariant} customers before the numbers mean much.`,
      };
    case "collecting":
      return {
        short: `Collecting · ${pct(v.progress)}`,
        title: "Still collecting, no winner yet",
        body: v.signal
          ? `There’s an early difference, but only ${pct(v.progress)} of the planned sample is in. Early leads often shrink or reverse, so don’t act on it yet.`
          : `${pct(v.progress)} of the planned sample is in. So far the difference is within what chance alone could produce.`,
      };
    case "winner": {
      const w = v.variant === "a" ? e.a : e.b;
      return {
        short: `${v.variant.toUpperCase()} won`,
        title: `${v.variant.toUpperCase()} (${w.name}) performed better`,
        body: "The planned sample was reached and the 95% interval for the difference stays on one side of zero. The size of the gain is uncertain: see the interval below.",
      };
    }
    case "no_difference":
      return {
        short: "No clear difference",
        title: "No clear difference",
        body: "The planned sample was reached, but the 95% interval for the difference includes zero. Any real difference is probably smaller than the change this test was sized to detect.",
      };
    case "underpowered":
      return {
        short: "Inconclusive",
        title: "Inconclusive: ended before the planned sample",
        body: `Only ${pct(v.progress)} of the planned sample came in before the end date, so no winner is declared, whatever the rates show.`,
      };
    case "stopped_early":
      return {
        short: "Stopped · no result",
        title: "Stopped early, no winner declared",
        body: `It was stopped with ${pct(v.progress)} of the planned sample. The numbers are shown for reference only.`,
      };
  }
}

export const VERDICT_ICON: Record<Verdict["kind"], { icon: typeof Clock; tone: string }> = {
  not_started: { icon: Clock, tone: "text-muted-foreground" },
  too_early: { icon: Hourglass, tone: "text-sky-600" },
  collecting: { icon: Hourglass, tone: "text-sky-600" },
  winner: { icon: CheckCircle2, tone: "text-emerald-600" },
  no_difference: { icon: Scale, tone: "text-muted-foreground" },
  underpowered: { icon: Scale, tone: "text-amber-600" },
  stopped_early: { icon: StopCircle, tone: "text-amber-600" },
};

export function ExperimentsHeader({
  title,
  description,
  actions,
  badge,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  badge?: ReactNode;
}) {
  const { demo } = useWorkspace();
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 space-y-1">
        <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
          {title} {badge} {demo && <DemoBadge />}
        </h1>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
