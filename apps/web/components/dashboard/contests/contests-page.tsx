"use client";

import Link from "next/link";
import { useState } from "react";
import { CalendarDays, Gavel, Plus, Trophy, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import { useContests } from "@/lib/dashboard/contest-queries";
import type { Contest, ContestStatus } from "@/lib/dashboard/contracts";
import { formatDate } from "@/lib/dashboard/format";
import { DemoBadge, EmptyState, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { ContestStatusBadge, KIND_LABEL, prizeLabel } from "./shared";

type Filter = ContestStatus | "all" | "yours";

function nextStep(c: Contest): string | null {
  const you = c.judges.find((j) => j.isYou);
  if (c.stats.pending)
    return `${c.stats.pending} entr${c.stats.pending === 1 ? "y" : "ies"} to moderate`;
  if (c.status === "judging" && c.fullyScored < c.stats.approved)
    return `${c.stats.approved - c.fullyScored} entries still being scored`;
  if (c.status === "judging") return "Ready to publish results";
  if (c.status === "draft" && you) return "You’re a judge on this draft";
  return null;
}

function ContestCard({ c }: { c: Contest }) {
  const step = nextStep(c);
  const first = c.prizes[0];
  return (
    <Link
      href={`/dashboard/contests/${c.id}`}
      className="group flex flex-col gap-3 rounded-lg border bg-card p-4 outline-none transition-colors hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate font-medium group-hover:underline">{c.name}</h2>
          <p className="text-xs text-muted-foreground">{KIND_LABEL[c.kind]}</p>
        </div>
        <ContestStatusBadge status={c.status} />
      </div>
      {c.description && (
        <p className="line-clamp-2 text-sm text-muted-foreground">{c.description}</p>
      )}
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <CalendarDays className="size-3" />
          Closes {formatDate(c.entryClosesAt)}
        </span>
        <span className="inline-flex items-center gap-1">
          <Gavel className="size-3" />
          {c.judges.length} judge{c.judges.length === 1 ? "" : "s"}
        </span>
        {first && (
          <span className="inline-flex min-w-0 items-center gap-1">
            <Trophy className="size-3 shrink-0" />
            <span className="truncate">{prizeLabel(first)}</span>
          </span>
        )}
      </div>
      <dl className="mt-auto grid grid-cols-3 gap-2 border-t pt-3 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">Entries</dt>
          <dd className="font-medium tabular-nums">{c.stats.entries}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Approved</dt>
          <dd className="font-medium tabular-nums">{c.stats.approved}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Fully scored</dt>
          <dd className="font-medium tabular-nums">
            {c.stats.approved ? `${c.fullyScored} of ${c.stats.approved}` : "—"}
          </dd>
        </div>
      </dl>
      {step && <p className="text-xs font-medium text-amber-700 dark:text-amber-300">{step}</p>}
    </Link>
  );
}

export function ContestsPage() {
  const { demo } = useWorkspace();
  const can = useCanWrite("contests");
  const [filter, setFilter] = useState<Filter>("all");
  const { data, error, isPending, refetch } = useContests();

  const all = data ?? [];
  const tabs: { value: Filter; label: string; count?: number }[] = [
    { value: "all", label: "All" },
    { value: "open", label: "Taking entries" },
    { value: "judging", label: "Judging" },
    { value: "published", label: "Results out" },
    { value: "draft", label: "Drafts" },
    {
      value: "yours",
      label: "You judge",
      count: all.filter((c) => c.judges.some((j) => j.isYou)).length,
    },
  ];
  const shown = all.filter((c) =>
    filter === "all"
      ? true
      : filter === "yours"
        ? c.judges.some((j) => j.isYou)
        : filter === "draft"
          ? c.status === "draft" || c.status === "scheduled"
          : c.status === filter,
  );

  const create = can.allowed ? (
    <Button size="sm" nativeButton={false} render={<Link href="/dashboard/contests/new" />}>
      <Plus /> Create contest
    </Button>
  ) : (
    <Button size="sm" disabled title={can.reason}>
      <Plus /> Create contest
    </Button>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={<span className="flex items-center gap-2">Contests {demo && <DemoBadge />}</span>}
        description="Photo and creative contests: collect entries, moderate them, and let judges score against your criteria."
        actions={create}
      />

      <div className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]">
        <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)}>
          <TabsList>
            {tabs.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
                {t.count ? <span className="text-xs text-muted-foreground">{t.count}</span> : null}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>

      {isPending ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-56" />
          ))}
        </div>
      ) : error ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/contests"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : shown.length === 0 ? (
        <EmptyState
          className="py-16"
          title={all.length ? "No contests here" : "No contests yet"}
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
            : "Run a photo or creative contest, choose judges and link prizes from your rewards."}
        </EmptyState>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((c) => (
            <ContestCard key={c.id} c={c} />
          ))}
        </div>
      )}
      {!isPending && !error && all.length > 0 && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Users className="size-3.5" />
          Judges see entries without the entrant’s name, so scoring stays fair.
        </p>
      )}
    </div>
  );
}
