"use client";

import { Footprints, HelpCircle, KeyRound } from "lucide-react";
import type { Challenge, ChallengeKind, ChallengeStatus } from "@/lib/dashboard/contracts";
import { cn } from "@/lib/utils";

const STYLE: Record<ChallengeStatus, [string, string]> = {
  draft: ["Draft", "bg-muted text-muted-foreground before:bg-muted-foreground/60"],
  scheduled: ["Scheduled", "bg-sky-500/10 text-sky-700 dark:text-sky-300 before:bg-sky-500"],
  active: [
    "Live",
    "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 before:bg-emerald-500",
  ],
  paused: ["Paused", "bg-amber-500/10 text-amber-700 dark:text-amber-300 before:bg-amber-500"],
  ended: ["Ended", "bg-muted text-muted-foreground before:bg-muted-foreground/40"],
};

export function ChallengeStatusBadge({ status }: { status: ChallengeStatus }) {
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

export const KIND: Record<ChallengeKind, { label: string; help: string; icon: typeof HelpCircle }> =
  {
    quiz: {
      label: "Quiz",
      help: "Multiple-choice questions. Answers are checked on the server.",
      icon: HelpCircle,
    },
    visits: {
      label: "Visit goal",
      help: "A number of verified visits, optionally at different businesses.",
      icon: Footprints,
    },
    secret_code: {
      label: "Secret code",
      help: "A code hidden somewhere for people to find and enter.",
      icon: KeyRound,
    },
  };

export const REPEAT_LABEL = { once: "Once per person", daily: "Once a day", weekly: "Once a week" };

/** One line describing what it takes to complete. */
export function goalLine(c: Pick<Challenge, "goal" | "businesses">) {
  const g = c.goal;
  if (g.kind === "quiz")
    return `${g.passMark} of ${g.questions.length} question${g.questions.length === 1 ? "" : "s"} right`;
  if (g.kind === "secret_code") return "Enter the hidden code";
  const span = g.withinDays ? ` within ${g.withinDays} day${g.withinDays === 1 ? "" : "s"}` : "";
  const visits = `${g.visits} verified visit${g.visits === 1 ? "" : "s"}`;
  const nb = c.businesses.length;
  if (g.distinctBusinesses && g.visits > 1)
    return `${visits} at ${g.visits} different businesses${nb > g.visits ? ` (of ${nb} included)` : ""}${span}`;
  const where = nb === 1 ? ` at ${c.businesses[0].name}` : nb ? ` across ${nb} businesses` : "";
  return `${visits}${where}${span}`;
}

export function prizeLine(c: Pick<Challenge, "points" | "reward">) {
  return [c.points ? `${c.points.toLocaleString("en-IN")} pts` : null, c.reward?.name]
    .filter(Boolean)
    .join(" + ");
}
