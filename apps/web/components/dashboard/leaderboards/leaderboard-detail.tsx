"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, Lock, Medal, Pencil, Play, Square, Trash2, Trophy } from "lucide-react";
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
import { Switch } from "@/components/ui/switch";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import type { Leaderboard, LeaderboardStandings } from "@/lib/dashboard/contracts";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import { formatNumber, relativeTime } from "@/lib/dashboard/format";
import {
  type LeaderboardAction,
  useLeaderboard,
  useLeaderboardAction,
  useStandings,
} from "@/lib/dashboard/leaderboard-queries";
import { cn } from "@/lib/utils";
import { Panel } from "../overview/panels";
import { formatDateTime } from "../settings/audit-shared";
import { DemoBadge, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import {
  DISPLAY,
  LeaderboardStatusBadge,
  SOURCE,
  VISIBILITY,
  periodLine,
  placeLabel,
  sourceLine,
} from "./shared";

/* ---------- Actions ---------- */

const ACTIONS: Record<
  LeaderboardAction,
  { label: string; icon: typeof Play; confirm: (b: Leaderboard) => string }
> = {
  publish: {
    label: "Publish",
    icon: Play,
    confirm: (b) =>
      b.visibility === "staff"
        ? "It starts ranking now. Only staff can see it."
        : `It starts ranking now and ${b.visibility === "public" ? "anyone with the link" : "signed-in players"} can see it. What it ranks and its dates are locked once it’s live.`,
  },
  close: {
    label: "Close",
    icon: Square,
    confirm: (b) =>
      `The standings freeze as they are now and it can’t reopen.${
        b.prizes.length ? " The people in prize places when it closes are the winners." : ""
      }`,
  },
  delete: {
    label: "Delete",
    icon: Trash2,
    confirm: () => "The draft is removed. Nobody has seen it, so nothing else changes.",
  },
};

function Actions({ b }: { b: Leaderboard }) {
  const router = useRouter();
  const can = useCanWrite("leaderboards");
  const act = useLeaderboardAction();
  const [confirm, setConfirm] = useState<LeaderboardAction | null>(null);
  const available: LeaderboardAction[] =
    b.status === "draft" ? ["publish", "delete"] : b.status === "live" ? ["close"] : [];
  const run = (a: LeaderboardAction) =>
    act.mutate(
      { id: b.id, action: a },
      {
        onSuccess: () => {
          setConfirm(null);
          if (a === "delete") router.push("/dashboard/leaderboards");
        },
      },
    );

  return (
    <div className="flex flex-wrap gap-2">
      {b.status !== "closed" &&
        (can.allowed ? (
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href={`/dashboard/leaderboards/${b.id}/edit`} />}
          >
            <Pencil /> Edit
          </Button>
        ) : (
          <Button size="sm" variant="outline" disabled title={can.reason}>
            <Pencil /> Edit
          </Button>
        ))}
      {available.map((a) => {
        const A = ACTIONS[a];
        return (
          <Button
            key={a}
            size="sm"
            variant={a === "publish" ? "default" : "outline"}
            disabled={!can.allowed || act.isPending}
            title={can.reason}
            onClick={() => setConfirm(a)}
          >
            <A.icon /> {A.label}
          </Button>
        );
      })}
      {confirm && (
        <Dialog open onOpenChange={(o) => !o && setConfirm(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>
                {ACTIONS[confirm].label} {b.name}?
              </DialogTitle>
              <DialogDescription>{ACTIONS[confirm].confirm(b)}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
              <Button
                variant={confirm === "publish" ? "default" : "destructive"}
                disabled={act.isPending}
                onClick={() => run(confirm)}
              >
                {act.isPending ? "Working…" : ACTIONS[confirm].label}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

/* ---------- Standings ---------- */

const MEDAL = ["text-amber-500", "text-slate-400", "text-orange-700 dark:text-orange-400"];

function StandingsTable({
  b,
  s,
  showCustomers,
}: {
  b: Leaderboard;
  s: LeaderboardStandings;
  showCustomers: boolean;
}) {
  if (s.rows.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        {b.source.kind === "hunt"
          ? "Nobody is playing this hunt yet. Players appear once it starts."
          : "Nobody has scored in this period yet."}
      </p>
    );
  return (
    <div className="-mx-4 overflow-x-auto">
      <table className="w-full min-w-[34rem] text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            <th className="px-4 pb-2 font-normal">Place</th>
            <th className="px-2 pb-2 font-normal">Player</th>
            {showCustomers && <th className="px-2 pb-2 font-normal">Customer</th>}
            <th className="px-2 pb-2 text-right font-normal">{s.scoreLabel}</th>
            <th className="px-4 pb-2 font-normal">Prize</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {s.rows.map((r, i) => (
            <tr key={i} className={cn(r.prize && "bg-primary/[0.03]")}>
              <td className="px-4 py-2 tabular-nums">
                <span className="inline-flex items-center gap-1 font-medium">
                  {r.rank <= 3 ? (
                    <Medal className={cn("size-3.5", MEDAL[r.rank - 1])} aria-hidden />
                  ) : (
                    <span className="w-3.5" />
                  )}
                  {r.rank}
                </span>
              </td>
              <td className="px-2 py-2">
                <span className="font-medium">{r.player}</span>
                <span className="block text-xs text-muted-foreground">{r.detail}</span>
              </td>
              {showCustomers && (
                <td className="px-2 py-2">
                  {r.customer ? (
                    <Link
                      href={`/dashboard/customers/${r.customer.id}`}
                      className="hover:underline"
                    >
                      {r.customer.label}
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
              )}
              <td className="px-2 py-2 text-right font-medium tabular-nums">
                {formatNumber(r.score)}
              </td>
              <td className="px-4 py-2 text-xs">
                {r.prize ? (
                  <Link href={`/dashboard/rewards/${r.prize.id}`} className="hover:underline">
                    {r.prize.name}
                  </Link>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Rules({ b }: { b: Leaderboard }) {
  const S = SOURCE[b.source.kind];
  const src = b.source;
  return (
    <dl className="space-y-2 text-sm">
      <div>
        <dt className="text-xs text-muted-foreground">Ranks</dt>
        <dd className="flex items-center gap-1">
          <S.icon className="size-3.5 shrink-0" /> {S.label}
        </dd>
        <dd className="text-xs text-muted-foreground">
          {src.kind === "hunt" ? (
            <>
              <Link href={`/dashboard/treasure-hunts/${src.hunt.id}`} className="hover:underline">
                {src.hunt.name}
              </Link>{" "}
              · {sourceLine(b).split(" · ")[1]}
            </>
          ) : src.kind === "challenges" && src.challenges.length > 0 ? (
            src.challenges.map((c, i) => (
              <span key={c.id}>
                {i > 0 && ", "}
                <Link href={`/dashboard/challenges/${c.id}`} className="hover:underline">
                  {c.name}
                </Link>
              </span>
            ))
          ) : (
            sourceLine(b)
          )}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Period</dt>
        <dd>{periodLine(b)}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Who can see it</dt>
        <dd>{VISIBILITY[b.visibility].label}</dd>
        <dd className="text-xs text-muted-foreground">{VISIBILITY[b.visibility].help}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Names shown</dt>
        <dd>{DISPLAY[b.display].label}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Places shown</dt>
        <dd>Top {b.size}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Ties</dt>
        <dd>
          {src.kind === "hunt" && src.rankBy === "fastest"
            ? "Earlier finish ranks higher"
            : "Whoever reached the score first ranks higher"}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Prizes</dt>
        {b.prizes.length === 0 ? (
          <dd>None</dd>
        ) : (
          b.prizes.map((p) => (
            <dd key={p.fromRank} className="flex gap-2">
              <span className="w-12 shrink-0 tabular-nums text-muted-foreground">
                {placeLabel(p.fromRank, p.toRank)}
              </span>
              <Link href={`/dashboard/rewards/${p.reward.id}`} className="hover:underline">
                {p.reward.name}
              </Link>
            </dd>
          ))
        )}
      </div>
    </dl>
  );
}

/* ---------- Page ---------- */

function Detail({ b }: { b: Leaderboard }) {
  const { demo, viewer } = useWorkspace();
  const [clock] = useState(() => Date.now());
  const now = demo ? DEMO_NOW : clock;
  const standings = useStandings(b.id, true);
  const canSeeCustomers = !viewer.permissions || viewer.permissions.includes("customers.read");
  const [showCustomers, setShowCustomers] = useState(false);
  const s = standings.data;
  const prizePlaces = b.prizes.reduce((a, p) => a + p.toRank - p.fromRank + 1, 0);

  return (
    <div className="space-y-5">
      <Link
        href="/dashboard/leaderboards"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> Leaderboards
      </Link>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            {b.name} <LeaderboardStatusBadge status={b.status} /> {demo && <DemoBadge />}
          </h1>
          <p className="text-sm text-muted-foreground">
            {SOURCE[b.source.kind].label} · {sourceLine(b)} · {periodLine(b)}
          </p>
          {b.description && <p className="max-w-2xl text-sm">{b.description}</p>}
        </div>
        <Actions b={b} />
      </div>
      {b.status === "draft" && (
        <p className="rounded-lg border border-sky-500/30 bg-sky-500/5 px-3 py-2 text-sm">
          Draft. This is a preview of how it ranks today; players can’t see it until you publish it.
        </p>
      )}
      {b.status === "closed" && b.closedAt && (
        <p className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
          <Lock className="size-3.5 shrink-0" /> Closed {formatDateTime(b.closedAt)}. These are the
          final standings and they won’t change.
        </p>
      )}

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(
          [
            ["Players", b.stats.players === null ? "—" : formatNumber(b.stats.players)],
            ["Places shown", `Top ${b.size}`],
            ["Prize places", prizePlaces ? String(prizePlaces) : "None"],
            ["Who can see it", VISIBILITY[b.visibility].label],
          ] as const
        ).map(([label, v]) => (
          <div key={label} className="rounded-lg border bg-card p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 text-lg font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>

      <div className="grid items-start gap-3 lg:grid-cols-3">
        <Panel
          className="lg:col-span-2"
          title={b.status === "closed" ? "Final standings" : "Standings"}
          action={
            canSeeCustomers ? (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                Show customers
                <Switch
                  size="sm"
                  checked={showCustomers}
                  onCheckedChange={setShowCustomers}
                  aria-label="Show which customer each player is"
                />
              </label>
            ) : null
          }
        >
          {standings.isPending ? (
            <Skeleton className="h-64" />
          ) : standings.error ? (
            <QueryErrorState
              error={standings.error}
              endpoint="GET /api/v1/leaderboards/:id/standings"
              onRetry={() => standings.refetch()}
              className="py-8"
            />
          ) : (
            <>
              <StandingsTable b={b} s={s!} showCustomers={showCustomers && canSeeCustomers} />
              <p className="mt-3 text-xs text-muted-foreground">
                {b.status === "closed"
                  ? `Frozen ${formatDateTime(s!.asOf)}.`
                  : `Ranked ${relativeTime(s!.asOf, now)} from verified activity only.`}{" "}
                {showCustomers && canSeeCustomers
                  ? "Customer names are for staff; players only see the Player column."
                  : `Players see the ${DISPLAY[b.display].label.toLowerCase()} shown here.`}
              </p>
            </>
          )}
        </Panel>
        <Panel title="Rules">
          <Rules b={b} />
        </Panel>
      </div>
    </div>
  );
}

export function LeaderboardDetail() {
  const { id } = useParams<{ id: string }>();
  const { data, error, isPending, refetch } = useLeaderboard(id);
  if (isPending) return <Skeleton className="h-96" />;
  if (error)
    return (
      <QueryErrorState
        error={error}
        endpoint="GET /api/v1/leaderboards/:id"
        onRetry={() => refetch()}
        className="py-16"
      />
    );
  if (!data)
    return (
      <div className="space-y-5">
        <Link
          href="/dashboard/leaderboards"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" /> Leaderboards
        </Link>
        <StatePanel icon={<Trophy />} title="Leaderboard not found" className="py-16">
          It may have been deleted, or it belongs to another organisation.
        </StatePanel>
      </div>
    );
  return <Detail key={data.id} b={data} />;
}
