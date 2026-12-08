"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Compass, Coffee, Crown, Flame, Footprints, Map, Star, Trophy } from "lucide-react";
import type { AchievementCriterion, AchievementIcon, XpSource } from "@/lib/dashboard/contracts";
import { cn } from "@/lib/utils";
import { DemoBadge } from "../states";
import { useWorkspace } from "../workspace-context";

const TABS = [
  { href: "/dashboard/gamification", label: "Overview" },
  { href: "/dashboard/gamification/levels", label: "Levels and XP" },
  { href: "/dashboard/gamification/achievements", label: "Achievements" },
];

export function GameHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  const { demo } = useWorkspace();
  const pathname = usePathname();
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Gamification</p>
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            {title} {demo && <DemoBadge />}
          </h1>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <nav aria-label="Gamification" className="-mb-px flex gap-1 overflow-x-auto border-b">
        {TABS.map((t) => {
          const on = pathname === t.href;
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={on ? "page" : undefined}
              className={cn(
                "border-b-2 px-3 py-2 text-sm whitespace-nowrap transition-colors",
                on
                  ? "border-primary font-medium text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

export const XP_LABEL: Record<XpSource, { label: string; help: string }> = {
  verified_visit: {
    label: "Verified visit",
    help: "Staff, rotating QR or receipt. Scans alone don’t count.",
  },
  checkpoint: { label: "Hunt checkpoint", help: "Each checkpoint reached in a treasure hunt." },
  hunt_completed: { label: "Hunt finished", help: "On top of the checkpoints." },
  challenge_completed: {
    label: "Challenge completed",
    help: "Each completion, including repeats.",
  },
  contest_entry: { label: "Contest entry", help: "Once it’s approved by a moderator." },
};

export const ICON: Record<AchievementIcon, typeof Trophy> = {
  trophy: Trophy,
  star: Star,
  map: Map,
  footprints: Footprints,
  flame: Flame,
  coffee: Coffee,
  compass: Compass,
  crown: Crown,
};

export const CRITERION: Record<AchievementCriterion, { label: string; unit: [string, string] }> = {
  visits: { label: "Verified visits", unit: ["verified visit", "verified visits"] },
  distinct_businesses: {
    label: "Different businesses visited",
    unit: ["business", "different businesses"],
  },
  checkpoints: { label: "Hunt checkpoints reached", unit: ["checkpoint", "checkpoints"] },
  hunts_completed: { label: "Treasure hunts finished", unit: ["hunt finished", "hunts finished"] },
  challenges_completed: {
    label: "Challenges completed",
    unit: ["challenge completed", "challenges completed"],
  },
  streak_days: { label: "Days in a row", unit: ["day in a row", "days in a row"] },
};

export function criterionLine(c: AchievementCriterion, n: number) {
  const [one, many] = CRITERION[c].unit;
  return `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
}
