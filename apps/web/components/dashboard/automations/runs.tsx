"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useWorkflowRuns } from "@/lib/dashboard/automation-queries";
import type { WorkflowRun } from "@/lib/dashboard/contracts";
import { cn } from "@/lib/utils";
import { EmptyState, QueryErrorState } from "../states";
import { OUTCOME, RunStatusBadge, timeFmt } from "./shared";

type Filter = WorkflowRun["status"] | "all";
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "completed", label: "Completed" },
  { value: "waiting", label: "Waiting" },
  { value: "stopped", label: "Didn’t qualify" },
  { value: "failed", label: "Failed" },
];
const PAGE = 15;

function Trace({ run }: { run: WorkflowRun }) {
  return (
    <ol className="space-y-1.5 border-l pl-4">
      {run.steps.map((s, i) => (
        <li key={`${s.stepId}-${i}`} className="text-sm">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span>{s.label}</span>
            <span className={cn("text-xs font-medium", OUTCOME[s.outcome].tone)}>
              {OUTCOME[s.outcome].label}
            </span>
            <span className="text-xs text-muted-foreground">{timeFmt(s.at)}</span>
          </span>
          <span className="block text-xs text-muted-foreground">{s.detail}</span>
        </li>
      ))}
    </ol>
  );
}

export function RunsView({ id }: { id: string }) {
  const { data, error, isPending, refetch } = useWorkflowRuns(id);
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const shown = (data ?? []).filter((r) => filter === "all" || r.status === filter);

  if (isPending) return <Skeleton className="h-64" />;
  if (error)
    return (
      <QueryErrorState
        error={error}
        endpoint={`GET /api/v1/automations/workflows/${id}/runs`}
        onRetry={() => refetch()}
        className="py-16"
      />
    );

  return (
    <div className="space-y-4">
      <div className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]">
        <Tabs
          value={filter}
          onValueChange={(v) => {
            setFilter(v as Filter);
            setLimit(PAGE);
          }}
        >
          <TabsList>
            {FILTERS.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
                <span className="ml-1 text-xs text-muted-foreground tabular-nums">
                  {(data ?? []).filter((r) => t.value === "all" || r.status === t.value).length}
                </span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
      {shown.length === 0 ? (
        <EmptyState className="py-14" title={data.length ? "No runs here" : "No runs yet"}>
          {data.length
            ? "Try another tab."
            : "Runs appear here once the workflow is on and its trigger happens."}
        </EmptyState>
      ) : (
        <div className="divide-y rounded-lg border bg-card">
          {shown.slice(0, limit).map((r) => {
            const expanded = open === r.id;
            const last = r.steps[r.steps.length - 1];
            return (
              <div key={r.id}>
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : r.id)}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-muted/40"
                >
                  <ChevronRight
                    className={cn(
                      "size-4 shrink-0 text-muted-foreground transition-transform",
                      expanded && "rotate-90",
                    )}
                  />
                  <span className="w-24 shrink-0 font-medium">{r.customer}</span>
                  <RunStatusBadge status={r.status} />
                  <span className="hidden min-w-0 flex-1 truncate text-muted-foreground sm:block">
                    {last ? `${last.label}` : r.trigger}
                  </span>
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                    {timeFmt(r.startedAt)}
                  </span>
                </button>
                {expanded && (
                  <div className="space-y-2 px-4 pt-1 pb-4 sm:pl-11">
                    <p className="text-xs text-muted-foreground">Triggered by: {r.trigger}</p>
                    <Trace run={r} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {shown.length > limit && (
        <Button size="sm" variant="outline" onClick={() => setLimit((l) => l + PAGE)}>
          Show more ({shown.length - limit} left)
        </Button>
      )}
      <p className="text-xs text-muted-foreground">
        Customers are shown by masked name only. Runs are kept for 90 days.
      </p>
    </div>
  );
}

export function ErrorsView({ id }: { id: string }) {
  const { data, error, isPending, refetch } = useWorkflowRuns(id);
  if (isPending) return <Skeleton className="h-40" />;
  if (error)
    return (
      <QueryErrorState
        error={error}
        endpoint={`GET /api/v1/automations/workflows/${id}/runs?status=failed`}
        onRetry={() => refetch()}
        className="py-16"
      />
    );
  const failed = data.filter((r) => r.status === "failed");
  if (failed.length === 0)
    return (
      <EmptyState className="py-14" title="No errors">
        Every run so far either finished, is waiting on a step, or stopped because the customer
        didn’t qualify.
      </EmptyState>
    );
  return (
    <div className="space-y-3">
      <ul className="divide-y rounded-lg border bg-card">
        {failed.map((r) => {
          const at = r.steps.findIndex((s) => s.outcome === "failed");
          const step = r.steps[at];
          return (
            <li key={r.id} className="space-y-1 px-4 py-3 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium">{step?.label ?? "Unknown step"}</span>
                <span className="text-xs text-muted-foreground">
                  {timeFmt(step?.at ?? r.startedAt)}
                </span>
              </div>
              <p className="text-red-700 dark:text-red-300">{step?.detail}</p>
              <p className="text-xs text-muted-foreground">
                {r.customer} · run {r.id}
                {at > 0 && " · earlier steps in this run completed and were not undone"}
              </p>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-muted-foreground">
        A failed run stops at the failing step. Later steps don’t run for that customer.
      </p>
    </div>
  );
}
