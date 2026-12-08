"use client";

import Link from "next/link";
import { useState } from "react";
import { Info, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import type { ExperimentStatus } from "@/lib/dashboard/contracts";
import { useExperiments } from "@/lib/dashboard/experiment-queries";
import { METRIC_LABEL, verdict } from "@/lib/dashboard/experiment-stats";
import { formatDate } from "@/lib/dashboard/format";
import { EmptyState, QueryErrorState } from "../states";
import {
  ExperimentStatusBadge,
  ExperimentsHeader,
  KIND,
  VERDICT_ICON,
  verdictText,
} from "./shared";

type Filter = ExperimentStatus | "all";
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "running", label: "Running" },
  { value: "completed", label: "Completed" },
  { value: "stopped", label: "Stopped" },
  { value: "draft", label: "Drafts" },
];

export function ExperimentsPage() {
  const can = useCanWrite("experiments");
  const [filter, setFilter] = useState<Filter>("all");
  const { data, error, isPending, refetch } = useExperiments();
  const all = data ?? [];
  const shown = all.filter((e) => filter === "all" || e.status === filter);

  const create = can.allowed ? (
    <Button size="sm" nativeButton={false} render={<Link href="/dashboard/experiments/new" />}>
      <Plus /> New experiment
    </Button>
  ) : (
    <Button size="sm" disabled title={can.reason}>
      <Plus /> New experiment
    </Button>
  );

  return (
    <div className="space-y-5">
      <ExperimentsHeader
        title="A/B Experiments"
        description="Compare two campaigns, offers or messages on one metric. Results show their uncertainty, and a winner is named only when the evidence is there."
        actions={create}
      />
      <div className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]">
        <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)}>
          <TabsList>
            {FILTERS.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
      {isPending ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/experiments"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : shown.length === 0 ? (
        <EmptyState
          className="py-16"
          title={all.length ? "No experiments here" : "No experiments yet"}
          actions={
            all.length ? (
              <Button size="sm" variant="outline" onClick={() => setFilter("all")}>
                Show all
              </Button>
            ) : (
              create
            )
          }
        >
          {all.length
            ? "Try another tab."
            : "Pick one question, two versions and one metric. The test is sized for you before it starts."}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-[48rem] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="px-4 py-2 font-normal">Experiment</th>
                <th className="px-2 py-2 font-normal">Type</th>
                <th className="px-2 py-2 font-normal">Metric</th>
                <th className="px-2 py-2 font-normal">Dates</th>
                <th className="px-4 py-2 font-normal">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {shown.map((e) => {
                const v = verdict(e);
                const { icon: Icon, tone } = VERDICT_ICON[v.kind];
                return (
                  <tr key={e.id} className="hover:bg-muted/40">
                    <td className="px-4 py-2.5">
                      <Link
                        href={`/dashboard/experiments/${e.id}`}
                        className="font-medium hover:underline"
                      >
                        {e.name}
                      </Link>
                      <span className="ml-2">
                        <ExperimentStatusBadge status={e.status} />
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        A: {e.a.name} · B: {e.b.name}
                      </span>
                    </td>
                    <td className="px-2 py-2.5 text-muted-foreground">{KIND[e.kind].label}</td>
                    <td className="px-2 py-2.5 text-muted-foreground">
                      {METRIC_LABEL[e.metric].label}
                    </td>
                    <td className="px-2 py-2.5 whitespace-nowrap text-muted-foreground">
                      {e.startedAt
                        ? `${formatDate(e.startedAt)} – ${formatDate(e.stoppedAt ?? e.endsAt)}`
                        : `${e.durationDays} days, not started`}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                        <Icon className={`size-4 ${tone}`} aria-hidden />
                        {verdictText(v, e).short}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Info className="mt-px size-3.5 shrink-0" />
        Each customer always sees the same variant. Only verified events count towards results, and
        a started experiment’s plan can’t be changed, so the result stays trustworthy.
      </p>
    </div>
  );
}
