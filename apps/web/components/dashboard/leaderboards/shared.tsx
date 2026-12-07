"use client";

import { Coins, ListChecks, Map } from "lucide-react";
import type {
  Leaderboard,
  LeaderboardPeriod,
  LeaderboardRankBy,
  LeaderboardSourceKind,
  LeaderboardStatus,
} from "@/lib/dashboard/contracts";
import { formatDate } from "@/lib/dashboard/format";
import { cn } from "@/lib/utils";

const STYLE: Record<LeaderboardStatus, [string, string]> = {
  draft: ["Draft", "bg-muted text-muted-foreground before:bg-muted-foreground/60"],
  live: ["Live", "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 before:bg-emerald-500"],
  closed: ["Closed", "bg-muted text-muted-foreground before:bg-muted-foreground/40"],
};

export function LeaderboardStatusBadge({ status }: { status: LeaderboardStatus }) {
  const [label, tone] = STYLE[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-xs font-medium whitespace-nowrap before:size-1.5 before:rounded-full",
        tone,
      )}
    >
      {label}
    </span>
  );
}

export const SOURCE: Record<
  LeaderboardSourceKind,
  { label: string; help: string; icon: typeof Map }
> = {
  hunt: {
    label: "Treasure hunt",
    help: "Ranks the players of one hunt, for as long as the hunt runs.",
    icon: Map,
  },
  challenges: {
    label: "Challenges",
    help: "Ranks people by how many challenges they complete.",
    icon: ListChecks,
  },
  loyalty: {
    label: "Loyalty points",
    help: "Ranks people by points earned. Spending points doesn’t lower their place.",
    icon: Coins,
  },
};

export const RANK_BY: Record<LeaderboardRankBy, string> = {
  points: "Most points",
  checkpoints: "Most checkpoints",
  fastest: "Fastest to finish",
};

export const PERIOD: Record<LeaderboardPeriod, string> = {
  all_time: "All time",
  this_month: "This month",
  this_week: "This week",
  custom: "Set dates",
};

export const VISIBILITY: Record<Leaderboard["visibility"], { label: string; help: string }> = {
  public: { label: "Public", help: "Anyone with the link, including a big screen." },
  participants: { label: "Players only", help: "People signed in to the player app." },
  staff: { label: "Staff only", help: "Only this dashboard. Players never see it." },
};

export const DISPLAY: Record<Leaderboard["display"], { label: string; help: string }> = {
  nickname: { label: "Nicknames", help: "The nickname each player chose." },
  anonymous: { label: "Anonymous", help: "“Player 1234”. Good for spend-based boards." },
};

/** "Town Treasure Hunt · most points" */
export function sourceLine(b: Pick<Leaderboard, "source">) {
  const s = b.source;
  if (s.kind === "hunt") return `${s.hunt.name} · ${RANK_BY[s.rankBy].toLowerCase()}`;
  if (s.kind === "challenges")
    return s.challenges.length === 0
      ? "All challenges"
      : s.challenges.length === 1
        ? s.challenges[0].name
        : `${s.challenges.length} challenges`;
  return "Points earned";
}

export function periodLine(b: Pick<Leaderboard, "source" | "period" | "startsAt" | "endsAt">) {
  if (b.source.kind === "hunt") return "Follows the hunt’s dates";
  if (b.period === "custom" && b.startsAt && b.endsAt)
    return `${formatDate(b.startsAt)} – ${formatDate(b.endsAt)}`;
  return PERIOD[b.period];
}

export function prizeSummary(b: Pick<Leaderboard, "prizes">) {
  if (!b.prizes.length) return "No prizes";
  const places = b.prizes.reduce((a, p) => a + p.toRank - p.fromRank + 1, 0);
  return places === 1 ? "Prize for first place" : `Prizes for ${places} places`;
}

export const placeLabel = (from: number, to: number) =>
  from === to ? `#${from}` : `#${from}–${to}`;
