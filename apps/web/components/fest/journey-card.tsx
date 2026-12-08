"use client";

import Link from "next/link";
import {
  CircleCheck,
  CircleHelp,
  Circle,
  Clock,
  ExternalLink,
  Gift,
  Hash,
  Map as MapIcon,
  Medal,
  PartyPopper,
  Sparkles,
} from "lucide-react";
import { useMyJourney } from "@/lib/fest/queries";
import { cn } from "@/lib/utils";
import { JourneyForm } from "./journey-form";
import { JourneyContest, JourneyOtp, JourneyReferral } from "./journey-community";
import { JourneyGame, JourneyLocation } from "./journey-play";

const timeFmt = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

/**
 * The visitor's own progress through the campaign's journey: what to do next, what they've
 * reached so far, and the organiser's closing message. Renders nothing when the campaign has
 * no journey or the visitor hasn't joined.
 */
export function JourneyCard({ campaignId, joined }: { campaignId: string; joined: boolean }) {
  const query = useMyJourney(campaignId, joined);
  const journey = query.data?.journey;
  if (!joined || !journey) return null;
  if (!journey.next && journey.milestones.length === 0 && !journey.thankYou && !journey.redirect) {
    return null;
  }

  const { next, milestones, thankYou, redirect } = journey;
  const pct = next?.progress
    ? Math.round((Math.min(next.progress.done, next.progress.needed) / next.progress.needed) * 100)
    : null;

  return (
    <section aria-labelledby="journey-title" className="mt-8">
      <h2 id="journey-title" className="font-display text-lg font-bold text-forest">
        Your journey
      </h2>

      {thankYou ? (
        <div className="mt-3 rounded-2xl bg-turmeric/25 px-5 py-4 text-forest">
          <p className="flex items-center gap-2 font-display text-lg font-extrabold">
            <PartyPopper className="size-5 shrink-0" aria-hidden />
            {thankYou.title}
          </p>
          {thankYou.message ? (
            <p className="mt-1 text-sm text-forest-ink/80">{thankYou.message}</p>
          ) : null}
        </div>
      ) : null}

      {redirect ? (
        <a
          href={redirect.url}
          rel="noopener noreferrer"
          className="mt-3 inline-flex items-center gap-2 rounded-full bg-forest px-5 py-2.5 text-sm font-semibold text-white hover:bg-forest/90"
        >
          {redirect.label}
          <ExternalLink className="size-4" aria-hidden />
        </a>
      ) : null}

      {next ? (
        <div className="mt-3 rounded-2xl bg-white px-5 py-4">
          <p className="text-xs font-semibold tracking-wide text-moss uppercase">
            {journey.status === "not_started" ? "Start here" : "Next step"}
          </p>
          <p className="mt-1 font-display text-base font-bold text-forest">{next.title}</p>
          {next.detail ? <p className="mt-0.5 text-sm text-forest-ink/70">{next.detail}</p> : null}
          {next.progress && pct !== null ? (
            <div className="mt-3">
              <div
                className="h-2 overflow-hidden rounded-full bg-lichen"
                role="progressbar"
                aria-label="Journey step progress"
                aria-valuemin={0}
                aria-valuemax={next.progress.needed}
                aria-valuenow={Math.min(next.progress.done, next.progress.needed)}
              >
                <div className="h-full rounded-full bg-moss" style={{ width: `${pct}%` }} />
              </div>
              <p className="mt-1 text-xs text-forest-ink/60 tabular-nums">
                {next.progress.done} of {next.progress.needed} done
              </p>
            </div>
          ) : null}
          {next.deadline || next.opensAt ? (
            <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-forest-ink/70">
              <Clock className="size-3.5" aria-hidden />
              {next.deadline
                ? `Finish by ${timeFmt.format(new Date(next.deadline))}`
                : `Opens ${timeFmt.format(new Date(next.opensAt!))}`}
            </p>
          ) : null}
          {next.clues?.length ? (
            <ol className="mt-3 space-y-1.5" aria-label="Clues">
              {next.clues.map((c, i) => (
                <li
                  key={i}
                  className={cn(
                    "flex items-start gap-2 text-sm",
                    c.solved ? "text-forest-ink/50" : "text-forest",
                  )}
                >
                  {c.solved ? (
                    <CircleCheck className="mt-0.5 size-4 shrink-0 text-moss" aria-hidden />
                  ) : (
                    <Circle className="mt-0.5 size-4 shrink-0 text-turmeric-deep" aria-hidden />
                  )}
                  <span className={c.solved ? "line-through" : "font-medium"}>
                    {c.text}
                    <span className="sr-only">{c.solved ? " (solved)" : " (open)"}</span>
                  </span>
                </li>
              ))}
            </ol>
          ) : null}
          {next.form ? (
            // Keyed by step: a new form starts empty.
            <JourneyForm key={next.form.nodeId} campaignId={campaignId} form={next.form} />
          ) : null}
          {next.game ? (
            <JourneyGame key={next.game.nodeId} campaignId={campaignId} game={next.game} />
          ) : null}
          {next.location ? (
            <JourneyLocation
              key={next.location.nodeId}
              campaignId={campaignId}
              location={next.location}
            />
          ) : null}
          {next.otp ? (
            <JourneyOtp key={next.otp.nodeId} campaignId={campaignId} otp={next.otp} />
          ) : null}
          {next.contest ? (
            <JourneyContest
              key={next.contest.nodeId}
              campaignId={campaignId}
              contest={next.contest}
            />
          ) : null}
          {next.referral ? (
            <JourneyReferral
              key={next.referral.nodeId}
              campaignId={campaignId}
              referral={next.referral}
            />
          ) : null}
        </div>
      ) : journey.status === "ended" ? (
        <p className="mt-3 text-sm text-forest-ink/70">This journey has ended.</p>
      ) : null}

      {milestones.length > 0 ? (
        <ol className="mt-3 space-y-2">
          {milestones.map((m) => (
            <li key={m.nodeId} className="flex items-start gap-2 text-sm text-forest">
              {m.kind === "reward" ? (
                <Sparkles className="mt-0.5 size-4 shrink-0 text-moss" aria-hidden />
              ) : m.kind === "code" ? (
                <Hash className="mt-0.5 size-4 shrink-0 text-moss" aria-hidden />
              ) : m.kind === "quiz" ? (
                <CircleHelp className="mt-0.5 size-4 shrink-0 text-moss" aria-hidden />
              ) : m.kind === "prize" ? (
                <Gift className="mt-0.5 size-4 shrink-0 text-moss" aria-hidden />
              ) : m.kind === "hunt" ? (
                <MapIcon className="mt-0.5 size-4 shrink-0 text-moss" aria-hidden />
              ) : m.kind === "challenge" ? (
                <Medal className="mt-0.5 size-4 shrink-0 text-moss" aria-hidden />
              ) : (
                <CircleCheck className="mt-0.5 size-4 shrink-0 text-moss" aria-hidden />
              )}
              <span>
                {m.title}
                {m.code ? (
                  <>
                    :{" "}
                    <span className="rounded bg-white px-1.5 py-0.5 font-mono font-semibold tracking-wide select-all">
                      {m.code}
                    </span>
                  </>
                ) : null}
              </span>
            </li>
          ))}
        </ol>
      ) : null}

      {milestones.some((m) => m.kind === "reward") ? (
        <Link
          href="/me"
          className="mt-3 inline-block text-sm font-medium text-moss hover:underline"
        >
          See your rewards and their codes
        </Link>
      ) : null}
    </section>
  );
}
