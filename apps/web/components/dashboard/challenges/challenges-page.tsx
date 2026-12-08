"use client";

import Link from "next/link";
import { useState } from "react";
import { CalendarDays, Gift, Plus, Repeat } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import { useChallenges } from "@/lib/dashboard/challenge-queries";
import type { Challenge, ChallengeStatus } from "@/lib/dashboard/contracts";
import { formatDate, formatNumber } from "@/lib/dashboard/format";
import { DemoBadge, EmptyState, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { ChallengeStatusBadge, KIND, REPEAT_LABEL, goalLine, prizeLine } from "./shared";

type Filter = ChallengeStatus | "all";
const TABS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Live" },
  { value: "scheduled", label: "Scheduled" },
  { value: "paused", label: "Paused" },
  { value: "draft", label: "Drafts" },
  { value: "ended", label: "Ended" },
];

function Card({ c }: { c: Challenge }) {
  const K = KIND[c.goal.kind];
  const { started, completions } = c.stats;
  const rate =
    c.repeat === "once" && started && completions !== null
      ? `${Math.round((completions / started) * 100)}%`
      : "—";
  return (
    <Link
      href={`/dashboard/challenges/${c.id}`}
      className="group flex flex-col gap-3 rounded-lg border bg-card p-4 outline-none transition-colors hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
            <K.icon className="size-4" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate font-medium group-hover:underline">{c.name}</h2>
            <p className="text-xs text-muted-foreground">{K.label}</p>
          </div>
        </div>
        <ChallengeStatusBadge status={c.status} />
      </div>
      <p className="text-sm">{goalLine(c)}</p>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <Gift className="size-3" /> {prizeLine(c)}
        </span>
        <span className="inline-flex items-center gap-1">
          <Repeat className="size-3" /> {REPEAT_LABEL[c.repeat]}
        </span>
        {c.endsAt && (
          <span className="inline-flex items-center gap-1">
            <CalendarDays className="size-3" /> Until {formatDate(c.endsAt)}
          </span>
        )}
      </div>
      <dl className="mt-auto grid grid-cols-3 gap-2 border-t pt-3 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">Started</dt>
          <dd className="font-medium tabular-nums">
            {started === null ? "—" : formatNumber(started)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Completed</dt>
          <dd className="font-medium tabular-nums">
            {completions === null ? "—" : formatNumber(completions)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Completion</dt>
          <dd className="font-medium tabular-nums">{rate}</dd>
        </div>
      </dl>
    </Link>
  );
}

export function ChallengesPage() {
  const { demo } = useWorkspace();
  const can = useCanWrite("challenges");
  const [filter, setFilter] = useState<Filter>("all");
  const { data, error, isPending, refetch } = useChallenges();
  const all = data ?? [];
  const shown = all.filter((c) => filter === "all" || c.status === filter);

  const create = can.allowed ? (
    <Button size="sm" nativeButton={false} render={<Link href="/dashboard/challenges/new" />}>
      <Plus /> Create challenge
    </Button>
  ) : (
    <Button size="sm" disabled title={can.reason}>
      <Plus /> Create challenge
    </Button>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={<span className="flex items-center gap-2">Challenges {demo && <DemoBadge />}</span>}
        description="Quizzes, visit goals and hidden codes that customers complete for points and rewards."
        actions={create}
      />
      <div className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]">
        <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)}>
          <TabsList>
            {TABS.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
      {isPending ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-52" />
          ))}
        </div>
      ) : error ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/challenges"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : shown.length === 0 ? (
        <EmptyState
          className="py-16"
          title={all.length ? "No challenges here" : "No challenges yet"}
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
            : "Set a quiz, a visit goal or a hidden code, and reward the people who complete it."}
        </EmptyState>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((c) => (
            <Card key={c.id} c={c} />
          ))}
        </div>
      )}
    </div>
  );
}
