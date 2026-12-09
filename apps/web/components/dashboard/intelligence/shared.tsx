"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { MetricReference, Recommendation } from "@/lib/dashboard/contracts";
import { cn } from "@/lib/utils";
import { AvailabilityTag } from "../analytics/shared";

export const PRIORITY: Record<Recommendation["priority"], { label: string; tone: string }> = {
  high: { label: "High priority", tone: "text-red-600 dark:text-red-400" },
  medium: { label: "Medium priority", tone: "text-amber-600 dark:text-amber-400" },
  low: { label: "Low priority", tone: "text-muted-foreground" },
};

export const KIND_LABEL: Record<Recommendation["kind"], string> = {
  repeat_visits: "Repeat visits",
  loyalty_campaign: "Loyalty",
  reengage_inactive: "Win-back",
  campaign_conversion: "Campaign optimisation",
  reward_distribution: "Rewards",
  top_locations: "Locations",
};

export const APPROVAL: Record<Recommendation["approval"], { label: string; tone: string }> = {
  pending: {
    label: "Waiting for approval",
    tone: "bg-amber-500/10 text-amber-700 dark:text-amber-300 before:bg-amber-500",
  },
  approved: {
    label: "Approved",
    tone: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 before:bg-emerald-500",
  },
  dismissed: {
    label: "Dismissed",
    tone: "bg-muted text-muted-foreground before:bg-muted-foreground/40",
  },
};

export function ApprovalBadge({ approval }: { approval: Recommendation["approval"] }) {
  const a = APPROVAL[approval];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-xs font-medium whitespace-nowrap before:size-1.5 before:rounded-full",
        a.tone,
      )}
    >
      {a.label}
    </span>
  );
}

/** A cited figure, linking to the page that shows it. */
export function RefChip({ r, className }: { r: MetricReference; className?: string }) {
  return (
    <Link
      href={r.href}
      className={cn(
        "group inline-flex items-center gap-2 rounded-md border bg-card px-2 py-1 text-xs hover:border-foreground/20",
        className,
      )}
    >
      <span className="text-muted-foreground">{r.label}</span>
      <span className="font-semibold tabular-nums">{r.value}</span>
      {r.availability !== "measured" && <AvailabilityTag kind={r.availability} />}
      <ArrowUpRight className="size-3 text-muted-foreground group-hover:text-foreground" />
    </Link>
  );
}

export const ANALYTICS_HREF = (section?: string) =>
  section ? `/dashboard/analytics?view=${section}` : "/dashboard/analytics";

/** Live pages that show the figures behind each kind of recommendation. */
const LIVE_SECTION_HREF: Record<string, string> = {
  retention: "/dashboard/customers",
  campaigns: "/dashboard/campaigns",
  locations: "/dashboard/locations",
  rewards: "/dashboard/rewards",
};

export const evidenceHref = (section: string, demo: boolean) =>
  demo ? ANALYTICS_HREF(section) : (LIVE_SECTION_HREF[section] ?? "/dashboard");
