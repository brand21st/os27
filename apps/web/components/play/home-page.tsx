"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Circle, Clock, Flag, Gift, Hourglass, MapPin, ScanLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { JoinInput, type PlayCampaign, type PlayerState } from "@/lib/play/contracts";
import { isDemoSlug } from "@/lib/play/demo-play";
import { LIVE_REASON, useJoin, useLeave } from "@/lib/play/play-queries";
import { cn } from "@/lib/utils";
import { Card, PlayGate, dateText } from "./shell";

function GameIntro({ g }: { g: PlayCampaign }) {
  return (
    <Card className="space-y-2">
      <h1 className="text-lg leading-tight font-semibold">{g.name}</h1>
      <p className="text-sm text-muted-foreground">{g.description}</p>
      <ul className="space-y-1 pt-1 text-xs text-muted-foreground">
        {g.startsAt && (
          <li className="flex items-center gap-1.5">
            <Clock className="size-3.5" /> {dateText(g.startsAt)}
            {g.endsAt && ` – ${dateText(g.endsAt)}`}
          </li>
        )}
        <li className="flex items-center gap-1.5">
          <Flag className="size-3.5" /> Find {g.required} of {g.checkpoints.length} checkpoints
          {g.order === "sequential" && ", in order"}
          {g.completionBonus > 0 && ` · ${g.completionBonus} bonus points for finishing`}
        </li>
        {g.reward && (
          <li className="flex items-center gap-1.5">
            <Gift className="size-3.5" /> {g.reward.description} (after {g.reward.minCheckpoints})
          </li>
        )}
      </ul>
    </Card>
  );
}

function JoinForm({ slug }: { slug: string }) {
  const demo = isDemoSlug(slug);
  const join = useJoin(slug);
  const [nickname, setNickname] = useState("");
  const [rules, setRules] = useState(false);
  const [offers, setOffers] = useState(false);
  const [tried, setTried] = useState(false);
  const parsed = JoinInput.safeParse({ nickname, acceptRules: rules, offers });
  const issue = (path: string) =>
    tried && !parsed.success
      ? parsed.error.issues.find((i) => i.path[0] === path)?.message
      : undefined;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!parsed.success || !demo) return;
    join.mutate(parsed.data, {
      onSuccess: (s) => toast.success(`You’re in, ${s.nickname}!`),
      onError: (err) => toast.error(err.message),
    });
  };
  const nickErr = issue("nickname");
  const rulesErr = issue("acceptRules");
  return (
    <Card>
      <form onSubmit={submit} noValidate className="space-y-4">
        <h2 className="text-base font-semibold">Join the game</h2>
        <div className="space-y-1.5">
          <Label htmlFor="nickname">Nickname</Label>
          <Input
            id="nickname"
            autoComplete="nickname"
            maxLength={20}
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            aria-invalid={!!nickErr}
            aria-describedby="nickname-help"
          />
          <p
            id="nickname-help"
            className={cn("text-xs", nickErr ? "text-destructive" : "text-muted-foreground")}
          >
            {nickErr ?? "Shown on the leaderboard instead of your name."}
          </p>
        </div>
        <div className="space-y-3">
          <label className="flex items-start gap-2.5 text-sm">
            <Checkbox
              checked={rules}
              onCheckedChange={setRules}
              aria-invalid={!!rulesErr}
              className="mt-0.5"
            />
            <span>
              I accept the game rules and the organiser’s privacy notice.
              {rulesErr && <span className="block text-xs text-destructive">{rulesErr}</span>}
            </span>
          </label>
          <label className="flex items-start gap-2.5 text-sm">
            <Checkbox checked={offers} onCheckedChange={setOffers} className="mt-0.5" />
            <span>
              Send me offers from the organiser and its partners.{" "}
              <span className="text-xs text-muted-foreground">
                Optional. You can play either way and change this later.
              </span>
            </span>
          </label>
        </div>
        <Button
          type="submit"
          className="w-full"
          disabled={!demo || join.isPending}
          title={demo ? undefined : LIVE_REASON}
        >
          {join.isPending ? "Joining…" : "Start playing"}
        </Button>
        {!demo && <p className="text-center text-xs text-muted-foreground">{LIVE_REASON}</p>}
      </form>
    </Card>
  );
}

export function CheckpointList({ g, me }: { g: PlayCampaign; me: PlayerState }) {
  const nextId =
    g.order === "sequential"
      ? g.checkpoints.find((c) => !me.found.some((f) => f.checkpointId === c.id))?.id
      : undefined;
  return (
    <ol className="divide-y">
      {g.checkpoints.map((c) => {
        const found = me.found.find((f) => f.checkpointId === c.id);
        const pending = me.pending.find((p) => p.checkpointId === c.id);
        const locked = g.order === "sequential" && !found && c.id !== nextId;
        return (
          <li key={c.id} className={cn("flex gap-3 py-3", locked && "opacity-60")}>
            {found ? (
              <CheckCircle2
                className="mt-0.5 size-5 shrink-0 text-emerald-600"
                aria-label="Found"
              />
            ) : pending?.status === "pending" ? (
              <Hourglass
                className="mt-0.5 size-5 shrink-0 text-amber-600"
                aria-label="Waiting for staff"
              />
            ) : (
              <Circle
                className="mt-0.5 size-5 shrink-0 text-muted-foreground"
                aria-label="Not found yet"
              />
            )}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">
                {c.number}. {c.name}
                <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                  {c.points} pts
                </span>
              </p>
              <p className="text-xs text-muted-foreground">
                {locked ? "Find the earlier checkpoints first." : c.clue}
              </p>
              {c.location && !found && !locked && (
                <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                  <MapPin className="size-3" /> {c.location.name}
                </p>
              )}
              {pending?.status === "rejected" && (
                <p className="mt-1 text-xs text-destructive">
                  Staff couldn’t confirm this: {pending.reason ?? "no reason given"}. You can ask
                  again.
                </p>
              )}
            </div>
            {!found && !locked && (
              <Button
                size="sm"
                variant="outline"
                nativeButton={false}
                render={<Link href={`/play/${g.slug}/scan?cp=${c.id}`} />}
              >
                {pending?.status === "pending" ? "Code" : "Verify"}
              </Button>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function Progress_({ g, me, slug }: { g: PlayCampaign; me: PlayerState; slug: string }) {
  const leave = useLeave(slug);
  const demo = isDemoSlug(slug);
  const waiting = me.pending.filter((p) => p.status === "pending");
  const pct = Math.min(100, Math.round((me.found.length / g.required) * 100));
  return (
    <div className="space-y-3">
      <Card className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h1 className="text-base font-semibold">Hi {me.nickname}</h1>
          {me.rank && (
            <Link
              href={`/play/${slug}/leaderboard`}
              className="text-xs text-muted-foreground hover:underline"
            >
              Rank #{me.rank}
            </Link>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2 text-center">
          <div className="rounded-lg bg-muted/60 p-2">
            <p className="text-2xl font-semibold tabular-nums">{me.points}</p>
            <p className="text-xs text-muted-foreground">points</p>
          </div>
          <div className="rounded-lg bg-muted/60 p-2">
            <p className="text-2xl font-semibold tabular-nums">
              {me.found.length}/{g.required}
            </p>
            <p className="text-xs text-muted-foreground">checkpoints</p>
          </div>
        </div>
        <Progress value={pct} aria-label="Progress to finish" />
        {me.finishedAt ? (
          <p className="text-sm font-medium text-emerald-700 dark:text-emerald-400">
            You finished the hunt
            {g.completionBonus > 0 && ` and earned ${g.completionBonus} bonus points`}!
          </p>
        ) : g.status === "ended" ? (
          <p className="text-sm text-muted-foreground">
            This game has ended. No more points can be earned.
          </p>
        ) : (
          <Button
            className="w-full"
            nativeButton={false}
            render={<Link href={`/play/${slug}/scan`} />}
          >
            <ScanLine /> Verify a checkpoint
          </Button>
        )}
        {g.reward && me.found.length >= g.reward.minCheckpoints && !me.claim && (
          <Button
            variant="outline"
            className="w-full"
            nativeButton={false}
            render={<Link href={`/play/${slug}/rewards`} />}
          >
            <Gift /> Your reward is ready to claim
          </Button>
        )}
      </Card>
      {waiting.length > 0 && (
        <Card className="border-amber-500/40 bg-amber-500/5 text-sm">
          {waiting.map((p) => (
            <p key={p.requestId}>
              Waiting for staff to confirm{" "}
              {g.checkpoints.find((c) => c.id === p.checkpointId)?.name}. Show them code{" "}
              <strong className="font-mono tracking-wider">{p.code}</strong>.
            </p>
          ))}
        </Card>
      )}
      <Card className="py-1">
        <CheckpointList g={g} me={me} />
      </Card>
      {demo && (
        <p className="text-center">
          <Button
            variant="link"
            size="sm"
            className="text-muted-foreground"
            disabled={leave.isPending}
            onClick={() => leave.mutate(undefined, { onSuccess: () => toast("Progress cleared.") })}
          >
            Start over (demo)
          </Button>
        </p>
      )}
    </div>
  );
}

export function PlayHomePage() {
  return (
    <PlayGate>
      {(g, me, slug) =>
        me ? (
          <Progress_ g={g} me={me} slug={slug} />
        ) : (
          <div className="space-y-3">
            <GameIntro g={g} />
            {g.status === "active" ? (
              <JoinForm slug={slug} />
            ) : (
              <Card className="text-center text-sm text-muted-foreground">
                {g.status === "scheduled"
                  ? `This game starts${g.startsAt ? ` on ${dateText(g.startsAt)}` : " soon"}. Come back then to join.`
                  : "This game has ended. Thanks to everyone who played."}
              </Card>
            )}
          </div>
        )
      }
    </PlayGate>
  );
}
