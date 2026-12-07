"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, Map as MapIcon, Pause, Pencil, Play, Rocket, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApiError } from "@/lib/dashboard/api";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import type { TreasureHunt } from "@/lib/dashboard/contracts";
import { formatDate, formatNumber } from "@/lib/dashboard/format";
import {
  useHunt,
  useHuntAction,
  useHuntLeaderboard,
  type HuntAction,
} from "@/lib/dashboard/hunt-queries";
import { Panel } from "../overview/panels";
import { DemoBadge, EmptyState, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import {
  CheckpointKind,
  HuntStatusBadge,
  JourneyMap,
  Stat,
  maxPoints,
  verificationLabel,
} from "./shared";

function Checkpoints({ hunt }: { hunt: TreasureHunt }) {
  const top = Math.max(1, ...hunt.checkpoints.map((c) => c.reached ?? 0));
  return (
    <ol className="divide-y">
      {hunt.checkpoints.map((c, i) => (
        <li key={c.id} className="grid grid-cols-[1.75rem_1fr_auto] items-start gap-2 py-2.5">
          <span className="grid size-6 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
            {i + 1}
          </span>
          <div className="min-w-0 space-y-1">
            <p className="truncate text-sm font-medium">{c.name}</p>
            <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
              <CheckpointKind kind={c.kind} />
              {c.location ? (
                <Link href={`/dashboard/locations/${c.location.id}`} className="hover:underline">
                  {c.location.name}
                </Link>
              ) : (
                <span>No location</span>
              )}
              <span>· {verificationLabel(c.verification)}</span>
            </p>
            {c.reached !== null && (
              <div
                className="h-1.5 overflow-hidden rounded-full bg-muted"
                role="img"
                aria-label={`${formatNumber(c.reached)} players verified this checkpoint`}
              >
                <div
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${(c.reached / top) * 100}%` }}
                />
              </div>
            )}
          </div>
          <div className="text-right text-xs">
            <p className="font-medium tabular">{formatNumber(c.points)} pts</p>
            <p className="text-muted-foreground tabular">
              {c.reached === null ? "—" : `${formatNumber(c.reached)} verified`}
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}

const RANK_BY = {
  points: "By points",
  checkpoints: "By checkpoints",
  fastest: "Fastest to finish",
};

function Rules({ hunt }: { hunt: TreasureHunt }) {
  const { rules, reward, leaderboard } = hunt;
  const rows: [string, string][] = [
    ["Order", rules.order === "sequential" ? "In the listed order" : "Any order"],
    [
      "To finish",
      rules.required === null
        ? `All ${hunt.checkpoints.length} checkpoints`
        : `${rules.required} of ${hunt.checkpoints.length} checkpoints`,
    ],
    ["Completion bonus", `${formatNumber(rules.completionBonus)} pts`],
    ["Maximum score", `${formatNumber(maxPoints(hunt.checkpoints, rules.completionBonus))} pts`],
    ["Each checkpoint", "Counts once per player"],
    [
      "Reward",
      reward.enabled
        ? `${reward.description} — after ${reward.minCheckpoints} checkpoints${
            reward.quantity === null ? "" : `, first ${formatNumber(reward.quantity)} players`
          }`
        : "No reward",
    ],
    [
      "Leaderboard",
      leaderboard.enabled
        ? `${RANK_BY[leaderboard.rankBy]} · ${
            leaderboard.visibility === "public" ? "public" : "players only"
          } · ${leaderboard.display === "nickname" ? "nicknames" : "anonymous"}`
        : "Off",
    ],
  ];
  return (
    <dl className="divide-y text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="grid grid-cols-[8rem_1fr] gap-2 py-1.5">
          <dt className="text-muted-foreground">{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Leaderboard({ hunt }: { hunt: TreasureHunt }) {
  const { data, error, isPending, refetch } = useHuntLeaderboard(hunt);
  if (!hunt.leaderboard.enabled) {
    return <p className="text-sm text-muted-foreground">The leaderboard is off for this hunt.</p>;
  }
  if (hunt.status === "draft") {
    return <p className="text-sm text-muted-foreground">Rankings appear once the hunt is live.</p>;
  }
  if (isPending) return <Skeleton className="h-48" />;
  if (error) {
    return (
      <QueryErrorState
        error={error}
        endpoint="GET /api/v1/treasure-hunts/:id/leaderboard"
        onRetry={() => refetch()}
        className="py-8"
      />
    );
  }
  if (data.length === 0) return <EmptyState title="No players yet" className="py-8" />;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-10">#</TableHead>
          <TableHead>Player</TableHead>
          <TableHead className="text-right">Checkpoints</TableHead>
          <TableHead className="text-right">Points</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {data.map((e) => (
          <TableRow key={e.rank}>
            <TableCell className="text-muted-foreground tabular">{e.rank}</TableCell>
            <TableCell>
              {e.player}
              {e.finishedAt && (
                <span className="ml-1.5 text-xs text-emerald-700 dark:text-emerald-300">
                  finished
                </span>
              )}
            </TableCell>
            <TableCell className="text-right tabular">
              {e.checkpoints}/{hunt.checkpoints.length}
            </TableCell>
            <TableCell className="text-right font-medium tabular">
              {formatNumber(e.points)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function HuntDetail() {
  const { id } = useParams<{ id: string }>();
  const { demo } = useWorkspace();
  const { data: h, error, isPending, refetch } = useHunt(id);
  const action = useHuntAction();
  const can = useCanWrite("hunts");
  const [ending, setEnding] = useState(false);

  const back = (
    <Link
      href="/dashboard/treasure-hunts"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-3.5" /> Treasure Hunts
    </Link>
  );

  if (isPending) {
    return (
      <div className="space-y-5">
        {back}
        <Skeleton className="h-6 w-64" />
        <div className="grid gap-3 sm:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
        <Skeleton className="h-80" />
      </div>
    );
  }

  if (error || !h) {
    const notFound = demo && error instanceof ApiError && error.status === 404;
    return (
      <div className="space-y-5">
        {back}
        {notFound ? (
          <StatePanel icon={<MapIcon />} title="Treasure hunt not found" className="py-16">
            It may belong to another organisation.
          </StatePanel>
        ) : (
          <QueryErrorState
            error={error}
            endpoint="GET /api/v1/treasure-hunts/:id"
            onRetry={() => refetch()}
            className="py-16"
          />
        )}
      </div>
    );
  }

  const run = (a: HuntAction) => action.mutate({ id: h.id, action: a });
  const { participants, completions, verifiedVisits } = h.stats;
  const rate =
    participants && completions !== null ? Math.round((completions / participants) * 100) : null;

  return (
    <div className="space-y-5">
      {back}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0 space-y-1">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            {h.name} <HuntStatusBadge status={h.status} />
            {demo && <DemoBadge />}
          </h1>
          <p className="text-sm text-muted-foreground">
            {h.startsAt ? `${formatDate(h.startsAt)} – ${formatDate(h.endsAt)}` : "No dates set"}
            {h.campaign && (
              <>
                {" · "}
                <Link href={`/dashboard/campaigns/${h.campaign.id}`} className="hover:underline">
                  {h.campaign.name}
                </Link>
              </>
            )}
            {" · "}
            {h.businesses.map((b) => b.name).join(", ")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {h.status !== "completed" && (
            <Button
              size="sm"
              variant={h.status === "draft" ? "default" : "outline"}
              nativeButton={false}
              render={<Link href={`/dashboard/treasure-hunts/${h.id}/edit`} />}
            >
              {h.status === "draft" ? <Rocket /> : <Pencil />}
              {h.status === "draft" ? "Edit & publish" : "Edit"}
            </Button>
          )}
          {h.status === "active" && (
            <Button
              size="sm"
              variant="outline"
              disabled={!can.allowed}
              onClick={() => run("pause")}
            >
              <Pause /> Pause
            </Button>
          )}
          {h.status === "paused" && (
            <Button size="sm" disabled={!can.allowed} onClick={() => run("resume")}>
              <Play /> Resume
            </Button>
          )}
          {(h.status === "active" || h.status === "paused" || h.status === "scheduled") && (
            <Button
              size="sm"
              variant="outline"
              disabled={!can.allowed}
              onClick={() => setEnding(true)}
            >
              <Square /> End hunt
            </Button>
          )}
        </div>
      </div>
      {!can.allowed && <p className="text-xs text-muted-foreground">{can.reason}</p>}
      {h.status === "paused" && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm">
          Paused. Players can see the hunt but checkpoints can’t be verified until you resume.
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Players" value={participants} sub="Started the hunt" />
        <Stat
          label="Finished"
          value={completions}
          sub={rate === null ? "Met the finishing rule" : `${rate}% of players`}
        />
        <Stat label="Verified visits" value={verifiedVisits} sub="Across all checkpoints" />
        <Stat
          label="Maximum score"
          value={maxPoints(h.checkpoints, h.rules.completionBonus)}
          sub="Points incl. completion bonus"
        />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Panel title={`Journey · ${h.checkpoints.length} checkpoints`}>
          <JourneyMap
            order={h.rules.order}
            points={h.checkpoints.map((c, i) => ({
              key: c.id,
              number: i + 1,
              name: c.name,
              kind: c.kind,
              latitude: c.location?.latitude ?? null,
              longitude: c.location?.longitude ?? null,
            }))}
          />
          <div className="mt-3">
            <Checkpoints hunt={h} />
          </div>
        </Panel>
        <div className="space-y-4">
          <Panel title="Rules">
            <Rules hunt={h} />
          </Panel>
          <Panel title="Leaderboard · top 10">
            <Leaderboard hunt={h} />
          </Panel>
        </div>
      </div>

      <Dialog open={ending} onOpenChange={setEnding}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>End {h.name}?</DialogTitle>
            <DialogDescription>
              Checkpoints stop accepting verifications straight away. Points and rewards already
              earned are kept, and the final leaderboard is frozen. This can’t be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
            <Button
              variant="destructive"
              disabled={action.isPending}
              onClick={() =>
                action.mutate({ id: h.id, action: "end" }, { onSuccess: () => setEnding(false) })
              }
            >
              <Square /> End hunt
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
