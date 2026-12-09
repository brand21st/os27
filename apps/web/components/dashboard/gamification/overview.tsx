"use client";

import Link from "next/link";
import { ArrowRight, Award, ListChecks, Map, Medal, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatNumber } from "@/lib/dashboard/format";
import { useGameOverview, useGameSettings } from "@/lib/dashboard/gamification-queries";
import { useHunts } from "@/lib/dashboard/hunt-queries";
import { CheckpointKind, HuntStatusBadge, verificationLabel } from "../hunts/shared";
import { Panel } from "../overview/panels";
import { QueryErrorState } from "../states";
import { GameHeader, XP_LABEL } from "./shared";

function Levels() {
  const { data, error, isPending, refetch } = useGameOverview();
  if (isPending) return <Skeleton className="h-48" />;
  if (error)
    return (
      <QueryErrorState
        error={error}
        endpoint="GET /api/v1/gamification/overview"
        onRetry={() => refetch()}
        className="py-8"
      />
    );
  const top = Math.max(1, ...data.levels.map((l) => l.players));
  return (
    <>
      <ul className="space-y-3 text-sm">
        {data.levels.map((l, i) => (
          <li key={l.id}>
            <div className="flex justify-between gap-3">
              <span>
                <span className="mr-2 text-xs text-muted-foreground tabular-nums">{i + 1}</span>
                <span className="font-medium">{l.name}</span>{" "}
                <span className="text-xs text-muted-foreground">from {formatNumber(l.xp)} XP</span>
              </span>
              <span className="tabular-nums">{formatNumber(l.players)}</span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary"
                style={{ width: `${Math.round((l.players / top) * 100)}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-muted-foreground">
        People at each level today, out of {formatNumber(data.players)} with any XP.
      </p>
    </>
  );
}

function XpRules() {
  const { data, isPending } = useGameSettings();
  if (isPending || !data) return <Skeleton className="h-32" />;
  return (
    <dl className="space-y-1.5 text-sm">
      {(Object.keys(XP_LABEL) as (keyof typeof XP_LABEL)[]).map((k) => (
        <div key={k} className="flex justify-between gap-3">
          <dt className="text-muted-foreground">{XP_LABEL[k].label}</dt>
          <dd className="tabular-nums">{data.xp[k] ? `${data.xp[k]} XP` : "—"}</dd>
        </div>
      ))}
      <div className="flex justify-between gap-3 border-t pt-1.5">
        <dt className="text-muted-foreground">Daily cap</dt>
        <dd className="tabular-nums">
          {data.dailyCap === null ? "None" : `${formatNumber(data.dailyCap)} XP`}
        </dd>
      </div>
    </dl>
  );
}

function Games() {
  const { data } = useGameOverview();
  const tiles = [
    {
      href: "/dashboard/treasure-hunts",
      icon: Map,
      label: "Treasure hunts",
      line: data
        ? data.hunts
          ? `${data.hunts.active} active of ${data.hunts.total}`
          : "Not live yet"
        : null,
    },
    {
      href: "/dashboard/challenges",
      icon: ListChecks,
      label: "Challenges",
      line: data ? `${data.challenges.live} live of ${data.challenges.total}` : null,
    },
    {
      href: "/dashboard/contests",
      icon: Trophy,
      label: "Contests",
      line: data
        ? data.contests
          ? `${data.contests.open} open of ${data.contests.total}`
          : "Not live yet"
        : null,
    },
    {
      href: "/dashboard/leaderboards",
      icon: Medal,
      label: "Leaderboards",
      line: data ? `${data.leaderboards.live} live of ${data.leaderboards.total}` : null,
    },
    {
      href: "/dashboard/gamification/achievements",
      icon: Award,
      label: "Achievements",
      line: data ? `${formatNumber(data.achievementsEarned)} earned` : null,
    },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      {tiles.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          className="group flex flex-col gap-2 rounded-lg border bg-card p-3 outline-none transition-colors hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex items-center justify-between">
            <t.icon className="size-4 text-primary" />
            <ArrowRight className="size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
          </span>
          <span className="text-sm font-medium group-hover:underline">{t.label}</span>
          <span className="text-xs text-muted-foreground">
            {t.line ?? <Skeleton className="h-3 w-20" />}
          </span>
        </Link>
      ))}
    </div>
  );
}

function Checkpoints() {
  const hunts = useHunts({ status: "all", q: "" });
  if (hunts.isPending) return <Skeleton className="h-40" />;
  if (hunts.error)
    return (
      <QueryErrorState
        error={hunts.error}
        endpoint="GET /api/v1/treasure-hunts"
        onRetry={() => hunts.refetch()}
        className="py-8"
      />
    );
  const rows = hunts.data.flatMap((h) => h.checkpoints.map((c) => ({ h, c })));
  if (!rows.length)
    return (
      <p className="text-sm text-muted-foreground">
        No checkpoints yet. They’re added in a treasure hunt’s journey editor.
      </p>
    );
  return (
    <div className="-mx-4 overflow-x-auto">
      <table className="w-full min-w-[40rem] text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            <th className="px-4 pb-2 font-normal">Checkpoint</th>
            <th className="px-2 pb-2 font-normal">Hunt</th>
            <th className="px-2 pb-2 font-normal">Where</th>
            <th className="px-2 pb-2 font-normal">Verified by</th>
            <th className="px-2 pb-2 text-right font-normal">Points</th>
            <th className="px-4 pb-2 text-right font-normal">Reached</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map(({ h, c }) => (
            <tr key={`${h.id}-${c.id}`}>
              <td className="px-4 py-2">
                <span className="font-medium">{c.name}</span>
                <span className="block">
                  <CheckpointKind kind={c.kind} />
                </span>
              </td>
              <td className="px-2 py-2">
                <Link href={`/dashboard/treasure-hunts/${h.id}`} className="hover:underline">
                  {h.name}
                </Link>
                <span className="mt-0.5 block">
                  <HuntStatusBadge status={h.status} />
                </span>
              </td>
              <td className="px-2 py-2 text-muted-foreground">{c.location?.name ?? "Online"}</td>
              <td className="px-2 py-2">{verificationLabel(c.verification)}</td>
              <td className="px-2 py-2 text-right tabular-nums">{formatNumber(c.points)}</td>
              <td className="px-4 py-2 text-right tabular-nums">
                {c.reached === null ? "—" : formatNumber(c.reached)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function GamificationOverview() {
  const { data } = useGameOverview();
  return (
    <div className="space-y-5">
      <GameHeader
        title="Gamification"
        description="Every game in one place, plus the levels and achievements that run across all of them."
      />
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(
          [
            ["Players with XP", data ? formatNumber(data.players) : null],
            ["Achievements earned", data ? formatNumber(data.achievementsEarned) : null],
            [
              "Checkpoints",
              data
                ? data.checkpoints
                  ? `${data.checkpoints.physical + data.checkpoints.digital} (${data.checkpoints.digital} online)`
                  : "—"
                : null,
            ],
            ["Live leaderboards", data ? String(data.leaderboards.live) : null],
          ] as const
        ).map(([label, v]) => (
          <div key={label} className="rounded-lg border bg-card p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 text-lg font-semibold tabular-nums">
              {v ?? <Skeleton className="mt-1 h-6 w-16" />}
            </dd>
          </div>
        ))}
      </dl>
      <Games />
      <div className="grid items-start gap-3 lg:grid-cols-3">
        <Panel
          className="lg:col-span-2"
          title="Levels"
          action={
            <Button
              size="sm"
              variant="ghost"
              nativeButton={false}
              render={<Link href="/dashboard/gamification/levels" />}
            >
              Edit levels
            </Button>
          }
        >
          <Levels />
        </Panel>
        <Panel title="How XP is earned">
          <XpRules />
          <p className="mt-3 text-xs text-muted-foreground">
            XP only goes up and is separate from loyalty points, which people spend.
          </p>
        </Panel>
      </div>
      {/* Hunt checkpoints come with treasure hunts; the overview says when they're recorded. */}
      {data?.checkpoints !== null && (
        <Panel title="Checkpoints across all hunts">
          <Checkpoints />
        </Panel>
      )}
    </div>
  );
}
