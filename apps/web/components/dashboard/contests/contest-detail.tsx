"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, Check, Gavel, Minus, Pencil, Trophy } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  type ContestAction,
  useContest,
  useContestAction,
  useContestEntries,
  useModerateEntry,
  useScoreEntry,
} from "@/lib/dashboard/contest-queries";
import {
  ModerationInput,
  ScoreInput,
  type Contest,
  type ContestEntry,
  type ScoreInputParsed,
} from "@/lib/dashboard/contracts";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import { formatDate, relativeTime } from "@/lib/dashboard/format";
import { cn } from "@/lib/utils";
import { FieldError } from "../network/shared";
import { Panel } from "../overview/panels";
import { FilterSelect } from "../rewards/shared";
import { formatDateTime } from "../settings/audit-shared";
import { DemoBadge, EmptyState, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import {
  ContestStatusBadge,
  EntryArt,
  KIND_LABEL,
  ModerationBadge,
  dateLine,
  ordinal,
  prizeLabel,
} from "./shared";

type Tab = "entries" | "scoring" | "standings" | "setup";

/* ---------- Status actions ---------- */

function blockers(c: Contest): string[] {
  if (c.status !== "judging") return [];
  const out: string[] = [];
  if (c.stats.pending) out.push(`${c.stats.pending} entries still need moderating`);
  if (!c.stats.approved) out.push("There are no approved entries");
  else if (c.fullyScored < c.stats.approved)
    out.push(
      `Waiting on scores from ${c.judges
        .filter((j) => j.scored < c.stats.approved)
        .map((j) => `${j.isYou ? "you" : j.name} (${j.scored} of ${c.stats.approved})`)
        .join(", ")}`,
    );
  return out;
}

const CONFIRM: Record<ContestAction, { title: string; body: (c: Contest) => string; cta: string }> =
  {
    publish: {
      title: "Publish this contest?",
      body: (c) =>
        `Entries open on ${formatDate(c.entryOpensAt)}. After that, the criteria, judges and prizes can’t be changed, so judging stays fair.`,
      cta: "Publish",
    },
    close_entries: {
      title: "Close entries now?",
      body: (c) =>
        `Nobody can enter after this, even though entries were due to close on ${formatDate(c.entryClosesAt)}. Judges can finish scoring.`,
      cta: "Close entries",
    },
    publish_results: {
      title: "Publish the results?",
      body: (c) =>
        `Winners are announced and the linked rewards are given to the top ${c.prizes.length}. This can’t be undone.`,
      cta: "Publish results",
    },
  };

function StatusActions({ c }: { c: Contest }) {
  const can = useCanWrite("contests");
  const act = useContestAction();
  const [confirm, setConfirm] = useState<ContestAction | null>(null);
  const block = blockers(c);
  const action: ContestAction | null =
    c.status === "draft"
      ? "publish"
      : c.status === "open"
        ? "close_entries"
        : c.status === "judging"
          ? "publish_results"
          : null;
  const editable = c.status === "draft" || c.status === "scheduled";
  const reason = !can.allowed ? can.reason : block.length ? block.join(". ") + "." : undefined;

  return (
    <div className="flex flex-wrap gap-2">
      {editable &&
        (can.allowed ? (
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href={`/dashboard/contests/${c.id}/edit`} />}
          >
            <Pencil /> Edit
          </Button>
        ) : (
          <Button size="sm" variant="outline" disabled title={can.reason}>
            <Pencil /> Edit
          </Button>
        ))}
      {action && (
        <Button
          size="sm"
          variant={action === "close_entries" ? "outline" : "default"}
          disabled={!can.allowed || block.length > 0 || act.isPending}
          title={reason}
          onClick={() => setConfirm(action)}
        >
          {CONFIRM[action].cta}
        </Button>
      )}
      {confirm && (
        <Dialog open onOpenChange={(o) => !o && setConfirm(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{CONFIRM[confirm].title}</DialogTitle>
              <DialogDescription>{CONFIRM[confirm].body(c)}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
              <Button
                disabled={act.isPending}
                onClick={() =>
                  act.mutate({ id: c.id, action: confirm }, { onSuccess: () => setConfirm(null) })
                }
              >
                {act.isPending ? "Working…" : CONFIRM[confirm].cta}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

/* ---------- Entries and moderation ---------- */

function RejectDialog({ c, e, onClose }: { c: Contest; e: ContestEntry; onClose: () => void }) {
  const moderate = useModerateEntry();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ModerationInput>({
    resolver: zodResolver(ModerationInput),
    defaultValues: { decision: "rejected", reason: "" },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reject “{e.title}”?</DialogTitle>
          <DialogDescription>
            It won’t be judged. The entrant sees your reason, so keep it kind and specific.
          </DialogDescription>
        </DialogHeader>
        <form
          id="reject-entry"
          noValidate
          className="space-y-1.5"
          onSubmit={handleSubmit((input) =>
            moderate.mutate({ contestId: c.id, entryId: e.id, input }, { onSuccess: onClose }),
          )}
        >
          <Label htmlFor="reject-reason">Reason</Label>
          <Textarea
            id="reject-reason"
            rows={3}
            placeholder="e.g. The photo was taken before the festival started"
            {...register("reason")}
            aria-invalid={!!errors.reason}
          />
          <FieldError message={errors.reason?.message} />
        </form>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button
            type="submit"
            form="reject-entry"
            variant="destructive"
            disabled={moderate.isPending}
          >
            {moderate.isPending ? "Rejecting…" : "Reject entry"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EntryCard({
  c,
  e,
  now,
  onReject,
}: {
  c: Contest;
  e: ContestEntry;
  now: number;
  onReject: () => void;
}) {
  const can = useCanWrite("contests");
  const moderate = useModerateEntry();
  const locked = c.status === "published";
  return (
    <li className="flex flex-col gap-2 rounded-lg border bg-card p-3">
      <EntryArt entry={e} kind={c.kind} />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{e.title}</p>
          <p className="text-xs text-muted-foreground">
            {e.customer ? (
              <Link href={`/dashboard/customers/${e.customer.id}`} className="hover:underline">
                {e.customer.label}
              </Link>
            ) : (
              "Entrant hidden"
            )}{" "}
            · <span title={formatDateTime(e.submittedAt)}>{relativeTime(e.submittedAt, now)}</span>
          </p>
        </div>
        <ModerationBadge m={e.moderation} />
      </div>
      <p className="line-clamp-2 text-xs text-muted-foreground">{e.caption}</p>
      {e.rejectReason && (
        <p className="rounded-md bg-destructive/5 p-2 text-xs text-destructive">{e.rejectReason}</p>
      )}
      {e.moderation === "approved" && (
        <p className="text-xs text-muted-foreground">
          {e.total === null
            ? "Not scored yet"
            : `Score ${e.total} · ${ordinal(e.rank!)} so far · ${e.scores.length} of ${c.judges.length} judges`}
        </p>
      )}
      {e.moderation === "pending" && !locked && (
        <div className="mt-auto flex gap-2 pt-1">
          <Button
            size="sm"
            className="flex-1"
            disabled={!can.allowed || moderate.isPending}
            title={can.reason}
            onClick={() =>
              moderate.mutate({
                contestId: c.id,
                entryId: e.id,
                input: { decision: "approved", reason: "" },
              })
            }
          >
            <Check /> Approve
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="flex-1"
            disabled={!can.allowed}
            title={can.reason}
            onClick={onReject}
          >
            Reject
          </Button>
        </div>
      )}
    </li>
  );
}

type ModFilter = "all" | ContestEntry["moderation"];
const MOD_ITEMS: { value: ModFilter; label: string }[] = [
  { value: "all", label: "All entries" },
  { value: "pending", label: "Needs review" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
];

function EntriesTab({ c, entries, now }: { c: Contest; entries: ContestEntry[]; now: number }) {
  const [filter, setFilter] = useState<ModFilter>(c.stats.pending ? "pending" : "all");
  const [rejecting, setRejecting] = useState<ContestEntry | null>(null);
  const shown = entries
    .filter((e) => filter === "all" || e.moderation === filter)
    .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Check each entry follows the rules before it’s judged. Only approved entries are scored.
        </p>
        <FilterSelect
          label="Show"
          value={filter}
          onChange={(v) => setFilter(v as ModFilter)}
          items={MOD_ITEMS}
        />
      </div>
      {shown.length === 0 ? (
        <EmptyState className="py-12" title={entries.length ? "Nothing here" : "No entries yet"}>
          {entries.length
            ? filter === "pending"
              ? "Every entry has been moderated."
              : "No entries match this filter."
            : c.status === "draft" || c.status === "scheduled"
              ? "Entries arrive once the contest is published and open."
              : "Entries will appear here as people submit them."}
        </EmptyState>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {shown.map((e) => (
            <EntryCard key={e.id} c={c} e={e} now={now} onReject={() => setRejecting(e)} />
          ))}
        </ul>
      )}
      {rejecting && (
        <RejectDialog key={rejecting.id} c={c} e={rejecting} onClose={() => setRejecting(null)} />
      )}
    </div>
  );
}

/* ---------- Your scoring (blind) ---------- */

function weighted(c: Contest, scores: Record<string, unknown>) {
  return (
    Math.round(
      c.criteria.reduce(
        (a, k) => a + (Math.min(10, Math.max(0, Number(scores[k.id]) || 0)) / 10) * k.weight,
        0,
      ) * 10,
    ) / 10
  );
}

function ScoreDialog({
  c,
  e,
  number,
  onClose,
}: {
  c: Contest;
  e: ContestEntry;
  number: number;
  onClose: () => void;
}) {
  const score = useScoreEntry();
  const mine = e.scores.find((s) => s.judge.id === c.judges.find((j) => j.isYou)?.id);
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<ScoreInput, unknown, ScoreInputParsed>({
    resolver: zodResolver(ScoreInput),
    defaultValues: {
      scores: Object.fromEntries(c.criteria.map((k) => [k.id, mine?.scores[k.id] ?? 5])),
      note: mine?.note ?? "",
    },
  });
  const live = useWatch({ control, name: "scores" }) ?? {};
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            Entry {number}: {e.title}
          </DialogTitle>
          <DialogDescription>
            Score each criterion from 0 to 10. The entrant’s name is hidden from judges so scoring
            stays fair.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
          <EntryArt entry={e} kind={c.kind} />
          <p className="text-sm text-muted-foreground">{e.caption}</p>
        </div>
        <form
          id="score-entry"
          noValidate
          className="space-y-3"
          onSubmit={handleSubmit((input) =>
            score.mutate({ contestId: c.id, entryId: e.id, input }, { onSuccess: onClose }),
          )}
        >
          {c.criteria.map((k) => (
            <div key={k.id} className="grid grid-cols-[1fr_5rem] items-center gap-3">
              <Label htmlFor={`s-${k.id}`} className="block">
                <span className="block">
                  {k.name} <span className="text-xs text-muted-foreground">· {k.weight}%</span>
                </span>
                {k.description && (
                  <span className="block text-xs font-normal text-muted-foreground">
                    {k.description}
                  </span>
                )}
              </Label>
              <Input
                id={`s-${k.id}`}
                type="number"
                min={0}
                max={10}
                step={1}
                inputMode="numeric"
                {...register(`scores.${k.id}`)}
                aria-invalid={!!errors.scores?.[k.id]}
              />
              {errors.scores?.[k.id] && (
                <p className="col-span-2 text-xs text-destructive">
                  Use a whole number from 0 to 10
                </p>
              )}
            </div>
          ))}
          <div className="space-y-1.5">
            <Label htmlFor="s-note">Note for the other judges (optional)</Label>
            <Textarea id="s-note" rows={2} {...register("note")} aria-invalid={!!errors.note} />
            <FieldError message={errors.note?.message} />
          </div>
          <p className="text-sm">
            Your weighted score:{" "}
            <span className="font-semibold tabular-nums">{weighted(c, live)}</span>{" "}
            <span className="text-muted-foreground">of 100</span>
          </p>
        </form>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button type="submit" form="score-entry" disabled={score.isPending}>
            {score.isPending ? "Saving…" : mine ? "Update score" : "Save score"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ScoringTab({ c, entries }: { c: Contest; entries: ContestEntry[] }) {
  const me = c.judges.find((j) => j.isYou)!;
  const [open, setOpen] = useState<{ e: ContestEntry; n: number } | null>(null);
  // Fixed, neutral order so the entrant can't be guessed from position.
  const approved = entries
    .filter((e) => e.moderation === "approved")
    .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  const done = approved.filter((e) => e.scores.some((s) => s.judge.id === me.id)).length;
  const canScore = c.status === "open" || c.status === "judging";

  if (approved.length === 0)
    return (
      <EmptyState className="py-12" title="Nothing to score yet">
        Approved entries appear here for scoring.
      </EmptyState>
    );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">
          You’ve scored <span className="font-semibold tabular-nums">{done}</span> of{" "}
          {approved.length}.{" "}
          <span className="text-muted-foreground">
            {canScore
              ? `Finish by ${formatDate(c.judgingEndsAt)}.`
              : "Scoring is closed because results are published."}
          </span>
        </p>
        <div
          className="h-2 w-40 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label="Your scoring progress"
          aria-valuenow={done}
          aria-valuemax={approved.length}
        >
          <div
            className="h-full bg-primary"
            style={{ width: `${(done / approved.length) * 100}%` }}
          />
        </div>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {approved.map((e, i) => {
          const mine = e.scores.find((s) => s.judge.id === me.id);
          return (
            <li key={e.id} className="flex flex-col gap-2 rounded-lg border bg-card p-3">
              <EntryArt entry={e} kind={c.kind} />
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 text-sm">
                  <span className="text-xs text-muted-foreground">Entry {i + 1}</span>
                  <span className="block truncate font-medium">{e.title}</span>
                </p>
                {mine ? (
                  <span className="text-sm font-semibold tabular-nums">
                    {weighted(c, mine.scores)}
                  </span>
                ) : (
                  <span className="text-xs text-amber-700 dark:text-amber-300">To score</span>
                )}
              </div>
              <Button
                size="sm"
                variant={mine ? "outline" : "default"}
                className="mt-auto"
                disabled={!canScore}
                onClick={() => setOpen({ e, n: i + 1 })}
              >
                <Gavel /> {mine ? "Change score" : "Score"}
              </Button>
            </li>
          );
        })}
      </ul>
      {open && (
        <ScoreDialog
          key={open.e.id}
          c={c}
          e={open.e}
          number={open.n}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

/* ---------- Standings ---------- */

function StandingsTab({ c, entries }: { c: Contest; entries: ContestEntry[] }) {
  const approved = entries.filter((e) => e.moderation === "approved");
  const ranked = [...approved].sort(
    (a, b) =>
      (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.submittedAt.localeCompare(b.submittedAt),
  );
  const published = c.status === "published";
  return (
    <div className="grid items-start gap-3 lg:grid-cols-3">
      <Panel title={published ? "Final results" : "Standings so far"} className="lg:col-span-2">
        {ranked.length === 0 ? (
          <p className="text-sm text-muted-foreground">No approved entries yet.</p>
        ) : (
          <div className="-m-4 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Place</TableHead>
                  <TableHead>Entry</TableHead>
                  {c.judges.map((j) => (
                    <TableHead key={j.id} className="text-center text-xs">
                      {j.isYou ? "You" : j.name.split(" ")[0]}
                    </TableHead>
                  ))}
                  <TableHead className="pr-4 text-right">Score</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ranked.map((e) => {
                  const prize = e.rank ? c.prizes[e.rank - 1] : undefined;
                  return (
                    <TableRow key={e.id}>
                      <TableCell className="pl-4 tabular-nums">
                        {e.rank ? ordinal(e.rank) : "—"}
                      </TableCell>
                      <TableCell>
                        <span className="block text-sm">{e.title}</span>
                        <span className="block text-xs text-muted-foreground">
                          {e.customer?.label ?? "Entrant hidden"}
                          {prize && (
                            <>
                              {" · "}
                              <Trophy className="inline size-3" /> {prizeLabel(prize)}
                            </>
                          )}
                        </span>
                      </TableCell>
                      {c.judges.map((j) => (
                        <TableCell key={j.id} className="text-center">
                          {e.scores.some((s) => s.judge.id === j.id) ? (
                            <Check className="mx-auto size-3.5 text-primary" aria-label="Scored" />
                          ) : (
                            <Minus
                              className="mx-auto size-3.5 text-muted-foreground"
                              aria-label="Not scored"
                            />
                          )}
                        </TableCell>
                      ))}
                      <TableCell className="pr-4 text-right font-medium tabular-nums">
                        {e.total ?? "—"}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
        <p className="mt-4 text-xs text-muted-foreground">
          {published
            ? `Published ${formatDateTime(c.resultsPublishedAt!)}.`
            : "Provisional until every judge has scored every entry and results are published."}{" "}
          Scores are the average of each judge’s weighted total, out of 100. Ties go to the earlier
          entry.
        </p>
      </Panel>
      <Panel title="Judging progress">
        <ul className="space-y-3 text-sm">
          {c.judges.map((j) => {
            const n = approved.filter((e) => e.scores.some((s) => s.judge.id === j.id)).length;
            return (
              <li key={j.id}>
                <div className="flex justify-between gap-2">
                  <span>
                    {j.name}
                    {j.isYou && <span className="text-muted-foreground"> (you)</span>}
                  </span>
                  <span className="text-muted-foreground tabular-nums">
                    {n} of {approved.length}
                  </span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn("h-full", n === approved.length ? "bg-primary" : "bg-amber-500")}
                    style={{ width: `${approved.length ? (n / approved.length) * 100 : 0}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      </Panel>
    </div>
  );
}

/* ---------- Setup ---------- */

function SetupTab({ c }: { c: Contest }) {
  return (
    <div className="grid items-start gap-3 lg:grid-cols-2">
      <Panel title="Judging criteria">
        <ul className="space-y-2 text-sm">
          {c.criteria.map((k) => (
            <li key={k.id} className="flex items-start justify-between gap-3">
              <span>
                <span className="block">{k.name}</span>
                {k.description && (
                  <span className="block text-xs text-muted-foreground">{k.description}</span>
                )}
              </span>
              <span className="font-medium tabular-nums">{k.weight}%</span>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title="Prizes">
        <ol className="space-y-2 text-sm">
          {c.prizes.map((p) => (
            <li key={p.rank} className="flex items-start gap-3">
              <span className="w-8 shrink-0 font-medium tabular-nums">{ordinal(p.rank)}</span>
              {p.reward ? (
                <Link href={`/dashboard/rewards/${p.reward.id}`} className="hover:underline">
                  {p.reward.name}
                </Link>
              ) : (
                <span>
                  {p.label}{" "}
                  <span className="text-xs text-muted-foreground">(given by the organisers)</span>
                </span>
              )}
            </li>
          ))}
        </ol>
      </Panel>
      <Panel title="Judges">
        <ul className="space-y-1 text-sm">
          {c.judges.map((j) => (
            <li key={j.id}>
              <Link href={`/dashboard/team/${j.id}`} className="hover:underline">
                {j.name}
              </Link>
              {j.isYou && <span className="text-muted-foreground"> (you)</span>}
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title="Rules">
        <p className="text-sm whitespace-pre-line">
          {c.rules || <span className="text-muted-foreground">No rules written yet.</span>}
        </p>
        <p className="mt-3 text-xs text-muted-foreground">
          Up to {c.maxEntriesPerPerson} entr{c.maxEntriesPerPerson === 1 ? "y" : "ies"} per person.
        </p>
      </Panel>
    </div>
  );
}

/* ---------- Page ---------- */

function Detail({ c }: { c: Contest }) {
  const { demo } = useWorkspace();
  const [clock] = useState(() => Date.now());
  const now = demo ? DEMO_NOW : clock;
  const you = c.judges.some((j) => j.isYou);
  const hasEntries = c.status !== "draft" && c.status !== "scheduled";
  const entries = useContestEntries(c.id, hasEntries);
  const [tab, setTab] = useState<Tab>(
    you && c.status === "judging" ? "scoring" : hasEntries ? "entries" : "setup",
  );
  const block = blockers(c);

  const tabs: { value: Tab; label: string }[] = [
    {
      value: "entries",
      label: `Entries${c.stats.pending ? ` (${c.stats.pending} to review)` : ""}`,
    },
    ...(you ? [{ value: "scoring" as const, label: "Your scoring" }] : []),
    { value: "standings", label: c.status === "published" ? "Results" : "Standings" },
    { value: "setup", label: "Setup" },
  ];

  return (
    <div className="space-y-5">
      <Link
        href="/dashboard/contests"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> Contests
      </Link>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            {c.name} <ContestStatusBadge status={c.status} /> {demo && <DemoBadge />}
          </h1>
          <p className="text-sm text-muted-foreground">
            {KIND_LABEL[c.kind]} · {dateLine(c)}
          </p>
          {c.description && <p className="max-w-2xl text-sm">{c.description}</p>}
        </div>
        <StatusActions c={c} />
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {(
          [
            ["Entries", c.stats.entries],
            ["To review", c.stats.pending],
            ["Approved", c.stats.approved],
            ["Rejected", c.stats.rejected],
            ["Fully scored", c.stats.approved ? `${c.fullyScored} of ${c.stats.approved}` : "—"],
          ] as const
        ).map(([label, v]) => (
          <div key={label} className="rounded-lg border bg-card p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 text-lg font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>

      {c.status === "judging" && block.length > 0 && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm">
          Before results can be published: {block.join("; ")}.
        </p>
      )}
      {c.status === "scheduled" && (
        <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm">
          Published. Entries open on {formatDate(c.entryOpensAt)}; you can still edit it until then.
        </p>
      )}

      <div className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]">
        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
          <TabsList>
            {tabs.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>

      {tab === "setup" ? (
        <SetupTab c={c} />
      ) : !hasEntries ? (
        <EmptyState className="py-12" title="No entries yet">
          Entries arrive once the contest is published and open.
        </EmptyState>
      ) : entries.isPending ? (
        <Skeleton className="h-64" />
      ) : entries.error ? (
        <QueryErrorState
          error={entries.error}
          endpoint="GET /api/v1/contests/:id/entries"
          onRetry={() => entries.refetch()}
          className="py-12"
        />
      ) : tab === "entries" ? (
        <EntriesTab c={c} entries={entries.data} now={now} />
      ) : tab === "scoring" && you ? (
        <ScoringTab c={c} entries={entries.data} />
      ) : (
        <StandingsTab c={c} entries={entries.data} />
      )}
    </div>
  );
}

export function ContestDetail() {
  const { id } = useParams<{ id: string }>();
  const { data, error, isPending, refetch } = useContest(id);
  if (isPending) return <Skeleton className="h-96" />;
  if (error)
    return (
      <QueryErrorState
        error={error}
        endpoint="GET /api/v1/contests/:id"
        onRetry={() => refetch()}
        className="py-16"
      />
    );
  if (!data)
    return (
      <div className="space-y-5">
        <Link
          href="/dashboard/contests"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" /> Contests
        </Link>
        <StatePanel icon={<Trophy />} title="Contest not found" className="py-16">
          It may have been deleted, or it belongs to another organisation.
        </StatePanel>
      </div>
    );
  return <Detail key={data.id} c={data} />;
}
