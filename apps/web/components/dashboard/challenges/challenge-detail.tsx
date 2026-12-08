"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import {
  ArrowLeft,
  Check,
  Eye,
  EyeOff,
  ListChecks,
  Pause,
  Pencil,
  Play,
  Square,
} from "lucide-react";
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
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  type ChallengeAction,
  useChallenge,
  useChallengeAction,
  useChallengeResults,
} from "@/lib/dashboard/challenge-queries";
import type { Challenge, ChallengeResults } from "@/lib/dashboard/contracts";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import { formatDate, formatNumber, relativeTime } from "@/lib/dashboard/format";
import { cn } from "@/lib/utils";
import { Panel } from "../overview/panels";
import { formatDateTime } from "../settings/audit-shared";
import { DemoBadge, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import { ChallengeStatusBadge, KIND, REPEAT_LABEL, goalLine, prizeLine } from "./shared";

const n = (v: number | null) => (v === null ? "—" : formatNumber(v));

/* ---------- Actions ---------- */

const ACTIONS: Record<
  ChallengeAction,
  { label: string; icon: typeof Play; confirm?: (c: Challenge, today: string) => string }
> = {
  activate: {
    label: "Start",
    icon: Play,
    confirm: (c, today) =>
      c.startsAt && c.startsAt > today
        ? `It goes live on ${formatDate(c.startsAt)}.`
        : "It goes live now and people can complete it straight away.",
  },
  pause: { label: "Pause", icon: Pause },
  resume: { label: "Resume", icon: Play },
  end: {
    label: "End",
    icon: Square,
    confirm: () =>
      "Nobody can complete it after this, and it can’t be restarted. Points and rewards already given are kept.",
  },
};

function available(c: Challenge): ChallengeAction[] {
  switch (c.status) {
    case "draft":
      return ["activate"];
    case "scheduled":
      return ["pause", "end"];
    case "active":
      return ["pause", "end"];
    case "paused":
      return ["resume", "end"];
    default:
      return [];
  }
}

function Actions({ c, today }: { c: Challenge; today: string }) {
  const can = useCanWrite("challenges");
  const act = useChallengeAction();
  const [confirm, setConfirm] = useState<ChallengeAction | null>(null);
  const editable = c.status === "draft" || c.status === "scheduled" || c.status === "paused";
  const run = (a: ChallengeAction) =>
    act.mutate({ id: c.id, action: a }, { onSuccess: () => setConfirm(null) });

  return (
    <div className="flex flex-wrap gap-2">
      {editable &&
        (can.allowed ? (
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href={`/dashboard/challenges/${c.id}/edit`} />}
          >
            <Pencil /> Edit
          </Button>
        ) : (
          <Button size="sm" variant="outline" disabled title={can.reason}>
            <Pencil /> Edit
          </Button>
        ))}
      {available(c).map((a) => {
        const A = ACTIONS[a];
        return (
          <Button
            key={a}
            size="sm"
            variant={a === "activate" || a === "resume" ? "default" : "outline"}
            disabled={!can.allowed || act.isPending}
            title={can.reason}
            onClick={() => (A.confirm ? setConfirm(a) : run(a))}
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
                {ACTIONS[confirm].label} {c.name}?
              </DialogTitle>
              <DialogDescription>{ACTIONS[confirm].confirm!(c, today)}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
              <Button
                variant={confirm === "end" ? "destructive" : "default"}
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

/* ---------- Results ---------- */

function Bar({ value, tone = "bg-primary" }: { value: number; tone?: string }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
      <div className={cn("h-full", tone)} style={{ width: `${Math.round(value * 100)}%` }} />
    </div>
  );
}

function Results({ c, r }: { c: Challenge; r: ChallengeResults }) {
  if (r.questions) {
    const hardest = [...r.questions].sort((a, b) => a.correctRate - b.correctRate)[0];
    return (
      <>
        <ul className="space-y-3 text-sm">
          {r.questions.map((x, i) => (
            <li key={x.id}>
              <div className="flex justify-between gap-3">
                <span>
                  {i + 1}. {x.prompt}
                </span>
                <span className="shrink-0 tabular-nums">{Math.round(x.correctRate * 100)}%</span>
              </div>
              <Bar
                value={x.correctRate}
                tone={x.correctRate < 0.5 ? "bg-amber-500" : "bg-primary"}
              />
            </li>
          ))}
        </ul>
        {hardest && hardest.attempts > 0 && hardest.correctRate < 0.5 && (
          <p className="mt-3 text-xs text-muted-foreground">
            Fewer than half get question {r.questions.indexOf(hardest) + 1} right. Check it’s clear,
            or keep it as the hard one.
          </p>
        )}
        <p className="mt-3 text-xs text-muted-foreground">
          Share of attempts that got each one right.
        </p>
      </>
    );
  }
  if (r.progress) {
    const top = r.progress[0]?.people || 1;
    return (
      <>
        <ul className="space-y-3 text-sm">
          {r.progress.map((p) => (
            <li key={p.step}>
              <div className="flex justify-between gap-3">
                <span>
                  {p.step} visit{p.step === 1 ? "" : "s"}
                </span>
                <span className="tabular-nums">{formatNumber(p.people)}</span>
              </div>
              <Bar value={p.people / top} />
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted-foreground">
          People who reached each number of verified visits.
        </p>
      </>
    );
  }
  if (r.wrongGuesses !== null) {
    if (!c.stats.started) return <p className="text-sm text-muted-foreground">No guesses yet.</p>;
    const per = c.stats.started ? r.wrongGuesses / c.stats.started : 0;
    return (
      <div className="space-y-2 text-sm">
        <p>
          <span className="text-2xl font-semibold tabular-nums">
            {formatNumber(r.wrongGuesses)}
          </span>{" "}
          wrong guesses, about {per.toFixed(1)} per person who tried.
        </p>
        <p className="text-xs text-muted-foreground">
          A sudden run of right answers with no wrong guesses before them usually means the code is
          being shared. Change it by ending this challenge and starting a new one.
        </p>
      </div>
    );
  }
  return null;
}

/* ---------- Setup ---------- */

function Setup({ c }: { c: Challenge }) {
  const [reveal, setReveal] = useState(false);
  const g = c.goal;
  return (
    <div className="space-y-4 text-sm">
      <dl className="space-y-2">
        <div>
          <dt className="text-xs text-muted-foreground">Goal</dt>
          <dd>{goalLine(c)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Gives</dt>
          <dd>
            {c.points ? `${formatNumber(c.points)} points` : null}
            {c.points && c.reward ? " and " : null}
            {c.reward && (
              <Link href={`/dashboard/rewards/${c.reward.id}`} className="hover:underline">
                {c.reward.name}
              </Link>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">How often</dt>
          <dd>{REPEAT_LABEL[c.repeat]}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Dates</dt>
          <dd>
            {c.startsAt ? formatDate(c.startsAt) : "Any time"} –{" "}
            {c.endsAt ? formatDate(c.endsAt) : "until ended"}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Businesses</dt>
          <dd>
            {c.businesses.length
              ? c.businesses.map((b, i) => (
                  <span key={b.id}>
                    {i > 0 && ", "}
                    <Link href={`/dashboard/businesses/${b.id}`} className="hover:underline">
                      {b.name}
                    </Link>
                  </span>
                ))
              : "All participating businesses"}
          </dd>
        </div>
      </dl>
      {g.kind === "secret_code" && (
        <div className="rounded-md border p-3">
          <p className="text-xs text-muted-foreground">Code</p>
          <div className="flex items-center justify-between gap-2">
            <code className="font-mono text-base">
              {reveal ? g.code : "•".repeat(g.code.length)}
            </code>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={reveal ? "Hide code" : "Show code"}
              onClick={() => setReveal((v) => !v)}
            >
              {reveal ? <EyeOff /> : <Eye />}
            </Button>
          </div>
          {g.hint && <p className="mt-1 text-xs text-muted-foreground">Hint: {g.hint}</p>}
        </div>
      )}
      {g.kind === "quiz" && (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Questions, with the right answer ticked. Only organisers see this.
          </p>
          <ol className="space-y-3">
            {g.questions.map((q, i) => (
              <li key={q.id}>
                <p>
                  {i + 1}. {q.prompt}
                </p>
                <ul className="mt-1 space-y-0.5 pl-4 text-xs">
                  {q.options.map((o, k) => (
                    <li
                      key={k}
                      className={cn(
                        "flex items-center gap-1",
                        k === q.correct ? "font-medium text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {k === q.correct ? (
                        <Check className="size-3 text-primary" aria-label="Right answer" />
                      ) : (
                        <span className="w-3" />
                      )}
                      {o}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

/* ---------- Page ---------- */

function Detail({ c }: { c: Challenge }) {
  const { demo } = useWorkspace();
  const [clock] = useState(() => Date.now());
  const now = demo ? DEMO_NOW : clock;
  const live = c.stats.started !== null;
  const results = useChallengeResults(c.id, live);
  const K = KIND[c.goal.kind];
  const rate =
    c.repeat === "once" && c.stats.started && c.stats.completions !== null
      ? `${Math.round((c.stats.completions / c.stats.started) * 100)}%`
      : "—";

  return (
    <div className="space-y-5">
      <Link
        href="/dashboard/challenges"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> Challenges
      </Link>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            {c.name} <ChallengeStatusBadge status={c.status} /> {demo && <DemoBadge />}
          </h1>
          <p className="flex items-center gap-1 text-sm text-muted-foreground">
            <K.icon className="size-3.5" /> {K.label} · {prizeLine(c)}
          </p>
          {c.description && <p className="max-w-2xl text-sm">{c.description}</p>}
        </div>
        <Actions c={c} today={new Date(now).toISOString().slice(0, 10)} />
      </div>
      {c.status === "paused" && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm">
          Paused. People can see it but can’t complete it until you resume it.
        </p>
      )}

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(
          [
            ["Started", n(c.stats.started)],
            [c.repeat === "once" ? "Completed" : "Completions", n(c.stats.completions)],
            ["Completion rate", c.repeat === "once" ? rate : "Repeats"],
            ["Points given", n(c.stats.pointsAwarded)],
          ] as const
        ).map(([label, v]) => (
          <div key={label} className="rounded-lg border bg-card p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 text-lg font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>

      <div className="grid items-start gap-3 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <Panel
            title={
              c.goal.kind === "quiz"
                ? "Question results"
                : c.goal.kind === "visits"
                  ? "Progress towards the goal"
                  : "Code guesses"
            }
          >
            {!live ? (
              <p className="text-sm text-muted-foreground">
                Results appear once the challenge has started.
              </p>
            ) : results.isPending ? (
              <Skeleton className="h-40" />
            ) : results.error ? (
              <QueryErrorState
                error={results.error}
                endpoint="GET /api/v1/challenges/:id/results"
                onRetry={() => results.refetch()}
                className="py-8"
              />
            ) : (
              <Results c={c} r={results.data} />
            )}
          </Panel>
          <Panel title="Recent completions">
            {!live || results.isPending || results.error ? (
              <p className="text-sm text-muted-foreground">{live ? "Loading…" : "Nobody yet."}</p>
            ) : results.data.recent.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nobody has completed it yet.</p>
            ) : (
              <ul className="divide-y text-sm">
                {results.data.recent.map((x) => (
                  <li
                    key={x.id}
                    className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
                  >
                    <span className="min-w-0">
                      <Link
                        href={`/dashboard/customers/${x.customer.id}`}
                        className="font-medium hover:underline"
                      >
                        {x.customer.label}
                      </Link>{" "}
                      <span className="text-muted-foreground">· {x.detail}</span>
                    </span>
                    <span
                      className="shrink-0 text-xs text-muted-foreground"
                      title={formatDateTime(x.at)}
                    >
                      {relativeTime(x.at, now)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
        <Panel title="Setup">
          <Setup c={c} />
        </Panel>
      </div>
    </div>
  );
}

export function ChallengeDetail() {
  const { id } = useParams<{ id: string }>();
  const { data, error, isPending, refetch } = useChallenge(id);
  if (isPending) return <Skeleton className="h-96" />;
  if (error)
    return (
      <QueryErrorState
        error={error}
        endpoint="GET /api/v1/challenges/:id"
        onRetry={() => refetch()}
        className="py-16"
      />
    );
  if (!data)
    return (
      <div className="space-y-5">
        <Link
          href="/dashboard/challenges"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" /> Challenges
        </Link>
        <StatePanel icon={<ListChecks />} title="Challenge not found" className="py-16">
          It may have been deleted, or it belongs to another organisation.
        </StatePanel>
      </div>
    );
  return <Detail key={data.id} c={data} />;
}
