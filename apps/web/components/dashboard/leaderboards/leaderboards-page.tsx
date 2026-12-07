"use client";

import Link from "next/link";
import { useState } from "react";
import { Eye, Gift, Plus, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import type { Leaderboard, LeaderboardStatus } from "@/lib/dashboard/contracts";
import { formatNumber } from "@/lib/dashboard/format";
import { useLeaderboards } from "@/lib/dashboard/leaderboard-queries";
import { DemoBadge, EmptyState, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import {
  LeaderboardStatusBadge,
  SOURCE,
  VISIBILITY,
  periodLine,
  prizeSummary,
  sourceLine,
} from "./shared";

type Filter = LeaderboardStatus | "all";
const TABS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "live", label: "Live" },
  { value: "draft", label: "Drafts" },
  { value: "closed", label: "Closed" },
];

function Card({ b }: { b: Leaderboard }) {
  const S = SOURCE[b.source.kind];
  return (
    <Link
      href={`/dashboard/leaderboards/${b.id}`}
      className="group flex flex-col gap-3 rounded-lg border bg-card p-4 outline-none transition-colors hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
            <S.icon className="size-4" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate font-medium group-hover:underline">{b.name}</h2>
            <p className="truncate text-xs text-muted-foreground">
              {S.label} · {sourceLine(b)}
            </p>
          </div>
        </div>
        <LeaderboardStatusBadge status={b.status} />
      </div>
      <p className="text-sm">{periodLine(b)}</p>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <Eye className="size-3" /> {VISIBILITY[b.visibility].label}
        </span>
        <span className="inline-flex items-center gap-1">
          <Gift className="size-3" /> {prizeSummary(b)}
        </span>
      </div>
      <dl className="mt-auto grid grid-cols-2 gap-2 border-t pt-3 text-sm">
        <div>
          <dt className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <Users className="size-3" /> Players
          </dt>
          <dd className="font-medium tabular-nums">
            {b.stats.players === null ? "—" : formatNumber(b.stats.players)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Places shown</dt>
          <dd className="font-medium tabular-nums">Top {b.size}</dd>
        </div>
      </dl>
    </Link>
  );
}

export function LeaderboardsPage() {
  const { demo } = useWorkspace();
  const can = useCanWrite("leaderboards");
  const [filter, setFilter] = useState<Filter>("all");
  const { data, error, isPending, refetch } = useLeaderboards();
  const all = data ?? [];
  const shown = all.filter((b) => filter === "all" || b.status === filter);

  const create = can.allowed ? (
    <Button size="sm" nativeButton={false} render={<Link href="/dashboard/leaderboards/new" />}>
      <Plus /> Create leaderboard
    </Button>
  ) : (
    <Button size="sm" disabled title={can.reason}>
      <Plus /> Create leaderboard
    </Button>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          <span className="flex items-center gap-2">Leaderboards {demo && <DemoBadge />}</span>
        }
        description="Rankings from treasure hunts, challenges and loyalty points. Players only ever see nicknames or anonymous names."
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
          endpoint="GET /api/v1/leaderboards"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : shown.length === 0 ? (
        <EmptyState
          className="py-16"
          title={all.length ? "No leaderboards here" : "No leaderboards yet"}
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
            : "Rank the players of a hunt, your challenge champions or your top point earners."}
        </EmptyState>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((b) => (
            <Card key={b.id} b={b} />
          ))}
        </div>
      )}
    </div>
  );
}
