"use client";

import { useState } from "react";
import { EyeOff, Gavel } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import type { Contest } from "@/lib/dashboard/contracts";
import { useContestEntries, useContests } from "@/lib/dashboard/contest-queries";
import { formatDate } from "@/lib/dashboard/format";
import { cn } from "@/lib/utils";
import { ScoringTab } from "../contests/contest-detail";
import { ContestStatusBadge, KIND_LABEL } from "../contests/shared";
import { DemoBadge, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";

/*
 * Contest judge (spec §19): only the contests you're assigned to, their approved entries and your
 * own scores. Entrant identities and other judges' scores are withheld by the API; the judge
 * can't open setup, moderation or standings.
 */

function Scoring({ c }: { c: Contest }) {
  const hasEntries = c.status !== "draft" && c.status !== "scheduled";
  const entries = useContestEntries(c.id, hasEntries);
  if (!hasEntries)
    return (
      <StatePanel icon={<Gavel />} title="Not open yet" className="py-12">
        Entries open on {formatDate(c.entryOpensAt)}. You can score once the organiser approves
        them.
      </StatePanel>
    );
  if (entries.isPending) return <Skeleton className="h-64" />;
  if (entries.error)
    return (
      <QueryErrorState
        error={entries.error}
        endpoint="GET /api/v1/contests/:id/entries"
        onRetry={() => entries.refetch()}
        className="py-12"
      />
    );
  return <ScoringTab c={c} entries={entries.data} />;
}

export function JudgingPage() {
  const { demo } = useWorkspace();
  const contests = useContests();
  const mine = (contests.data ?? []).filter(
    (c) => c.judges.some((j) => j.isYou) && c.status !== "draft",
  );
  const [id, setId] = useState<string | null>(null);
  const current =
    mine.find((c) => c.id === id) ?? mine.find((c) => c.status === "judging") ?? mine[0];

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
          Judging {demo && <DemoBadge />}
        </h1>
        <p className="text-sm text-muted-foreground">
          Score the entries in the contests you’re judging. Entries are shown without names, in a
          fixed order.
        </p>
      </div>
      {contests.isPending ? (
        <Skeleton className="h-72" />
      ) : contests.error ? (
        <QueryErrorState
          error={contests.error}
          endpoint="GET /api/v1/contests?judge=me"
          onRetry={() => contests.refetch()}
          className="py-16"
        />
      ) : !current ? (
        <StatePanel icon={<Gavel />} title="No contests assigned to you" className="py-16">
          When an organiser adds you as a judge, the contest appears here.
        </StatePanel>
      ) : (
        <div className="space-y-4">
          <ul className="flex flex-wrap gap-2" aria-label="Your contests">
            {mine.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  aria-current={c.id === current.id ? "true" : undefined}
                  onClick={() => setId(c.id)}
                  className={cn(
                    "rounded-lg border px-3 py-2 text-left text-sm transition-colors",
                    c.id === current.id ? "border-primary bg-primary/5" : "bg-card hover:bg-muted",
                  )}
                >
                  <span className="flex items-center gap-2 font-medium">
                    {c.name} <ContestStatusBadge status={c.status} />
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {KIND_LABEL[c.kind]} · judging ends {formatDate(c.judgingEndsAt)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <Scoring key={current.id} c={current} />
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <EyeOff className="mt-px size-3.5 shrink-0" />
            You don’t see who made an entry or how other judges scored it, so each score is your
            own. Scores are saved against your name and the organiser can see them.
          </p>
        </div>
      )}
    </div>
  );
}
