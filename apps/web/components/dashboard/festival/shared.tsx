"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Compass } from "lucide-react";
import type { FestivalMetricKey, FestivalProfile } from "@/lib/dashboard/contracts";
import { formatDate } from "@/lib/dashboard/format";
import { ALL_MODULES } from "@/lib/dashboard/modules";
import { cn } from "@/lib/utils";
import { FilterSelect } from "../rewards/shared";
import { DemoBadge, PermissionDenied, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";

export const FESTIVAL_TABS = [
  { href: "/dashboard/festival", label: "Overview" },
  { href: "/dashboard/festival/map", label: "Town map" },
  { href: "/dashboard/festival/gifts", label: "Gift desk" },
  { href: "/dashboard/festival/fraud", label: "Fraud monitoring" },
  { href: "/dashboard/festival/reports", label: "Reports" },
];

export const METRIC_LABEL: Record<FestivalMetricKey, { label: string; help: string }> = {
  participants: { label: "Registered participants", help: "People who joined this edition" },
  businesses: { label: "Participating businesses", help: "Active merchants in the festival" },
  checkpoints: { label: "Active checkpoints", help: "Checkpoints in hunts that are running" },
  qrScans: { label: "QR scans", help: "Scans of festival QR codes, last 30 days" },
  verifiedVisits: {
    label: "Verified store visits",
    help: "Visits confirmed at a counter, 30 days",
  },
  completedChallenges: { label: "Completed challenges", help: "Challenges finished" },
  huntCompletions: { label: "Hunt completions", help: "Participants who finished a hunt" },
  pointsDistributed: { label: "Points distributed", help: "Points earned, refunds excluded" },
  rewardsRedeemed: { label: "Rewards redeemed", help: "Rewards handed over or used" },
  sponsorEngagement: { label: "Sponsor engagement", help: "Claims of sponsor-funded rewards" },
};

export const PERIOD_LABEL = { "30d": "Last 30 days", edition: "This edition", now: "Right now" };

/** The permission the festival module declares; the demo viewer is granted module permissions. */
const FESTIVAL_PERMISSION = ALL_MODULES.find((m) => m.id === "festival")!.permission;

/** Sidebar hiding isn't security: the page checks too, and the API enforces permissions itself. */
export function FestivalGate({ children }: { children: React.ReactNode }) {
  const { viewer } = useWorkspace();
  if (viewer.permissions && !viewer.permissions.includes(FESTIVAL_PERMISSION))
    return <PermissionDenied page className="py-16" />;
  if (viewer.orgType !== "festival")
    return (
      <StatePanel
        icon={<Compass />}
        title="The festival workspace is for festival organisations"
        className="py-16"
      >
        It brings together the merchants, checkpoints and rewards of an event. Switch to a festival
        organisation to use it.
      </StatePanel>
    );
  return <>{children}</>;
}

/** Festival-wide or one merchant. Shares the merchant chosen in the top bar. */
export function ScopeSelect() {
  const { org, businessId, setBusinessId } = useWorkspace();
  const items = [
    { value: "all", label: "Whole festival" },
    ...(org?.businesses ?? [])
      .filter((b) => b.id !== "all")
      .map((b) => ({ value: b.id, label: b.name })),
  ];
  return (
    <FilterSelect
      label="Analytics for"
      value={items.some((i) => i.value === businessId) ? businessId : "all"}
      onChange={setBusinessId}
      items={items}
      className="w-48"
    />
  );
}

export function useScope() {
  const { org, businessId } = useWorkspace();
  const b = businessId === "all" ? undefined : org?.businesses.find((x) => x.id === businessId);
  return { scope: b ? b.id : "all", merchant: b ?? null };
}

export function FestivalHeader({
  profile,
  title,
  description,
  actions,
}: {
  profile?: FestivalProfile;
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  const { demo, org } = useWorkspace();
  const pathname = usePathname();
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            {profile?.name ?? org?.name ?? "Festival"}
            {profile && (
              <>
                {profile.town ? ` · ${profile.town}` : ""} · {formatDate(profile.startsAt)} –{" "}
                {formatDate(profile.endsAt)}
              </>
            )}
          </p>
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            {title} {demo && <DemoBadge />}
          </h1>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <nav aria-label="Festival workspace" className="-mb-px flex gap-1 overflow-x-auto border-b">
        {FESTIVAL_TABS.map((t) => {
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

const PILL = "inline-flex h-5 items-center rounded-full border px-2 text-xs font-medium";

export function SeverityBadge({ s }: { s: "high" | "medium" | "low" }) {
  const tone =
    s === "high"
      ? "border-destructive/30 bg-destructive/10 text-destructive"
      : s === "medium"
        ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
        : "border-border text-muted-foreground";
  return <span className={cn(PILL, tone)}>{s[0].toUpperCase() + s.slice(1)}</span>;
}

export function ComingSoonPill() {
  return (
    <span className={cn(PILL, "border-border bg-muted text-muted-foreground")}>Coming soon</span>
  );
}
