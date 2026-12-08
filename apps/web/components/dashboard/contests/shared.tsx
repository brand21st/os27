"use client";

import { ImageIcon, PenLine } from "lucide-react";
import type { Contest, ContestEntry, ContestKind, ContestStatus } from "@/lib/dashboard/contracts";
import { formatDate } from "@/lib/dashboard/format";
import { cn } from "@/lib/utils";

const STYLE: Record<ContestStatus, [string, string]> = {
  draft: ["Draft", "bg-muted text-muted-foreground before:bg-muted-foreground/60"],
  scheduled: ["Scheduled", "bg-sky-500/10 text-sky-700 dark:text-sky-300 before:bg-sky-500"],
  open: [
    "Taking entries",
    "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 before:bg-emerald-500",
  ],
  judging: ["Judging", "bg-amber-500/10 text-amber-700 dark:text-amber-300 before:bg-amber-500"],
  published: [
    "Results out",
    "bg-violet-soft text-violet-deep dark:bg-accent dark:text-accent-foreground before:bg-primary",
  ],
};

export function ContestStatusBadge({ status }: { status: ContestStatus }) {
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

export const KIND_LABEL: Record<ContestKind, string> = {
  photo: "Photo contest",
  creative: "Creative contest",
};

export function dateLine(c: Contest) {
  return `Entries ${formatDate(c.entryOpensAt)} – ${formatDate(c.entryClosesAt)} · judging until ${formatDate(c.judgingEndsAt)}`;
}

export const ordinal = (n: number) =>
  `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;

export function prizeLabel(p: Contest["prizes"][number]) {
  return p.reward ? p.reward.name : p.label;
}

/** Stands in for the entry until photo storage ships. Clearly not the real image. */
export function EntryArt({
  entry,
  kind,
  className,
}: {
  entry: Pick<ContestEntry, "id" | "title" | "photoUrl">;
  kind: ContestKind;
  className?: string;
}) {
  if (entry.photoUrl)
    return (
      // eslint-disable-next-line @next/next/no-img-element -- signed storage URL, not a static asset
      <img
        src={entry.photoUrl}
        alt={entry.title}
        className={cn("aspect-[4/3] w-full rounded-md object-cover", className)}
      />
    );
  const hue = [...entry.id].reduce((a, ch) => a + ch.charCodeAt(0), 0) % 360;
  const Icon = kind === "photo" ? ImageIcon : PenLine;
  return (
    <div
      role="img"
      aria-label={`${entry.title}: no ${kind === "photo" ? "photo" : "file"} stored in demo mode`}
      className={cn(
        "flex aspect-[4/3] w-full flex-col items-center justify-center gap-1 rounded-md border text-muted-foreground",
        className,
      )}
      style={{
        background: `linear-gradient(135deg, hsl(${hue} 60% 50% / 0.18), hsl(${(hue + 60) % 360} 60% 50% / 0.08))`,
      }}
    >
      <Icon className="size-5" />
      <span className="px-2 text-center text-[10px]">
        {kind === "photo" ? "Photo" : "Sketch"} not stored in demo mode
      </span>
    </div>
  );
}

export function ModerationBadge({ m }: { m: ContestEntry["moderation"] }) {
  const [label, tone] =
    m === "approved"
      ? [
          "Approved",
          "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
        ]
      : m === "rejected"
        ? ["Rejected", "border-destructive/30 bg-destructive/10 text-destructive"]
        : [
            "Needs review",
            "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
          ];
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center rounded-full border px-2 text-xs font-medium whitespace-nowrap",
        tone,
      )}
    >
      {label}
    </span>
  );
}
