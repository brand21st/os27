"use client";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { PlayCampaign, PlayerState } from "@/lib/play/contracts";
import { useStandings } from "@/lib/play/play-queries";
import { cn } from "@/lib/utils";
import { Card, PlayGate } from "./shell";

const TOP = 10;

function Board({ g, me }: { g: PlayCampaign; me: PlayerState | null }) {
  const q = useStandings(g.slug, !!g.leaderboard);
  if (!g.leaderboard)
    return (
      <Card className="text-center text-sm text-muted-foreground">
        This game doesn’t have a leaderboard.
      </Card>
    );
  if (q.isPending) return <Skeleton className="h-96" />;
  if (q.error)
    return (
      <Card className="space-y-2 text-center text-sm">
        <p>Couldn’t load the leaderboard.</p>
        <Button size="sm" variant="outline" onClick={() => q.refetch()}>
          Try again
        </Button>
      </Card>
    );
  const rows = q.data;
  const you = rows.find((r) => r.you);
  const shown = rows.slice(0, TOP);
  const by = g.leaderboard.rankBy === "checkpoints" ? "checkpoints" : "points";

  return (
    <Card className="space-y-2 p-0">
      <div className="px-4 pt-4">
        <h1 className="text-base font-semibold">Leaderboard</h1>
        <p className="text-xs text-muted-foreground">
          {rows.length} players · ranked by {by}. Only nicknames are shown.
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-muted-foreground">
          No one has scored yet. Be the first!
        </p>
      ) : (
        <ol className="divide-y border-t">
          {shown.map((r) => (
            <Row key={r.rank} r={r} />
          ))}
          {you && you.rank > TOP && (
            <>
              <li aria-hidden className="py-1 text-center text-xs text-muted-foreground">
                ⋯
              </li>
              <Row r={you} />
            </>
          )}
        </ol>
      )}
      {!me && (
        <p className="px-4 pb-4 text-xs text-muted-foreground">Join the game to appear here.</p>
      )}
    </Card>
  );
}

function Row({
  r,
}: {
  r: { rank: number; player: string; points: number; checkpoints: number; you: boolean };
}) {
  return (
    <li
      className={cn(
        "flex items-center gap-3 px-4 py-2.5 text-sm",
        r.you && "bg-primary/10 font-medium",
      )}
      aria-current={r.you ? "true" : undefined}
    >
      <span className="w-7 text-right tabular-nums text-muted-foreground">{r.rank}</span>
      <span className="min-w-0 flex-1 truncate">
        {r.player}
        {r.you && <span className="ml-1.5 text-xs text-primary">(you)</span>}
      </span>
      <span className="text-xs text-muted-foreground tabular-nums">{r.checkpoints} cp</span>
      <span className="w-12 text-right tabular-nums">{r.points}</span>
    </li>
  );
}

export function PlayLeaderboardPage() {
  return <PlayGate>{(g, me) => <Board g={g} me={me} />}</PlayGate>;
}
