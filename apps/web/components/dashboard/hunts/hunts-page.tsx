"use client";

import Link from "next/link";
import { useDeferredValue, useState } from "react";
import { CalendarDays, Globe, MapPin, Plus, Search, Store } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { HuntStatus, TreasureHunt } from "@/lib/dashboard/contracts";
import { formatDate, formatNumber } from "@/lib/dashboard/format";
import { useHunts } from "@/lib/dashboard/hunt-queries";
import { DemoBadge, EmptyState, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { HuntStatusBadge, maxPoints } from "./shared";

const TABS: { value: HuntStatus | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "scheduled", label: "Scheduled" },
  { value: "draft", label: "Drafts" },
  { value: "paused", label: "Paused" },
  { value: "completed", label: "Completed" },
];

function dates(h: TreasureHunt) {
  if (!h.startsAt && !h.endsAt) return "No dates set";
  return `${formatDate(h.startsAt)} – ${formatDate(h.endsAt)}`;
}

function HuntCard({ h }: { h: TreasureHunt }) {
  const inPerson = h.checkpoints.filter((c) => c.kind === "physical").length;
  const online = h.checkpoints.length - inPerson;
  const { participants, completions } = h.stats;
  const rate =
    participants && completions !== null ? Math.round((completions / participants) * 100) : null;
  return (
    <Link
      href={`/dashboard/treasure-hunts/${h.id}`}
      className="group flex flex-col gap-3 rounded-lg border bg-card p-4 outline-none transition-colors hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate font-medium group-hover:underline">{h.name}</h2>
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <CalendarDays className="size-3" /> {dates(h)}
          </p>
        </div>
        <HuntStatusBadge status={h.status} />
      </div>
      {h.description && (
        <p className="line-clamp-2 text-sm text-muted-foreground">{h.description}</p>
      )}
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <MapPin className="size-3" /> {inPerson} in person
        </span>
        {online > 0 && (
          <span className="inline-flex items-center gap-1">
            <Globe className="size-3" /> {online} online
          </span>
        )}
        <span className="inline-flex items-center gap-1">
          <Store className="size-3" /> {h.businesses.length}{" "}
          {h.businesses.length === 1 ? "business" : "businesses"}
        </span>
        <span>Up to {formatNumber(maxPoints(h.checkpoints, h.rules.completionBonus))} pts</span>
      </div>
      <dl className="mt-auto grid grid-cols-3 gap-2 border-t pt-3 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">Players</dt>
          <dd className="font-medium tabular">
            {participants === null ? "—" : formatNumber(participants)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Finished</dt>
          <dd className="font-medium tabular">
            {completions === null ? "—" : formatNumber(completions)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Completion</dt>
          <dd className="font-medium tabular">{rate === null ? "—" : `${rate}%`}</dd>
        </div>
      </dl>
    </Link>
  );
}

export function HuntsPage() {
  const { demo } = useWorkspace();
  const [status, setStatus] = useState<HuntStatus | "all">("all");
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const { data, error, isPending, isPlaceholderData, refetch } = useHunts({ status, q });
  const filtered = status !== "all" || !!q;

  const create = (
    <Button size="sm" nativeButton={false} render={<Link href="/dashboard/treasure-hunts/new" />}>
      <Plus /> Create hunt
    </Button>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          <span className="flex items-center gap-2">Treasure Hunts {demo && <DemoBadge />}</span>
        }
        description="Journeys across participating businesses, with in-person and online checkpoints, points and leaderboards."
        actions={create}
      />

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]">
          <Tabs value={status} onValueChange={(v) => setStatus(v as HuntStatus | "all")}>
            <TabsList>
              {TABS.map((t) => (
                <TabsTrigger key={t.value} value={t.value}>
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
        <div className="relative md:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search hunts"
            aria-label="Search hunts"
            className="h-8 pl-7"
          />
        </div>
      </div>

      {isPending ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-52" />
          ))}
        </div>
      ) : error && !data ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/treasure-hunts"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : data.length === 0 ? (
        <EmptyState
          className="py-16"
          title={filtered ? "No hunts match" : "No treasure hunts yet"}
          actions={
            filtered ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setStatus("all");
                  setQuery("");
                }}
              >
                Clear filters
              </Button>
            ) : (
              create
            )
          }
        >
          {filtered
            ? "Try another status or search."
            : "Plan a route across your businesses, add checkpoints and choose how each visit is verified."}
        </EmptyState>
      ) : (
        <div
          className={cn(
            "grid gap-3 transition-opacity md:grid-cols-2 xl:grid-cols-3",
            isPlaceholderData && "opacity-60",
          )}
        >
          {data.map((h) => (
            <HuntCard key={h.id} h={h} />
          ))}
        </div>
      )}
    </div>
  );
}
